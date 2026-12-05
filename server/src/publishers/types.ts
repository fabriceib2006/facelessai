import type { DestinationResult, Video } from '../../../shared/src/index.js';

export interface PublishSlotContext {
  slotKey?: string;
  slotTimestamp?: number;
  publishAt?: number | null;
  tags?: string[];
  categoryId?: string;
  aiDisclosure?: boolean;
}

export interface PublisherPublishResult {
  destinationId: string;
  video: Video;
  destinationResult: DestinationResult;
}

export interface PublisherMetrics {
  destinationId: string;
  remoteId: string;
  views: number;
  likes: number;
  comments: number;
  averageViewDuration?: number;
  averageViewPercentage?: number;
  impressions?: number | null;
  impressionClickThroughRate?: number | null;
  estimatedMinutesWatched?: number;
  subscribersGained?: number;
}

export interface Publisher {
  readonly id: string;
  isConnected(): Promise<boolean>;
  publish(videoId: string, slot?: PublishSlotContext): Promise<PublisherPublishResult>;
  getMetrics(videoId: string): Promise<PublisherMetrics | null>;
}
