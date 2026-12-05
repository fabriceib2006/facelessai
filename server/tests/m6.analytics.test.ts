import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Video, VideoMetricSnapshot } from '../../shared/src/index.js';
import {
  determineMetricMilestoneLabel,
  rankTopicPerformance,
} from '../src/analytics/analyticsService.js';
import {
  generateStrategyFromSummary,
  getIsoWeekId,
  scoreVideoPerformance,
  StrategyZodSchema,
} from '../src/analytics/strategyService.js';
import { KeyPoolManager } from '../src/keypool/keyPoolManager.js';

describe('M6 Analytics & Strategy Feedback Loop', () => {
  it('assigns accurate snapshot milestone labels (24h, 72h, 7d, weekly)', () => {
    const base = Date.parse('2026-12-01T00:00:00.000Z');
    assert.equal(determineMetricMilestoneLabel(base, base + 24 * 3600_000), '24h');
    assert.equal(determineMetricMilestoneLabel(base, base + 72 * 3600_000), '72h');
    assert.equal(determineMetricMilestoneLabel(base, base + 7 * 24 * 3600_000), '7d');
    assert.equal(determineMetricMilestoneLabel(base, base + 14 * 24 * 3600_000), 'weekly');
    assert.equal(getIsoWeekId(Date.parse('2026-12-04T12:00:00.000Z')), '2026-W49');
  });

  it('aggregates metrics and ranks best vs worst performing topics', () => {
    const videos: Video[] = [
      {
        id: 'v1',
        channelId: 'c1',
        status: 'published',
        topic: 'Stoic Morning Discipline',
        title: 'Do This at 6AM',
        targetLengthSeconds: 60,
        scheduledFor: null,
        createdAt: 1000,
        error: null,
        youtubeVideoId: 'yt1',
      },
      {
        id: 'v2',
        channelId: 'c1',
        status: 'published',
        topic: 'Abstract History Trivia',
        title: 'Obscure Roman Coin',
        targetLengthSeconds: 60,
        scheduledFor: null,
        createdAt: 2000,
        error: null,
        youtubeVideoId: 'yt2',
      },
    ];

    const metrics = new Map<string, VideoMetricSnapshot>([
      [
        'v1',
        {
          videoId: 'v1',
          channelId: 'c1',
          youtubeVideoId: 'yt1',
          capturedAt: 3000,
          milestoneLabel: '72h',
          views: 5000,
          likes: 320,
          comments: 45,
          averageViewDuration: 48,
          averageViewPercentage: 80,
          impressions: 25000,
          impressionClickThroughRate: 0.068,
          estimatedMinutesWatched: 4000,
          subscribersGained: 85,
        },
      ],
      [
        'v2',
        {
          videoId: 'v2',
          channelId: 'c1',
          youtubeVideoId: 'yt2',
          capturedAt: 3000,
          milestoneLabel: '72h',
          views: 120,
          likes: 4,
          comments: 0,
          averageViewDuration: 15,
          averageViewPercentage: 25,
          impressions: 1200,
          impressionClickThroughRate: 0.015,
          estimatedMinutesWatched: 30,
          subscribersGained: 1,
        },
      ],
    ]);

    assert.ok(scoreVideoPerformance(metrics.get('v1')) > scoreVideoPerformance(metrics.get('v2')));
    const ranked = rankTopicPerformance(videos, metrics);
    assert.equal(ranked.bestTopics[0].videoId, 'v1');
    assert.equal(ranked.worstTopics[0].videoId, 'v2');
  });

  it('validates strategy JSON schema and rotates NVIDIA Scenes keys on 429 before succeeding', async () => {
    const pool = new KeyPoolManager({
      keysByProvider: {
        nvidia_scenes: ['scene-key-0', 'scene-key-1'],
        nvidia_images: [],
        deepgram: [],
        gemini: [],
      },
      defaultCooldownMs: 60_000,
    });

    const originalFetch = globalThis.fetch;
    let calls = 0;

    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ error: 'rate limit' }), { status: 429 });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  winningPatterns: ['Direct hook in first 3 seconds'],
                  losingPatterns: ['Slow abstract intros'],
                  recommendedTopics: ['Daily Stoic focus triggers'],
                  recommendedLengthSeconds: 55,
                  recommendedHookStyle: 'Contradictory bold claim',
                  recommendedPostingHours: ['09:00', '18:30'],
                  titleAdvice: 'Keep titles under 55 chars with an emotional verb',
                  notes: 'Retention peaked on morning routine videos.',
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const strategy = await generateStrategyFromSummary({
        channelName: 'Daily Stoic',
        niche: 'Philosophy',
        videoSummaries: [
          {
            title: 'Do This at 6AM',
            topic: 'Stoic Morning Discipline',
            targetLengthSeconds: 60,
            views: 5000,
            averageViewPercentage: 80,
            ctr: 6.8,
          },
        ],
        pool,
      });

      assert.equal(calls, 2);
      assert.equal(StrategyZodSchema.safeParse(strategy).success, true);
      assert.deepEqual(strategy.recommendedPostingHours, ['09:00', '18:30']);
      assert.equal(strategy.recommendedLengthSeconds, 55);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
