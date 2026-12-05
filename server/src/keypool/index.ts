import { KeyPoolManager } from './keyPoolManager.js';

export { KeyPoolManager } from './keyPoolManager.js';
export type { AcquiredKey, KeyPoolManagerOptions } from './types.js';
export { AllKeysExhaustedError } from '../utils/errors.js';

export const keyPoolManager = new KeyPoolManager();
