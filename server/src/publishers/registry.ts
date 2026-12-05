import {
  DEFAULT_CHANNEL_DESTINATIONS,
  type DestinationResult,
  type Video,
} from '../../../shared/src/index.js';
import { videosRepo } from '../db/repositories/index.js';
import { createLogger } from '../utils/logger.js';
import type { Publisher, PublishSlotContext } from './types.js';
import { youtubePublisher } from './youtubePublisher.js';

const logger = createLogger('publishers');

export async function getPublisher(destinationId: string): Promise<Publisher> {
  const normalized = destinationId.trim().toLowerCase();
  if (normalized === 'youtube') {
    return youtubePublisher;
  }
  if (normalized === 'instagram') {
    // Dynamically imported ONLY when 'instagram' is explicitly in channel.destinations
    const mod = await import('./instagramPublisher.js');
    return mod.instagramPublisher;
  }
  throw new Error(`Unsupported publish destination "${destinationId}".`);
}

export async function publishVideoToDestinations(params: {
  videoId: string;
  destinations?: string[];
  slot?: PublishSlotContext;
  resolvePublisher?: (destinationId: string) => Promise<Publisher>;
}): Promise<{
  video: Video | null;
  results: Record<string, DestinationResult>;
}> {
  const destinationIds =
    params.destinations && params.destinations.length > 0
      ? Array.from(new Set(params.destinations.map((d) => d.trim().toLowerCase()).filter(Boolean)))
      : [...DEFAULT_CHANNEL_DESTINATIONS];

  const resolver = params.resolvePublisher ?? getPublisher;
  const results: Record<string, DestinationResult> = {};
  let latestVideo: Video | null = null;

  for (const destId of destinationIds) {
    try {
      const publisher = await resolver(destId);
      const res = await publisher.publish(params.videoId, params.slot);
      latestVideo = res.video;
      results[destId] = res.destinationResult;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`Destination "${destId}" publish failed`, {
        videoId: params.videoId,
        destinationId: destId,
        error: msg,
      });
      const errResult: DestinationResult = {
        status: 'failed',
        error: msg,
        updatedAt: Date.now(),
      };
      results[destId] = errResult;

      // Record per-destination failure on video doc without throwing away sibling results
      const current = await videosRepo.getById(params.videoId).catch(() => null);
      if (current) {
        latestVideo = await videosRepo
          .update(params.videoId, {
            destinations: {
              ...(current.destinations ?? {}),
              [destId]: errResult,
            },
          })
          .catch(() => current);
      }
    }
  }

  return { video: latestVideo, results };
}
