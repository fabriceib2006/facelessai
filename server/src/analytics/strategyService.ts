import { z } from 'zod';
import {
  FIRESTORE_COLLECTIONS,
  type ChannelStrategy,
  type Video,
  type VideoMetricSnapshot,
} from '../../../shared/src/index.js';
import { getFirestoreDb, isFirebaseAdminReady } from '../db/firebase.js';
import { channelsRepo, schedulesRepo, videosRepo } from '../db/repositories/index.js';
import { type KeyPoolManager } from '../keypool/index.js';
import { executeLlmPrompt } from '../planner/llmRunner.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('strategy-service');

export const StrategyZodSchema = z.object({
  winningPatterns: z.array(z.string().min(2)).min(1),
  losingPatterns: z.array(z.string().min(2)).default([]),
  recommendedTopics: z.array(z.string().min(2)).min(1),
  recommendedLengthSeconds: z.number().int().min(10).max(3600),
  recommendedHookStyle: z.string().min(3),
  recommendedPostingHours: z
    .array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/))
    .default([]),
  titleAdvice: z.string().min(3),
  notes: z.string().default(''),
});

export function getIsoWeekId(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function extractJsonObject(raw: string): unknown {
  let cleaned = raw.trim();
  const block = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (block?.[1]) {
    cleaned = block[1].trim();
  } else {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first !== -1 && last > first) {
      cleaned = cleaned.slice(first, last + 1).trim();
    }
  }
  return JSON.parse(cleaned);
}

export function scoreVideoPerformance(metric?: VideoMetricSnapshot | null): number {
  if (!metric) return 0;
  const retentionFactor =
    metric.averageViewPercentage > 0 ? metric.averageViewPercentage / 100 : 0.4;
  return Math.round(metric.views * retentionFactor + metric.likes * 3 + metric.comments * 5);
}

export async function generateStrategyFromSummary(params: {
  channelName: string;
  niche: string;
  videoSummaries: Array<{
    title: string;
    topic: string;
    targetLengthSeconds: number;
    views: number;
    averageViewPercentage: number;
    ctr: number | null;
  }>;
  pool?: KeyPoolManager;
}): Promise<z.infer<typeof StrategyZodSchema>> {
  const systemPrompt = `You are a senior YouTube channel growth analyst.
Analyze the channel's recent video performance and output ONLY a valid JSON object matching this exact schema:
{
  "winningPatterns": string[],
  "losingPatterns": string[],
  "recommendedTopics": string[],
  "recommendedLengthSeconds": integer,
  "recommendedHookStyle": string,
  "recommendedPostingHours": string[], // 24h HH:mm format e.g. ["09:00", "18:00"]
  "titleAdvice": string,
  "notes": string
}`;

  const summaryText =
    params.videoSummaries.length > 0
      ? params.videoSummaries
          .map(
            (v, idx) =>
              `${idx + 1}. "${v.title}" (topic: ${v.topic}, length: ${v.targetLengthSeconds}s) -> ${v.views} views, ${v.averageViewPercentage.toFixed(1)}% avg view, CTR: ${v.ctr !== null ? `${v.ctr.toFixed(2)}%` : 'n/a'}`
          )
          .join('\n')
      : 'No published analytics metrics yet. Provide strong baseline growth recommendations for this niche.';

  let prompt = `Analyze channel "${params.channelName}" (niche: "${params.niche}"):\n\nRECENT VIDEOS:\n${summaryText}\n\nReturn ONLY raw JSON.`;

  let lastErr = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { content } = await executeLlmPrompt(systemPrompt, prompt, params.pool);
    try {
      const parsed = extractJsonObject(content);
      const checked = StrategyZodSchema.safeParse(parsed);
      if (checked.success) return checked.data;
      lastErr = checked.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      prompt = `Fix JSON validation errors (${lastErr}) in your previous response:\n${content}\nReturn ONLY raw JSON.`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      prompt = `Your previous response was invalid JSON (${lastErr}). Return ONLY valid raw JSON matching the schema.`;
    }
  }

  throw new ValidationError(`Failed generating valid channel strategy JSON: ${lastErr}`);
}

export const strategyService = {
  async getLatestStrategy(channelId: string): Promise<ChannelStrategy | null> {
    if (!isFirebaseAdminReady()) return null;
    const db = getFirestoreDb();
    const doc = await db.collection(FIRESTORE_COLLECTIONS.STRATEGIES).doc(channelId).get();
    if (!doc.exists) return null;
    return doc.data() as ChannelStrategy;
  },

  async generateWeeklyStrategy(channelId: string): Promise<ChannelStrategy> {
    const channel = await channelsRepo.getById(channelId);
    if (!channel) {
      throw new NotFoundError(`Channel "${channelId}" not found.`);
    }

    const rawVideos = await videosRepo.list({ channelId, limitCount: 60 });
    const videos = rawVideos.filter((v) => v.status !== 'deleted' && !v.deletedAt);
    const db = getFirestoreDb();
    const metricsMap = new Map<string, VideoMetricSnapshot>();

    if (isFirebaseAdminReady()) {
      for (const v of videos) {
        const mDoc = await db.collection(FIRESTORE_COLLECTIONS.VIDEO_METRICS).doc(v.id).get();
        if (mDoc.exists) {
          const m = mDoc.data() as VideoMetricSnapshot & { excluded?: boolean };
          if (!m.excluded) {
            metricsMap.set(v.id, m);
          }
        }
      }
    }

    const videoSummaries = videos
      .filter((v) => v.status === 'published' || metricsMap.has(v.id))
      .slice(0, 20)
      .map((v: Video) => {
        const m = metricsMap.get(v.id);
        return {
          title: v.title,
          topic: v.topic,
          targetLengthSeconds: v.actualTotalSeconds ?? v.targetLengthSeconds,
          views: m?.views ?? 0,
          averageViewPercentage: m?.averageViewPercentage ?? 0,
          ctr: m?.impressionClickThroughRate ?? null,
        };
      });

    const generated = await generateStrategyFromSummary({
      channelName: channel.name,
      niche: channel.niche,
      videoSummaries,
    });

    const now = Date.now();
    const weekId = getIsoWeekId(now);
    const appliedChanges: string[] = [];

    let strategy: ChannelStrategy = {
      channelId,
      weekId,
      generatedAt: now,
      appliedAt: null,
      winningPatterns: generated.winningPatterns,
      losingPatterns: generated.losingPatterns,
      recommendedTopics: generated.recommendedTopics,
      recommendedLengthSeconds: generated.recommendedLengthSeconds,
      recommendedHookStyle: generated.recommendedHookStyle,
      recommendedPostingHours: generated.recommendedPostingHours,
      titleAdvice: generated.titleAdvice,
      notes: generated.notes,
      appliedChanges,
    };

    if (channel.autoApplyStrategy && generated.recommendedPostingHours.length > 0) {
      const changes = await this.applyPostingHoursToChannelSchedules(
        channelId,
        generated.recommendedPostingHours
      );
      if (changes.length > 0) {
        strategy = {
          ...strategy,
          appliedAt: now,
          appliedChanges: changes,
        };
      }
    }

    if (isFirebaseAdminReady()) {
      await db
        .collection(FIRESTORE_COLLECTIONS.STRATEGIES)
        .doc(channelId)
        .collection('weeks')
        .doc(weekId)
        .set(strategy);
      await db.collection(FIRESTORE_COLLECTIONS.STRATEGIES).doc(channelId).set(strategy);
    }

    logger.info('Generated weekly channel strategy', {
      channelId,
      weekId,
      autoApplied: appliedChanges.length > 0,
    });

    return strategy;
  },

  async applyPostingHoursToChannelSchedules(
    channelId: string,
    postingHours: string[]
  ): Promise<string[]> {
    const validHours = postingHours.filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t));
    if (validHours.length === 0) return [];

    const schedules = await schedulesRepo.list(channelId);
    const changes: string[] = [];

    for (const sched of schedules) {
      const nextHours = validHours.slice(0, Math.max(1, sched.videosPerDay));
      await schedulesRepo.update(sched.id, { uploadTimes: nextHours });
      changes.push(
        `Updated schedule "${sched.id}" upload times from [${sched.uploadTimes.join(', ')}] to [${nextHours.join(', ')}]`
      );
    }

    return changes;
  },

  async applyStrategy(channelId: string, weekId: string): Promise<ChannelStrategy> {
    if (!isFirebaseAdminReady()) {
      throw new NotFoundError('Firestore is not initialized.');
    }
    const db = getFirestoreDb();
    const weekRef = db
      .collection(FIRESTORE_COLLECTIONS.STRATEGIES)
      .doc(channelId)
      .collection('weeks')
      .doc(weekId);
    const snap = await weekRef.get();
    const existing = snap.exists
      ? (snap.data() as ChannelStrategy)
      : await this.getLatestStrategy(channelId);

    if (!existing) {
      throw new NotFoundError(`Strategy for channel "${channelId}" week "${weekId}" not found.`);
    }

    const changes = await this.applyPostingHoursToChannelSchedules(
      channelId,
      existing.recommendedPostingHours
    );
    const updated: ChannelStrategy = {
      ...existing,
      appliedAt: Date.now(),
      appliedChanges: [
        ...(existing.appliedChanges ?? []),
        ...(changes.length > 0 ? changes : ['Marked strategy reviewed (no active schedule changed).']),
      ],
    };

    await weekRef.set(updated);
    await db.collection(FIRESTORE_COLLECTIONS.STRATEGIES).doc(channelId).set(updated);
    return updated;
  },

  async runAllChannelsWeeklyStrategy(): Promise<void> {
    if (!isFirebaseAdminReady()) return;
    const channels = await channelsRepo.list();
    for (const ch of channels) {
      await this.generateWeeklyStrategy(ch.id).catch((err) => {
        logger.error('Failed weekly strategy generation for channel', {
          channelId: ch.id,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }
  },
};
