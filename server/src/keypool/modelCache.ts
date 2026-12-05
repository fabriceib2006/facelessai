import {
  modelsConfigRepo,
  type CachedProviderModelRecord,
  type ModelCacheSlot,
} from '../db/repositories/index.js';
import { isFirebaseAdminReady } from '../db/firebase.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('model-cache');

export const MODEL_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const inMemoryCache = new Map<ModelCacheSlot, CachedProviderModelRecord>();
let loadedFromFirestore = false;

export function getConfiguredDefaultModel(slot: ModelCacheSlot): string {
  switch (slot) {
    case 'nvidia_scenes':
      return process.env.NVIDIA_LLM_MODEL?.trim() || 'meta/llama-3.1-70b-instruct';
    case 'gemini':
      return process.env.GEMINI_LLM_MODEL?.trim() || 'gemini-2.5-flash';
    case 'nvidia_images':
      return process.env.NVIDIA_IMAGE_MODEL?.trim() || 'black-forest-labs/flux.1-dev';
    case 'gemini_image':
      return process.env.GEMINI_IMAGE_MODEL?.trim() || 'gemini-3.1-flash-lite-image';
    case 'deepgram':
      return process.env.DEEPGRAM_VOICE?.trim() || 'aura-asteria-en';
  }
}

export function isExplicitEnvModelConfigured(slot: ModelCacheSlot): string | null {
  switch (slot) {
    case 'nvidia_scenes':
      return process.env.NVIDIA_LLM_MODEL?.trim() || null;
    case 'gemini':
      return process.env.GEMINI_LLM_MODEL?.trim() || null;
    case 'nvidia_images':
      return process.env.NVIDIA_IMAGE_MODEL?.trim() || null;
    case 'gemini_image':
      return process.env.GEMINI_IMAGE_MODEL?.trim() || null;
    case 'deepgram':
      return process.env.DEEPGRAM_VOICE?.trim() || null;
  }
}

function isFreshRecord(record: CachedProviderModelRecord | undefined, nowMs = Date.now()): boolean {
  if (!record || typeof record.model !== 'string' || !record.model.trim()) return false;
  if (typeof record.updatedAt !== 'number') return false;
  return nowMs - record.updatedAt < MODEL_CACHE_TTL_MS;
}

async function ensureLoadedFromFirestore(): Promise<void> {
  if (loadedFromFirestore || !isFirebaseAdminReady()) {
    return;
  }
  loadedFromFirestore = true;
  try {
    const doc = await modelsConfigRepo.getAll();
    const now = Date.now();
    const slots: ModelCacheSlot[] = [
      'nvidia_scenes',
      'gemini',
      'nvidia_images',
      'gemini_image',
      'deepgram',
    ];
    for (const slot of slots) {
      const rec = doc[slot];
      if (rec && isFreshRecord(rec, now) && !inMemoryCache.has(slot)) {
        inMemoryCache.set(slot, rec);
      }
    }
  } catch (error) {
    logger.warn('Failed loading config/models from Firestore; using defaults/in-memory cache', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function getCachedModelRecord(
  slot: ModelCacheSlot,
  nowMs = Date.now()
): Promise<CachedProviderModelRecord | null> {
  await ensureLoadedFromFirestore();
  const rec = inMemoryCache.get(slot);
  if (!isFreshRecord(rec, nowMs)) {
    if (rec) {
      inMemoryCache.delete(slot);
    }
    return null;
  }
  return rec!;
}

export async function getEffectiveModel(slot: ModelCacheSlot): Promise<{
  model: string;
  cachedRecord: CachedProviderModelRecord | null;
  configuredDefault: string;
}> {
  const configuredDefault = getConfiguredDefaultModel(slot);
  const cachedRecord = await getCachedModelRecord(slot);
  return {
    model: cachedRecord?.model ?? configuredDefault,
    cachedRecord,
    configuredDefault,
  };
}

export async function saveWorkingModel(
  slot: ModelCacheSlot,
  model: string,
  options?: { autoSelected?: boolean; previousModel?: string | null }
): Promise<CachedProviderModelRecord> {
  const configuredDefault = getConfiguredDefaultModel(slot);
  const entry: CachedProviderModelRecord = {
    model,
    updatedAt: Date.now(),
    autoSelected: options?.autoSelected ?? model !== configuredDefault,
    previousModel: options?.previousModel ?? configuredDefault,
    configuredDefault,
  };

  inMemoryCache.set(slot, entry);

  if (isFirebaseAdminReady()) {
    try {
      await modelsConfigRepo.setSlot(slot, entry);
      logger.info('Cached working model in Firestore config/models (24h TTL)', {
        slot,
        model,
        autoSelected: Boolean(entry.autoSelected),
      });
    } catch (error) {
      logger.warn('Failed saving working model to Firestore config/models; kept in memory', {
        slot,
        model,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return entry;
}

export async function getAllModelSummaries(): Promise<
  Record<
    ModelCacheSlot,
    {
      activeModel: string;
      defaultModel: string;
      autoSelected: boolean;
      updatedAt: number | null;
    }
  >
> {
  await ensureLoadedFromFirestore();
  const slots: ModelCacheSlot[] = [
    'nvidia_scenes',
    'gemini',
    'nvidia_images',
    'gemini_image',
    'deepgram',
  ];

  const out = {} as Record<
    ModelCacheSlot,
    {
      activeModel: string;
      defaultModel: string;
      autoSelected: boolean;
      updatedAt: number | null;
    }
  >;

  const now = Date.now();
  for (const slot of slots) {
    const defaultModel = getConfiguredDefaultModel(slot);
    const cached = inMemoryCache.get(slot);
    const fresh = isFreshRecord(cached, now) ? cached! : null;
    out[slot] = {
      activeModel: fresh?.model ?? defaultModel,
      defaultModel,
      autoSelected: Boolean(fresh?.autoSelected),
      updatedAt: fresh?.updatedAt ?? null,
    };
  }
  return out;
}

export function resetModelCacheForTests(): void {
  inMemoryCache.clear();
  loadedFromFirestore = false;
}
