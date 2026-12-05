import {
  KEY_PROVIDERS,
  PROVIDER_META,
  type KeyPoolStatusResponse,
  type KeyProvider,
  type KeySlotClassification,
  type KeySlotStatus,
  type KeyState,
  type ProviderPoolSummary,
} from '../../../shared/src/index.js';
import { serverEnv } from '../config/env.js';
import { isFirebaseAdminReady } from '../db/firebase.js';
import { buildKeyStateId, keyStateRepo } from '../db/repositories/index.js';
import { ConfigurationError, KeyPoolExhaustedError, ValidationError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { INVALID_KEY_COOLDOWN_MS } from './classifier.js';
import { getAllModelSummaries } from './modelCache.js';
import type { AcquiredKey, KeyPoolManagerOptions } from './types.js';

const logger = createLogger('keypool');

const SHORT_PROVIDER_LABEL: Record<KeyProvider, string> = {
  nvidia_scenes: 'NVIDIA',
  nvidia_images: 'NVIDIA Images',
  gemini: 'Gemini',
  deepgram: 'Deepgram',
};

function formatUtcCooldownTime(timestampMs: number): string {
  const iso = new Date(timestampMs).toISOString();
  const hhmm = iso.slice(11, 16);
  return `${hhmm} UTC`;
}

export class KeyPoolManager {
  private readonly keysByProvider: Record<KeyProvider, string[]>;
  private readonly defaultCooldownMsOverride?: number;
  private readonly memoryState = new Map<string, KeyState>();

  constructor(options: KeyPoolManagerOptions = {}) {
    this.keysByProvider = {
      nvidia_images: options.keysByProvider?.nvidia_images ?? serverEnv.keyPool.nvidia_images,
      nvidia_scenes: options.keysByProvider?.nvidia_scenes ?? serverEnv.keyPool.nvidia_scenes,
      deepgram: options.keysByProvider?.deepgram ?? serverEnv.keyPool.deepgram,
      gemini: options.keysByProvider?.gemini ?? serverEnv.keyPool.gemini,
    };
    this.defaultCooldownMsOverride = options.defaultCooldownMs;
  }

  private getProviderKeys(provider: KeyProvider): string[] {
    if (!KEY_PROVIDERS.includes(provider)) {
      throw new ValidationError(`Unsupported key provider: "${String(provider)}".`);
    }
    return this.keysByProvider[provider] ?? [];
  }

  private async readState(provider: KeyProvider, keyIndex: number): Promise<KeyState> {
    const id = buildKeyStateId(provider, keyIndex);
    if (isFirebaseAdminReady()) {
      try {
        const stored = await keyStateRepo.get(provider, keyIndex);
        if (stored) {
          this.memoryState.set(id, stored);
          return stored;
        }
      } catch (error) {
        logger.warn('Failed reading keyState from Firestore; using in-memory fallback', {
          id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return (
      this.memoryState.get(id) ?? {
        id,
        provider,
        keyIndex,
        exhaustedUntil: null,
        failCount: 0,
        lastUsedAt: null,
        keyStatus: 'available',
        lastErrorCode: null,
        lastReason: null,
      }
    );
  }

  private async readProviderStates(provider: KeyProvider): Promise<Map<number, KeyState>> {
    const map = new Map<number, KeyState>();
    if (isFirebaseAdminReady()) {
      try {
        const rows = await keyStateRepo.list(provider);
        for (const row of rows) {
          map.set(row.keyIndex, row);
          this.memoryState.set(row.id, row);
        }
        return map;
      } catch (error) {
        logger.warn('Failed listing keyState from Firestore; using in-memory fallback', {
          provider,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    for (const state of this.memoryState.values()) {
      if (state.provider === provider) {
        map.set(state.keyIndex, state);
      }
    }
    return map;
  }

  private async writeState(state: Omit<KeyState, 'id'>): Promise<KeyState> {
    const id = buildKeyStateId(state.provider, state.keyIndex);
    const fullState: KeyState = {
      id,
      ...state,
      keyStatus: state.keyStatus ?? 'available',
      lastErrorCode: state.lastErrorCode ?? null,
      lastReason: state.lastReason ?? null,
    };
    this.memoryState.set(id, fullState);

    if (isFirebaseAdminReady()) {
      try {
        return await keyStateRepo.upsert(fullState);
      } catch (error) {
        logger.warn('Failed persisting keyState to Firestore; kept in memory', {
          id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return fullState;
  }

  /**
   * Returns a raw copy of keys for a provider for server-side health checks only.
   */
  getRawKeysForServerTest(provider: KeyProvider): string[] {
    return [...this.getProviderKeys(provider)];
  }

  /**
   * Returns the first configured API key for `provider` that is not currently in cooldown.
   */
  async getKey(provider: KeyProvider): Promise<AcquiredKey> {
    const keys = this.getProviderKeys(provider);
    if (keys.length === 0) {
      throw new ConfigurationError(
        `No API keys configured for "${provider}". Set ${PROVIDER_META[provider].envVar} in environment variables.`
      );
    }

    const now = Date.now();
    const states = await this.readProviderStates(provider);
    let earliestRetryAt: number | null = null;

    for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
      const state = states.get(keyIndex);
      const exhaustedUntil = state?.exhaustedUntil ?? null;

      if (exhaustedUntil === null || exhaustedUntil <= now) {
        await this.writeState({
          provider,
          keyIndex,
          exhaustedUntil: null,
          failCount: state?.failCount ?? 0,
          lastUsedAt: now,
          keyStatus: 'available',
          lastErrorCode: null,
          lastReason: null,
        });

        logger.debug('Assigned API key slot', { provider, keyIndex });
        return {
          provider,
          keyIndex,
          key: keys[keyIndex],
        };
      }

      if (earliestRetryAt === null || exhaustedUntil < earliestRetryAt) {
        earliestRetryAt = exhaustedUntil;
      }
    }

    logger.warn('All API key slots in cooldown', {
      provider,
      configuredCount: keys.length,
      earliestRetryAt,
    });
    throw new KeyPoolExhaustedError(provider, earliestRetryAt);
  }

  async markExhausted(
    provider: KeyProvider,
    keyIndex: number,
    cooldownMs?: number,
    meta?: { httpStatus?: number; reason?: string }
  ): Promise<KeyState> {
    const keys = this.getProviderKeys(provider);
    if (keyIndex < 0 || keyIndex >= keys.length) {
      throw new ValidationError(`Invalid keyIndex ${keyIndex} for provider "${provider}".`);
    }

    const existing = await this.readState(provider, keyIndex);
    const effectiveCooldown =
      cooldownMs ?? this.defaultCooldownMsOverride ?? PROVIDER_META[provider].defaultCooldownMs;
    const now = Date.now();
    const nextState: Omit<KeyState, 'id'> = {
      provider,
      keyIndex,
      exhaustedUntil: now + effectiveCooldown,
      failCount: existing.failCount + 1,
      lastUsedAt: now,
      keyStatus: 'exhausted',
      lastErrorCode: meta?.httpStatus ?? 429,
      lastReason: meta?.reason ?? 'rate limit / quota exhausted',
    };

    logger.warn('Marked API key slot exhausted', {
      provider,
      keyIndex,
      httpStatus: nextState.lastErrorCode,
      reason: nextState.lastReason,
      failCount: nextState.failCount,
      exhaustedUntil: nextState.exhaustedUntil,
    });

    return this.writeState(nextState);
  }

  async markInvalid(
    provider: KeyProvider,
    keyIndex: number,
    httpStatus = 401,
    reason = 'authentication failed',
    cooldownMs = INVALID_KEY_COOLDOWN_MS
  ): Promise<KeyState> {
    const keys = this.getProviderKeys(provider);
    if (keyIndex < 0 || keyIndex >= keys.length) {
      throw new ValidationError(`Invalid keyIndex ${keyIndex} for provider "${provider}".`);
    }

    const existing = await this.readState(provider, keyIndex);
    const now = Date.now();
    const effectiveCooldown = this.defaultCooldownMsOverride ?? cooldownMs;
    const nextState: Omit<KeyState, 'id'> = {
      provider,
      keyIndex,
      exhaustedUntil: now + effectiveCooldown,
      failCount: existing.failCount + 1,
      lastUsedAt: now,
      keyStatus: 'invalid',
      lastErrorCode: httpStatus,
      lastReason: reason,
    };

    logger.warn('Marked API key slot invalid (auth/permission failed)', {
      provider,
      keyIndex,
      httpStatus,
      reason,
      cooldownUntil: nextState.exhaustedUntil,
    });

    return this.writeState(nextState);
  }

  async reportFailure(
    provider: KeyProvider,
    keyIndex: number,
    cooldownMs?: number
  ): Promise<KeyState> {
    return this.markExhausted(provider, keyIndex, cooldownMs);
  }

  async markSuccess(provider: KeyProvider, keyIndex: number): Promise<KeyState> {
    const keys = this.getProviderKeys(provider);
    if (keyIndex < 0 || keyIndex >= keys.length) {
      throw new ValidationError(`Invalid keyIndex ${keyIndex} for provider "${provider}".`);
    }

    const existing = await this.readState(provider, keyIndex);
    return this.writeState({
      provider,
      keyIndex,
      exhaustedUntil: null,
      failCount: existing.failCount,
      lastUsedAt: Date.now(),
      keyStatus: 'available',
      lastErrorCode: null,
      lastReason: null,
    });
  }

  async reportSuccess(provider: KeyProvider, keyIndex: number): Promise<KeyState> {
    return this.markSuccess(provider, keyIndex);
  }

  async resetKey(provider: KeyProvider, keyIndex: number): Promise<KeyState> {
    const keys = this.getProviderKeys(provider);
    if (keyIndex < 0 || keyIndex >= keys.length) {
      throw new ValidationError(`Invalid keyIndex ${keyIndex} for provider "${provider}".`);
    }

    const existing = await this.readState(provider, keyIndex);
    logger.info('Reset API key slot cooldown', { provider, keyIndex });
    return this.writeState({
      provider,
      keyIndex,
      exhaustedUntil: null,
      failCount: 0,
      lastUsedAt: existing.lastUsedAt,
      keyStatus: 'available',
      lastErrorCode: null,
      lastReason: null,
    });
  }

  async resetAllCooldowns(): Promise<{ resetCount: number; poolStatus: KeyPoolStatusResponse }> {
    let resetCount = 0;
    for (const provider of KEY_PROVIDERS) {
      const keys = this.keysByProvider[provider];
      for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
        const existing = await this.readState(provider, keyIndex);
        await this.writeState({
          provider,
          keyIndex,
          exhaustedUntil: null,
          failCount: 0,
          lastUsedAt: existing.lastUsedAt,
          keyStatus: 'available',
          lastErrorCode: null,
          lastReason: null,
        });
        resetCount += 1;
      }
    }

    logger.info('Cleared all API key cooldown and error states', { resetCount });
    const poolStatus = await this.getPoolStatus();
    return { resetCount, poolStatus };
  }

  getConfiguredCounts(): Record<KeyProvider, number> {
    return {
      nvidia_images: this.keysByProvider.nvidia_images.length,
      nvidia_scenes: this.keysByProvider.nvidia_scenes.length,
      deepgram: this.keysByProvider.deepgram.length,
      gemini: this.keysByProvider.gemini.length,
    };
  }

  async buildDiagnosticSummary(providers: KeyProvider[] = [...KEY_PROVIDERS]): Promise<string> {
    const now = Date.now();
    const segments: string[] = [];

    for (const provider of providers) {
      const label = SHORT_PROVIDER_LABEL[provider];
      const keys = this.keysByProvider[provider] ?? [];
      if (keys.length === 0) {
        segments.push(`${label}: not configured (${PROVIDER_META[provider].envVar} empty).`);
        continue;
      }

      const states = await this.readProviderStates(provider);
      const slotDescriptions: string[] = [];

      for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
        const state = states.get(keyIndex);
        const exhaustedUntil = state?.exhaustedUntil ?? null;
        const inCooldown = exhaustedUntil !== null && exhaustedUntil > now;
        const keyNum = keyIndex + 1;

        if (!inCooldown) {
          slotDescriptions.push(keys.length === 1 ? 'ready' : `key ${keyNum} ready`);
        } else if (state?.keyStatus === 'invalid') {
          const code = state.lastErrorCode ?? 401;
          const reason = state.lastReason || 'authentication failed';
          slotDescriptions.push(`key ${keyNum} rejected (${code} ${reason})`);
        } else {
          const untilLabel = formatUtcCooldownTime(exhaustedUntil);
          const extra =
            state?.lastReason && state.lastReason !== 'rate limit / quota exhausted'
              ? ` (${state.lastReason})`
              : '';
          slotDescriptions.push(`key ${keyNum} in cooldown until ${untilLabel}${extra}`);
        }
      }

      const noun = keys.length === 1 ? '1 key configured' : `${keys.length} keys configured`;
      segments.push(`${label}: ${noun}, ${slotDescriptions.join(', ')}.`);
    }

    return segments.join(' ');
  }

  /**
   * Returns sanitized pool telemetry for every provider. Never exposes raw API keys.
   */
  async getPoolStatus(): Promise<KeyPoolStatusResponse> {
    const now = Date.now();
    const providers: ProviderPoolSummary[] = [];
    const modelSummaries = await getAllModelSummaries();

    for (const provider of KEY_PROVIDERS) {
      const keys = this.keysByProvider[provider];
      const states = await this.readProviderStates(provider);
      const slots: KeySlotStatus[] = [];
      let availableCount = 0;
      let cooldownCount = 0;

      for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
        const state = states.get(keyIndex);
        const exhaustedUntil = state?.exhaustedUntil ?? null;
        const inCooldown = exhaustedUntil !== null && exhaustedUntil > now;
        const keyStatus: KeySlotClassification = inCooldown
          ? state?.keyStatus === 'invalid'
            ? 'invalid'
            : 'exhausted'
          : 'available';

        if (inCooldown) {
          cooldownCount += 1;
        } else {
          availableCount += 1;
        }

        slots.push({
          id: buildKeyStateId(provider, keyIndex),
          provider,
          keyIndex,
          status: inCooldown ? 'cooldown' : 'available',
          keyStatus,
          exhaustedUntil: inCooldown ? exhaustedUntil : null,
          failCount: state?.failCount ?? 0,
          lastUsedAt: state?.lastUsedAt ?? null,
          lastErrorCode: inCooldown ? (state?.lastErrorCode ?? null) : null,
          lastReason: inCooldown ? (state?.lastReason ?? null) : null,
        });
      }

      const modelMeta = modelSummaries[provider];
      providers.push({
        provider,
        label: PROVIDER_META[provider].label,
        envVar: PROVIDER_META[provider].envVar,
        configuredCount: keys.length,
        availableCount,
        cooldownCount,
        slots,
        activeModel: modelMeta?.activeModel ?? null,
        defaultModel: modelMeta?.defaultModel ?? null,
        modelAutoSelected: Boolean(modelMeta?.autoSelected),
        modelUpdatedAt: modelMeta?.updatedAt ?? null,
      });
    }

    return {
      updatedAt: now,
      providers,
    };
  }
}
