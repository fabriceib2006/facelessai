import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { KeyPoolManager } from '../src/keypool/keyPoolManager.js';
import { isVoiceCompatibleWithLanguage } from '../src/tts/config.js';
import { computeSceneTimingTotals, synthesizeTextWithDeepgram } from '../src/tts/ttsService.js';
import { AllKeysExhaustedError } from '../src/utils/errors.js';

describe('M1 TTS: Scene timing math & voice language compatibility', () => {
  it('prefers actualSeconds over estimatedDurationSeconds and computes sequential offsets', () => {
    const result = computeSceneTimingTotals([
      {
        sceneIndex: 1,
        narration: 'Hook',
        visualPrompt: 'Prompt 1',
        estimatedDurationSeconds: 5,
        actualSeconds: 4.25,
      },
      {
        sceneIndex: 2,
        narration: 'Body',
        visualPrompt: 'Prompt 2',
        estimatedDurationSeconds: 7,
      },
      {
        sceneIndex: 3,
        narration: 'Outro',
        visualPrompt: 'Prompt 3',
        estimatedDurationSeconds: 6,
        actualSeconds: 5.5,
      },
    ]);

    assert.equal(result.totalSeconds, 16.75);
    assert.deepEqual(result.timings, [
      { sceneIndex: 1, durationSeconds: 4.25, startOffsetSeconds: 0, endOffsetSeconds: 4.25 },
      { sceneIndex: 2, durationSeconds: 7, startOffsetSeconds: 4.25, endOffsetSeconds: 11.25 },
      { sceneIndex: 3, durationSeconds: 5.5, startOffsetSeconds: 11.25, endOffsetSeconds: 16.75 },
    ]);
  });

  it('checks language compatibility accurately', () => {
    assert.equal(isVoiceCompatibleWithLanguage('aura-orion-en', 'en'), true);
    assert.equal(isVoiceCompatibleWithLanguage('aura-orion-en', 'en-US'), true);
    assert.equal(isVoiceCompatibleWithLanguage('aura-orion-en', 'es'), false);
    assert.equal(isVoiceCompatibleWithLanguage('aura-2-celeste-es', 'es'), true);
    assert.equal(isVoiceCompatibleWithLanguage('aura-2-celeste-es', 'fr'), false);
  });

  it('rotates Deepgram keys on 429/402 errors and succeeds on next key', async () => {
    const pool = new KeyPoolManager({
      keysByProvider: {
        deepgram: ['dg-key-0', 'dg-key-1'],
        nvidia_images: [],
        nvidia_scenes: [],
        gemini: [],
      },
      defaultCooldownMs: 60_000,
    });

    const calledAuthHeaders: string[] = [];
    const mockFetch = async (_url: string, init: RequestInit): Promise<Response> => {
      const auth = (init.headers as Record<string, string>).Authorization;
      calledAuthHeaders.push(auth);
      if (auth === 'Token dg-key-0') {
        return new Response('rate limit exceeded', { status: 429 });
      }
      return new Response(Buffer.from('FAKE_MP3_BYTES'), { status: 200 });
    };

    const buf = await synthesizeTextWithDeepgram('Hello world', 'aura-orion-en', pool, mockFetch);
    assert.equal(buf.toString(), 'FAKE_MP3_BYTES');
    assert.deepEqual(calledAuthHeaders, ['Token dg-key-0', 'Token dg-key-1']);
  });

  it('throws AllKeysExhaustedError when every Deepgram key returns 402/429', async () => {
    const pool = new KeyPoolManager({
      keysByProvider: {
        deepgram: ['dg-key-0', 'dg-key-1'],
        nvidia_images: [],
        nvidia_scenes: [],
        gemini: [],
      },
    });

    const mockFetch = async (): Promise<Response> =>
      new Response('payment required', { status: 402 });

    await assert.rejects(
      () => synthesizeTextWithDeepgram('Hello world', 'aura-orion-en', pool, mockFetch),
      (err) => err instanceof AllKeysExhaustedError
    );
  });
});
