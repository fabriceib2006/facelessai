import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCommaSeparatedKeys } from '../src/config/env.js';
import {
  classifyProviderHttpError,
  getMsUntilNextMidnightUtc,
  INVALID_KEY_COOLDOWN_MS,
  KeyPoolManager,
  PER_MINUTE_LIMIT_COOLDOWN_MS,
} from '../src/keypool/index.js';
import { executeLlmPrompt } from '../src/planner/llmRunner.js';
import { getActiveNvidiaModel, setActiveNvidiaModel } from '../src/planner/modelResolver.js';
import { AllKeysExhaustedError, AppError } from '../src/utils/errors.js';

describe('M9 Key Pool Error Classification, Parsing, Diagnostics & Reset', () => {
  it('classifies 401/403 as auth_invalid with 10m cooldown (never exhausted) and reports authentication failed', async () => {
    const c401 = classifyProviderHttpError(401, '{"error":"Invalid API key"}');
    assert.equal(c401.category, 'auth_invalid');
    assert.equal(c401.cooldownMs, INVALID_KEY_COOLDOWN_MS);
    assert.equal(c401.reason, 'authentication failed');

    const c403 = classifyProviderHttpError(403, 'Permission denied for API key');
    assert.equal(c403.category, 'auth_invalid');
    assert.equal(c403.cooldownMs, INVALID_KEY_COOLDOWN_MS);

    const pool = new KeyPoolManager({
      keysByProvider: {
        nvidia_scenes: ['nvapi-bad-key'],
        nvidia_images: [],
        gemini: [],
        deepgram: [],
      },
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ detail: 'Unauthorized: invalid API key' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      await assert.rejects(
        () => executeLlmPrompt('sys', 'usr', pool),
        (err: unknown) => {
          assert.ok(err instanceof AllKeysExhaustedError);
          assert.match(err.message, /401 authentication failed/i);
          assert.doesNotMatch(err.message, /exhausted/i);
          return true;
        }
      );

      const status = await pool.getPoolStatus();
      const nvidia = status.providers.find((p) => p.provider === 'nvidia_scenes');
      assert.ok(nvidia);
      assert.equal(nvidia.slots[0].keyStatus, 'invalid');
      assert.notEqual(nvidia.slots[0].keyStatus, 'exhausted');
      assert.equal(nvidia.slots[0].lastErrorCode, 401);
      assert.equal(nvidia.slots[0].lastReason, 'authentication failed');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('triggers model discovery on 404 without marking keys exhausted or invalid', async () => {
    const c404 = classifyProviderHttpError(404, '{"error":"model not found"}');
    assert.equal(c404.category, 'model_not_found');
    assert.equal(c404.cooldownMs, 0);

    const prevModel = getActiveNvidiaModel();
    setActiveNvidiaModel('missing/nonexistent-model');

    const pool = new KeyPoolManager({
      keysByProvider: {
        nvidia_scenes: ['nvapi-valid-key'],
        nvidia_images: [],
        gemini: [],
        deepgram: [],
      },
    });

    const originalFetch = globalThis.fetch;
    const seenUrls: string[] = [];

    // Case 1: First chat call returns 404 -> /models resolves -> retry succeeds
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      seenUrls.push(url);
      if (url.endsWith('/models')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'meta/llama-3.1-8b-instruct' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (seenUrls.filter((u) => u.endsWith('/chat/completions')).length === 1) {
        return new Response(JSON.stringify({ message: 'model not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"title":"Ok"}' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const result = await executeLlmPrompt('sys', 'usr', pool);
      assert.equal(result.provider, 'nvidia_scenes');
      assert.equal(result.model, 'meta/llama-3.1-8b-instruct');
      assert.ok(seenUrls.some((u) => u.endsWith('/models')));

      const poolStatus = await pool.getPoolStatus();
      const slot = poolStatus.providers.find((p) => p.provider === 'nvidia_scenes')?.slots[0];
      assert.equal(slot?.keyStatus, 'available');
      assert.equal(slot?.exhaustedUntil, null);

      // Case 2: Even if retry ALSO returns 404, key remains available/untouched
      setActiveNvidiaModel('still/missing-model');
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith('/models')) {
          return new Response(JSON.stringify({ data: [{ id: 'meta/llama-3.1-70b-instruct' }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ message: 'model not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      await assert.rejects(
        () => executeLlmPrompt('sys', 'usr', pool),
        (err: unknown) => {
          assert.ok(err instanceof AppError);
          assert.equal(err.code, 'UPSTREAM_PROVIDER_ERROR');
          return true;
        }
      );

      const statusAfterFail = await pool.getPoolStatus();
      const slotAfterFail = statusAfterFail.providers.find((p) => p.provider === 'nvidia_scenes')?.slots[0];
      assert.equal(slotAfterFail?.keyStatus, 'available');
      assert.equal(slotAfterFail?.exhaustedUntil, null);
    } finally {
      globalThis.fetch = originalFetch;
      setActiveNvidiaModel(prevModel);
    }
  });

  it('classifies 429 rate limits vs daily quotas and marks key exhausted', async () => {
    const now = Date.UTC(2026, 11, 5, 14, 30, 0);
    const minuteClass = classifyProviderHttpError(429, 'Too many requests, rate limit reached', now);
    assert.equal(minuteClass.category, 'rate_limit');
    assert.equal(minuteClass.isDailyLimit, false);
    assert.equal(minuteClass.cooldownMs, PER_MINUTE_LIMIT_COOLDOWN_MS);

    const dailyClass = classifyProviderHttpError(
      429,
      'You exceeded your current quota per day (daily limit)',
      now
    );
    assert.equal(dailyClass.category, 'rate_limit');
    assert.equal(dailyClass.isDailyLimit, true);
    assert.equal(dailyClass.cooldownMs, getMsUntilNextMidnightUtc(now));

    const pool = new KeyPoolManager({
      keysByProvider: {
        nvidia_scenes: ['nvapi-rate-limited'],
        nvidia_images: [],
        gemini: [],
        deepgram: [],
      },
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response('Too many requests: rate limit exceeded', { status: 429 })) as typeof fetch;

    try {
      await assert.rejects(
        () => executeLlmPrompt('sys', 'usr', pool),
        (err: unknown) => err instanceof AllKeysExhaustedError
      );
      const status = await pool.getPoolStatus();
      const slot = status.providers.find((p) => p.provider === 'nvidia_scenes')?.slots[0];
      assert.equal(slot?.keyStatus, 'exhausted');
      assert.equal(slot?.lastErrorCode, 429);
      assert.ok(slot?.exhaustedUntil && slot.exhaustedUntil > Date.now());
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('parses comma-separated keys with spaces, newlines, quotes, empties and builds clear diagnostics', async () => {
    const parsed = parseCommaSeparatedKeys(
      ' "nvapi-abc123" , \n  \'nvapi-def456\'\r\n , , key1, MY_GEMINI_API_KEY,  nvapi-ghi789  '
    );
    assert.deepEqual(parsed, ['nvapi-abc123', 'nvapi-def456', 'nvapi-ghi789']);

    const pool = new KeyPoolManager({
      keysByProvider: {
        nvidia_scenes: ['nvapi-one', 'nvapi-two'],
        nvidia_images: [],
        gemini: ['gemini-one'],
        deepgram: [],
      },
    });

    await pool.markInvalid('nvidia_scenes', 0, 401, 'authentication failed');
    await pool.markExhausted('nvidia_scenes', 1, 120_000, { httpStatus: 429, reason: 'rate limited' });

    const diag = await pool.buildDiagnosticSummary(['nvidia_scenes', 'gemini']);
    assert.match(diag, /NVIDIA: 2 keys configured, key 1 rejected \(401 authentication failed\), key 2 in cooldown until \d{2}:\d{2} UTC \(rate limited\)\./);
    assert.match(diag, /Gemini: 1 key configured, ready\./);
  });

  it('resetAllCooldowns clears invalid and exhausted states across all providers', async () => {
    const pool = new KeyPoolManager({
      keysByProvider: {
        nvidia_scenes: ['nvapi-a'],
        nvidia_images: ['nvimg-a'],
        gemini: ['gem-a'],
        deepgram: ['dg-a'],
      },
    });

    await pool.markInvalid('nvidia_scenes', 0, 401, 'authentication failed');
    await pool.markExhausted('nvidia_images', 0, 60_000);
    await pool.markInvalid('gemini', 0, 403, 'authentication failed');
    await pool.markExhausted('deepgram', 0, 60_000);

    const before = await pool.getPoolStatus();
    assert.equal(before.providers.reduce((acc, p) => acc + p.cooldownCount, 0), 4);

    const reset = await pool.resetAllCooldowns();
    assert.equal(reset.resetCount, 4);

    for (const provider of reset.poolStatus.providers) {
      assert.equal(provider.cooldownCount, 0);
      assert.equal(provider.availableCount, 1);
      assert.equal(provider.slots[0].keyStatus, 'available');
      assert.equal(provider.slots[0].failCount, 0);
      assert.equal(provider.slots[0].exhaustedUntil, null);
      assert.equal(provider.slots[0].lastErrorCode, null);
      assert.equal(provider.slots[0].lastReason, null);
    }
  });
});
