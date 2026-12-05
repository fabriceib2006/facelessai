import dotenv from 'dotenv';
import { KEY_PROVIDERS, PROVIDER_META, type KeyProvider } from '../../../shared/src/index.js';
import { createLogger } from '../utils/logger.js';

dotenv.config();

const logger = createLogger('env-config');

export interface ServerEnvConfig {
  port: number;
  nodeEnv: string;
  allowedOrigin: string | null;
  firebaseServiceAccountRaw: string | null;
  youtubeClientId: string | null;
  youtubeClientSecret: string | null;
  keyPool: Record<KeyProvider, string[]>;
}

export function parseCommaSeparatedKeys(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(',')
    .map((entry) =>
      entry
        .replace(/[\r\n]+/g, '')
        .trim()
        .replace(/^['"\s]+|['"\s]+$/g, '')
        .trim()
    )
    .filter(
      (entry) =>
        entry.length > 0 &&
        entry !== 'key1' &&
        entry !== 'key2' &&
        entry !== 'MY_GEMINI_API_KEY'
    );
}

export function loadServerEnv(): ServerEnvConfig {
  const parsedPort = Number.parseInt(process.env.PORT ?? '3000', 10);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;

  const keyPool: Record<KeyProvider, string[]> = {
    nvidia_images: [],
    nvidia_scenes: [],
    deepgram: [],
    gemini: [],
  };

  for (const provider of KEY_PROVIDERS) {
    const envVar = PROVIDER_META[provider].envVar;
    keyPool[provider] = parseCommaSeparatedKeys(process.env[envVar]);
  }

  // Also accept AI Studio's injected GEMINI_API_KEY as a Gemini key, in addition to GEMINI_KEYS
  for (const extraGeminiKey of parseCommaSeparatedKeys(process.env.GEMINI_API_KEY)) {
    if (!keyPool.gemini.includes(extraGeminiKey)) {
      keyPool.gemini.push(extraGeminiKey);
    }
  }

  const youtubeClientId = process.env.YOUTUBE_CLIENT_ID?.trim() || null;
  const youtubeClientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim() || null;

  logger.info('Loaded server environment configuration', {
    port,
    hasFirebaseServiceAccount: Boolean(process.env.FIREBASE_SERVICE_ACCOUNT?.trim()),
    hasYoutubeOAuth: Boolean(youtubeClientId && youtubeClientSecret),
    keyCounts: {
      nvidia_images: keyPool.nvidia_images.length,
      nvidia_scenes: keyPool.nvidia_scenes.length,
      deepgram: keyPool.deepgram.length,
      gemini: keyPool.gemini.length,
    },
  });

  return {
    port,
    nodeEnv: process.env.NODE_ENV ?? 'development',
    allowedOrigin: process.env.ALLOWED_ORIGIN?.trim() || null,
    firebaseServiceAccountRaw: process.env.FIREBASE_SERVICE_ACCOUNT?.trim() || null,
    youtubeClientId,
    youtubeClientSecret,
    keyPool,
  };
}

export const serverEnv = loadServerEnv();
