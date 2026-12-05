import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildSceneImagePrompt, getTargetDimensions } from '../src/images/config.js';
import {
  generateImageWithFallbacks,
  renderGradientFallbackCard,
  renderThumbnailJpg,
} from '../src/images/imageService.js';
import { KeyPoolManager } from '../src/keypool/keyPoolManager.js';
import { probeVideoStreams } from '../src/utils/ffmpeg.js';

describe('M2 Images: prompts, aspect sizing, key rotation fallbacks, and thumbnail rendering', () => {
  it('builds combined styleGuide + consistencyNotes + scenePrompt', () => {
    const prompt = buildSceneImagePrompt({
      styleGuide: 'Oil painting style',
      channelConsistencyNotes: 'warm golden light',
      sceneConsistencyNotes: 'ancient marble hall',
      sceneVisualPrompt: 'Marcus Aurelius writing by candlelight',
    });
    assert.equal(
      prompt,
      'Oil painting style, warm golden light, ancient marble hall, Marcus Aurelius writing by candlelight'
    );
  });

  it('computes 16:9 and 9:16 dimensions accurately', () => {
    assert.deepEqual(getTargetDimensions('16:9'), {
      requestWidth: 1344,
      requestHeight: 768,
      targetWidth: 1920,
      targetHeight: 1080,
    });
    assert.deepEqual(getTargetDimensions('9:16'), {
      requestWidth: 768,
      requestHeight: 1344,
      targetWidth: 1080,
      targetHeight: 1920,
    });
  });

  it('rotates NVIDIA image keys on 429 and falls back to Gemini or FFmpeg gradient card', async () => {
    const pool = new KeyPoolManager({
      keysByProvider: {
        nvidia_images: ['nv-0', 'nv-1'],
        nvidia_scenes: [],
        deepgram: [],
        gemini: ['gem-0'],
      },
    });

    const tinyPngB64 = Buffer.from('FAKE_PNG_DATA').toString('base64');
    const providersHit: string[] = [];

    const mockFetch = async (url: string): Promise<Response> => {
      if (url.includes('nvidia.com')) {
        providersHit.push('nvidia');
        return new Response('rate limit', { status: 429 });
      }
      providersHit.push('gemini');
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ inlineData: { data: tinyPngB64 } }] } }],
        }),
        { status: 200 }
      );
    };

    const result = await generateImageWithFallbacks({
      prompt: 'Stoic temple',
      aspectRatio: '16:9',
      pool,
      fetchFn: mockFetch as never,
    });

    assert.equal(result.fallbackUsed, false);
    assert.ok(result.providerUsed.startsWith('gemini:'));
    assert.equal(result.buffer?.toString(), 'FAKE_PNG_DATA');
    assert.deepEqual(providersHit, ['nvidia', 'nvidia', 'gemini']);

    // When Gemini also fails, returns deterministic FFmpeg gradient fallback indicator
    const allFailFetch = async (): Promise<Response> => new Response('quota', { status: 429 });
    const fallbackResult = await generateImageWithFallbacks({
      prompt: 'Stoic temple',
      aspectRatio: '16:9',
      pool: new KeyPoolManager({
        keysByProvider: { nvidia_images: ['nv-a'], nvidia_scenes: [], deepgram: [], gemini: [] },
      }),
      fetchFn: allFailFetch as never,
    });

    assert.equal(fallbackResult.fallbackUsed, true);
    assert.equal(fallbackResult.buffer, null);
    assert.equal(fallbackResult.providerUsed, 'ffmpeg_gradient_fallback');
  });

  it('renders a gradient card and 1280x720 thumbnail JPG under 2MB via FFmpeg', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'facelessai-m2-test-'));
    try {
      const cardPath = path.join(tmpDir, 'card.png');
      const thumbPath = path.join(tmpDir, 'thumb.jpg');

      await renderGradientFallbackCard({
        text: 'Discipline Equals Freedom',
        outPath: cardPath,
        width: 1280,
        height: 720,
      });

      await renderThumbnailJpg({
        backgroundPath: cardPath,
        thumbnailText: 'WHY EMPIRES FALL',
        outPath: thumbPath,
      });

      const stat = await fs.stat(thumbPath);
      assert.ok(stat.size > 1000 && stat.size < 2 * 1024 * 1024);

      const probe = await probeVideoStreams(thumbPath);
      assert.equal(probe.hasVideoStream, true);
      assert.equal(probe.width, 1280);
      assert.equal(probe.height, 720);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
