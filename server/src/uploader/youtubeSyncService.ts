import crypto from 'node:crypto';
import type { Request } from 'express';
import {
  FIRESTORE_COLLECTIONS,
  YOUTUBE_DAILY_QUOTA_SYNC_CAP,
  YOUTUBE_DELETE_QUOTA_COST,
  YOUTUBE_LIST_QUOTA_COST,
  type UpdateVideoInput,
  type Video,
  type YouTubeSyncStatus,
} from '../../../shared/src/index.js';
import { getFirestoreDb, isFirebaseAdminReady } from '../db/firebase.js';
import { videosRepo } from '../db/repositories/index.js';
import { renderQueue } from '../render/index.js';
import { AppError, NotFoundError } from '../utils/errors.js';
import { fetchWithRetry } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { cleanupVideoWorkspace } from '../utils/workspace.js';
import {
  addYouTubeQuotaUsage,
  getQuotaUsedToday,
  youtubeAuthService,
} from './youtubeAuthService.js';
import { youtubeConfig } from './config.js';

const logger = createLogger('youtube-sync');

const MIN_SYNC_INTERVAL_MS = 30_000;
const WEBSUB_LEASE_SECONDS = 432_000; // 5 days
const WEBSUB_RENEW_THRESHOLD_MS = 24 * 60 * 60 * 1000; // 24 hours before expiry

export interface YouTubeSyncResult extends YouTubeSyncStatus {
  checked: number;
  deleted: number;
  updated: number;
}

let cachedSyncStatus: YouTubeSyncResult = {
  checked: 0,
  deleted: 0,
  updated: 0,
  lastSyncAt: null,
  syncMode: 'polling only',
  instantSyncActive: false,
  instantSyncReason: 'Instant sync: off (polling every 2 min)',
  quotaPaused: false,
  quotaWarning: null,
  skipped: null,
};

let webSubSecretCached: string | null = null;
let instantSyncRegistered = false;
let instantSyncReasonCached: string | null = 'Instant sync: off (polling every 2 min)';
let cachedWebSubExpiresAt: number | null = null;
let cachedWebSubChannelId: string | null = null;
let cachedWebSubCallbackUrl: string | null = null;

export function chunkIds(ids: string[], chunkSize = 50): string[][] {
  const safeSize = chunkSize > 0 ? chunkSize : 50;
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += safeSize) {
    chunks.push(ids.slice(i, i + safeSize));
  }
  return chunks;
}

export function resolveWebSubCallbackBaseUrl(req?: Request): string | undefined {
  if (req) {
    const forwardedHost = req.headers['x-forwarded-host'];
    const rawHost =
      typeof forwardedHost === 'string' && forwardedHost.trim().length > 0
        ? forwardedHost.split(',')[0].trim()
        : req.get('host');

    if (rawHost) {
      const forwardedProto = req.headers['x-forwarded-proto'];
      const proto =
        typeof forwardedProto === 'string' && forwardedProto.trim().length > 0
          ? forwardedProto.split(',')[0].trim()
          : req.protocol || 'http';
      return `${proto}://${rawHost}`;
    }
  }
  const appUrl = process.env.APP_URL?.trim().replace(/\/$/, '');
  if (appUrl && appUrl !== 'MY_APP_URL') {
    return appUrl;
  }
  return undefined;
}

export function isPublicHttpsUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.startsWith('ais-dev-')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function verifyWebSubSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  secret: string
): boolean {
  if (!signatureHeader || !secret) return false;
  const parts = signatureHeader.split('=');
  if (parts.length !== 2) return false;
  const algorithm = parts[0].toLowerCase().trim();
  const expectedHash = parts[1].toLowerCase().trim();
  if (algorithm !== 'sha1' && algorithm !== 'sha256') return false;

  const hmac = crypto.createHmac(algorithm, secret);
  hmac.update(rawBody);
  const actualHash = hmac.digest('hex').toLowerCase();

  if (actualHash.length !== expectedHash.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(actualHash, 'utf8'), Buffer.from(expectedHash, 'utf8'));
  } catch {
    return false;
  }
}

export function parseYouTubeAtomFeed(xmlText: string): {
  deletedYouTubeVideoIds: string[];
  updatedYouTubeVideoIds: string[];
} {
  const deletedSet = new Set<string>();
  const updatedSet = new Set<string>();

  // Match <at:deleted-entry ref="yt:video:VIDEO_ID" ...>
  const deletedEntryRegex = /<at:deleted-entry[^>]*\bref=["']yt:video:([A-Za-z0-9_-]+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = deletedEntryRegex.exec(xmlText)) !== null) {
    if (match[1]) deletedSet.add(match[1]);
  }

  // Match <yt:videoId>VIDEO_ID</yt:videoId>
  const videoIdRegex = /<yt:videoId>\s*([A-Za-z0-9_-]+)\s*<\/yt:videoId>/gi;
  while ((match = videoIdRegex.exec(xmlText)) !== null) {
    if (match[1] && !deletedSet.has(match[1])) {
      updatedSet.add(match[1]);
    }
  }

  return {
    deletedYouTubeVideoIds: Array.from(deletedSet),
    updatedYouTubeVideoIds: Array.from(updatedSet),
  };
}

export async function markVideoMetricsExcluded(videoId: string): Promise<void> {
  if (!isFirebaseAdminReady()) return;
  try {
    const db = getFirestoreDb();
    const docRef = db.collection(FIRESTORE_COLLECTIONS.VIDEO_METRICS).doc(videoId);
    const snap = await docRef.get();
    if (snap.exists) {
      await docRef.set({ excluded: true, excludedAt: Date.now() }, { merge: true });
      logger.info('Marked saved video metrics as excluded', {
        module: 'youtube-sync',
        videoId,
        action: 'exclude_metrics',
        result: 'success',
      });
    }
  } catch (err) {
    logger.warn('Failed marking video metrics excluded', {
      module: 'youtube-sync',
      videoId,
      action: 'exclude_metrics',
      result: 'error',
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export interface YouTubeDeleteTransportResponse {
  status: number;
  ok: boolean;
}

export async function deleteOnYouTubeWithTransport(params: {
  videoId: string;
  youtubeVideoId: string;
  accessToken: string;
  doDeleteFetch: (url: string, accessToken: string) => Promise<YouTubeDeleteTransportResponse>;
  recordQuota: (units: number) => Promise<void>;
}): Promise<{ alreadyDeleted: boolean }> {
  await params.recordQuota(YOUTUBE_DELETE_QUOTA_COST);
  const deleteUrl = `${youtubeConfig.apiBaseUrl}/videos?id=${encodeURIComponent(
    params.youtubeVideoId
  )}`;

  const res = await params.doDeleteFetch(deleteUrl, params.accessToken);
  if (res.status === 200 || res.status === 204 || res.status === 404) {
    logger.info('YouTube video delete completed', {
      module: 'youtube-sync',
      videoId: params.videoId,
      action: 'youtube_videos_delete',
      result: res.status === 404 ? 'not_found_404_success' : `http_${res.status}_success`,
    });
    return { alreadyDeleted: res.status === 404 };
  }

  logger.error('YouTube video delete failed; aborting local soft delete', {
    module: 'youtube-sync',
    videoId: params.videoId,
    action: 'youtube_videos_delete',
    result: `http_${res.status}_failed`,
  });
  throw new AppError(
    'YOUTUBE_DELETE_FAILED',
    `Failed to delete video on YouTube (HTTP ${res.status}). Local video record was kept so you can retry.`,
    res.status >= 400 && res.status < 600 ? res.status : 502
  );
}

export interface RemoteYouTubeVideoItem {
  id: string;
  snippet?: { title?: string };
  status?: { privacyStatus?: string };
}

export async function reconcileVideosBatchWithYouTube(params: {
  videos: Video[];
  accessToken: string;
  fetchBatch: (
    idsBatch: string[],
    accessToken: string
  ) => Promise<{ ok: boolean; status: number; items?: RemoteYouTubeVideoItem[] }>;
  recordQuota: (units: number) => Promise<void>;
  onSoftDeleteFromYouTube: (video: Video) => Promise<void>;
  onUpdateFromYouTube: (video: Video, updates: UpdateVideoInput) => Promise<void>;
}): Promise<{ checked: number; deleted: number; updated: number; batchErrors: number }> {
  const videoByYtId = new Map<string, Video>();
  for (const v of params.videos) {
    if (v.youtubeVideoId && v.status !== 'deleted' && !v.deletedAt) {
      videoByYtId.set(v.youtubeVideoId, v);
    }
  }

  const allYtIds = Array.from(videoByYtId.keys());
  if (allYtIds.length === 0) {
    return { checked: 0, deleted: 0, updated: 0, batchErrors: 0 };
  }

  const batches = chunkIds(allYtIds, 50);
  let deleted = 0;
  let updated = 0;
  let batchErrors = 0;

  for (const batch of batches) {
    try {
      await params.recordQuota(YOUTUBE_LIST_QUOTA_COST);
      const res = await params.fetchBatch(batch, params.accessToken);

      // STRICT RULE: Only treat an id as deleted when HTTP call itself succeeded (HTTP 200)
      if (!res.ok || res.status !== 200 || !Array.isArray(res.items)) {
        batchErrors += 1;
        logger.warn('YouTube videos.list returned non-200 response; skipping batch deletion', {
          module: 'youtube-sync',
          action: 'poll_videos_list',
          result: `http_${res.status}_skipped`,
          batchSize: batch.length,
        });
        continue;
      }

      const foundById = new Map<string, RemoteYouTubeVideoItem>();
      for (const item of res.items) {
        if (item?.id) foundById.set(item.id, item);
      }

      for (const ytId of batch) {
        const localVideo = videoByYtId.get(ytId);
        if (!localVideo) continue;

        const remote = foundById.get(ytId);
        if (!remote) {
          await params.onSoftDeleteFromYouTube(localVideo);
          deleted += 1;
          logger.info('Video missing on YouTube; soft-deleted locally', {
            module: 'youtube-sync',
            videoId: localVideo.id,
            action: 'soft_delete_from_youtube',
            result: 'success',
          });
        } else {
          const updates: UpdateVideoInput = {};
          const remoteTitle = remote.snippet?.title?.trim();
          if (remoteTitle && remoteTitle !== localVideo.title) {
            updates.title = remoteTitle;
          }
          const remotePrivacy = remote.status?.privacyStatus;
          if (
            (remotePrivacy === 'public' ||
              remotePrivacy === 'unlisted' ||
              remotePrivacy === 'private') &&
            remotePrivacy !== localVideo.privacyStatus
          ) {
            updates.privacyStatus = remotePrivacy;
          }
          if (Object.keys(updates).length > 0) {
            await params.onUpdateFromYouTube(localVideo, updates);
            updated += 1;
            logger.info('Synced metadata changes from YouTube Studio', {
              module: 'youtube-sync',
              videoId: localVideo.id,
              action: 'sync_metadata_from_youtube',
              result: 'success',
              changedFields: Object.keys(updates),
            });
          }
        }
      }
    } catch (err) {
      batchErrors += 1;
      logger.warn('YouTube videos.list call threw error; skipping batch deletion', {
        module: 'youtube-sync',
        action: 'poll_videos_list',
        result: 'network_error_skipped',
        batchSize: batch.length,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    checked: allYtIds.length,
    deleted,
    updated,
    batchErrors,
  };
}

async function getOrInitWebSubSecret(): Promise<string> {
  if (webSubSecretCached) return webSubSecretCached;
  if (!isFirebaseAdminReady()) {
    webSubSecretCached = 'local_websub_secret_dev';
    return webSubSecretCached;
  }

  const db = getFirestoreDb();
  const secretDocRef = db.collection(FIRESTORE_COLLECTIONS.SECRETS).doc('youtube');
  const snap = await secretDocRef.get();
  const data = snap.data() ?? {};
  if (typeof data.webSubSecret === 'string' && data.webSubSecret) {
    webSubSecretCached = data.webSubSecret;
    return webSubSecretCached;
  }

  const generated = crypto.randomBytes(24).toString('hex');
  await secretDocRef.set({ webSubSecret: generated }, { merge: true });
  webSubSecretCached = generated;
  return generated;
}

async function persistSyncStatus(status: YouTubeSyncResult): Promise<void> {
  if (!isFirebaseAdminReady()) return;
  try {
    const db = getFirestoreDb();
    await db
      .collection(FIRESTORE_COLLECTIONS.YOUTUBE_SYNC_STATE)
      .doc('status')
      .set(
        {
          lastSyncAt: status.lastSyncAt,
          syncMode: status.syncMode,
          instantSyncActive: status.instantSyncActive,
          instantSyncReason: status.instantSyncReason ?? null,
          quotaPaused: status.quotaPaused ?? false,
          quotaWarning: status.quotaWarning ?? null,
          checked: status.checked,
          deleted: status.deleted,
          updated: status.updated,
          skipped: status.skipped ?? null,
          webSubExpiresAt: cachedWebSubExpiresAt,
          webSubChannelId: cachedWebSubChannelId,
          webSubCallbackUrl: cachedWebSubCallbackUrl,
          updatedAt: Date.now(),
        },
        { merge: true }
      );
  } catch (err) {
    logger.warn('Failed persisting YouTube sync status in Firestore', {
      module: 'youtube-sync',
      action: 'persist_sync_status',
      result: 'error',
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function getSyncMode(): 'instant + 2 min polling' | 'polling only' {
  return instantSyncRegistered ? 'instant + 2 min polling' : 'polling only';
}

export const youtubeSyncService = {
  getSyncMode,

  getSyncStatus(): YouTubeSyncStatus {
    return {
      lastSyncAt: cachedSyncStatus.lastSyncAt,
      syncMode: getSyncMode(),
      instantSyncActive: instantSyncRegistered,
      instantSyncReason: instantSyncReasonCached,
      quotaPaused: cachedSyncStatus.quotaPaused ?? false,
      quotaWarning: cachedSyncStatus.quotaWarning ?? null,
      checked: cachedSyncStatus.checked,
      deleted: cachedSyncStatus.deleted,
      updated: cachedSyncStatus.updated,
      skipped: cachedSyncStatus.skipped ?? null,
    };
  },

  async deleteVideo(
    videoId: string,
    options: { deleteFromYouTube?: boolean } = {}
  ): Promise<{ deleted: boolean; videoId: string; deletedFromYouTube: boolean }> {
    const video = await videosRepo.getById(videoId);
    if (!video) {
      throw new NotFoundError(`Video "${videoId}" not found.`);
    }

    if (video.status === 'deleted') {
      return { deleted: true, videoId, deletedFromYouTube: false };
    }

    let deletedFromYouTube = false;

    if (options.deleteFromYouTube && video.youtubeVideoId) {
      const { accessToken } = await youtubeAuthService.getValidAccessToken();
      await deleteOnYouTubeWithTransport({
        videoId,
        youtubeVideoId: video.youtubeVideoId,
        accessToken,
        recordQuota: async (units) => {
          await addYouTubeQuotaUsage(units);
        },
        doDeleteFetch: async (url, token) => {
          const res = await fetchWithRetry(
            url,
            {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${token}` },
            },
            { module: 'youtube-sync', provider: 'youtube-api', timeoutMs: 15_000, maxRetries: 1 }
          );
          return { status: res.status, ok: res.ok };
        },
      });
      deletedFromYouTube = true;
    }

    // Cancel any queued render jobs & delete temporary workspace files
    renderQueue.cancel(videoId);
    await cleanupVideoWorkspace(videoId);
    await markVideoMetricsExcluded(videoId);

    // Soft-delete in Firestore
    await videosRepo.softDelete(videoId, 'app');
    logger.info('Soft-deleted video in Firestore', {
      module: 'youtube-sync',
      videoId,
      action: deletedFromYouTube ? 'delete_youtube_and_app' : 'delete_app_only',
      result: 'success',
    });

    return { deleted: true, videoId, deletedFromYouTube };
  },

  async syncYouTubeVideos(
    options: {
      force?: boolean;
      trigger?: 'polling' | 'on_demand' | 'scheduler_tick' | 'websub';
      videoIds?: string[];
    } = {}
  ): Promise<YouTubeSyncResult> {
    const now = Date.now();
    const trigger = options.trigger ?? 'on_demand';

    // Rate-limit checks to once per 30 seconds unless WebSub push event
    if (
      !options.force &&
      trigger !== 'websub' &&
      cachedSyncStatus.lastSyncAt &&
      now - cachedSyncStatus.lastSyncAt < MIN_SYNC_INTERVAL_MS
    ) {
      return {
        ...cachedSyncStatus,
        syncMode: getSyncMode(),
        instantSyncActive: instantSyncRegistered,
        instantSyncReason: instantSyncReasonCached,
        skipped: 'rate_limited_30s',
      };
    }

    const connStatus = await youtubeAuthService.getConnectionStatus();
    if (!connStatus.connected) {
      cachedSyncStatus = {
        ...cachedSyncStatus,
        checked: 0,
        deleted: 0,
        updated: 0,
        skipped: 'not_connected',
        syncMode: getSyncMode(),
        instantSyncActive: instantSyncRegistered,
        instantSyncReason: instantSyncReasonCached,
      };
      return cachedSyncStatus;
    }

    const usedToday = await getQuotaUsedToday();
    const quotaExceeded = usedToday > YOUTUBE_DAILY_QUOTA_SYNC_CAP;

    // Respect daily quota cap: if usage > 8500 units, pause polling except on-demand check
    if (quotaExceeded && trigger !== 'on_demand') {
      const warning = `Daily YouTube quota (${usedToday} units) exceeded ${YOUTUBE_DAILY_QUOTA_SYNC_CAP}. Automatic polling paused.`;
      logger.warn(warning, {
        module: 'youtube-sync',
        action: 'poll_check',
        result: 'paused_quota_cap',
        usedToday,
      });
      cachedSyncStatus = {
        ...cachedSyncStatus,
        checked: 0,
        deleted: 0,
        updated: 0,
        quotaPaused: true,
        quotaWarning: warning,
        skipped: 'quota_cap_reached',
        syncMode: getSyncMode(),
        instantSyncActive: instantSyncRegistered,
        instantSyncReason: instantSyncReasonCached,
      };
      await persistSyncStatus(cachedSyncStatus);
      return cachedSyncStatus;
    }

    let activeVideos = await videosRepo.listActiveYouTubeVideos();
    if (options.videoIds && options.videoIds.length > 0) {
      const allowedSet = new Set(options.videoIds);
      activeVideos = activeVideos.filter(
        (v) => allowedSet.has(v.id) || (v.youtubeVideoId && allowedSet.has(v.youtubeVideoId))
      );
    }

    if (activeVideos.length === 0) {
      cachedSyncStatus = {
        checked: 0,
        deleted: 0,
        updated: 0,
        lastSyncAt: now,
        syncMode: getSyncMode(),
        instantSyncActive: instantSyncRegistered,
        instantSyncReason: instantSyncReasonCached,
        quotaPaused: quotaExceeded,
        quotaWarning: quotaExceeded
          ? `Daily quota (${usedToday} units) above ${YOUTUBE_DAILY_QUOTA_SYNC_CAP} — polling paused.`
          : null,
        skipped: null,
      };
      await persistSyncStatus(cachedSyncStatus);
      return cachedSyncStatus;
    }

    const { accessToken } = await youtubeAuthService.getValidAccessToken();

    const outcome = await reconcileVideosBatchWithYouTube({
      videos: activeVideos,
      accessToken,
      recordQuota: async (units) => {
        await addYouTubeQuotaUsage(units);
      },
      fetchBatch: async (idsBatch, token) => {
        const listUrl = `${youtubeConfig.apiBaseUrl}/videos?part=snippet,status&id=${idsBatch
          .map(encodeURIComponent)
          .join(',')}`;
        const res = await fetchWithRetry(
          listUrl,
          { headers: { Authorization: `Bearer ${token}` } },
          { module: 'youtube-sync', provider: 'youtube-api', timeoutMs: 15_000, maxRetries: 1 }
        );
        if (!res.ok) {
          return { ok: false, status: res.status };
        }
        const json = (await res.json().catch(() => ({}))) as {
          items?: RemoteYouTubeVideoItem[];
        };
        return { ok: true, status: res.status, items: json.items ?? [] };
      },
      onSoftDeleteFromYouTube: async (localVideo) => {
        await markVideoMetricsExcluded(localVideo.id);
        await videosRepo.softDelete(localVideo.id, 'youtube');
      },
      onUpdateFromYouTube: async (localVideo, updates) => {
        await videosRepo.update(localVideo.id, updates);
      },
    });

    cachedSyncStatus = {
      checked: outcome.checked,
      deleted: outcome.deleted,
      updated: outcome.updated,
      lastSyncAt: Date.now(),
      syncMode: getSyncMode(),
      instantSyncActive: instantSyncRegistered,
      instantSyncReason: instantSyncReasonCached,
      quotaPaused: quotaExceeded,
      quotaWarning: quotaExceeded
        ? `Daily quota (${usedToday} units) above ${YOUTUBE_DAILY_QUOTA_SYNC_CAP} — polling paused.`
        : null,
      skipped: outcome.batchErrors > 0 ? 'partial_http_error' : null,
    };

    await persistSyncStatus(cachedSyncStatus);
    return cachedSyncStatus;
  },

  async subscribeWebSub(
    youtubeChannelId: string,
    reqOrBaseUrl?: Request | string
  ): Promise<{ subscribed: boolean; reason?: string }> {
    const baseUrl =
      typeof reqOrBaseUrl === 'string'
        ? reqOrBaseUrl.replace(/\/$/, '')
        : resolveWebSubCallbackBaseUrl(reqOrBaseUrl);

    if (!isPublicHttpsUrl(baseUrl)) {
      instantSyncRegistered = false;
      instantSyncReasonCached = 'Instant sync: off (polling every 2 min)';
      logger.info('Skipping WebSub subscription: callback host is not public HTTPS', {
        module: 'youtube-sync',
        action: 'websub_subscribe',
        result: 'skipped_non_public_https',
        baseUrl: baseUrl || '(none)',
      });
      await persistSyncStatus({ ...cachedSyncStatus, syncMode: getSyncMode(), instantSyncActive: false, instantSyncReason: instantSyncReasonCached });
      return {
        subscribed: false,
        reason: instantSyncReasonCached,
      };
    }

    try {
      const secret = await getOrInitWebSubSecret();
      const callbackUrl = `${baseUrl}/api/youtube/websub/callback`;
      const topicUrl = `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${encodeURIComponent(
        youtubeChannelId
      )}`;

      const params = new URLSearchParams({
        'hub.callback': callbackUrl,
        'hub.mode': 'subscribe',
        'hub.topic': topicUrl,
        'hub.secret': secret,
        'hub.verify': 'async',
        'hub.lease_seconds': String(WEBSUB_LEASE_SECONDS),
      });

      const res = await fetchWithRetry(
        'https://pubsubhubbub.appspot.com/subscribe',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        },
        { module: 'youtube-sync', provider: 'google-pubsubhubbub', timeoutMs: 15_000, maxRetries: 1 }
      );

      if (res.status === 202 || res.status === 200) {
        instantSyncRegistered = true;
        instantSyncReasonCached = null;
        cachedWebSubExpiresAt = Date.now() + WEBSUB_LEASE_SECONDS * 1000;
        cachedWebSubChannelId = youtubeChannelId;
        cachedWebSubCallbackUrl = baseUrl ?? null;

        logger.info('Subscribed to YouTube WebSub feed', {
          module: 'youtube-sync',
          action: 'websub_subscribe',
          result: 'subscribed',
          callbackUrl,
        });
        await persistSyncStatus({ ...cachedSyncStatus, syncMode: getSyncMode(), instantSyncActive: true, instantSyncReason: null });
        return { subscribed: true };
      }

      instantSyncRegistered = false;
      instantSyncReasonCached = 'Instant sync: off (polling every 2 min)';
      logger.warn('WebSub subscription rejected by hub', {
        module: 'youtube-sync',
        action: 'websub_subscribe',
        result: `http_${res.status}_failed`,
      });
      return { subscribed: false, reason: instantSyncReasonCached };
    } catch (err) {
      instantSyncRegistered = false;
      instantSyncReasonCached = 'Instant sync: off (polling every 2 min)';
      logger.warn('Failed subscribing to WebSub hub', {
        module: 'youtube-sync',
        action: 'websub_subscribe',
        result: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
      return {
        subscribed: false,
        reason: instantSyncReasonCached,
      };
    }
  },

  async renewWebSubIfNeeded(): Promise<void> {
    if (!isFirebaseAdminReady()) return;
    try {
      const db = getFirestoreDb();
      const statusDoc = await db
        .collection(FIRESTORE_COLLECTIONS.YOUTUBE_SYNC_STATE)
        .doc('status')
        .get();
      const data = statusDoc.data() ?? {};
      const expiresAt =
        typeof data.webSubExpiresAt === 'number' ? data.webSubExpiresAt : cachedWebSubExpiresAt;
      const channelId =
        typeof data.webSubChannelId === 'string' ? data.webSubChannelId : cachedWebSubChannelId;
      const callbackUrl =
        typeof data.webSubCallbackUrl === 'string'
          ? data.webSubCallbackUrl
          : cachedWebSubCallbackUrl;

      if (!channelId || !callbackUrl || !expiresAt) return;
      if (Date.now() + WEBSUB_RENEW_THRESHOLD_MS >= expiresAt) {
        logger.info('Renewing expiring YouTube WebSub lease', {
          module: 'youtube-sync',
          action: 'websub_renew',
          result: 'starting',
        });
        await this.subscribeWebSub(channelId, callbackUrl);
      }
    } catch (err) {
      logger.warn('WebSub daily lease renewal check failed', {
        module: 'youtube-sync',
        action: 'websub_renew',
        result: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  async handleWebSubCallback(
    rawBody: string | Buffer,
    signatureHeader: string | undefined
  ): Promise<{ handled: boolean; deletedCount: number; error?: string }> {
    const secret = await getOrInitWebSubSecret();
    const valid = verifyWebSubSignature(rawBody, signatureHeader, secret);
    if (!valid) {
      logger.warn('WebSub signature verification failed', {
        module: 'youtube-sync',
        action: 'websub_callback',
        result: 'invalid_signature',
      });
      return { handled: false, deletedCount: 0, error: 'Invalid HMAC signature' };
    }

    const xmlText = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
    const { deletedYouTubeVideoIds, updatedYouTubeVideoIds } = parseYouTubeAtomFeed(xmlText);
    let deletedCount = 0;

    if (deletedYouTubeVideoIds.length > 0 && isFirebaseAdminReady()) {
      const activeVideos = await videosRepo.listActiveYouTubeVideos();
      const deletedSet = new Set(deletedYouTubeVideoIds);
      for (const video of activeVideos) {
        if (video.youtubeVideoId && deletedSet.has(video.youtubeVideoId)) {
          await markVideoMetricsExcluded(video.id);
          await videosRepo.softDelete(video.id, 'youtube');
          deletedCount += 1;
          logger.info('Processed WebSub deleted-entry notification', {
            module: 'youtube-sync',
            videoId: video.id,
            action: 'websub_deleted_entry',
            result: 'soft_deleted',
          });
        }
      }
    }

    if (updatedYouTubeVideoIds.length > 0) {
      void this.syncYouTubeVideos({
        force: true,
        trigger: 'websub',
        videoIds: updatedYouTubeVideoIds,
      }).catch((err) => {
        logger.warn('WebSub triggered metadata sync failed', {
          module: 'youtube-sync',
          action: 'websub_metadata_sync',
          result: 'error',
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }

    return { handled: true, deletedCount };
  },
};
