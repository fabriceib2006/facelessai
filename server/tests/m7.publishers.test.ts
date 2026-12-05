import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  YOUTUBE_AUDIT_RESTRICTED_WARNING,
  YOUTUBE_INVALID_GRANT_WARNING,
  type Channel,
  type Video,
} from '../../shared/src/index.js';
import {
  YouTubePublisher,
  getPublisher,
  prepareYouTubeUploadMetadata,
  publishVideoToDestinations,
  validateVideoForFormat,
} from '../src/publishers/index.js';
import { parseYouTubeTokenRefreshError } from '../src/uploader/youtubeAuthService.js';

function makeBaseChannel(overrides: Partial<Channel> = {}): Channel {
  return {
    id: 'ch_short_1',
    name: 'Daily Short Facts',
    niche: 'History',
    language: 'en',
    styleGuide: 'Crisp editorial vertical frame',
    voiceId: 'aura-2-orion-en',
    createdAt: Date.now(),
    format: 'short',
    visibility: 'public',
    destinations: ['youtube'],
    aspectRatio: '9:16',
    ...overrides,
  };
}

function makeBaseVideo(overrides: Partial<Video> = {}): Video {
  return {
    id: 'vid_short_1',
    channelId: 'ch_short_1',
    status: 'ready',
    topic: 'Roman aqueduct secrets',
    title: 'How Roman Aqueducts Worked For 2,000 Years Without Pumps',
    description: 'Ancient engineers used gravity with millimetric precision.',
    targetLengthSeconds: 30,
    scheduledFor: null,
    createdAt: Date.now(),
    error: null,
    outputMp4Path: '/tmp/fake-short.mp4',
    ...overrides,
  };
}

describe('Publishers, YouTube Shorts validation, visibility/publishAt, audit restriction & invalid_grant', () => {
  it('prepares Short metadata with #Shorts and title strictly under 100 characters', () => {
    const longTitle = 'A'.repeat(125);
    const meta = prepareYouTubeUploadMetadata({
      format: 'short',
      title: longTitle,
      description: 'Quick history breakdown.',
    });
    assert.ok(meta.title.length < 100);
    assert.equal(meta.title.length, 99);
    assert.ok(meta.description.endsWith('#Shorts'));

    const existingTag = prepareYouTubeUploadMetadata({
      format: 'short',
      title: 'Short Hook',
      description: 'Already tagged #shorts in description.',
    });
    assert.equal(existingTag.description.match(/#shorts/gi)?.length, 1);
  });

  it('validates vertical 9:16 dimensions and <=180s duration for Shorts', () => {
    assert.doesNotThrow(() =>
      validateVideoForFormat({
        format: 'short',
        targetLengthSeconds: 30,
        probe: {
          durationSeconds: 30.2,
          hasVideoStream: true,
          hasAudioStream: true,
          width: 1080,
          height: 1920,
        },
      })
    );

    assert.throws(
      () =>
        validateVideoForFormat({
          format: 'short',
          targetLengthSeconds: 30,
          probe: {
            durationSeconds: 30,
            hasVideoStream: true,
            hasAudioStream: true,
            width: 1920,
            height: 1080,
          },
        }),
      /vertical 9:16/i
    );

    assert.throws(
      () =>
        validateVideoForFormat({
          format: 'short',
          targetLengthSeconds: 185,
          probe: {
            durationSeconds: 185,
            hasVideoStream: true,
            hasAudioStream: true,
            width: 1080,
            height: 1920,
          },
        }),
      /exceed 180 seconds/i
    );
  });

  it('uploads scheduled public Short with #Shorts, privacyStatus private + publishAt, and marks status scheduled + audit passed', async () => {
    let videoDoc = makeBaseVideo();
    const channelDoc = makeBaseChannel({ visibility: 'public', format: 'short' });
    const capturedBodies: Array<Record<string, unknown>> = [];
    const auditHistory: Array<{ status: string; warning?: string | null }> = [];

    const publisher = new YouTubePublisher({
      fileExistsFn: async () => true,
      readFileFn: async () => Buffer.from('FAKE_MP4'),
      cleanupWorkspaceFn: async () => undefined,
      probeVideoFn: async () => ({
        durationSeconds: 30,
        hasVideoStream: true,
        hasAudioStream: true,
        width: 1080,
        height: 1920,
      }),
      getVideoFn: async () => videoDoc,
      updateVideoFn: async (_id, data) => {
        videoDoc = { ...videoDoc, ...data };
        return videoDoc;
      },
      getChannelFn: async () => channelDoc,
      getValidAccessTokenFn: async () => ({
        accessToken: 'fake-token',
        channelId: 'yt_ch_1',
        channelTitle: 'History Shorts',
      }),
      getConnectionStatusFn: async () => ({ connected: true }),
      recordAuditStatusFn: async (status, warning) => {
        auditHistory.push({ status, warning });
      },
      getQuotaUsedTodayFn: async () => 0,
      addQuotaUsageFn: async () => 1600,
      fetchFn: async (url, init) => {
        const urlStr = String(url);
        if (urlStr.includes('uploadType=resumable')) {
          capturedBodies.push(JSON.parse(String(init?.body || '{}')));
          return new Response('', {
            status: 200,
            headers: { location: 'https://upload.example.test/session-1' },
          });
        }
        return new Response(JSON.stringify({ id: 'yt_vid_scheduled_1' }), { status: 200 });
      },
    });

    const futureSlot = Date.now() + 3600_000;
    const res = await publisher.publish(videoDoc.id, { publishAt: futureSlot });

    assert.equal(capturedBodies.length, 1);
    const snippet = capturedBodies[0].snippet as { description: string; title: string };
    const status = capturedBodies[0].status as { privacyStatus: string; publishAt?: string };
    assert.ok(snippet.description.includes('#Shorts'));
    assert.ok(snippet.title.length < 100);
    assert.equal(status.privacyStatus, 'private');
    assert.equal(status.publishAt, new Date(futureSlot).toISOString());

    assert.equal(res.video.status, 'scheduled');
    assert.equal(res.destinationResult.status, 'scheduled');
    assert.equal(res.destinationResult.remoteId, 'yt_vid_scheduled_1');
    assert.equal(auditHistory[0]?.status, 'passed');
  });

  it('uploads immediate public Short directly with privacyStatus public', async () => {
    let videoDoc = makeBaseVideo();
    const channelDoc = makeBaseChannel({ visibility: 'public', format: 'short' });
    const capturedBodies: Array<Record<string, unknown>> = [];

    const publisher = new YouTubePublisher({
      fileExistsFn: async () => true,
      readFileFn: async () => Buffer.from('FAKE_MP4'),
      cleanupWorkspaceFn: async () => undefined,
      probeVideoFn: async () => ({
        durationSeconds: 29.5,
        hasVideoStream: true,
        hasAudioStream: true,
        width: 1080,
        height: 1920,
      }),
      getVideoFn: async () => videoDoc,
      updateVideoFn: async (_id, data) => {
        videoDoc = { ...videoDoc, ...data };
        return videoDoc;
      },
      getChannelFn: async () => channelDoc,
      getValidAccessTokenFn: async () => ({
        accessToken: 'fake-token',
        channelId: 'yt_ch_1',
        channelTitle: 'History Shorts',
      }),
      getConnectionStatusFn: async () => ({ connected: true }),
      recordAuditStatusFn: async () => undefined,
      getQuotaUsedTodayFn: async () => 0,
      addQuotaUsageFn: async () => 1600,
      fetchFn: async (url, init) => {
        if (String(url).includes('uploadType=resumable')) {
          capturedBodies.push(JSON.parse(String(init?.body || '{}')));
          return new Response('', {
            status: 200,
            headers: { location: 'https://upload.example.test/session-2' },
          });
        }
        return new Response(JSON.stringify({ id: 'yt_vid_public_2' }), { status: 200 });
      },
    });

    const res = await publisher.publish(videoDoc.id, {});
    const status = capturedBodies[0].status as { privacyStatus: string; publishAt?: string };
    assert.equal(status.privacyStatus, 'public');
    assert.equal(status.publishAt, undefined);
    assert.equal(res.video.status, 'published');
    assert.equal(res.video.privacyStatus, 'public');
    assert.equal(res.destinationResult.status, 'published');
  });

  it('falls back to private without failing and records audit restriction on restricted YouTube API projects', async () => {
    let videoDoc = makeBaseVideo();
    const channelDoc = makeBaseChannel({ visibility: 'public', format: 'short' });
    const auditHistory: Array<{ status: string; warning?: string | null }> = [];
    let attempt = 0;

    const publisher = new YouTubePublisher({
      fileExistsFn: async () => true,
      readFileFn: async () => Buffer.from('FAKE_MP4'),
      cleanupWorkspaceFn: async () => undefined,
      probeVideoFn: async () => ({
        durationSeconds: 30,
        hasVideoStream: true,
        hasAudioStream: true,
        width: 1080,
        height: 1920,
      }),
      getVideoFn: async () => videoDoc,
      updateVideoFn: async (_id, data) => {
        videoDoc = { ...videoDoc, ...data };
        return videoDoc;
      },
      getChannelFn: async () => channelDoc,
      getValidAccessTokenFn: async () => ({
        accessToken: 'fake-token',
        channelId: 'yt_ch_1',
        channelTitle: 'History Shorts',
      }),
      getConnectionStatusFn: async () => ({ connected: true }),
      recordAuditStatusFn: async (status, warning) => {
        auditHistory.push({ status, warning });
      },
      getQuotaUsedTodayFn: async () => 0,
      addQuotaUsageFn: async () => 1600,
      fetchFn: async (url) => {
        if (String(url).includes('uploadType=resumable')) {
          attempt += 1;
          if (attempt === 1) {
            return new Response(
              JSON.stringify({
                error: { message: 'Unverified API project cannot schedule public videos' },
              }),
              { status: 403 }
            );
          }
          return new Response('', {
            status: 200,
            headers: { location: 'https://upload.example.test/session-fallback' },
          });
        }
        return new Response(JSON.stringify({ id: 'yt_vid_restricted_3' }), { status: 200 });
      },
    });

    const futureSlot = Date.now() + 3600_000;
    const res = await publisher.publish(videoDoc.id, { publishAt: futureSlot });

    assert.equal(attempt, 2);
    assert.equal(res.video.status, 'scheduled');
    assert.equal(res.video.privacyStatus, 'private');
    assert.equal(res.video.publishRestrictionWarning, YOUTUBE_AUDIT_RESTRICTED_WARNING);
    assert.equal(res.destinationResult.status, 'restricted');
    assert.equal(auditHistory[0]?.status, 'restricted');
    assert.equal(auditHistory[0]?.warning, YOUTUBE_AUDIT_RESTRICTED_WARNING);
  });

  it('routes destinations dynamically and only loads InstagramPublisher stub when instagram is configured', async () => {
    let loadedInstagram = false;
    const fakeYoutubeVideo = makeBaseVideo({ youtubeVideoId: 'yt_123' });

    const out = await publishVideoToDestinations({
      videoId: fakeYoutubeVideo.id,
      destinations: ['youtube'],
      resolvePublisher: async (destId) => {
        if (destId === 'instagram') loadedInstagram = true;
        return {
          id: destId,
          isConnected: async () => true,
          publish: async () => ({
            destinationId: destId,
            video: fakeYoutubeVideo,
            destinationResult: {
              status: 'published',
              remoteId: 'yt_123',
              url: 'https://www.youtube.com/watch?v=yt_123',
              updatedAt: Date.now(),
            },
          }),
          getMetrics: async () => null,
        };
      },
    });

    assert.equal(loadedInstagram, false);
    assert.equal(out.results.youtube?.status, 'published');

    const ig = await getPublisher('instagram');
    assert.equal(ig.id, 'instagram');
    await assert.rejects(() => ig.isConnected(), /Not implemented/);
    await assert.rejects(() => ig.publish('vid_1'), /Not implemented/);
    await assert.rejects(() => ig.getMetrics('vid_1'), /Not implemented/);
  });

  it('detects invalid_grant refresh token failures and emits Testing-mode reconnect warning', () => {
    const parsed = parseYouTubeTokenRefreshError(400, {
      error: 'invalid_grant',
      error_description: 'Token has been expired or revoked.',
    });
    assert.equal(parsed.isInvalidGrant, true);
    assert.equal(parsed.message, YOUTUBE_INVALID_GRANT_WARNING);
  });
});
