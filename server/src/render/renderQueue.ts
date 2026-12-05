import { createLogger } from '../utils/logger.js';

const logger = createLogger('render-queue');

class SerialRenderQueue {
  private queueTail: Promise<void> = Promise.resolve();
  private activeVideoId: string | null = null;
  private pendingIds: string[] = [];

  getStatus(): { activeVideoId: string | null; pendingCount: number } {
    return {
      activeVideoId: this.activeVideoId,
      pendingCount: this.pendingIds.length,
    };
  }

  cancel(videoId: string): boolean {
    const initialLen = this.pendingIds.length;
    this.pendingIds = this.pendingIds.filter((id) => id !== videoId);
    if (this.pendingIds.length < initialLen) {
      logger.info('Cancelled pending render job', { videoId });
      return true;
    }
    return false;
  }

  enqueue<T>(videoId: string, task: () => Promise<T>): Promise<T> {
    this.pendingIds.push(videoId);
    logger.info('Enqueued render/pipeline job', {
      videoId,
      pendingCount: this.pendingIds.length,
      activeVideoId: this.activeVideoId,
    });

    const run = async (): Promise<T> => {
      this.activeVideoId = videoId;
      this.pendingIds = this.pendingIds.filter((id) => id !== videoId);
      try {
        return await task();
      } finally {
        this.activeVideoId = null;
      }
    };

    const resultPromise = this.queueTail.then(run, run);
    this.queueTail = resultPromise.then(
      () => undefined,
      () => undefined
    );
    return resultPromise;
  }
}

export const renderQueue = new SerialRenderQueue();
