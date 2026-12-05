import {
  KEY_PROVIDERS,
  PROVIDER_META,
  type KeyProvider,
  type KeyTestAllResponse,
  type KeyTestResultItem,
  type KeyTestStatus,
} from '../../../shared/src/index.js';
import { imagesConfig } from '../images/config.js';
import { plannerConfig } from '../planner/config.js';
import {
  discoverGeminiGenerateContentModels,
  discoverNvidiaChatModels,
  discoverNvidiaImageModels,
  setActiveGeminiModel,
  setActiveNvidiaModel,
} from '../planner/modelResolver.js';
import { ttsConfig } from '../tts/config.js';
import { createLogger } from '../utils/logger.js';
import { classifyProviderHttpError } from './classifier.js';
import type { KeyPoolManager } from './keyPoolManager.js';
import {
  getEffectiveModel,
  isExplicitEnvModelConfigured,
  saveWorkingModel,
} from './modelCache.js';

const logger = createLogger('key-tester');

interface SingleProbeOutcome {
  ok: boolean;
  httpCode: number | null;
  bodyText: string;
  networkError?: string;
  activeModel?: string | null;
  modelOutdated?: boolean;
}

async function timedFetch(
  url: string,
  init: RequestInit,
  timeoutMs = 15_000
): Promise<SingleProbeOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    clearTimeout(timer);
    const bodyText = await res.text().catch(() => '');
    return { ok: res.ok, httpCode: res.status, bodyText };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      httpCode: null,
      bodyText: '',
      networkError: err instanceof Error ? err.message : String(err),
    };
  }
}

async function probeNvidiaScenesKey(key: string): Promise<SingleProbeOutcome> {
  const baseUrl = plannerConfig.nvidiaBaseUrl.replace(/\/$/, '');
  const endpoint = `${baseUrl}/chat/completions`;
  const effective = await getEffectiveModel('nvidia_scenes');
  const startingModel = effective.model;

  const runCompletion = (modelName: string) =>
    timedFetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: modelName,
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 1,
      }),
    });

  let outcome = await runCompletion(startingModel);
  if (outcome.ok) {
    setActiveNvidiaModel(startingModel);
    if (!effective.cachedRecord) {
      await saveWorkingModel('nvidia_scenes', startingModel, {
        autoSelected: startingModel !== plannerConfig.nvidiaDefaultModel,
        previousModel: plannerConfig.nvidiaDefaultModel,
      });
    }
    return {
      ...outcome,
      activeModel: startingModel,
      modelOutdated: Boolean(effective.cachedRecord?.autoSelected),
    };
  }

  if (outcome.httpCode !== null) {
    const classified = classifyProviderHttpError(outcome.httpCode, outcome.bodyText);
    if (classified.category === 'model_not_found') {
      const explicitEnv = isExplicitEnvModelConfigured('nvidia_scenes');
      if (explicitEnv && explicitEnv === startingModel) {
        logger.warn(
          'Configured NVIDIA_LLM_MODEL failed during key test; falling back to automatic discovery',
          { configuredModel: explicitEnv, status: outcome.httpCode }
        );
      }

      const tried = new Set<string>([startingModel.toLowerCase()]);
      const candidates = await discoverNvidiaChatModels(key, baseUrl, tried, 5);

      for (const candidate of candidates.slice(0, 5)) {
        if (tried.has(candidate.toLowerCase())) continue;
        tried.add(candidate.toLowerCase());

        const candOutcome = await runCompletion(candidate);
        if (candOutcome.ok) {
          setActiveNvidiaModel(candidate);
          await saveWorkingModel('nvidia_scenes', candidate, {
            autoSelected: true,
            previousModel: startingModel,
          });
          return {
            ...candOutcome,
            activeModel: candidate,
            modelOutdated: true,
          };
        }

        outcome = candOutcome;
        if (candOutcome.httpCode !== null) {
          const candClass = classifyProviderHttpError(candOutcome.httpCode, candOutcome.bodyText);
          if (candClass.category === 'auth_invalid' || candClass.category === 'rate_limit') {
            break;
          }
        }
      }
    }
  }

  return outcome;
}

async function probeNvidiaImagesKey(key: string): Promise<SingleProbeOutcome> {
  const effective = await getEffectiveModel('nvidia_images');
  const modelsUrl = `${plannerConfig.nvidiaBaseUrl.replace(/\/$/, '')}/models`;
  const outcome = await timedFetch(modelsUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
    },
  });

  if (outcome.ok) {
    if (!effective.cachedRecord) {
      await saveWorkingModel('nvidia_images', effective.model, {
        autoSelected: effective.model !== imagesConfig.nvidiaDefaultModel,
        previousModel: imagesConfig.nvidiaDefaultModel,
      });
    }
    return {
      ...outcome,
      activeModel: effective.model,
      modelOutdated: Boolean(effective.cachedRecord?.autoSelected),
    };
  }

  // Fallback to checking the image endpoint if /models returns 404 or 410
  if (outcome.httpCode !== null && classifyProviderHttpError(outcome.httpCode, outcome.bodyText).category === 'model_not_found') {
    const queue = Array.from(
      new Set([effective.model, ...imagesConfig.preferredNvidiaModels])
    );
    const tried = new Set<string>();
    let lastOutcome = outcome;

    for (let i = 0; i < queue.length; i += 1) {
      const model = queue[i];
      if (tried.has(model.toLowerCase())) continue;
      tried.add(model.toLowerCase());

      const imgUrl = `${imagesConfig.nvidiaImageBaseUrl.replace(/\/$/, '')}/${model}`;
      lastOutcome = await timedFetch(imgUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          prompt: 'blue sky',
          width: 512,
          height: 512,
          steps: 1,
        }),
      });

      if (lastOutcome.ok) {
        const switched = model !== effective.model;
        await saveWorkingModel('nvidia_images', model, {
          autoSelected: switched || Boolean(effective.cachedRecord?.autoSelected),
          previousModel: effective.model,
        });
        return {
          ...lastOutcome,
          activeModel: model,
          modelOutdated: switched || Boolean(effective.cachedRecord?.autoSelected),
        };
      }

      if (lastOutcome.httpCode !== null) {
        const cls = classifyProviderHttpError(lastOutcome.httpCode, lastOutcome.bodyText);
        if (cls.category === 'model_not_found') {
          if (i === 0) {
            const extra = await discoverNvidiaImageModels(key);
            for (const em of extra) {
              if (!queue.includes(em)) queue.push(em);
            }
          }
          continue;
        }
      }
      break;
    }
    return lastOutcome;
  }

  return outcome;
}

async function probeGeminiKey(key: string): Promise<SingleProbeOutcome> {
  const effective = await getEffectiveModel('gemini');
  const startingModel = effective.model;

  const runGenerate = (modelName: string) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(key)}`;
    return timedFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
        generationConfig: { maxOutputTokens: 1 },
      }),
    });
  };

  let outcome = await runGenerate(startingModel);
  if (outcome.ok) {
    setActiveGeminiModel(startingModel);
    if (!effective.cachedRecord) {
      await saveWorkingModel('gemini', startingModel, {
        autoSelected: startingModel !== plannerConfig.geminiDefaultModel,
        previousModel: plannerConfig.geminiDefaultModel,
      });
    }
    return {
      ...outcome,
      activeModel: startingModel,
      modelOutdated: Boolean(effective.cachedRecord?.autoSelected),
    };
  }

  if (outcome.httpCode !== null) {
    const classified = classifyProviderHttpError(outcome.httpCode, outcome.bodyText);
    if (classified.category === 'model_not_found') {
      const explicitEnv = isExplicitEnvModelConfigured('gemini');
      if (explicitEnv && explicitEnv === startingModel) {
        logger.warn(
          'Configured GEMINI_LLM_MODEL failed during key test; falling back to automatic discovery',
          { configuredModel: explicitEnv, status: outcome.httpCode }
        );
      }

      const tried = new Set<string>([startingModel.toLowerCase()]);
      const candidates = await discoverGeminiGenerateContentModels(key, tried, 4);

      for (const candidate of candidates) {
        if (tried.has(candidate.toLowerCase())) continue;
        tried.add(candidate.toLowerCase());

        const candOutcome = await runGenerate(candidate);
        if (candOutcome.ok) {
          setActiveGeminiModel(candidate);
          await saveWorkingModel('gemini', candidate, {
            autoSelected: true,
            previousModel: startingModel,
          });
          return {
            ...candOutcome,
            activeModel: candidate,
            modelOutdated: true,
          };
        }

        outcome = candOutcome;
        if (candOutcome.httpCode !== null) {
          const candClass = classifyProviderHttpError(candOutcome.httpCode, candOutcome.bodyText);
          if (candClass.category !== 'model_not_found') {
            break;
          }
        } else {
          break;
        }
      }
    }
  }

  return outcome;
}

async function probeDeepgramKey(key: string): Promise<SingleProbeOutcome> {
  const projectsOutcome = await timedFetch('https://api.deepgram.com/v1/projects', {
    method: 'GET',
    headers: {
      Authorization: `Token ${key}`,
      Accept: 'application/json',
    },
  });

  // Some Deepgram TTS keys have speak-only scope (403 on /v1/projects); verify with minimal TTS request
  if (projectsOutcome.httpCode === 403) {
    const speakUrl = `${ttsConfig.speakEndpoint}?model=${encodeURIComponent(ttsConfig.defaultVoiceId)}`;
    const ttsOutcome = await timedFetch(speakUrl, {
      method: 'POST',
      headers: {
        Authorization: `Token ${key}`,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({ text: 'ok' }),
    });
    return {
      ...ttsOutcome,
      activeModel: ttsConfig.defaultVoiceId,
      modelOutdated: false,
    };
  }

  return {
    ...projectsOutcome,
    activeModel: ttsConfig.defaultVoiceId,
    modelOutdated: false,
  };
}

async function testSingleKey(
  pool: KeyPoolManager,
  provider: KeyProvider,
  keyIndex: number,
  rawKey: string
): Promise<KeyTestResultItem> {
  const startedAt = Date.now();
  let outcome: SingleProbeOutcome;

  if (provider === 'nvidia_scenes') {
    outcome = await probeNvidiaScenesKey(rawKey);
  } else if (provider === 'nvidia_images') {
    outcome = await probeNvidiaImagesKey(rawKey);
  } else if (provider === 'gemini') {
    outcome = await probeGeminiKey(rawKey);
  } else {
    outcome = await probeDeepgramKey(rawKey);
  }

  const latencyMs = Date.now() - startedAt;
  const providerLabel = PROVIDER_META[provider].label;

  if (outcome.ok) {
    await pool.resetKey(provider, keyIndex);
    const reason =
      outcome.modelOutdated && outcome.activeModel
        ? `key OK, model outdated, auto-selected ${outcome.activeModel}`
        : 'Ready (verified)';

    logger.info('Live key test succeeded', {
      provider,
      keyIndex,
      httpStatus: outcome.httpCode,
      activeModel: outcome.activeModel ?? null,
      modelOutdated: Boolean(outcome.modelOutdated),
      latencyMs,
    });
    return {
      provider,
      providerLabel,
      index: keyIndex,
      status: 'ok',
      httpCode: outcome.httpCode,
      latencyMs,
      reason,
      activeModel: outcome.activeModel ?? null,
      modelOutdated: Boolean(outcome.modelOutdated),
    };
  }

  if (outcome.networkError) {
    logger.warn('Live key test network error', {
      provider,
      keyIndex,
      reason: outcome.networkError,
      latencyMs,
    });
    return {
      provider,
      providerLabel,
      index: keyIndex,
      status: 'error',
      httpCode: null,
      latencyMs,
      reason: `Network error: ${outcome.networkError}`,
    };
  }

  const statusCode = outcome.httpCode ?? 0;
  const classified = classifyProviderHttpError(statusCode, outcome.bodyText);
  let testStatus: KeyTestStatus = 'error';

  // Never put a key in cooldown for model errors
  if (classified.category === 'auth_invalid') {
    testStatus = 'invalid';
    await pool.markInvalid(provider, keyIndex, statusCode, classified.reason);
  } else if (classified.category === 'rate_limit') {
    testStatus = 'rate_limited';
    await pool.markExhausted(provider, keyIndex, classified.cooldownMs, {
      httpStatus: statusCode,
      reason: classified.reason,
    });
  }

  logger.warn('Live key test failed', {
    provider,
    keyIndex,
    httpStatus: statusCode,
    status: testStatus,
    reason: classified.reason,
    latencyMs,
  });

  return {
    provider,
    providerLabel,
    index: keyIndex,
    status: testStatus,
    httpCode: outcome.httpCode,
    latencyMs,
    reason: classified.reason,
    activeModel: outcome.activeModel ?? null,
    modelOutdated: Boolean(outcome.modelOutdated),
  };
}

export async function testAllConfiguredKeys(pool: KeyPoolManager): Promise<KeyTestAllResponse> {
  const tasks: Array<Promise<KeyTestResultItem>> = [];

  for (const provider of KEY_PROVIDERS) {
    const keys = pool.getRawKeysForServerTest(provider);
    for (let idx = 0; idx < keys.length; idx += 1) {
      tasks.push(testSingleKey(pool, provider, idx, keys[idx]));
    }
  }

  const results = await Promise.all(tasks);
  const poolStatus = await pool.getPoolStatus();

  return {
    testedAt: Date.now(),
    results,
    poolStatus,
  };
}
