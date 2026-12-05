import {
  FIRESTORE_COLLECTIONS,
  type ChannelStrategy,
  type Video,
  type VideoMetricSnapshot,
} from '../../../shared/src/index.js';
import { getFirestoreDb, isFirebaseAdminReady } from '../db/firebase.js';
import { channelsRepo, videosRepo } from '../db/repositories/index.js';
import { executeLlmPrompt } from '../planner/llmRunner.js';
import { youtubeAuthService, youtubeConfig } from '../uploader/index.js';
import { fetchWithRetry } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { scoreVideoPerformance, strategyService } from './strategyService.js';

const logger = createLogger('analytics-service');

export function determineMetricMilestoneLabel(publishedAtMs: number | null | undefined, nowMs = Date.now()): string {
  if (!publishedAtMs) return 'weekly';
  const ageHours = (nowMs - publishedAtMs) / 3600_000;
  if (ageHours <= 36) return '24h';
  if (ageHours <= 96) return '72h';
  if (ageHours <= 192) return '7d';
  return 'weekly';
}

export interface TopicPerformanceItem {
  videoId: string;
  channelId: string;
  title: string;
  topic: string;
  views: number;
  likes: number;
  comments: number;
  averageViewDuration: number;
  averageViewPercentage: number;
  ctr: number | null;
  score: number;
}

export function rankTopicPerformance(
  videos: Video[],
  metricsByVideoId: Map<string, VideoMetricSnapshot>
): {
  items: TopicPerformanceItem[];
  bestTopics: TopicPerformanceItem[];
  worstTopics: TopicPerformanceItem[];
} {
  const items: TopicPerformanceItem[] = [];
  for (const v of videos) {
    if (v.status === 'deleted' || v.deletedAt) continue;
    const m = metricsByVideoId.get(v.id);
    if ((m as (VideoMetricSnapshot & { excluded?: boolean }) | undefined)?.excluded) continue;
    if (!m && !v.youtubeVideoId) continue;
    items.push({
      videoId: v.id,
      channelId: v.channelId,
      title: v.title,
      topic: v.topic,
      views: m?.views ?? 0,
      likes: m?.likes ?? 0,
      comments: m?.comments ?? 0,
      averageViewDuration: m?.averageViewDuration ?? 0,
      averageViewPercentage: m?.averageViewPercentage ?? 0,
      ctr: m?.impressionClickThroughRate ?? null,
      score: scoreVideoPerformance(m),
    });
  }

  const sortedDesc = [...items].sort((a, b) => b.score - a.score);
  const bestTopics = sortedDesc.slice(0, 5);
  const worstTopics = [...items].sort((a, b) => a.score - b.score).slice(0, 5);

  return { items: sortedDesc, bestTopics, worstTopics };
}

async function fetchYouTubeVideoStats(
  accessToken: string,
  youtubeVideoId: string
): Promise<{ views: number; likes: number; comments: number; title?: string; description?: string; categoryId?: string } | null> {
  const res = await fetchWithRetry(
    `${youtubeConfig.apiBaseUrl}/videos?part=statistics,snippet&id=${encodeURIComponent(youtubeVideoId)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    { module: 'analytics', provider: 'youtube-data', timeoutMs: 20_000, maxRetries: 1 }
  );
  if (!res.ok) return null;
  const json = (await res.json()) as {
    items?: Array<{
      statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
      snippet?: { title?: string; description?: string; categoryId?: string };
    }>;
  };
  const item = json.items?.[0];
  if (!item) return null;
  return {
    views: Number.parseInt(item.statistics?.viewCount ?? '0', 10) || 0,
    likes: Number.parseInt(item.statistics?.likeCount ?? '0', 10) || 0,
    comments: Number.parseInt(item.statistics?.commentCount ?? '0', 10) || 0,
    title: item.snippet?.title,
    description: item.snippet?.description,
    categoryId: item.snippet?.categoryId,
  };
}

async function fetchYouTubeAnalyticsReport(
  accessToken: string,
  youtubeVideoId: string
): Promise<{
  averageViewDuration: number;
  averageViewPercentage: number;
  estimatedMinutesWatched: number;
  subscribersGained: number;
  impressions: number | null;
  impressionClickThroughRate: number | null;
}> {
  const endDate = new Date().toISOString().slice(0, 10);
  const startDate = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);

  const baseUrl = `${youtubeConfig.analyticsBaseUrl}/reports?ids=channel==MINE&startDate=${startDate}&endDate=${endDate}&filters=video==${encodeURIComponent(youtubeVideoId)}`;

  let averageViewDuration = 0;
  let averageViewPercentage = 0;
  let estimatedMinutesWatched = 0;
  let subscribersGained = 0;
  let impressions: number | null = null;
  let impressionClickThroughRate: number | null = null;

  try {
    const res = await fetchWithRetry(
      `${baseUrl}&metrics=estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      { module: 'analytics', provider: 'youtube-analytics', timeoutMs: 20_000, maxRetries: 1 }
    );
    if (res.ok) {
      const json = (await res.json()) as { rows?: Array<Array<number>> };
      const row = json.rows?.[0];
      if (row) {
        estimatedMinutesWatched = Number(row[0] ?? 0);
        averageViewDuration = Number(row[1] ?? 0);
        averageViewPercentage = Number(row[2] ?? 0);
        subscribersGained = Number(row[3] ?? 0);
      }
    }
  } catch {
    // Non-fatal
  }

  try {
    const impRes = await fetchWithRetry(
      `${baseUrl}&metrics=videoThumbnailImpressions,videoThumbnailImpressionsClickRate`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      { module: 'analytics', provider: 'youtube-analytics-ctr', timeoutMs: 15_000, maxRetries: 0 }
    );
    if (impRes.ok) {
      const impJson = (await impRes.json()) as { rows?: Array<Array<number>> };
      const row = impJson.rows?.[0];
      if (row) {
        impressions = Number(row[0] ?? 0);
        impressionClickThroughRate = Number(row[1] ?? 0);
      }
    }
  } catch {
    // Impressions/CTR may not be available on small/new videos
  }

  return {
    averageViewDuration,
    averageViewPercentage,
    estimatedMinutesWatched,
    subscribersGained,
    impressions,
    impressionClickThroughRate,
  };
}

async function fetchTopComments(accessToken: string, youtubeVideoId: string): Promise<string[]> {
  try {
    const res = await fetchWithRetry(
      `${youtubeConfig.apiBaseUrl}/commentThreads?part=snippet&videoId=${encodeURIComponent(youtubeVideoId)}&maxResults=5&order=relevance`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      { module: 'analytics', provider: 'youtube-comments', timeoutMs: 15_000, maxRetries: 0 }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      items?: Array<{
        snippet?: { topLevelComment?: { snippet?: { textDisplay?: string } } };
      }>;
    };
    return (json.items ?? [])
      .map((i) => i.snippet?.topLevelComment?.snippet?.textDisplay?.trim() ?? '')
      .filter(Boolean)
      .slice(0, 5);
  } catch {
    return [];
  }
}

async function maybeRunTitleAbTest(params: {
  accessToken: string;
  video: Video;
  snapshot: VideoMetricSnapshot;
  snippet?: { title?: string; description?: string; categoryId?: string };
}): Promise<void> {
  const { video, snapshot } = params;
  if (!video.youtubeVideoId || video.titleTest?.tested) return;
  const ageHours = video.publishedAt ? (Date.now() - video.publishedAt) / 3600_000 : 0;
  if (ageHours < 48) return;
  if (snapshot.impressions === null || snapshot.impressions < 200) return;
  if (snapshot.impressionClickThroughRate === null || snapshot.impressionClickThroughRate >= 0.03) {
    return;
  }

  const { content } = await executeLlmPrompt(
    'You write high-CTR YouTube titles. Return ONLY the single improved title text, under 80 characters, with no quotes.',
    `Original title with low CTR (${(snapshot.impressionClickThroughRate * 100).toFixed(2)}%): "${video.title}"\nTopic: "${video.topic}"\nWrite a significantly stronger alternative title:`
  );
  const altTitle = content.trim().replace(/^["']|["']$/g, '').slice(0, 95);
  if (!altTitle || altTitle.toLowerCase() === video.title.toLowerCase()) return;

  const updateRes = await fetchWithRetry(
    `${youtubeConfig.apiBaseUrl}/videos?part=snippet`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: video.youtubeVideoId,
        snippet: {
          title: altTitle,
          description: params.snippet?.description || video.description || video.topic,
          categoryId: params.snippet?.categoryId || youtubeConfig.defaultCategoryId,
        },
      }),
    },
    { module: 'analytics', provider: 'youtube-title-test', timeoutMs: 20_000, maxRetries: 1 }
  );

  if (updateRes.ok) {
    await videosRepo.update(video.id, {
      title: altTitle,
      titleTest: {
        tested: true,
        originalTitle: video.title,
        alternativeTitle: altTitle,
        testedAt: Date.now(),
        ctrBefore: snapshot.impressionClickThroughRate,
        ctrAfter: null,
        viewsBefore: snapshot.views,
        viewsAfter: null,
      },
    });
    logger.info('Executed 48h low-CTR title test', {
      videoId: video.id,
      youtubeVideoId: video.youtubeVideoId,
    });
  }
}

export const analyticsService = {
  async syncAnalytics(): Promise<{ syncedCount: number; errors: number }> {
    if (!isFirebaseAdminReady()) {
      return { syncedCount: 0, errors: 0 };
    }

    const ytStatus = await youtubeAuthService.getConnectionStatus();
    if (!ytStatus.connected) {
      logger.info('Skipping analytics sync: YouTube is not connected');
      return { syncedCount: 0, errors: 0 };
    }

    const { accessToken } = await youtubeAuthService.getValidAccessToken();
    const [videos, channels] = await Promise.all([
      videosRepo.list({ limitCount: 100 }),
      channelsRepo.list(),
    ]);
    const channelMap = new Map(channels.map((c) => [c.id, c]));
    const db = getFirestoreDb();

    let syncedCount = 0;
    let errors = 0;
    const nowMs = Date.now();

    for (const video of videos) {
      if (!video.youtubeVideoId || video.status === 'deleted' || video.deletedAt) continue;
      try {
        const stats = await fetchYouTubeVideoStats(accessToken, video.youtubeVideoId);
        if (!stats) continue;

        const report = await fetchYouTubeAnalyticsReport(accessToken, video.youtubeVideoId);
        const topComments =
          stats.comments > 0
            ? await fetchTopComments(accessToken, video.youtubeVideoId)
            : [];

        const snapshot: VideoMetricSnapshot = {
          videoId: video.id,
          channelId: video.channelId,
          youtubeVideoId: video.youtubeVideoId,
          capturedAt: nowMs,
          milestoneLabel: determineMetricMilestoneLabel(video.publishedAt ?? video.publishAt, nowMs),
          views: stats.views,
          likes: stats.likes,
          comments: stats.comments,
          averageViewDuration: report.averageViewDuration,
          averageViewPercentage: report.averageViewPercentage,
          impressions: report.impressions,
          impressionClickThroughRate: report.impressionClickThroughRate,
          estimatedMinutesWatched: report.estimatedMinutesWatched,
          subscribersGained: report.subscribersGained,
          topComments,
        };

        await db
          .collection(FIRESTORE_COLLECTIONS.VIDEO_METRICS)
          .doc(video.id)
          .collection('snapshots')
          .add(snapshot);
        await db.collection(FIRESTORE_COLLECTIONS.VIDEO_METRICS).doc(video.id).set(snapshot);

        // Record post-title-test stats if a title test already ran
        if (video.titleTest?.tested && video.titleTest.ctrAfter === null) {
          await videosRepo.update(video.id, {
            titleTest: {
              ...video.titleTest,
              ctrAfter: report.impressionClickThroughRate,
              viewsAfter: stats.views,
            },
          });
        }

        const ch = channelMap.get(video.channelId);
        if (ch?.titleTesting) {
          await maybeRunTitleAbTest({
            accessToken,
            video,
            snapshot,
            snippet: stats,
          }).catch(() => undefined);
        }

        syncedCount += 1;
      } catch (err) {
        errors += 1;
        logger.warn('Failed syncing metrics for video', {
          videoId: video.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    logger.info('Completed YouTube analytics sync', { syncedCount, errors });
    return { syncedCount, errors };
  },

  async getInsights(channelId?: string): Promise<{
    metrics: VideoMetricSnapshot[];
    performance: ReturnType<typeof rankTopicPerformance>;
    strategies: ChannelStrategy[];
  }> {
    if (!isFirebaseAdminReady()) {
      return {
        metrics: [],
        performance: { items: [], bestTopics: [], worstTopics: [] },
        strategies: [],
      };
    }

    const db = getFirestoreDb();
    const [allVideos, metricsSnap, strategiesSnap] = await Promise.all([
      videosRepo.list({ channelId, includeDeleted: true, limitCount: 250 }),
      db.collection(FIRESTORE_COLLECTIONS.VIDEO_METRICS).limit(250).get(),
      db.collection(FIRESTORE_COLLECTIONS.STRATEGIES).limit(50).get(),
    ]);

    const deletedVideoIds = new Set(
      allVideos.filter((v) => v.status === 'deleted' || Boolean(v.deletedAt)).map((v) => v.id)
    );
    const activeVideos = allVideos.filter(
      (v) => v.status !== 'deleted' && !v.deletedAt
    );

    const metricsMap = new Map<string, VideoMetricSnapshot>();
    const metrics: VideoMetricSnapshot[] = [];
    for (const d of metricsSnap.docs) {
      const m = d.data() as VideoMetricSnapshot & { excluded?: boolean };
      if (channelId && m.channelId !== channelId) continue;
      const vid = m.videoId || d.id;
      if (m.excluded || deletedVideoIds.has(vid)) continue;
      metrics.push({ ...m, id: d.id });
      metricsMap.set(vid, m);
    }

    const strategies: ChannelStrategy[] = [];
    for (const d of strategiesSnap.docs) {
      const s = d.data() as ChannelStrategy;
      if (channelId && s.channelId !== channelId) continue;
      strategies.push(s);
    }

    return {
      metrics,
      performance: rankTopicPerformance(activeVideos, metricsMap),
      strategies,
    };
  },

  async buildPlannerPerformanceContext(channelId: string): Promise<string | null> {
    if (!isFirebaseAdminReady()) return null;
    try {
      const [strategy, insights] = await Promise.all([
        strategyService.getLatestStrategy(channelId),
        this.getInsights(channelId),
      ]);

      const lines: string[] = [];
      if (strategy) {
        if (strategy.recommendedHookStyle) {
          lines.push(`- Recommended Hook Style: ${strategy.recommendedHookStyle}`);
        }
        if (strategy.titleAdvice) {
          lines.push(`- Title Advice: ${strategy.titleAdvice}`);
        }
        if (strategy.winningPatterns.length > 0) {
          lines.push(`- Winning Patterns: ${strategy.winningPatterns.slice(0, 3).join('; ')}`);
        }
        if (strategy.losingPatterns.length > 0) {
          lines.push(`- Avoid Losing Patterns: ${strategy.losingPatterns.slice(0, 3).join('; ')}`);
        }
        if (strategy.recommendedTopics.length > 0) {
          lines.push(`- Recommended Topics: ${strategy.recommendedTopics.slice(0, 4).join('; ')}`);
        }
      }
      if (insights.performance.bestTopics.length > 0) {
        lines.push(
          `- Top Performing Past Videos: ${insights.performance.bestTopics
            .slice(0, 3)
            .map((t) => `"${t.title}" (${t.views} views, ${t.averageViewPercentage.toFixed(0)}% avg)`)
            .join('; ')}`
        );
      }

      return lines.length > 0 ? lines.join('\n') : null;
    } catch {
      return null;
    }
  },
};
