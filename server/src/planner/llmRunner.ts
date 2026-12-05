import {
  classifyProviderHttpError,
  getEffectiveModel,
  isExplicitEnvModelConfigured,
  keyPoolManager,
  saveWorkingModel,
  type KeyPoolManager,
} from '../keypool/index.js';
import {
  AllKeysExhaustedError,
  AppError,
  ConfigurationError,
  KeyPoolExhaustedError,
} from '../utils/errors.js';
import { fetchWithRetry } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { plannerConfig } from './config.js';
import {
  discoverGeminiGenerateContentModels,
  discoverNvidiaChatModels,
  setActiveGeminiModel,
  setActiveNvidiaModel,
} from './modelResolver.js';

const logger = createLogger('llm-runner');

export interface LlmExecutionResult {
  content: string;
  provider: 'nvidia_scenes' | 'gemini';
  model: string;
}

interface NvidiaChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
}

function summarizeBody(rawText: string): string {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, 180) || 'empty response';
}

export async function executeLlmPrompt(
  systemPrompt: string,
  userPrompt: string,
  pool: KeyPoolManager = keyPoolManager
): Promise<LlmExecutionResult> {
  const triedNvidiaKeyIndices = new Set<number>();
  const triedGeminiKeyIndices = new Set<number>();
  let anyKeyPenalizedOrExhausted = false;
  let lastUpstreamFailure: { status?: number; message: string } | null = null;

  // =========================================================================
  // 1. Primary Provider: NVIDIA NIM (OpenAI-compatible) via "nvidia_scenes"
  // =========================================================================
  const nvidiaConfigured = pool.getConfiguredCounts().nvidia_scenes;
  if (nvidiaConfigured > 0) {
    logger.info(`Attempting generation with NVIDIA NIM (${nvidiaConfigured} keys configured)`);

    while (triedNvidiaKeyIndices.size < nvidiaConfigured) {
      let acquired;
      try {
        acquired = await pool.getKey('nvidia_scenes');
      } catch (err) {
        if (err instanceof KeyPoolExhaustedError || err instanceof ConfigurationError) {
          anyKeyPenalizedOrExhausted = true;
          logger.warn('NVIDIA key pool exhausted or in cooldown; proceeding to Gemini fallback');
          break;
        }
        throw err;
      }

      if (triedNvidiaKeyIndices.has(acquired.keyIndex)) {
        break;
      }
      triedNvidiaKeyIndices.add(acquired.keyIndex);

      const endpoint = `${plannerConfig.nvidiaBaseUrl.replace(/\/$/, '')}/chat/completions`;
      const effectiveNvidia = await getEffectiveModel('nvidia_scenes');
      const initialModel = effectiveNvidia.model;

      const callNvidia = async (model: string, maxRetries = 3): Promise<Response> => {
        const payload = {
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.7,
          response_format: { type: 'json_object' },
        };
        return fetchWithRetry(
          endpoint,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${acquired.key}`,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify(payload),
          },
          {
            module: 'llm-runner',
            provider: 'nvidia_scenes',
            keyIndex: acquired.keyIndex,
            timeoutMs: 60_000,
            maxRetries,
          }
        );
      };

      try {
        let currentModel = initialModel;
        let res = await callNvidia(currentModel, 3);
        let rawText = await res.text();
        let classified = classifyProviderHttpError(res.status, rawText);

        // Model error (404/410/deprecated/retired/not found) -> NEVER mark key; discover & try up to 4 candidates (1 request each)
        if (!res.ok && classified.category === 'model_not_found') {
          const explicitEnvModel = isExplicitEnvModelConfigured('nvidia_scenes');
          if (explicitEnvModel && explicitEnvModel === currentModel) {
            logger.warn(
              'Configured NVIDIA_LLM_MODEL failed with model error; falling back to automatic discovery',
              { configuredModel: explicitEnvModel, status: res.status }
            );
          } else {
            logger.warn(
              `NVIDIA model "${currentModel}" unavailable (${res.status}). Discovering replacement chat/instruct models...`
            );
          }

          const triedModels = new Set<string>([currentModel.toLowerCase()]);
          const candidates = await discoverNvidiaChatModels(
            acquired.key,
            plannerConfig.nvidiaBaseUrl,
            triedModels,
            5
          );

          let resolvedSuccess = false;
          for (const candidate of candidates.slice(0, 5)) {
            if (triedModels.has(candidate.toLowerCase())) continue;
            triedModels.add(candidate.toLowerCase());
            currentModel = candidate;

            res = await callNvidia(candidate, 1);
            rawText = await res.text();
            classified = classifyProviderHttpError(res.status, rawText);

            if (res.ok) {
              const data = JSON.parse(rawText) as NvidiaChatCompletionResponse;
              const content = data.choices?.[0]?.message?.content?.trim();
              if (content) {
                setActiveNvidiaModel(candidate);
                await saveWorkingModel('nvidia_scenes', candidate, {
                  autoSelected: true,
                  previousModel: initialModel,
                });
                await pool.markSuccess('nvidia_scenes', acquired.keyIndex);
                logger.info(`NVIDIA generation succeeded with auto-selected model "${candidate}"`);
                return {
                  content,
                  provider: 'nvidia_scenes',
                  model: candidate,
                };
              }
            }

            if (classified.category === 'rate_limit' || classified.category === 'auth_invalid') {
              resolvedSuccess = false;
              break;
            }
          }

          if (resolvedSuccess) {
            break;
          }
        } else if (res.ok) {
          const data = JSON.parse(rawText) as NvidiaChatCompletionResponse;
          const content = data.choices?.[0]?.message?.content?.trim();
          if (content) {
            setActiveNvidiaModel(currentModel);
            if (!effectiveNvidia.cachedRecord) {
              await saveWorkingModel('nvidia_scenes', currentModel, {
                autoSelected: currentModel !== plannerConfig.nvidiaDefaultModel,
                previousModel: plannerConfig.nvidiaDefaultModel,
              });
            }
            await pool.markSuccess('nvidia_scenes', acquired.keyIndex);
            logger.info(`NVIDIA generation succeeded with model "${currentModel}"`);
            return {
              content,
              provider: 'nvidia_scenes',
              model: currentModel,
            };
          }
          lastUpstreamFailure = { status: res.status, message: 'NVIDIA returned empty completion content' };
          continue;
        }

        if (classified.category === 'rate_limit') {
          anyKeyPenalizedOrExhausted = true;
          logger.warn(
            `NVIDIA key index ${acquired.keyIndex} exhausted/rate-limited (${res.status}): ${classified.reason}`
          );
          await pool.markExhausted('nvidia_scenes', acquired.keyIndex, classified.cooldownMs, {
            httpStatus: res.status,
            reason: classified.reason,
          });
          continue;
        }

        if (classified.category === 'auth_invalid') {
          anyKeyPenalizedOrExhausted = true;
          logger.warn(
            `NVIDIA key index ${acquired.keyIndex} failed authentication (${res.status}): ${classified.reason}`
          );
          await pool.markInvalid('nvidia_scenes', acquired.keyIndex, res.status, classified.reason);
          continue;
        }

        // 400 / 404 / 410 / 5xx -> NEVER mark key state
        logger.warn(
          `NVIDIA request error (${res.status}, ${classified.category}); leaving key state untouched: ${summarizeBody(rawText)}`
        );
        lastUpstreamFailure = {
          status: res.status,
          message: `NVIDIA HTTP ${res.status}: ${summarizeBody(rawText)}`,
        };
      } catch (networkError) {
        const msg = networkError instanceof Error ? networkError.message : String(networkError);
        logger.error('NVIDIA fetch failed with network error (key state untouched)', {
          keyIndex: acquired.keyIndex,
          error: msg,
        });
        lastUpstreamFailure = { message: `NVIDIA network error: ${msg}` };
      }
    }
  } else {
    logger.info('No NVIDIA NIM keys configured; falling back to Gemini if available');
  }

  // =========================================================================
  // 2. Secondary Provider: Gemini via "gemini" key pool (if configured)
  // =========================================================================
  const geminiConfigured = pool.getConfiguredCounts().gemini;
  if (geminiConfigured > 0) {
    logger.info(`Attempting generation with Gemini (${geminiConfigured} keys configured)`);

    while (triedGeminiKeyIndices.size < geminiConfigured) {
      let acquired;
      try {
        acquired = await pool.getKey('gemini');
      } catch (err) {
        if (err instanceof KeyPoolExhaustedError || err instanceof ConfigurationError) {
          anyKeyPenalizedOrExhausted = true;
          logger.warn('Gemini key pool exhausted or in cooldown');
          break;
        }
        throw err;
      }

      if (triedGeminiKeyIndices.has(acquired.keyIndex)) {
        break;
      }
      triedGeminiKeyIndices.add(acquired.keyIndex);

      const effectiveGemini = await getEffectiveModel('gemini');
      const initialModel = effectiveGemini.model;

      const callGemini = async (model: string, maxRetries = 3): Promise<Response> => {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(acquired.key)}`;
        const payload = {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.7,
          },
        };
        return fetchWithRetry(
          url,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
          {
            module: 'llm-runner',
            provider: 'gemini',
            keyIndex: acquired.keyIndex,
            timeoutMs: 60_000,
            maxRetries,
          }
        );
      };

      try {
        let currentModel = initialModel;
        let res = await callGemini(currentModel, 3);
        let rawText = await res.text();
        let classified = classifyProviderHttpError(res.status, rawText);

        // Model error -> NEVER penalize key; call /v1beta/models and pick flash-lite > flash (excluding preview/exp/tts/image/embedding)
        if (!res.ok && classified.category === 'model_not_found') {
          const explicitEnvModel = isExplicitEnvModelConfigured('gemini');
          if (explicitEnvModel && explicitEnvModel === currentModel) {
            logger.warn(
              'Configured GEMINI_LLM_MODEL failed with model error; falling back to automatic discovery',
              { configuredModel: explicitEnvModel, status: res.status }
            );
          } else {
            logger.warn(
              `Gemini model "${currentModel}" unavailable (${res.status}). Querying Gemini /v1beta/models...`
            );
          }

          const triedModels = new Set<string>([currentModel.toLowerCase()]);
          const candidates = await discoverGeminiGenerateContentModels(
            acquired.key,
            triedModels,
            4
          );

          for (const candidate of candidates) {
            if (triedModels.has(candidate.toLowerCase())) continue;
            triedModels.add(candidate.toLowerCase());
            currentModel = candidate;

            res = await callGemini(candidate, 1);
            rawText = await res.text();
            classified = classifyProviderHttpError(res.status, rawText);

            if (res.ok) {
              const data = JSON.parse(rawText) as GeminiGenerateContentResponse;
              const content = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
              if (content) {
                setActiveGeminiModel(candidate);
                await saveWorkingModel('gemini', candidate, {
                  autoSelected: true,
                  previousModel: initialModel,
                });
                await pool.markSuccess('gemini', acquired.keyIndex);
                logger.info(`Gemini generation succeeded with auto-selected model "${candidate}"`);
                return {
                  content,
                  provider: 'gemini',
                  model: candidate,
                };
              }
            }

            if (classified.category === 'rate_limit' || classified.category === 'auth_invalid') {
              break;
            }
            if (classified.category !== 'model_not_found') {
              break;
            }
          }
        } else if (res.ok) {
          const data = JSON.parse(rawText) as GeminiGenerateContentResponse;
          const content = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (content) {
            setActiveGeminiModel(currentModel);
            if (!effectiveGemini.cachedRecord) {
              await saveWorkingModel('gemini', currentModel, {
                autoSelected: currentModel !== plannerConfig.geminiDefaultModel,
                previousModel: plannerConfig.geminiDefaultModel,
              });
            }
            await pool.markSuccess('gemini', acquired.keyIndex);
            logger.info(`Gemini generation succeeded with model "${currentModel}"`);
            return {
              content,
              provider: 'gemini',
              model: currentModel,
            };
          }
          lastUpstreamFailure = { status: res.status, message: 'Gemini returned empty candidate text' };
          continue;
        }

        if (classified.category === 'rate_limit') {
          anyKeyPenalizedOrExhausted = true;
          logger.warn(
            `Gemini key index ${acquired.keyIndex} exhausted/rate-limited (${res.status}): ${classified.reason}`
          );
          await pool.markExhausted('gemini', acquired.keyIndex, classified.cooldownMs, {
            httpStatus: res.status,
            reason: classified.reason,
          });
          continue;
        }

        if (classified.category === 'auth_invalid') {
          anyKeyPenalizedOrExhausted = true;
          logger.warn(
            `Gemini key index ${acquired.keyIndex} failed authentication (${res.status}): ${classified.reason}`
          );
          await pool.markInvalid('gemini', acquired.keyIndex, res.status, classified.reason);
          continue;
        }

        // 400 / 404 / 410 / 5xx -> NEVER mark key state
        logger.warn(
          `Gemini request error (${res.status}, ${classified.category}); leaving key state untouched: ${summarizeBody(rawText)}`
        );
        lastUpstreamFailure = {
          status: res.status,
          message: `Gemini HTTP ${res.status}: ${summarizeBody(rawText)}`,
        };
      } catch (netErr) {
        const msg = netErr instanceof Error ? netErr.message : String(netErr);
        logger.error('Gemini fetch failed with network error (key state untouched)', {
          keyIndex: acquired.keyIndex,
          error: msg,
        });
        lastUpstreamFailure = { message: `Gemini network error: ${msg}` };
      }
    }
  }

  // =========================================================================
  // 3. Build detailed per-provider diagnostics
  // =========================================================================
  const diagnostic = await pool.buildDiagnosticSummary(['nvidia_scenes', 'gemini']);

  if (!anyKeyPenalizedOrExhausted && lastUpstreamFailure && (nvidiaConfigured > 0 || geminiConfigured > 0)) {
    throw new AppError(
      'UPSTREAM_PROVIDER_ERROR',
      `${diagnostic} Request failed: ${lastUpstreamFailure.message}`,
      lastUpstreamFailure.status && lastUpstreamFailure.status >= 400 && lastUpstreamFailure.status < 500
        ? lastUpstreamFailure.status
        : 502
    );
  }

  throw new AllKeysExhaustedError(diagnostic);
}
