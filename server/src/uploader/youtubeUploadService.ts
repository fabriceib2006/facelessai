import type { Video } from '../../../shared/src/index.js';
import { videosRepo } from '../db/repositories/index.js';
import { youtubePublisher } from '../publishers/youtubePublisher.js';
import { fetchWithRetry } from '../utils/http.js';
import { cleanupVideoWorkspace } from '../utils/workspace.js';
import { youtubeConfig } from './config.js';
import { youtubeAuthService } from './youtubeAuthService.js';

export interface UploadVideoOptions {
  publishAt?: number | null;
  tags?: string[];
  categoryId?: string;
  aiDisclosure?: boolean;
}

export const youtubeUploadService = {
  async uploadVideo(videoId: string, options: UploadVideoOptions = {}): Promise<Video> {
    const res = await youtubePublisher.publish(videoId, options);
    return res.video;
  },

  async syncPublishStatusIfDue(video: Video): Promise<Video> {
    if (video.status !== 'scheduled' || !video.publishAt || Date.now() < video.publishAt) {
      return video;
    }
    let privacyStatus = video.privacyStatus ?? 'private';
    if (video.youtubeVideoId) {
      try {
        const { accessToken } = await youtubeAuthService.getValidAccessToken();
        const res = await fetchWithRetry(
          `${youtubeConfig.apiBaseUrl}/videos?part=status&id=${encodeURIComponent(
            video.youtubeVideoId
          )}`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
          { module: 'youtube-upload', provider: 'youtube-status', timeoutMs: 15_000, maxRetries: 1 }
        );
        if (res.ok) {
          const json = (await res.json()) as {
            items?: Array<{ status?: { privacyStatus?: 'private' | 'public' | 'unlisted' } }>;
          };
          const livePrivacy = json.items?.[0]?.status?.privacyStatus;
          if (livePrivacy) {
            privacyStatus = livePrivacy;
            if (livePrivacy === 'public' || livePrivacy === 'unlisted') {
              await youtubeAuthService.recordAuditStatus('passed', null);
            }
          }
        }
      } catch {
        // Non-fatal; publishAt time has passed
      }
    }

    const existingYt = video.destinations?.youtube;
    const updatedDestinations = video.youtubeVideoId
      ? {
          ...(video.destinations ?? {}),
          youtube: {
            ...existingYt,
            remoteId: existingYt?.remoteId ?? video.youtubeVideoId,
            url: existingYt?.url ?? video.youtubeUrl,
            status:
              video.publishRestrictionWarning && privacyStatus === 'private'
                ? ('restricted' as const)
                : ('published' as const),
            updatedAt: Date.now(),
          },
        }
      : video.destinations;

    const updated = await videosRepo.update(video.id, {
      status: 'published',
      publishedAt: video.publishAt,
      privacyStatus,
      ...(updatedDestinations ? { destinations: updatedDestinations } : {}),
    });
    await cleanupVideoWorkspace(video.id);
    return updated;
  },
};
