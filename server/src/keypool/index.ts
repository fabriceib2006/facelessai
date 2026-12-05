import { KeyPoolManager } from './keyPoolManager.js';

export { KeyPoolManager } from './keyPoolManager.js';
export {
  classifyProviderHttpError,
  getMsUntilNextMidnightUtc,
  INVALID_KEY_COOLDOWN_MS,
  PER_MINUTE_LIMIT_COOLDOWN_MS,
  type ProviderErrorCategory,
  type ProviderHttpErrorClassification,
} from './classifier.js';
export {
  getAllModelSummaries,
  getCachedModelRecord,
  getConfiguredDefaultModel,
  getEffectiveModel,
  isExplicitEnvModelConfigured,
  MODEL_CACHE_TTL_MS,
  resetModelCacheForTests,
  saveWorkingModel,
} from './modelCache.js';
export type { AcquiredKey, KeyPoolManagerOptions } from './types.js';
export { AllKeysExhaustedError } from '../utils/errors.js';

export const keyPoolManager = new KeyPoolManager();
