import { createLogger } from '../utils/logger.js';
import { plannerConfig } from './config.js';

const logger = createLogger('model-resolver');

let inMemoryActiveNvidiaModel: string = plannerConfig.nvidiaDefaultModel;
let inMemoryActiveGeminiModel: string = plannerConfig.geminiDefaultModel;

export function getActiveNvidiaModel(): string {
  return inMemoryActiveNvidiaModel;
}

export function setActiveNvidiaModel(model: string): void {
  inMemoryActiveNvidiaModel = model;
}

export function getActiveGeminiModel(): string {
  return inMemoryActiveGeminiModel;
}

export function setActiveGeminiModel(model: string): void {
  inMemoryActiveGeminiModel = model;
}

export function isModelNotFoundError(status: number, responseBody: string): boolean {
  if (status === 404 || status === 410) return true;
  const lower = responseBody.toLowerCase();
  return (
    lower.includes('not found') ||
    lower.includes('deprecated') ||
    lower.includes('retired') ||
    lower.includes('no longer') ||
    lower.includes('model_not_found') ||
    lower.includes('does not exist') ||
    lower.includes('unknown model') ||
    lower.includes('no such model') ||
    lower.includes('unsupported model') ||
    lower.includes('resource_not_found')
  );
}

interface NvidiaModelItem {
  id?: string;
  name?: string;
}

interface NvidiaModelsResponse {
  data?: NvidiaModelItem[];
}

interface GeminiModelItem {
  name?: string;
  supportedGenerationMethods?: string[];
}

interface GeminiModelsResponse {
  models?: GeminiModelItem[];
}

export function parseNvidiaParamBillions(modelId: string): number | null {
  const lower = modelId.toLowerCase();
  const moeMatch = lower.match(/(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*b\b/);
  if (moeMatch) {
    const experts = Number.parseFloat(moeMatch[1]);
    const each = Number.parseFloat(moeMatch[2]);
    if (Number.isFinite(experts) && Number.isFinite(each)) {
      return experts * each;
    }
  }
  const match = lower.match(/(?:^|[-_/:])(\d+(?:\.\d+)?)\s*b(?:$|[-_/:])/);
  if (match) {
    const val = Number.parseFloat(match[1]);
    return Number.isFinite(val) ? val : null;
  }
  return null;
}

const NVIDIA_NON_CHAT_KEYWORDS = [
  'embed',
  'rerank',
  'parse',
  'transcribe',
  'asr',
  'tts',
  'vision-only',
  'guard',
  'safety',
  'retriever',
  'image',
  'flux',
  'diffusion',
  'clip',
  'reward',
  'ocr',
  'whisper',
  'speech',
  'stable-diffusion',
  'sdxl',
  'sd-3',
] as const;

export function isNvidiaChatCapableModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return !NVIDIA_NON_CHAT_KEYWORDS.some((kw) => lower.includes(kw));
}

export function isSmallFastNvidiaModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  if (
    lower.includes('bolt') ||
    lower.includes('nano') ||
    lower.includes('mini') ||
    lower.includes('flash') ||
    lower.includes('small')
  ) {
    return true;
  }
  return /(?:^|[^0-9])(8b|9b|12b|e4b)(?:$|[^a-z0-9])/.test(lower);
}

function hasChatOrInstructHint(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return (
    lower.includes('instruct') ||
    lower.includes('chat') ||
    /(?:^|[-_/:])it(?:$|[-_/:])/.test(lower)
  );
}

export function selectNvidiaChatCandidates(
  availableIds: string[],
  excludeModels: Set<string> = new Set(),
  limit = 5
): string[] {
  const normalizedExcludes = new Set(Array.from(excludeModels).map((m) => m.toLowerCase()));
  const filtered = Array.from(
    new Set(
      availableIds
        .map((id) => id.trim())
        .filter((id) => id.length > 0 && !normalizedExcludes.has(id.toLowerCase()))
        .filter((id) => isNvidiaChatCapableModel(id))
    )
  );

  const ranked = [...filtered].sort((a, b) => {
    const smallFastA = isSmallFastNvidiaModel(a) ? 0 : 1;
    const smallFastB = isSmallFastNvidiaModel(b) ? 0 : 1;
    if (smallFastA !== smallFastB) return smallFastA - smallFastB;

    const chatHintA = hasChatOrInstructHint(a) ? 0 : 1;
    const chatHintB = hasChatOrInstructHint(b) ? 0 : 1;
    if (chatHintA !== chatHintB) return chatHintA - chatHintB;

    const sizeA = parseNvidiaParamBillions(a);
    const sizeB = parseNvidiaParamBillions(b);
    if (sizeA !== null && sizeB !== null && sizeA !== sizeB) {
      return sizeA - sizeB;
    }
    if (sizeA !== null && sizeB === null) return -1;
    if (sizeA === null && sizeB !== null) return 1;

    return a.localeCompare(b);
  });

  if (ranked.length > 0) {
    return ranked.slice(0, limit);
  }

  return [
    'meta/llama-3.1-8b-instruct',
    'google/gemma-2-9b-it',
    ...plannerConfig.preferredNvidiaModels,
  ]
    .filter((m, idx, arr) => arr.indexOf(m) === idx)
    .filter((m) => !normalizedExcludes.has(m.toLowerCase()))
    .slice(0, limit);
}

/**
 * Queries GET {base}/models, keeps chat-capable models, prefers small/fast ones first,
 * and returns up to 5 candidate model IDs. Never touches API key state.
 */
export async function discoverNvidiaChatModels(
  apiKey: string,
  baseUrl: string = plannerConfig.nvidiaBaseUrl,
  excludeModels: Set<string> = new Set(),
  limit = 5
): Promise<string[]> {
  const url = `${baseUrl.replace(/\/$/, '')}/models`;
  logger.info(`Discovering NVIDIA chat models from ${url}`);

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      logger.warn(`Failed querying NVIDIA /models (${res.status}): ${errText.slice(0, 180)}`);
      return selectNvidiaChatCandidates([], excludeModels, limit);
    }

    const json = (await res.json()) as NvidiaModelsResponse;
    const availableIds = (json.data ?? [])
      .map((item) => (typeof item.id === 'string' ? item.id : item.name))
      .filter((id): id is string => Boolean(id));

    const candidates = selectNvidiaChatCandidates(availableIds, excludeModels, limit);
    logger.info('Resolved NVIDIA candidate chat models', {
      totalAvailable: availableIds.length,
      selectedCandidates: candidates,
    });
    return candidates;
  } catch (error) {
    logger.warn('Network error querying NVIDIA /models for discovery', {
      error: error instanceof Error ? error.message : String(error),
    });
    return selectNvidiaChatCandidates([], excludeModels, limit);
  }
}

/**
 * Discovers NVIDIA image models if listed on GET {base}/models.
 */
export async function discoverNvidiaImageModels(
  apiKey: string,
  baseUrl: string = plannerConfig.nvidiaBaseUrl
): Promise<string[]> {
  const url = `${baseUrl.replace(/\/$/, '')}/models`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as NvidiaModelsResponse;
    return (json.data ?? [])
      .map((item) => (typeof item.id === 'string' ? item.id : item.name))
      .filter((id): id is string => Boolean(id))
      .filter((id) => {
        const lower = id.toLowerCase();
        return (
          lower.includes('flux') ||
          lower.includes('stable-diffusion') ||
          lower.includes('sdxl') ||
          lower.includes('sd-3') ||
          lower.includes('imagen')
        );
      });
  } catch {
    return [];
  }
}

function extractGeminiVersion(modelId: string): number {
  const match = modelId.toLowerCase().match(/gemini-(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function selectGeminiGenerateContentCandidates(
  models: GeminiModelItem[],
  excludeModels: Set<string> = new Set(),
  limit = 4
): string[] {
  const normalizedExcludes = new Set(Array.from(excludeModels).map((m) => m.toLowerCase()));

  const eligible = Array.from(
    new Set(
      models
        .filter(
          (item) =>
            Array.isArray(item.supportedGenerationMethods) &&
            item.supportedGenerationMethods.includes('generateContent')
        )
        .map((item) => (item.name ?? '').replace(/^models\//, '').trim())
        .filter((id) => id.length > 0 && !normalizedExcludes.has(id.toLowerCase()))
        .filter((id) => {
          const lower = id.toLowerCase();
          if (!lower.includes('gemini')) return false;
          if (
            lower.includes('preview') ||
            lower.includes('experimental') ||
            lower.includes('-exp') ||
            /\bexp\b/.test(lower) ||
            lower.includes('tts') ||
            lower.includes('image') ||
            lower.includes('embedding') ||
            lower.includes('robotics') ||
            lower.includes('computer-use') ||
            lower.includes('audio')
          ) {
            return false;
          }
          return true;
        })
    )
  );

  const ranked = [...eligible].sort((a, b) => {
    const la = a.toLowerCase();
    const lb = b.toLowerCase();

    const tierA = la.includes('flash-lite') ? 0 : la.includes('flash') ? 1 : 2;
    const tierB = lb.includes('flash-lite') ? 0 : lb.includes('flash') ? 1 : 2;
    if (tierA !== tierB) return tierA - tierB;

    const verA = extractGeminiVersion(la);
    const verB = extractGeminiVersion(lb);
    if (verA !== verB) return verB - verA;

    // Prefer stable concise alias (no numeric -001 or dated suffix) over snapshot tags
    const hasSuffixA = /-\d{3,}$|-\d{2}-\d{2}$|-latest$/.test(la) ? 1 : 0;
    const hasSuffixB = /-\d{3,}$|-\d{2}-\d{2}$|-latest$/.test(lb) ? 1 : 0;
    if (hasSuffixA !== hasSuffixB) return hasSuffixA - hasSuffixB;

    return a.length - b.length || a.localeCompare(b);
  });

  return ranked.slice(0, limit);
}

/**
 * Calls GET https://generativelanguage.googleapis.com/v1beta/models with the key,
 * keeps generateContent models, prefers "flash-lite" then "flash",
 * excludes preview/experimental/tts/image/embedding, and returns up to 4 candidates.
 * Never logs key values or alters key state.
 */
export async function discoverGeminiGenerateContentModels(
  apiKey: string,
  excludeModels: Set<string> = new Set(),
  limit = 4
): Promise<string[]> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
  logger.info('Discovering Gemini models supporting generateContent from /v1beta/models');

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      logger.warn(`Failed querying Gemini /v1beta/models (${res.status}): ${errText.slice(0, 180)}`);
      return [];
    }

    const json = (await res.json()) as GeminiModelsResponse;
    const candidates = selectGeminiGenerateContentCandidates(
      json.models ?? [],
      excludeModels,
      limit
    );
    logger.info('Resolved Gemini candidate models', {
      totalAvailable: (json.models ?? []).length,
      selectedCandidates: candidates,
    });
    return candidates;
  } catch (error) {
    logger.warn('Network error querying Gemini /v1beta/models for discovery', {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

/**
 * Resolves single best available NVIDIA model (kept for compatibility with existing callers).
 */
export async function resolveAvailableNvidiaModel(
  apiKey: string,
  baseUrl: string = plannerConfig.nvidiaBaseUrl,
  excludeModel?: string
): Promise<string> {
  const excludeSet = excludeModel ? new Set([excludeModel]) : new Set<string>();
  const candidates = await discoverNvidiaChatModels(apiKey, baseUrl, excludeSet, 4);
  const chosen = candidates[0] ?? inMemoryActiveNvidiaModel;
  inMemoryActiveNvidiaModel = chosen;
  return chosen;
}
