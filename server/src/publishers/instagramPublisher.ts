import type { Publisher, PublisherMetrics, PublisherPublishResult, PublishSlotContext } from './types.js';

export class InstagramPublisher implements Publisher {
  readonly id = 'instagram';

  async isConnected(): Promise<boolean> {
    throw new Error('Not implemented');
  }

  async publish(_videoId: string, _slot?: PublishSlotContext): Promise<PublisherPublishResult> {
    throw new Error('Not implemented');
  }

  async getMetrics(_videoId: string): Promise<PublisherMetrics | null> {
    throw new Error('Not implemented');
  }
}

export const instagramPublisher = new InstagramPublisher();
