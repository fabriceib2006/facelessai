import fs from 'node:fs/promises';
import {
  DEFAULT_CHANNEL_FORMAT,
  DEFAULT_CHANNEL_VISIBILITY,
  SHORT_MAX_LENGTH_SECONDS,
  YOUTUBE_AUDIT_RESTRICTED_WARNING,
  type Channel,
  type DestinationPublishStatus,
  type DestinationResult,
  type Video,
  type VideoFormat,
  type VideoVisibility,
} from '../../../shared/src/index.js';
import { channelsRepo, videosRepo } from '../db/repositories/index.js';
import { youtubeConfig } from '../uploader/config.js';
import {
  addYouTubeQuotaUsage,
  canAffordYouTubeQuota,
  getQuotaUsedToday,
  youtubeAuthService,
} from '../uploader/youtubeAuthService.js';
import { NotFoundError, PipelineStageError } from '../utils/errors.js';
import { probeVideoStreams, type VideoProbeSummary } from '../utils/ffmpeg.js';
import { fetchWithRetry } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { cleanupVideoWorkspace, fileExistsNonEmpty } from '../utils/workspace.js';
import type {
  Publisher,
  PublisherMetrics,
  PublisherPublishResult,
  PublishSlotContext,
} from './types.js';

const logger = createLogger('youtube-publisher');

export interface YouTubeUploadMetadata {
  title: string;
  description: string;
}

export function prepareYouTubeUploadMetadata(params: {
  format: VideoFormat;
  title: string;
  description: string;
}): YouTubeUploadMetadata {
  const rawTitle = params.title.trim() || 'Untitled Video';
  const rawDesc = params.description.trim();

  if (params.format !== 'short') {
    return {
      title: rawTitle.slice(0, 100),
      description: rawDesc.slice(0, 4900),
    };
  }

  // Shorts title must remain strictly under 100 characters
  const title = rawTitle.length >= 100 ? rawTitle.slice(0, 99).trim() : rawTitle;
  const hasShortsTag = /#shorts\b/i.test(rawDesc);

  let description = rawDesc;
  if (!hasShortsTag) {
    if (!description) {
      description = '#Shorts';
    } else {
      const suffix = '\n\n#Shorts';
      const maxBase = 4900 - suffix.length;
      description = `${description.slice(0, maxBase).trim()}${suffix}`;
    }
  } else {
    description = description.slice(0, 4900);
  }

  return { title, description };
}

export function validateVideoForFormat(params: {
  format: VideoFormat;
  targetLengthSeconds: number;
  probe: VideoProbeSummary;
}): void {
  if (!params.probe.hasVideoStream) {
    throw new PipelineStageError('upload', 'Rendered MP4 is missing a video stream.', 400);
  }

  if (params.format === 'short') {
    const { width, height, durationSeconds } = params.probe;
    if (!width || !height || width >= height) {
      throw new PipelineStageError(
        'upload',
        `YouTube Shorts require vertical 9:16 video (height > width). Rendered video is ${
          width ?? 'unknown'
        }x${height ?? 'unknown'}.`,
        400
      );
    }

    if (durationSeconds > SHORT_MAX_LENGTH_SECONDS) {
      throw new PipelineStageError(
        'upload',
        `YouTube Shorts cannot exceed ${SHORT_MAX_LENGTH_SECONDS} seconds (rendered video is ${durationSeconds.toFixed(
          1
        )}s).`,
        400
      );
    }

    if (params.targetLengthSeconds > SHORT_MAX_LENGTH_SECONDS) {
      throw new PipelineStageError(
        'upload',
        `YouTube Shorts target length cannot exceed ${SHORT_MAX_LENGTH_SECONDS} seconds (got ${params.targetLengthSeconds}s).`,
        400
      );
    }
  }
}

export function sanitizeTags(tags: string[] | undefined): string[] {
  if (!tags || tags.length === 0) return [];
  const clean: string[] = [];
  let charBudget = 0;
  for (const t of tags) {
    const trimmed = t.replace(/[<>]/g, '').trim();
    if (!trimmed) continue;
    if (charBudget + trimmed.length + 1 > 450) break;
    clean.push(trimmed);
    charBudget += trimmed.length + 1;
  }
  return clean;
}

export interface YouTubePublisherDeps {
  fetchFn?: typeof fetchWithRetry;
  probeVideoFn?: (filePath: string) => Promise<VideoProbeSummary>;
  fileExistsFn?: (filePath: string) => Promise<boolean>;
  readFileFn?: (filePath: string) => Promise<Buffer>;
  cleanupWorkspaceFn?: (videoId: string) => Promise<void>;
  getVideoFn?: (videoId: string) => Promise<Video | null>;
  updateVideoFn?: (videoId: string, data: Partial<Video>) => Promise<Video>;
  getChannelFn?: (channelId: string) => Promise<Channel | null>;
  getValidAccessTokenFn?: () => Promise<{
    accessToken: string;
    channelId: string | null;
    channelTitle: string | null;
  }>;
  getConnectionStatusFn?: () => Promise<{ connected: boolean }>;
  recordAuditStatusFn?: (
    status: 'unknown' | 'restricted' | 'passed',
    warning?: string | null
  ) => Promise<void>;
  getQuotaUsedTodayFn?: () => Promise<number>;
  addQuotaUsageFn?: (units: number) => Promise<number>;
}

async function initiateResumableSession(params: {
  fetchFn: typeof fetchWithRetry;
  accessToken: string;
  fileSizeBytes: number;
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  language: string;
  desiredVisibility: VideoVisibility;
  publishAtIso: string | null;
  containsSyntheticMedia: boolean;
}): Promise<{
  uploadUrl: string;
  effectivePrivacyStatus: VideoVisibility;
  restrictedToPrivateOnly: boolean;
  restrictionWarning: string | null;
  auditOutcome: 'passed' | 'restricted' | null;
}> {
  // Scheduled public videos use private + publishAt per YouTube Data API rules
  const isScheduledPublic = Boolean(params.publishAtIso && params.desiredVisibility === 'public');
  const primaryPrivacyStatus: VideoVisibility = isScheduledPublic
    ? 'private'
    : params.desiredVisibility;
  const primaryPublishAt = isScheduledPublic ? params.publishAtIso : null;

  const buildBody = (privacyStatus: VideoVisibility, publishAt: string | null) => ({
    snippet: {
      title: params.title,
      description: params.description,
      tags: params.tags,
      categoryId: params.categoryId,
      defaultLanguage: params.language || 'en',
      defaultAudioLanguage: params.language || 'en',
    },
    status: {
      privacyStatus,
      ...(publishAt ? { publishAt } : {}),
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia: params.containsSyntheticMedia,
    },
  });

  const initHeaders = {
    Authorization: `Bearer ${params.accessToken}`,
    'Content-Type': 'application/json; charset=UTF-8',
    'X-Upload-Content-Length': String(params.fileSizeBytes),
    'X-Upload-Content-Type': 'video/mp4',
  };

  let res = await params.fetchFn(
    `${youtubeConfig.uploadBaseUrl}/videos?uploadType=resumable&part=snippet,status`,
    {
      method: 'POST',
      headers: initHeaders,
      body: JSON.stringify(buildBody(primaryPrivacyStatus, primaryPublishAt)),
    },
    { module: 'youtube-publisher', provider: 'youtube-api', timeoutMs: 30_000, maxRetries: 2 }
  );

  const requestedPublicOrScheduled =
    Boolean(primaryPublishAt) || params.desiredVisibility !== 'private';

  if (!res.ok && requestedPublicOrScheduled) {
    const errText = await res.text().catch(() => '');
    const lower = errText.toLowerCase();
    const looksLikeAuditRestriction =
      res.status === 400 ||
      res.status === 403 ||
      lower.includes('publishat') ||
      lower.includes('private') ||
      lower.includes('audit') ||
      lower.includes('forbidden') ||
      lower.includes('permission') ||
      lower.includes('status');

    if (looksLikeAuditRestriction) {
      logger.warn(
        'YouTube rejected public/scheduled visibility (project restricted); falling back to private upload',
        {
          status: res.status,
          desiredVisibility: params.desiredVisibility,
          hadPublishAt: Boolean(primaryPublishAt),
        }
      );

      res = await params.fetchFn(
        `${youtubeConfig.uploadBaseUrl}/videos?uploadType=resumable&part=snippet,status`,
        {
          method: 'POST',
          headers: initHeaders,
          body: JSON.stringify(buildBody('private', null)),
        },
        { module: 'youtube-publisher', provider: 'youtube-api', timeoutMs: 30_000, maxRetries: 2 }
      );

      if (res.ok) {
        const uploadUrl = res.headers.get('location');
        if (uploadUrl) {
          return {
            uploadUrl,
            effectivePrivacyStatus: 'private',
            restrictedToPrivateOnly: true,
            restrictionWarning: YOUTUBE_AUDIT_RESTRICTED_WARNING,
            auditOutcome: 'restricted',
          };
        }
      }
    } else {
      throw new PipelineStageError(
        'upload',
        `YouTube init failed (${res.status}): ${errText.slice(0, 200)}`
      );
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new PipelineStageError(
      'upload',
      `YouTube resumable upload init failed (${res.status}): ${errText.slice(0, 200)}`
    );
  }

  const uploadUrl = res.headers.get('location');
  if (!uploadUrl) {
    throw new PipelineStageError(
      'upload',
      'YouTube did not return a resumable upload Location header.'
    );
  }

  return {
    uploadUrl,
    effectivePrivacyStatus: primaryPrivacyStatus,
    restrictedToPrivateOnly: false,
    restrictionWarning: null,
    auditOutcome: requestedPublicOrScheduled ? 'passed' : null,
  };
}

export class YouTubePublisher implements Publisher {
  readonly id = 'youtube';
  private readonly deps: Required<YouTubePublisherDeps>;

  constructor(deps: YouTubePublisherDeps = {}) {
    this.deps = {
      fetchFn: deps.fetchFn ?? fetchWithRetry,
      probeVideoFn: deps.probeVideoFn ?? probeVideoStreams,
      fileExistsFn: deps.fileExistsFn ?? fileExistsNonEmpty,
      readFileFn: deps.readFileFn ?? ((filePath) => fs.readFile(filePath)),
      cleanupWorkspaceFn: deps.cleanupWorkspaceFn ?? cleanupVideoWorkspace,
      getVideoFn: deps.getVideoFn ?? ((id) => videosRepo.getById(id)),
      updateVideoFn: deps.updateVideoFn ?? ((id, data) => videosRepo.update(id, data)),
      getChannelFn: deps.getChannelFn ?? ((id) => channelsRepo.getById(id)),
      getValidAccessTokenFn:
        deps.getValidAccessTokenFn ?? (() => youtubeAuthService.getValidAccessToken()),
      getConnectionStatusFn:
        deps.getConnectionStatusFn ?? (() => youtubeAuthService.getConnectionStatus()),
      recordAuditStatusFn:
        deps.recordAuditStatusFn ??
        ((status, warning) => youtubeAuthService.recordAuditStatus(status, warning)),
      getQuotaUsedTodayFn: deps.getQuotaUsedTodayFn ?? (() => getQuotaUsedToday()),
      addQuotaUsageFn: deps.addQuotaUsageFn ?? ((units) => addYouTubeQuotaUsage(units)),
    };
  }

  async isConnected(): Promise<boolean> {
    const status = await this.deps.getConnectionStatusFn();
    return Boolean(status.connected);
  }

  async publish(
    videoId: string,
    slot: PublishSlotContext = {}
  ): Promise<PublisherPublishResult> {
    const video = await this.deps.getVideoFn(videoId);
    if (!video) {
      throw new NotFoundError(`Video "${videoId}" not found.`);
    }

    const existingYtResult = video.destinations?.youtube;
    if (
      video.youtubeVideoId &&
      existingYtResult &&
      existingYtResult.status !== 'failed' &&
      existingYtResult.status !== 'pending'
    ) {
      logger.info('Video already uploaded to YouTube (idempotent skip)', {
        videoId,
        youtubeVideoId: video.youtubeVideoId,
      });
      return {
        destinationId: this.id,
        video,
        destinationResult: existingYtResult,
      };
    }

    if (video.youtubeVideoId && !existingYtResult) {
      const legacyResult: DestinationResult = {
        status: video.publishRestrictionWarning
          ? 'restricted'
          : video.status === 'scheduled'
          ? 'scheduled'
          : 'published',
        remoteId: video.youtubeVideoId,
        url: video.youtubeUrl ?? `https://www.youtube.com/watch?v=${video.youtubeVideoId}`,
        error: video.publishRestrictionWarning ?? undefined,
        updatedAt: Date.now(),
      };
      return {
        destinationId: this.id,
        video,
        destinationResult: legacyResult,
      };
    }

    if (!video.outputMp4Path || !(await this.deps.fileExistsFn(video.outputMp4Path))) {
      throw new PipelineStageError(
        'upload',
        'Rendered MP4 file missing; render video before uploading.',
        400
      );
    }

    const channel = await this.deps.getChannelFn(video.channelId);
    const format: VideoFormat = channel?.format ?? DEFAULT_CHANNEL_FORMAT;
    const visibility: VideoVisibility = channel?.visibility ?? DEFAULT_CHANNEL_VISIBILITY;

    // Validate video dimensions and duration before checking quota/uploading
    const probe = await this.deps.probeVideoFn(video.outputMp4Path);
    validateVideoForFormat({
      format,
      targetLengthSeconds: video.targetLengthSeconds,
      probe,
    });

    const usedToday = await this.deps.getQuotaUsedTodayFn();
    if (!canAffordYouTubeQuota(usedToday, youtubeConfig.uploadQuotaCost)) {
      throw new PipelineStageError(
        'upload',
        `YouTube daily quota stop limit reached (${usedToday}/${youtubeConfig.dailyStopLimit} units). Deferring upload until quota resets.`,
        429
      );
    }

    const categoryId = slot.categoryId || channel?.categoryId || youtubeConfig.defaultCategoryId;
    const aiDisclosure =
      slot.aiDisclosure !== undefined ? slot.aiDisclosure : channel?.aiDisclosure ?? true;
    const tags = sanitizeTags(slot.tags ?? video.tags);
    const publishAtMs =
      slot.publishAt !== undefined ? slot.publishAt : video.publishAt ?? video.scheduledFor;
    const isFuturePublish =
      typeof publishAtMs === 'number' && publishAtMs > Date.now() + 60_000;
    const publishAtIso = isFuturePublish ? new Date(publishAtMs!).toISOString() : null;

    const preparedMeta = prepareYouTubeUploadMetadata({
      format,
      title: video.title,
      description: video.description || video.topic,
    });

    await this.deps.updateVideoFn(videoId, {
      error: null,
      failedStage: null,
      progress: {
        stage: 'upload',
        percent: 15,
        message: 'Uploading video MP4 to YouTube...',
        updatedAt: Date.now(),
      },
    });

    try {
      const { accessToken } = await this.deps.getValidAccessTokenFn();
      const videoBytes = await this.deps.readFileFn(video.outputMp4Path);

      const session = await initiateResumableSession({
        fetchFn: this.deps.fetchFn,
        accessToken,
        fileSizeBytes: videoBytes.byteLength,
        title: preparedMeta.title,
        description: preparedMeta.description,
        tags,
        categoryId,
        language: channel?.language || 'en',
        desiredVisibility: visibility,
        publishAtIso,
        containsSyntheticMedia: aiDisclosure,
      });

      const uploadRes = await this.deps.fetchFn(
        session.uploadUrl,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'video/mp4',
            'Content-Length': String(videoBytes.byteLength),
          },
          body: new Uint8Array(videoBytes),
        },
        {
          module: 'youtube-publisher',
          provider: 'youtube-resumable-put',
          timeoutMs: youtubeConfig.timeoutMs,
          maxRetries: 2,
        }
      );

      if (!uploadRes.ok) {
        const errText = await uploadRes.text().catch(() => '');
        throw new PipelineStageError(
          'upload',
          `YouTube MP4 upload failed (${uploadRes.status}): ${errText.slice(0, 200)}`
        );
      }

      const uploadedJson = (await uploadRes.json()) as { id?: string };
      if (!uploadedJson.id) {
        throw new PipelineStageError(
          'upload',
          'YouTube upload succeeded without returning a video ID.'
        );
      }
      const youtubeVideoId = uploadedJson.id;
      await this.deps.addQuotaUsageFn(youtubeConfig.uploadQuotaCost);

      if (session.auditOutcome === 'restricted') {
        await this.deps.recordAuditStatusFn('restricted', YOUTUBE_AUDIT_RESTRICTED_WARNING);
      } else if (session.auditOutcome === 'passed') {
        await this.deps.recordAuditStatusFn('passed', null);
      }

      // Upload thumbnail if available
      let finalWarning = session.restrictionWarning;
      if (video.thumbnailPath && (await this.deps.fileExistsFn(video.thumbnailPath))) {
        try {
          const thumbBytes = await this.deps.readFileFn(video.thumbnailPath);
          const thumbRes = await this.deps.fetchFn(
            `${youtubeConfig.uploadBaseUrl}/thumbnails/set?videoId=${encodeURIComponent(
              youtubeVideoId
            )}`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'image/jpeg',
                'Content-Length': String(thumbBytes.byteLength),
              },
              body: new Uint8Array(thumbBytes),
            },
            {
              module: 'youtube-publisher',
              provider: 'youtube-thumbnail',
              timeoutMs: 30_000,
              maxRetries: 1,
            }
          );
          if (thumbRes.ok) {
            await this.deps.addQuotaUsageFn(youtubeConfig.thumbnailQuotaCost);
          } else {
            const txt = await thumbRes.text().catch(() => '');
            logger.warn('YouTube custom thumbnail upload failed (non-fatal)', {
              videoId,
              status: thumbRes.status,
              detail: txt.slice(0, 120),
            });
            if (!finalWarning) {
              finalWarning = `Video uploaded, but custom thumbnail could not be set (${thumbRes.status}).`;
            }
          }
        } catch (thumbErr) {
          logger.warn('Thumbnail upload threw error (non-fatal)', {
            videoId,
            error: thumbErr instanceof Error ? thumbErr.message : String(thumbErr),
          });
        }
      }

      const youtubeUrl = `https://www.youtube.com/watch?v=${youtubeVideoId}`;
      const isScheduled = Boolean(publishAtIso);
      const nextStatus = isScheduled ? 'scheduled' : 'published';

      const destStatus: DestinationPublishStatus = session.restrictedToPrivateOnly
        ? 'restricted'
        : isScheduled
        ? 'scheduled'
        : 'published';

      const destinationResult: DestinationResult = {
        status: destStatus,
        remoteId: youtubeVideoId,
        url: youtubeUrl,
        ...(session.restrictedToPrivateOnly
          ? { error: YOUTUBE_AUDIT_RESTRICTED_WARNING }
          : {}),
        updatedAt: Date.now(),
      };

      const nextDestinations: Record<string, DestinationResult> = {
        ...(video.destinations ?? {}),
        [this.id]: destinationResult,
      };

      const updated = await this.deps.updateVideoFn(videoId, {
        status: nextStatus,
        youtubeVideoId,
        youtubeUrl,
        privacyStatus: session.effectivePrivacyStatus,
        publishAt: isScheduled ? publishAtMs ?? null : null,
        publishedAt: nextStatus === 'published' ? Date.now() : null,
        publishRestrictionWarning: finalWarning,
        destinations: nextDestinations,
        error: null,
        failedStage: null,
        progress: {
          stage: 'upload',
          percent: 100,
          message: session.restrictedToPrivateOnly
            ? YOUTUBE_AUDIT_RESTRICTED_WARNING
            : isScheduled
            ? `Uploaded to YouTube (scheduled for ${publishAtIso})`
            : `Uploaded to YouTube (${session.effectivePrivacyStatus})`,
          updatedAt: Date.now(),
        },
      });

      await this.deps.cleanupWorkspaceFn(videoId);

      logger.info('Completed YouTube publish', {
        videoId,
        youtubeVideoId,
        status: updated.status,
        privacyStatus: session.effectivePrivacyStatus,
        restrictedToPrivateOnly: session.restrictedToPrivateOnly,
      });

      return {
        destinationId: this.id,
        video: updated,
        destinationResult,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const failedDestResult: DestinationResult = {
        status: 'failed',
        error: msg,
        updatedAt: Date.now(),
      };
      await this.deps.updateVideoFn(videoId, {
        status: 'failed',
        failedStage: 'upload',
        error: `[upload] ${msg}`,
        destinations: {
          ...(video.destinations ?? {}),
          [this.id]: failedDestResult,
        },
        progress: {
          stage: 'upload',
          percent: 0,
          message: `Failed at upload: ${msg}`,
          updatedAt: Date.now(),
        },
      });
      if (error instanceof PipelineStageError) throw error;
      throw new PipelineStageError('upload', msg);
    }
  }

  async getMetrics(videoId: string): Promise<PublisherMetrics | null> {
    const video = await this.deps.getVideoFn(videoId);
    const remoteId = video?.destinations?.youtube?.remoteId ?? video?.youtubeVideoId;
    if (!video || !remoteId) return null;

    const { accessToken } = await this.deps.getValidAccessTokenFn();
    const res = await this.deps.fetchFn(
      `${youtubeConfig.apiBaseUrl}/videos?part=statistics&id=${encodeURIComponent(remoteId)}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      { module: 'youtube-publisher', provider: 'youtube-data', timeoutMs: 20_000, maxRetries: 1 }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      items?: Array<{
        statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
      }>;
    };
    const item = json.items?.[0];
    if (!item) return null;

    return {
      destinationId: this.id,
      remoteId,
      views: Number.parseInt(item.statistics?.viewCount ?? '0', 10) || 0,
      likes: Number.parseInt(item.statistics?.likeCount ?? '0', 10) || 0,
      comments: Number.parseInt(item.statistics?.commentCount ?? '0', 10) || 0,
    };
  }
}

export const youtubePublisher = new YouTubePublisher();
