import { createLogger } from '../utils/logger.js';
import { plannerConfig } from './config.js';

const logger = createLogger('model-resolver');

let inMemoryActiveNvidiaModel: string = plannerConfig.nvidiaDefaultModel;
let modelResolvedFromRemote = false;

export function getActiveNvidiaModel(): string {
  return inMemoryActiveNvidiaModel;
}

export function setActiveNvidiaModel(model: string): void {
  inMemoryActiveNvidiaModel = model;
}

export function isModelNotFoundError(status: number, responseBody: string): boolean {
  if (status === 404) return true;
  const lower = responseBody.toLowerCase();
  return (
    lower.includes('model not found') ||
    lower.includes('model_not_found') ||
    lower.includes('does not exist') ||
    lower.includes('unknown model') ||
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

/**
 * Resolves available models from the NVIDIA endpoint when a requested model is missing.
 * Selects the first match from PREFERRED_NVIDIA_MODELS, or the first instruct/chat model.
 */
export async function resolveAvailableNvidiaModel(
  apiKey: string,
  baseUrl: string = plannerConfig.nvidiaBaseUrl
): Promise<string> {
  const url = `${baseUrl.replace(/\/$/, '')}/models`;
  logger.info(`Fetching available NVIDIA models from ${url}`);

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
    });

    if (!res.ok) {
      const errText = await res.text();
      logger.warn(`Failed querying /models (${res.status}): ${errText}`);
      return inMemoryActiveNvidiaModel;
    }

    const json = (await res.json()) as NvidiaModelsResponse;
    const availableIds = (json.data ?? [])
      .map((item) => (typeof item.id === 'string' ? item.id : item.name))
      .filter((id): id is string => Boolean(id));

    if (availableIds.length === 0) {
      logger.warn('NVIDIA /models returned empty model list; retaining current model', {
        current: inMemoryActiveNvidiaModel,
      });
      return inMemoryActiveNvidiaModel;
    }

    // 1. Check preferred list in priority order
    for (const preferred of plannerConfig.preferredNvidiaModels) {
      const match = availableIds.find((id) => id.toLowerCase() === preferred.toLowerCase());
      if (match) {
        inMemoryActiveNvidiaModel = match;
        modelResolvedFromRemote = true;
        logger.info(`Resolved NVIDIA model from preferred list: "${match}"`, {
          availableCount: availableIds.length,
        });
        return match;
      }
    }

    // 2. Pick the first model that contains "instruct" or "chat"
    const instructModel = availableIds.find((id) => {
      const lower = id.toLowerCase();
      return lower.includes('instruct') || lower.includes('chat');
    });

    if (instructModel) {
      inMemoryActiveNvidiaModel = instructModel;
      modelResolvedFromRemote = true;
      logger.info(`Resolved first available instruct model: "${instructModel}"`);
      return instructModel;
    }

    // 3. Fallback to first available model
    const fallback = availableIds[0];
    inMemoryActiveNvidiaModel = fallback;
    modelResolvedFromRemote = true;
    logger.info(`Resolved fallback model: "${fallback}"`);
    return fallback;
  } catch (error) {
    logger.error('Network error resolving NVIDIA models list', {
      error: error instanceof Error ? error.message : String(error),
    });
    return inMemoryActiveNvidiaModel;
  }
}
