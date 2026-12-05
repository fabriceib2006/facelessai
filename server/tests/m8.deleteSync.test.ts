import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import type { Video, VideoMetricSnapshot } from '../../shared/src/index.js';
import { rankTopicPerformance } from '../src/analytics/analyticsService.js';
import {
  chunkIds,
  deleteOnYouTubeWithTransport,
  parseYouTubeAtomFeed,
  reconcileVideosBatchWithYouTube,
  verifyWebSubSignature,
} from '../src/uploader/youtubeSyncService.js';

function makeVideo(overrides: Partial<Video> = {}): Video {
  return {
    id: 'vid_1',
    channelId: 'ch_1',
    status: 'published',
    topic: 'Roman aqueduct secrets',
    title: 'How Aqueducts Worked',
    targetLengthSeconds: 60,
    scheduledFor: null,
    createdAt: 1000,
    error: null,
    youtubeVideoId: 'yt_1',
    privacyStatus: 'public',
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<VideoMetricSnapshot> & { excluded?: boolean } = {}): VideoMetricSnapshot {
  return {
    videoId: 'vid_1',
    channelId: 'ch_1',
    youtubeVideoId: 'yt_1',
    capturedAt: 2000,
    milestoneLabel: '72h',
    views: 1500,
    likes: 120,
    comments: 15,
    averageViewDuration: 42,
    averageViewPercentage: 75,
    impressions: 10000,
    impressionClickThroughRate: 0.06,
    estimatedMinutesWatched: 1050,
    subscribersGained: 25,
    ...overrides,
  };
}

describe('M8 Soft Delete & Two-Way YouTube Delete Sync', () => {
  it('excludes deleted videos and excluded metrics snapshots from topic performance ranking', () => {
    const activeVideo = makeVideo({ id: 'v_active', youtubeVideoId: 'yt_active', title: 'Active Video' });
    const softDeletedVideo = makeVideo({
      id: 'v_deleted',
      youtubeVideoId: 'yt_deleted',
      status: 'deleted',
      deletedAt: 5000,
      deletedFrom: 'youtube',
      title: 'Deleted Video',
    });
    const excludedSnapshotVideo = makeVideo({
      id: 'v_excluded_snap',
      youtubeVideoId: 'yt_excluded',
      title: 'Excluded Snapshot Video',
    });

    const metrics = new Map<string, VideoMetricSnapshot>([
      ['v_active', makeSnapshot({ videoId: 'v_active', youtubeVideoId: 'yt_active', views: 900 })],
      ['v_deleted', makeSnapshot({ videoId: 'v_deleted', youtubeVideoId: 'yt_deleted', views: 50000 })],
      [
        'v_excluded_snap',
        makeSnapshot({
          videoId: 'v_excluded_snap',
          youtubeVideoId: 'yt_excluded',
          views: 30000,
          excluded: true,
        }),
      ],
    ]);

    const ranked = rankTopicPerformance([activeVideo, softDeletedVideo, excludedSnapshotVideo], metrics);
    assert.equal(ranked.items.length, 1);
    assert.equal(ranked.items[0].videoId, 'v_active');
    assert.equal(ranked.bestTopics.length, 1);
    assert.equal(ranked.bestTopics[0].videoId, 'v_active');
  });

  it('never soft-deletes videos when polling encounters a non-200 HTTP response or thrown error', async () => {
    const videos = [
      makeVideo({ id: 'v_1', youtubeVideoId: 'yt_1' }),
      makeVideo({ id: 'v_2', youtubeVideoId: 'yt_2' }),
    ];

    const softDeletedIds: string[] = [];
    let quotaCount = 0;

    // Case 1: HTTP 500 / quota error
    const errRes = await reconcileVideosBatchWithYouTube({
      videos,
      accessToken: 'token',
      fetchBatch: async () => ({ ok: false, status: 503 }),
      recordQuota: async (units) => {
        quotaCount += units;
      },
      onSoftDeleteFromYouTube: async (v) => {
        softDeletedIds.push(v.id);
      },
      onUpdateFromYouTube: async () => undefined,
    });

    assert.equal(errRes.checked, 2);
    assert.equal(errRes.deleted, 0);
    assert.equal(errRes.batchErrors, 1);
    assert.equal(softDeletedIds.length, 0);
    assert.equal(quotaCount, 1);

    // Case 2: Network exception thrown
    const throwRes = await reconcileVideosBatchWithYouTube({
      videos,
      accessToken: 'token',
      fetchBatch: async () => {
        throw new Error('ECONNRESET');
      },
      recordQuota: async (units) => {
        quotaCount += units;
      },
      onSoftDeleteFromYouTube: async (v) => {
        softDeletedIds.push(v.id);
      },
      onUpdateFromYouTube: async () => undefined,
    });

    assert.equal(throwRes.deleted, 0);
    assert.equal(throwRes.batchErrors, 1);
    assert.equal(softDeletedIds.length, 0);
  });

  it('treats YouTube 404 as already deleted on App -> YouTube delete and aborts on non-404 errors', async () => {
    let recordedQuota = 0;

    const ok404 = await deleteOnYouTubeWithTransport({
      videoId: 'v_1',
      youtubeVideoId: 'yt_1',
      accessToken: 'token',
      recordQuota: async (units) => {
        recordedQuota += units;
      },
      doDeleteFetch: async () => ({ status: 404, ok: false }),
    });

    assert.equal(ok404.alreadyDeleted, true);
    assert.equal(recordedQuota, 50);

    const ok204 = await deleteOnYouTubeWithTransport({
      videoId: 'v_1',
      youtubeVideoId: 'yt_1',
      accessToken: 'token',
      recordQuota: async (units) => {
        recordedQuota += units;
      },
      doDeleteFetch: async () => ({ status: 204, ok: true }),
    });

    assert.equal(ok204.alreadyDeleted, false);
    assert.equal(recordedQuota, 100);

    await assert.rejects(
      () =>
        deleteOnYouTubeWithTransport({
          videoId: 'v_1',
          youtubeVideoId: 'yt_1',
          accessToken: 'token',
          recordQuota: async () => undefined,
          doDeleteFetch: async () => ({ status: 500, ok: false }),
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /HTTP 500/);
        return true;
      }
    );
  });

  it('chunks 120 videos into 50, 50, 20 batches and syncs missing deletions + metadata updates', async () => {
    assert.deepEqual(
      chunkIds(
        Array.from({ length: 120 }, (_, i) => `yt_${i}`),
        50
      ).map((c) => c.length),
      [50, 50, 20]
    );

    const videos: Video[] = Array.from({ length: 120 }, (_, i) =>
      makeVideo({
        id: `v_${i}`,
        youtubeVideoId: `yt_${i}`,
        title: `Title ${i}`,
        privacyStatus: 'public',
      })
    );

    const batchSizes: number[] = [];
    const softDeletedIds: string[] = [];
    const updatedTitles: Array<{ id: string; title?: string; privacy?: string }> = [];
    let quotaUsed = 0;

    const result = await reconcileVideosBatchWithYouTube({
      videos,
      accessToken: 'token',
      recordQuota: async (units) => {
        quotaUsed += units;
      },
      fetchBatch: async (idsBatch) => {
        batchSizes.push(idsBatch.length);
        // Simulate yt_5 deleted on YouTube, yt_10 renamed & made unlisted
        const items = idsBatch
          .filter((ytId) => ytId !== 'yt_5')
          .map((ytId) => ({
            id: ytId,
            snippet: { title: ytId === 'yt_10' ? 'Renamed in Studio' : `Title ${ytId.replace('yt_', '')}` },
            status: { privacyStatus: ytId === 'yt_10' ? 'unlisted' : 'public' },
          }));
        return { ok: true, status: 200, items };
      },
      onSoftDeleteFromYouTube: async (v) => {
        softDeletedIds.push(v.id);
      },
      onUpdateFromYouTube: async (v, updates) => {
        updatedTitles.push({ id: v.id, title: updates.title, privacy: updates.privacyStatus });
      },
    });

    assert.deepEqual(batchSizes, [50, 50, 20]);
    assert.equal(quotaUsed, 3);
    assert.equal(result.checked, 120);
    assert.equal(result.deleted, 1);
    assert.equal(result.updated, 1);
    assert.deepEqual(softDeletedIds, ['v_5']);
    assert.deepEqual(updatedTitles, [{ id: 'v_10', title: 'Renamed in Studio', privacy: 'unlisted' }]);
  });

  it('verifies WebSub HMAC signatures and extracts deleted-entry video IDs from Atom XML', () => {
    const secret = 'test_websub_hmac_secret_123';
    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:at="http://purl.org/atompub/tombstones/1.0" xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
  <at:deleted-entry ref="yt:video:dQw4w9WgXcQ" when="2026-12-05T10:00:00Z"/>
  <entry>
    <yt:videoId>abcDEF_1234</yt:videoId>
    <title>Updated Video</title>
  </entry>
</feed>`;

    const sha1Sig = `sha1=${crypto.createHmac('sha1', secret).update(atomXml).digest('hex')}`;
    const sha256Sig = `sha256=${crypto.createHmac('sha256', secret).update(atomXml).digest('hex')}`;

    assert.equal(verifyWebSubSignature(atomXml, sha1Sig, secret), true);
    assert.equal(verifyWebSubSignature(atomXml, sha256Sig, secret), true);
    assert.equal(verifyWebSubSignature(atomXml + ' ', sha1Sig, secret), false);
    assert.equal(verifyWebSubSignature(atomXml, 'sha1=0000000000', secret), false);
    assert.equal(verifyWebSubSignature(atomXml, undefined, secret), false);

    const parsed = parseYouTubeAtomFeed(atomXml);
    assert.deepEqual(parsed.deletedYouTubeVideoIds, ['dQw4w9WgXcQ']);
    assert.deepEqual(parsed.updatedYouTubeVideoIds, ['abcDEF_1234']);
  });
});
