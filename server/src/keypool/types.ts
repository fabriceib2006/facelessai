import type { KeyProvider } from '../../../shared/src/index.js';

export interface AcquiredKey {
  provider: KeyProvider;
  keyIndex: number;
  key: string;
}

export interface KeyPoolManagerOptions {
  keysByProvider?: Partial<Record<KeyProvider, string[]>>;
  defaultCooldownMs?: number;
}
