import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { generateImageWithFallbacks } from '../src/images/imageService.js';
import {
  classifyProviderHttpError,
  getEffectiveModel,
  KeyPoolManager,
  resetModelCacheForTests,
} from '../src/keypool/index.js';
import { testAllConfiguredKeys } from '../src/keypool/keyTester.js';
import { executeLlmPrompt } from '../src/planner/llmRunner.js';
import {
  selectGeminiGenerateContentCandidates,
  selectNvidiaChatCandidates,
} from '../src/planner/modelResolver.js';

describe('M10 Automatic Model Selection, Discovery & 24h Caching', () => {
  beforeEach(() => {
    resetModelCacheForTests();
  });

  it('classifies 404, 410, and not found/deprecated/retired messages as model errors with zero cooldown', () => {
    for (const [status, body] of [
      [404, 'Not Found'],
      [410, 'Gone'],
      [400, 'This model is deprecated and retired'],
      [400, 'Requested entity was not found'],
    ] as const) {
      const cls = classifyProviderHttpError(status, body);
      assert.equal(cls.category, 'model_not_found');
      assert.equal(cls.cooldownMs, 0);
    }
  });

  it('selects Gemini generateContent models preferring flash-lite then flash and excluding preview/exp/tts/image/embedding', () => {
    const candidates = selectGeminiGenerateContentCandidates([
      { name: 'models/gemini-2.5-pro-preview-05-06', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.0-flash-exp', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-preview-tts', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
    ]);

    assert.deepEqual(candidates, [
      'gemini-2.5-flash-lite',
      'gemini-2.5-flash',
      'gemini-2.5-pro',
    ]);
  });

  it('excludes non-chat NVIDIA ids and prioritizes small/fast models (bolt, nano, mini, flash, small, 8b, 9b, 12b, e4b) up to 5 candidates', () => {
    const candidates = selectNvidiaChatCandidates([
      'nvidia/nv-embedqa-e5-v5',
      'nvidia/nv-rerankqa-mistral-4b-v3',
      'nvidia/parakeet-ctc-1.1b-asr',
      'nvidia/riva-tts',
      'nvidia/vision-only-detector',
      'nvidia/llama-3.1-nemoguard-8b',
      'nvidia/content-safety-v1',
      'nvidia/nemoretriever-parse',
      'nvidia/nvclip',
      'black-forest-labs/flux.1-dev',
      'stabilityai/stable-diffusion-xl',
      'meta/llama-3.1-405b-instruct',
      'mistralai/mistral-large-2-instruct',
      'google/gemma-3n-e4b-it',
      'nvidia/llama-3.1-nemotron-nano-8b-v1',
      'microsoft/phi-3.5-mini-instruct',
      'qwen/qwen2.5-7b-bolt',
      'google/gemma-2-9b-it',
      'google/gemma-3-12b-it',
      'mistralai/mistral-small-24b-instruct',
    ]);

    assert.equal(candidates.length, 5);
    // All 5 selected should be small/fast chat-capable models
    for (const c of candidates) {
      assert.match(c.toLowerCase(), /bolt|nano|mini|flash|small|8b|9b|12b|e4b/);
    }
    assert.ok(!candidates.some((c) => /embed|rerank|parse|asr|tts|vision-only|guard|safety|retriever|flux|diffusion|clip|405b/i.test(c)));
  });

  it('discovers Gemini model via GET /v1beta/models on 404/410, caches for 24h, and never penalizes key', async () => {
    const pool = new KeyPoolManager({
      keysByProvider: {
        nvidia_scenes: [],
        nvidia_images: [],
        gemini: ['fake-gemini-key'],
        deepgram: [],
      },
    });

    const prevEnv = process.env.GEMINI_LLM_MODEL;
    process.env.GEMINI_LLM_MODEL = 'gemini-deprecated-model';

    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      requestedUrls.push(url);

      if (url.includes('/v1beta/models?key=')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-2.5-flash-preview', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('gemini-deprecated-model:generateContent')) {
        return new Response('Model is retired and not found', { status: 404 });
      }

      if (url.includes('gemini-2.5-flash-lite:generateContent')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Unexpected URL', { status: 500 });
    }) as typeof fetch;

    try {
      const result = await executeLlmPrompt('sys', 'usr', pool);
      assert.equal(result.provider, 'gemini');
      assert.equal(result.model, 'gemini-2.5-flash-lite');

      // Second call reuses 24h cached model directly without hitting deprecated model again
      requestedUrls.length = 0;
      const result2 = await executeLlmPrompt('sys', 'usr', pool);
      assert.equal(result2.model, 'gemini-2.5-flash-lite');
      assert.equal(
        requestedUrls.some((u) => u.includes('gemini-deprecated-model')),
        false
      );

      const poolStatus = await pool.getPoolStatus();
      const gemProvider = poolStatus.providers.find((p) => p.provider === 'gemini');
      assert.equal(gemProvider?.cooldownCount, 0);
      assert.equal(gemProvider?.activeModel, 'gemini-2.5-flash-lite');
      assert.equal(gemProvider?.modelAutoSelected, true);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevEnv === undefined) {
        delete process.env.GEMINI_LLM_MODEL;
      } else {
        process.env.GEMINI_LLM_MODEL = prevEnv;
      }
    }
  });

  it('tries up to 5 NVIDIA candidates (1-token test each) ignoring failed NVIDIA_LLM_MODEL and shows auto-selected green in Test all keys', async () => {
    const pool = new KeyPoolManager({
      keysByProvider: {
        nvidia_scenes: ['fake-nv-scenes'],
        nvidia_images: ['fake-nv-images'],
        gemini: ['fake-gemini'],
        deepgram: ['fake-dg'],
      },
    });

    const prevNvEnv = process.env.NVIDIA_LLM_MODEL;
    process.env.NVIDIA_LLM_MODEL = 'meta/retired-env-model';

    const originalFetch = globalThis.fetch;
    const nvidiaChatAttempts: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

      // NVIDIA /models
      if (url === 'https://integrate.api.nvidia.com/v1/models') {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'nvidia/nv-embedqa-e5-v5' },
              { id: 'google/gemma-3n-e4b-it' },
              { id: 'meta/llama-3.1-8b-instruct' },
              { id: 'google/gemma-2-9b-it' },
              { id: 'google/gemma-3-12b-it' },
              { id: 'nvidia/llama-3.1-nemotron-nano-8b-v1' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // NVIDIA /chat/completions: configured env returns 410, first 4 candidates return 410, 5th returns 200
      if (url === 'https://integrate.api.nvidia.com/v1/chat/completions') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string; max_tokens?: number };
        assert.equal(body.max_tokens, 1);
        nvidiaChatAttempts.push(body.model ?? '');
        if (nvidiaChatAttempts.length === 6) {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('Model retired', { status: 410 });
      }

      // Gemini /v1beta/models
      if (url.includes('/v1beta/models?key=')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-2.0-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.0-flash-lite', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Gemini generateContent
      if (url.includes(':generateContent?key=')) {
        if (url.includes('gemini-2.0-flash-lite:generateContent')) {
          return new Response(
            JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hi' }] } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('Model not found', { status: 404 });
      }

      // Deepgram projects
      if (url === 'https://api.deepgram.com/v1/projects') {
        return new Response(JSON.stringify({ projects: [] }), { status: 200 });
      }

      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    try {
      const report = await testAllConfiguredKeys(pool);
      assert.equal(report.results.length, 4);
      for (const item of report.results) {
        assert.equal(item.status, 'ok');
      }

      const nvScenesRes = report.results.find((r) => r.provider === 'nvidia_scenes');
      assert.ok(nvScenesRes);
      assert.equal(nvScenesRes.modelOutdated, true);
      assert.ok(nvScenesRes.activeModel);
      assert.equal(
        nvScenesRes.reason,
        `key OK, model outdated, auto-selected ${nvScenesRes.activeModel}`
      );
      // Initial failed env model + 5th discovered candidate succeeded
      assert.equal(nvidiaChatAttempts[0], 'meta/retired-env-model');
      assert.equal(nvidiaChatAttempts.length, 6);

      const nvSummary = report.poolStatus.providers.find((p) => p.provider === 'nvidia_scenes');
      assert.equal(nvSummary?.activeModel, nvScenesRes.activeModel);

      for (const p of report.poolStatus.providers) {
        assert.equal(p.cooldownCount, 0);
      }
    } finally {
      globalThis.fetch = originalFetch;
      if (prevNvEnv === undefined) {
        delete process.env.NVIDIA_LLM_MODEL;
      } else {
        process.env.NVIDIA_LLM_MODEL = prevNvEnv;
      }
    }
  });

  it('caches fallback NVIDIA image model on 404/410 without penalizing key', async () => {
    const pool = new KeyPoolManager({
      keysByProvider: {
        nvidia_scenes: [],
        nvidia_images: ['fake-img-key'],
        gemini: [],
        deepgram: [],
      },
    });

    const mockFetch = (async (url: string) => {
      if (url.endsWith('/black-forest-labs/flux.1-dev')) {
        return new Response('model deprecated', { status: 410 });
      }
      if (url.endsWith('/black-forest-labs/flux.1-schnell')) {
        return new Response(
          JSON.stringify({
            artifacts: [{ base64: Buffer.from('fake-png-bytes').toString('base64') }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    }) as unknown as typeof import('../src/utils/http.js').fetchWithRetry;

    const img = await generateImageWithFallbacks({
      prompt: 'soft pastel nursery',
      aspectRatio: '9:16',
      pool,
      fetchFn: mockFetch,
    });

    assert.equal(img.fallbackUsed, false);
    assert.equal(img.providerUsed, 'nvidia_images:black-forest-labs/flux.1-schnell');

    const cached = await getEffectiveModel('nvidia_images');
    assert.equal(cached.model, 'black-forest-labs/flux.1-schnell');
    assert.equal(cached.cachedRecord?.autoSelected, true);

    const status = await pool.getPoolStatus();
    const imgSummary = status.providers.find((p) => p.provider === 'nvidia_images');
    assert.equal(imgSummary?.cooldownCount, 0);
    assert.equal(imgSummary?.activeModel, 'black-forest-labs/flux.1-schnell');
  });
});
