import cron, { type ScheduledTask } from 'node-cron';
import {
  DEFAULT_CHANNEL_DESTINATIONS,
  FIRESTORE_COLLECTIONS,
  type Channel,
  type ScheduleSlot,
  type SchedulerStatus,
} from '../../../shared/src/index.js';
import { getFirestoreDb, isFirebaseAdminReady } from '../db/firebase.js';
import { channelsRepo, schedulesRepo, videosRepo } from '../db/repositories/index.js';
import { plannerService } from '../planner/index.js';
import { getPublisher } from '../publishers/index.js';
import { generateVideo, renderQueue } from '../render/index.js';
import {
  canAffordYouTubeQuota,
  getQuotaUsedToday,
  youtubeUploadService,
} from '../uploader/index.js';
import { NotFoundError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { cleanupExpiredWorkspaces } from '../utils/workspace.js';
import { schedulerConfig } from './config.js';
import { computeUpcomingSlots } from './slotCalculator.js';
import { youtubeSyncService } from '../uploader/index.js';

const logger = createLogger('scheduler');
const GLOBAL_STATE_DOC = 'global';

let cronTask: ScheduledTask | null = null;
let dailyAnalyticsTask: ScheduledTask | null = null;
let weeklyStrategyTask: ScheduledTask | null = null;
let youtubeSyncTask: ScheduledTask | null = null;
let isTicking = false;
let cachedRunning = true;
let cachedLastTickAt: number | null = null;
let cachedNextSlotAt: number | null = null;

let analyticsHook: (() => Promise<void>) | null = null;
let weeklyStrategyHook: (() => Promise<void>) | null = null;

export function registerAnalyticsSchedulerHooks(hooks: {
  runDailyAnalytics?: () => Promise<void>;
  runWeeklyStrategy?: () => Promise<void>;
}): void {
  if (hooks.runDailyAnalytics) analyticsHook = hooks.runDailyAnalytics;
  if (hooks.runWeeklyStrategy) weeklyStrategyHook = hooks.runWeeklyStrategy;
}

async function readSchedulerGlobalState(): Promise<{ running: boolean; lastTickAt: number | null }> {
  if (!isFirebaseAdminReady()) {
    return { running: cachedRunning, lastTickAt: cachedLastTickAt };
  }
  try {
    const db = getFirestoreDb();
    const doc = await db.collection(FIRESTORE_COLLECTIONS.SCHEDULER_STATE).doc(GLOBAL_STATE_DOC).get();
    if (!doc.exists) {
      return { running: cachedRunning, lastTickAt: cachedLastTickAt };
    }
    const data = doc.data() ?? {};
    if (typeof data.running === 'boolean') cachedRunning = data.running;
    if (typeof data.lastTickAt === 'number') cachedLastTickAt = data.lastTickAt;
  } catch {
    // Keep cached values
  }
  return { running: cachedRunning, lastTickAt: cachedLastTickAt };
}

async function writeSchedulerGlobalState(updates: {
  running?: boolean;
  lastTickAt?: number | null;
  nextSlotAt?: number | null;
}): Promise<void> {
  if (updates.running !== undefined) cachedRunning = updates.running;
  if (updates.lastTickAt !== undefined) cachedLastTickAt = updates.lastTickAt;
  if (updates.nextSlotAt !== undefined) cachedNextSlotAt = updates.nextSlotAt;

  if (!isFirebaseAdminReady()) return;
  try {
    const db = getFirestoreDb();
    await db
      .collection(FIRESTORE_COLLECTIONS.SCHEDULER_STATE)
      .doc(GLOBAL_STATE_DOC)
      .set(
        {
          running: cachedRunning,
          lastTickAt: cachedLastTickAt,
          nextSlotAt: cachedNextSlotAt,
          updatedAt: Date.now(),
        },
        { merge: true }
      );
  } catch (err) {
    logger.warn('Failed persisting scheduler global state', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function getSkippedSlotKeys(): Promise<Set<string>> {
  if (!isFirebaseAdminReady()) return new Set();
  const db = getFirestoreDb();
  const snap = await db.collection(FIRESTORE_COLLECTIONS.SKIPPED_SLOTS).limit(500).get();
  return new Set(snap.docs.map((d) => d.id));
}

async function pickTopicAndCreateSlotVideo(params: {
  channelId: string;
  scheduleId: string;
  slotKey: string;
  slotTimestamp: number;
  targetLengthSeconds: number;
}) {
  // Double-check idempotency by slotKey before creating
  const existing = await videosRepo.findBySlotKey(params.slotKey);
  if (existing) return existing;

  let chosenTopic = 'Practical discipline and daily mastery';
  let chosenTitle = 'Why Small Daily Habits Compound';

  try {
    const suggested = await plannerService.suggestTopics(params.channelId, 3);
    if (suggested.suggestions.length > 0) {
      chosenTopic = suggested.suggestions[0].topic;
      chosenTitle = suggested.suggestions[0].title;
    }
  } catch (err) {
    logger.warn('Topic suggestion fallback used for scheduled slot', {
      slotKey: params.slotKey,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return videosRepo.create({
    channelId: params.channelId,
    status: 'planned',
    topic: chosenTopic,
    title: chosenTitle,
    targetLengthSeconds: params.targetLengthSeconds,
    scheduledFor: params.slotTimestamp,
    publishAt: params.slotTimestamp,
    scheduleId: params.scheduleId,
    slotKey: params.slotKey,
    error: null,
    retryCount: 0,
    nextRetryAt: null,
  });
}

export const schedulerService = {
  start(): void {
    if (cronTask) return;
    cronTask = cron.schedule('* * * * *', () => {
      void this.runTick().catch((err) => {
        logger.error('Scheduler cron tick failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    });

    // Daily analytics sync & WebSub lease renewal at 03:15 UTC
    dailyAnalyticsTask = cron.schedule('15 3 * * *', () => {
      void youtubeSyncService.renewWebSubIfNeeded().catch((err) => {
        logger.warn('Daily WebSub lease check failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
      if (analyticsHook) {
        void analyticsHook().catch((err) => {
          logger.error('Daily analytics sync cron failed', {
            error: err instanceof Error ? err.message : String(err),
          });
        });
      }
    });

    // Weekly strategy generation Sundays at 04:00 UTC
    weeklyStrategyTask = cron.schedule('0 4 * * 0', () => {
      if (weeklyStrategyHook) {
        void weeklyStrategyHook().catch((err) => {
          logger.error('Weekly strategy cron failed', {
            error: err instanceof Error ? err.message : String(err),
          });
        });
      }
    });

    // YouTube two-way sync polling every 2 minutes
    const pollMinutes = Math.max(1, schedulerConfig.youtubeSyncPollMinutes);
    youtubeSyncTask = cron.schedule(`*/${pollMinutes} * * * *`, () => {
      void youtubeSyncService.syncYouTubeVideos({ trigger: 'polling' }).catch((err) => {
        logger.warn('2-minute YouTube sync polling failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    });

    logger.info(
      `Started scheduler crons (1m pipeline tick, ${pollMinutes}m YouTube sync, daily analytics, weekly strategy)`
    );
  },

  stop(): void {
    cronTask?.stop();
    cronTask = null;
    dailyAnalyticsTask?.stop();
    dailyAnalyticsTask = null;
    weeklyStrategyTask?.stop();
    weeklyStrategyTask = null;
    youtubeSyncTask?.stop();
    youtubeSyncTask = null;
  },

  async setRunning(running: boolean): Promise<SchedulerStatus> {
    await writeSchedulerGlobalState({ running });
    logger.info(`Scheduler ${running ? 'resumed' : 'paused'}`);
    return this.getStatus();
  },

  async getStatus(): Promise<SchedulerStatus> {
    const state = await readSchedulerGlobalState();
    const queue = renderQueue.getStatus();
    return {
      running: state.running,
      lastTickAt: state.lastTickAt,
      nextSlotAt: cachedNextSlotAt,
      activeGenerationVideoId: queue.activeVideoId,
    };
  },

  async listUpcomingSlots(): Promise<ScheduleSlot[]> {
    if (!isFirebaseAdminReady()) return [];
    const [schedules, channels, videos, skipped] = await Promise.all([
      schedulesRepo.list(),
      channelsRepo.list(),
      videosRepo.list({ limitCount: 200 }),
      getSkippedSlotKeys(),
    ]);
    const channelsMap = new Map<string, Channel>(channels.map((c) => [c.id, c]));
    const slots = computeUpcomingSlots({
      schedules,
      channelsMap,
      videos,
      skippedSlotKeys: skipped,
      nowMs: Date.now(),
      lookbackHours: schedulerConfig.lookbackHours,
      lookaheadHours: schedulerConfig.lookaheadHours,
    });
    const nextFuture = slots.find((s) => !s.skipped && s.slotTimestamp >= Date.now());
    cachedNextSlotAt = nextFuture?.slotTimestamp ?? null;
    return slots;
  },

  async skipSlot(slotKey: string): Promise<void> {
    if (!isFirebaseAdminReady()) return;
    const db = getFirestoreDb();
    await db.collection(FIRESTORE_COLLECTIONS.SKIPPED_SLOTS).doc(slotKey).set({
      slotKey,
      skippedAt: Date.now(),
    });
    logger.info('Skipped schedule slot', { slotKey });
  },

  async generateSlotNow(slotKey: string): Promise<ScheduleSlot> {
    const slots = await this.listUpcomingSlots();
    const target = slots.find((s) => s.slotKey === slotKey);
    if (!target) {
      throw new NotFoundError(`Schedule slot "${slotKey}" not found.`);
    }

    const schedules = await schedulesRepo.list();
    const schedule = schedules.find((s) => s.id === target.scheduleId);
    if (!schedule) {
      throw new NotFoundError(`Schedule "${target.scheduleId}" not found.`);
    }

    let video = target.videoId ? await videosRepo.getById(target.videoId) : null;
    if (!video) {
      video = await pickTopicAndCreateSlotVideo({
        channelId: schedule.channelId,
        scheduleId: schedule.id,
        slotKey: target.slotKey,
        slotTimestamp: target.slotTimestamp,
        targetLengthSeconds: schedule.videoLengthSeconds,
      });
    }

    // Trigger generation asynchronously in background queue so HTTP responds immediately
    void generateVideo(video.id, { resumeFromFailed: video.status === 'failed' }).catch((err) => {
      logger.error('Manual slot generation failed', {
        videoId: video.id,
        slotKey,
        error: err instanceof Error ? err.message : String(err),
      });
    });

    return {
      ...target,
      videoId: video.id,
      videoTitle: video.title,
      videoStatus: 'generating',
    };
  },

  async runTick(nowMs = Date.now(), options: { forceEvenIfPaused?: boolean } = {}): Promise<{
    ran: boolean;
    slotsChecked: number;
    actionsTriggered: number;
  }> {
    if (isTicking) {
      return { ran: false, slotsChecked: 0, actionsTriggered: 0 };
    }
    if (!isFirebaseAdminReady()) {
      return { ran: false, slotsChecked: 0, actionsTriggered: 0 };
    }

    const state = await readSchedulerGlobalState();
    if (!state.running && !options.forceEvenIfPaused) {
      return { ran: false, slotsChecked: 0, actionsTriggered: 0 };
    }

    isTicking = true;
    let actionsTriggered = 0;

    try {
      // 1. 48-hour temp workspace cleanup safety net
      await cleanupExpiredWorkspaces(schedulerConfig.workspaceCleanupMaxAgeHours);

      // 2. Sync due scheduled YouTube videos to 'published'
      const videos = await videosRepo.list({ limitCount: 200 });
      for (const v of videos) {
        if (v.status === 'scheduled' && v.publishAt && nowMs >= v.publishAt) {
          await youtubeUploadService.syncPublishStatusIfDue(v).catch((err) => {
            logger.warn('Failed syncing due publish status', {
              videoId: v.id,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        }
      }

      // 2b. Fresh YouTube two-way delete & status check (rate limited to 30s)
      await youtubeSyncService.syncYouTubeVideos({ trigger: 'scheduler_tick' }).catch((err) => {
        logger.warn('YouTube sync in scheduler tick encountered error', {
          error: err instanceof Error ? err.message : String(err),
        });
      });

      // 3. Evaluate upcoming active slots
      const [schedules, channels, skipped, quotaUsed] = await Promise.all([
        schedulesRepo.list(),
        channelsRepo.list(),
        getSkippedSlotKeys(),
        getQuotaUsedToday(nowMs),
      ]);
      const channelsMap = new Map<string, Channel>(channels.map((c) => [c.id, c]));
      const refreshedVideos = await videosRepo.list({ limitCount: 200 });
      const slots = computeUpcomingSlots({
        schedules,
        channelsMap,
        videos: refreshedVideos,
        skippedSlotKeys: skipped,
        nowMs,
        lookbackHours: schedulerConfig.lookbackHours,
        lookaheadHours: schedulerConfig.lookaheadHours,
      });

      const nextFuture = slots.find((s) => !s.skipped && s.slotTimestamp >= nowMs);
      cachedNextSlotAt = nextFuture?.slotTimestamp ?? null;

      const leadMs = schedulerConfig.leadMinutes * 60_000;
      const uploadLeadMs = schedulerConfig.uploadLeadMinutes * 60_000;

      for (const slot of slots) {
        if (slot.skipped) continue;
        const schedule = schedules.find((s) => s.id === slot.scheduleId);
        if (!schedule) continue;

        let video = slot.videoId
          ? refreshedVideos.find((v) => v.id === slot.videoId) ?? null
          : await videosRepo.findBySlotKey(slot.slotKey);

        // Step A: 90 min before slot -> create planned video & enqueue full generation
        if (!video && nowMs >= slot.slotTimestamp - leadMs) {
          logger.info('Triggering slot video creation & generation', {
            slotKey: slot.slotKey,
            channelId: slot.channelId,
          });
          video = await pickTopicAndCreateSlotVideo({
            channelId: slot.channelId,
            scheduleId: slot.scheduleId,
            slotKey: slot.slotKey,
            slotTimestamp: slot.slotTimestamp,
            targetLengthSeconds: schedule.videoLengthSeconds,
          });
          actionsTriggered += 1;
          void generateVideo(video.id).catch((err) => {
            logger.error('Scheduled generation failed', {
              videoId: video!.id,
              slotKey: slot.slotKey,
              error: err instanceof Error ? err.message : String(err),
            });
          });
          continue;
        }

        if (!video) continue;

        // Step B: Retry failed generations up to 3 times at 10-min intervals
        if (video.status === 'failed') {
          const retryCount = video.retryCount ?? 0;
          const nextRetryAt = video.nextRetryAt ?? 0;
          if (retryCount < schedulerConfig.maxRetries && nowMs >= nextRetryAt) {
            const nextCount = retryCount + 1;
            logger.info('Retrying failed scheduled video', {
              videoId: video.id,
              retryAttempt: nextCount,
            });
            await videosRepo.update(video.id, {
              retryCount: nextCount,
              nextRetryAt: nowMs + schedulerConfig.retryIntervalMinutes * 60_000,
            });
            actionsTriggered += 1;
            void generateVideo(video.id, { resumeFromFailed: true }).catch((err) => {
              logger.error('Retry generation failed', {
                videoId: video!.id,
                retryAttempt: nextCount,
                error: err instanceof Error ? err.message : String(err),
              });
            });
          }
          continue;
        }

        // Step C: 15 min before slot -> publish ready MP4 to all configured destinations
        if (
          video.status === 'ready' &&
          video.outputMp4Path &&
          nowMs >= slot.slotTimestamp - uploadLeadMs
        ) {
          const channel = channelsMap.get(video.channelId);
          const destinations =
            channel?.destinations && channel.destinations.length > 0
              ? channel.destinations
              : [...DEFAULT_CHANNEL_DESTINATIONS];
          const publishAt = Math.max(slot.slotTimestamp, nowMs + 5 * 60_000);

          for (const destId of destinations) {
            const existingDest = video.destinations?.[destId];
            const alreadyDone =
              (destId === 'youtube' && Boolean(video.youtubeVideoId)) ||
              (existingDest &&
                existingDest.status !== 'pending' &&
                existingDest.status !== 'failed');
            if (alreadyDone) continue;

            if (destId === 'youtube' && !canAffordYouTubeQuota(quotaUsed)) {
              logger.warn('Deferring scheduled YouTube publish: daily quota limit reached', {
                videoId: video.id,
                quotaUsed,
              });
              continue;
            }

            try {
              const publisher = await getPublisher(destId);
              const connected = await publisher.isConnected();
              if (!connected) {
                logger.warn(`Deferring scheduled publish: destination "${destId}" not connected`, {
                  videoId: video.id,
                  slotKey: slot.slotKey,
                  destinationId: destId,
                });
                continue;
              }

              actionsTriggered += 1;
              await publisher.publish(video.id, {
                slotKey: slot.slotKey,
                slotTimestamp: slot.slotTimestamp,
                publishAt,
              });
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              logger.error(`Scheduled publish failed for destination "${destId}"`, {
                videoId: video.id,
                slotKey: slot.slotKey,
                destinationId: destId,
                error: msg,
              });
            }
          }
        }
      }

      await writeSchedulerGlobalState({
        lastTickAt: nowMs,
        nextSlotAt: cachedNextSlotAt,
      });

      return { ran: true, slotsChecked: slots.length, actionsTriggered };
    } finally {
      isTicking = false;
    }
  },
};
