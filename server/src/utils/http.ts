import { createLogger } from '../utils/logger.js';

export interface FetchRetryOptions {
  module: string;
  provider: string;
  keyIndex?: number;
  timeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options: FetchRetryOptions
): Promise<Response> {
  const logger = createLogger(options.module);
  const timeoutMs = options.timeoutMs ?? 60_000;
  const maxRetries = options.maxRetries ?? 3;
  const baseBackoffMs = options.baseBackoffMs ?? 600;

  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });
      clearTimeout(timer);

      const durationMs = Date.now() - startedAt;

      // Do not retry 4xx client/quota errors internally — caller handles key rotation on 429/402
      if (response.status < 500 || attempt === maxRetries) {
        logger.info('External API call completed', {
          module: options.module,
          provider: options.provider,
          keyIndex: options.keyIndex ?? null,
          durationMs,
          result: response.ok ? 'ok' : `http_${response.status}`,
          attempt,
        });
        return response;
      }

      logger.warn('External API 5xx response; backing off before retry', {
        module: options.module,
        provider: options.provider,
        keyIndex: options.keyIndex ?? null,
        durationMs,
        result: `http_${response.status}`,
        attempt,
      });
    } catch (error) {
      clearTimeout(timer);
      lastError = error;
      const durationMs = Date.now() - startedAt;
      logger.warn('External API network/timeout error', {
        module: options.module,
        provider: options.provider,
        keyIndex: options.keyIndex ?? null,
        durationMs,
        result: error instanceof Error ? error.name : 'network_error',
        error: error instanceof Error ? error.message : String(error),
        attempt,
      });

      if (attempt === maxRetries) {
        throw error;
      }
    }

    const delayMs = baseBackoffMs * Math.pow(2, attempt - 1);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  throw lastError instanceof Error ? lastError : new Error('External request failed after retries.');
}

export function isKeyRotationError(status: number, bodyText = ''): boolean {
  if (status === 429 || status === 402) return true;
  const lower = bodyText.toLowerCase();
  return (
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('quota') ||
    lower.includes('insufficient') ||
    lower.includes('payment required') ||
    lower.includes('resource_exhausted')
  );
}
