import { AllKeysExhaustedError, ConfigurationError, KeyPoolExhaustedError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { keyPoolManager, type KeyPoolManager } from '../keypool/index.js';
import { plannerConfig } from './config.js';
import {
  getActiveNvidiaModel,
  isModelNotFoundError,
  resolveAvailableNvidiaModel,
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
  error?: {
    message?: string;
    code?: string | number;
  };
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  error?: {
    message?: string;
    code?: number;
    status?: string;
  };
}

function isQuotaOrRateLimit(status: number, messageText: string): boolean {
  if (status === 429) return true;
  const lower = messageText.toLowerCase();
  return (
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('too many requests') ||
    lower.includes('resource_exhausted')
  );
}

export async function executeLlmPrompt(
  systemPrompt: string,
  userPrompt: string,
  pool: KeyPoolManager = keyPoolManager
): Promise<LlmExecutionResult> {
  const triedNvidiaKeyIndices = new Set<number>();
  const triedGeminiKeyIndices = new Set<number>();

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
          logger.warn('NVIDIA key pool exhausted or in cooldown; proceeding to Gemini fallback');
          break;
        }
        throw err;
      }

      if (triedNvidiaKeyIndices.has(acquired.keyIndex)) {
        // We have already attempted this slot in this request
        break;
      }
      triedNvidiaKeyIndices.add(acquired.keyIndex);

      const endpoint = `${plannerConfig.nvidiaBaseUrl.replace(/\/$/, '')}/chat/completions`;
      let currentModel = getActiveNvidiaModel();

      try {
        const payload = {
          model: currentModel,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.7,
          response_format: { type: 'json_object' },
        };

        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${acquired.key}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(payload),
        });

        const rawText = await res.text();

        // Check for 429 / Quota
        if (isQuotaOrRateLimit(res.status, rawText)) {
          logger.warn(`NVIDIA key index ${acquired.keyIndex} hit rate limit / quota (${res.status})`);
          await pool.reportFailure('nvidia_scenes', acquired.keyIndex);
          continue; // Try next key
        }

        // Check for Model Not Found (e.g. 404 or specific error)
        if (isModelNotFoundError(res.status, rawText)) {
          logger.warn(
            `NVIDIA model "${currentModel}" not found on NIM endpoint. Discovering available models...`
          );
          const discovered = await resolveAvailableNvidiaModel(
            acquired.key,
            plannerConfig.nvidiaBaseUrl
          );
          currentModel = discovered;

          // Retry with the discovered model
          const retryRes = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${acquired.key}`,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({ ...payload, model: currentModel }),
          });

          const retryRawText = await retryRes.text();
          if (isQuotaOrRateLimit(retryRes.status, retryRawText)) {
            logger.warn(`NVIDIA key index ${acquired.keyIndex} hit rate limit during model retry`);
            await pool.reportFailure('nvidia_scenes', acquired.keyIndex);
            continue;
          }

          if (retryRes.ok) {
            const data = JSON.parse(retryRawText) as NvidiaChatCompletionResponse;
            const content = data.choices?.[0]?.message?.content?.trim();
            if (content) {
              await pool.reportSuccess('nvidia_scenes', acquired.keyIndex);
              logger.info(`NVIDIA generation succeeded with discovered model "${currentModel}"`);
              return {
                content,
                provider: 'nvidia_scenes',
                model: currentModel,
              };
            }
          }

          logger.warn(`Model retry failed with status ${retryRes.status}: ${retryRawText}`);
          await pool.reportFailure('nvidia_scenes', acquired.keyIndex);
          continue;
        }

        if (res.ok) {
          const data = JSON.parse(rawText) as NvidiaChatCompletionResponse;
          const content = data.choices?.[0]?.message?.content?.trim();
          if (content) {
            await pool.reportSuccess('nvidia_scenes', acquired.keyIndex);
            logger.info(`NVIDIA generation succeeded with model "${currentModel}"`);
            return {
              content,
              provider: 'nvidia_scenes',
              model: currentModel,
            };
          }
        }

        logger.warn(`NVIDIA request error (${res.status}): ${rawText}`);
        await pool.reportFailure('nvidia_scenes', acquired.keyIndex);
      } catch (networkError) {
        logger.error('NVIDIA fetch failed with network error', {
          error: networkError instanceof Error ? networkError.message : String(networkError),
        });
        await pool.reportFailure('nvidia_scenes', acquired.keyIndex);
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
          logger.warn('Gemini key pool exhausted or in cooldown');
          break;
        }
        throw err;
      }

      if (triedGeminiKeyIndices.has(acquired.keyIndex)) {
        break;
      }
      triedGeminiKeyIndices.add(acquired.keyIndex);

      const geminiModel = plannerConfig.geminiDefaultModel;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${acquired.key}`;

      try {
        const payload = {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.7,
          },
        };

        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        const rawText = await res.text();

        if (isQuotaOrRateLimit(res.status, rawText)) {
          logger.warn(`Gemini key index ${acquired.keyIndex} hit quota/rate limit (${res.status})`);
          await pool.reportFailure('gemini', acquired.keyIndex);
          continue;
        }

        if (res.ok) {
          const data = JSON.parse(rawText) as GeminiGenerateContentResponse;
          const content = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (content) {
            await pool.reportSuccess('gemini', acquired.keyIndex);
            logger.info(`Gemini generation succeeded with model "${geminiModel}"`);
            return {
              content,
              provider: 'gemini',
              model: geminiModel,
            };
          }
        }

        logger.warn(`Gemini request failed (${res.status}): ${rawText}`);
        await pool.reportFailure('gemini', acquired.keyIndex);
      } catch (netErr) {
        logger.error('Gemini fetch failed with network error', {
          error: netErr instanceof Error ? netErr.message : String(netErr),
        });
        await pool.reportFailure('gemini', acquired.keyIndex);
      }
    }
  }

  // =========================================================================
  // 3. All configured providers exhausted
  // =========================================================================
  throw new AllKeysExhaustedError(
    'All available API keys for NVIDIA NIM and Gemini are exhausted, in cooldown, or not configured.'
  );
}
