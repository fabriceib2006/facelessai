export type ProviderErrorCategory =
  | 'rate_limit'
  | 'auth_invalid'
  | 'model_not_found'
  | 'bad_request'
  | 'server_error'
  | 'unknown';

export interface ProviderHttpErrorClassification {
  category: ProviderErrorCategory;
  cooldownMs: number;
  isDailyLimit: boolean;
  reason: string;
}

export const INVALID_KEY_COOLDOWN_MS = 10 * 60_000; // 10 minutes
export const PER_MINUTE_LIMIT_COOLDOWN_MS = 60_000; // 60 seconds

export function getMsUntilNextMidnightUtc(nowMs = Date.now()): number {
  const now = new Date(nowMs);
  const nextMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
    0
  );
  return Math.max(60_000, nextMidnight - nowMs);
}

export function classifyProviderHttpError(
  status: number,
  bodyText = '',
  nowMs = Date.now()
): ProviderHttpErrorClassification {
  const lower = bodyText.toLowerCase();

  // 404, 410, or retired/deprecated/missing model messages -> MODEL error, NOT a key problem
  if (
    status === 404 ||
    status === 410 ||
    lower.includes('not found') ||
    lower.includes('deprecated') ||
    lower.includes('retired') ||
    lower.includes('no longer') ||
    lower.includes('model_not_found') ||
    lower.includes('unknown model') ||
    lower.includes('no such model') ||
    lower.includes('unsupported model') ||
    lower.includes('resource_not_found') ||
    (lower.includes('does not exist') && lower.includes('model'))
  ) {
    return {
      category: 'model_not_found',
      cooldownMs: 0,
      isDailyLimit: false,
      reason: 'model not found or retired',
    };
  }

  // 429, 402, or clear quota / rate limit message -> exhausted
  const mentionsQuotaOrRate =
    lower.includes('rate limit') ||
    lower.includes('rate_limit') ||
    lower.includes('too many requests') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('insufficient') ||
    lower.includes('payment required') ||
    lower.includes('exceeded your current quota');

  if (status === 429 || status === 402 || mentionsQuotaOrRate) {
    const isDailyLimit =
      lower.includes('daily') ||
      lower.includes('per day') ||
      lower.includes('per_day') ||
      lower.includes('midnight') ||
      lower.includes('24h') ||
      lower.includes('requests_per_day');

    return {
      category: 'rate_limit',
      cooldownMs: isDailyLimit
        ? getMsUntilNextMidnightUtc(nowMs)
        : PER_MINUTE_LIMIT_COOLDOWN_MS,
      isDailyLimit,
      reason: isDailyLimit ? 'daily quota exceeded' : 'rate limited',
    };
  }

  // 401 or 403 with auth/permission message -> mark key "invalid" (10 min cooldown, NOT exhausted)
  const mentionsAuthError =
    lower.includes('unauthorized') ||
    lower.includes('unauthenticated') ||
    lower.includes('invalid api key') ||
    lower.includes('api key not valid') ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid key') ||
    lower.includes('incorrect api key') ||
    lower.includes('invalid credentials') ||
    lower.includes('authentication') ||
    lower.includes('permission') ||
    lower.includes('forbidden') ||
    lower.includes('access denied') ||
    lower.includes('expired') ||
    lower.includes('revoked');

  if (status === 401 || (status === 403 && (mentionsAuthError || !bodyText.trim()))) {
    return {
      category: 'auth_invalid',
      cooldownMs: INVALID_KEY_COOLDOWN_MS,
      isDailyLimit: false,
      reason: 'authentication failed',
    };
  }

  // 400 -> request problem, do not touch key state
  if (status === 400) {
    return {
      category: 'bad_request',
      cooldownMs: 0,
      isDailyLimit: false,
      reason: 'bad request',
    };
  }

  // 5xx -> server error, retry with backoff, do not mark key
  if (status >= 500) {
    return {
      category: 'server_error',
      cooldownMs: 0,
      isDailyLimit: false,
      reason: `server error (${status})`,
    };
  }

  return {
    category: 'unknown',
    cooldownMs: 0,
    isDailyLimit: false,
    reason: `http_${status}`,
  };
}
