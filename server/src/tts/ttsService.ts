import fs from 'node:fs/promises';
import path from 'node:path';
import type { Scene, Video } from '../../../shared/src/index.js';
import { channelsRepo, videosRepo } from '../db/repositories/index.js';
import { classifyProviderHttpError, keyPoolManager } from '../keypool/index.js';
import type { KeyPoolManager } from '../keypool/keyPoolManager.js';
import {
  AllKeysExhaustedError,
  ConfigurationError,
  KeyPoolExhaustedError,
  NotFoundError,
  PipelineStageError,
} from '../utils/errors.js';
import { probeAudioDuration } from '../utils/ffmpeg.js';
import { fetchWithRetry } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { ensureVideoWorkspace, fileExistsNonEmpty } from '../utils/workspace.js';
import { findVoiceOption, ttsConfig } from './config.js';

const logger = createLogger('tts-service');

export interface SceneTimingEntry {
  sceneIndex: number;
  durationSeconds: number;
  startOffsetSeconds: number;
  endOffsetSeconds: number;
}

export function computeSceneTimingTotals(scenes: Scene[]): {
  totalSeconds: number;
  timings: SceneTimingEntry[];
} {
  let cursor = 0;
  const timings: SceneTimingEntry[] = [];
  for (const scene of scenes) {
    const raw =
      typeof scene.actualSeconds === 'number' && scene.actualSeconds > 0
        ? scene.actualSeconds
        : scene.estimatedDurationSeconds;
    const durationSeconds = Math.max(0.1, Math.round(raw * 1000) / 1000);
    const startOffsetSeconds = Math.round(cursor * 1000) / 1000;
    cursor += durationSeconds;
    const endOffsetSeconds = Math.round(cursor * 1000) / 1000;
    timings.push({
      sceneIndex: scene.sceneIndex,
      durationSeconds,
      startOffsetSeconds,
      endOffsetSeconds,
    });
  }
  return {
    totalSeconds: Math.round(cursor * 1000) / 1000,
    timings,
  };
}

export async function synthesizeTextWithDeepgram(
  text: string,
  voiceId: string,
  pool: KeyPoolManager = keyPoolManager,
  fetchFn: typeof fetchWithRetry = fetchWithRetry
): Promise<Buffer> {
  const cleanText = text.trim();
  if (!cleanText) {
    throw new PipelineStageError('tts', 'Cannot synthesize empty narration text.', 400);
  }

  const configuredCount = pool.getConfiguredCounts().deepgram;
  if (configuredCount === 0) {
    throw new ConfigurationError(
      'No Deepgram API keys configured. Set DEEPGRAM_KEYS in environment variables.'
    );
  }

  const resolvedVoice = voiceId.trim() || ttsConfig.defaultVoiceId;
  const triedKeyIndices = new Set<number>();
  let lastFailureReason = 'Unknown Deepgram TTS failure';

  while (triedKeyIndices.size < configuredCount) {
    let acquired;
    try {
      acquired = await pool.getKey('deepgram');
    } catch (err) {
      if (err instanceof KeyPoolExhaustedError) {
        throw new AllKeysExhaustedError(await pool.buildDiagnosticSummary(['deepgram']));
      }
      throw err;
    }

    if (triedKeyIndices.has(acquired.keyIndex)) {
      break;
    }
    triedKeyIndices.add(acquired.keyIndex);

    const url = `${ttsConfig.speakEndpoint}?model=${encodeURIComponent(resolvedVoice)}`;
    try {
      const res = await fetchFn(
        url,
        {
          method: 'POST',
          headers: {
            Authorization: `Token ${acquired.key}`,
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify({ text: cleanText }),
        },
        {
          module: 'tts-service',
          provider: 'deepgram',
          keyIndex: acquired.keyIndex,
          timeoutMs: ttsConfig.timeoutMs,
          maxRetries: 3,
        }
      );

      if (res.ok) {
        const arrayBuf = await res.arrayBuffer();
        const buffer = Buffer.from(arrayBuf);
        if (buffer.length === 0) {
          lastFailureReason = 'Deepgram returned empty audio payload.';
          continue;
        }
        await pool.markSuccess('deepgram', acquired.keyIndex);
        return buffer;
      }

      const errBody = await res.text();
      lastFailureReason = `Deepgram TTS error (${res.status}): ${errBody.slice(0, 240)}`;
      const classified = classifyProviderHttpError(res.status, errBody);
      logger.warn('Deepgram TTS key failure', {
        provider: 'deepgram',
        keyIndex: acquired.keyIndex,
        status: res.status,
        category: classified.category,
      });

      if (classified.category === 'rate_limit') {
        await pool.markExhausted('deepgram', acquired.keyIndex, classified.cooldownMs, {
          httpStatus: res.status,
          reason: classified.reason,
        });
        continue;
      }

      if (classified.category === 'auth_invalid') {
        await pool.markInvalid('deepgram', acquired.keyIndex, res.status, classified.reason);
        continue;
      }

      // Non-key error (400 / 404 / 5xx) -> do NOT touch key state
      throw new PipelineStageError('tts', lastFailureReason, res.status);
    } catch (err) {
      if (err instanceof PipelineStageError) {
        throw err;
      }
      lastFailureReason = err instanceof Error ? err.message : String(err);
      // Network/timeout failure after retries: do not poison key state
      throw new PipelineStageError('tts', lastFailureReason, 502);
    }
  }

  const diagnostic = await pool.buildDiagnosticSummary(['deepgram']);
  throw new AllKeysExhaustedError(`${diagnostic} (${lastFailureReason})`);
}

export const ttsService = {
  async previewVoice(voiceId?: string, text?: string): Promise<Buffer> {
    const resolvedVoice = voiceId?.trim() || ttsConfig.defaultVoiceId;
    const voiceOption = findVoiceOption(resolvedVoice);
    const sample =
      text?.trim() ||
      voiceOption?.sampleSentence ||
      'This is a preview of your selected narrator voice for FacelessAI.';
    return synthesizeTextWithDeepgram(sample, resolvedVoice);
  },

  async synthesizeVideoScenes(
    videoId: string,
    options: { force?: boolean } = {}
  ): Promise<Video> {
    const video = await videosRepo.getById(videoId);
    if (!video) {
      throw new NotFoundError(`Video "${videoId}" not found.`);
    }
    if (!video.scenes || video.scenes.length === 0) {
      throw new PipelineStageError(
        'tts',
        'Video has no planned scenes. Run planner before TTS.',
        400
      );
    }

    const channel = await channelsRepo.getById(video.channelId);
    const voiceId = channel?.voiceId?.trim() || ttsConfig.defaultVoiceId;
    const workspace = await ensureVideoWorkspace(videoId);

    await videosRepo.update(videoId, {
      status: 'generating',
      failedStage: null,
      error: null,
      progress: {
        stage: 'tts',
        percent: 5,
        message: `Synthesizing ${video.scenes.length} scene audio tracks with ${voiceId}...`,
        updatedAt: Date.now(),
      },
    });

    const updatedScenes: Scene[] = [...video.scenes];

    try {
      for (let i = 0; i < updatedScenes.length; i += 1) {
        const scene = updatedScenes[i];
        const expectedPath = path.join(
          workspace.audioDir,
          `scene_${scene.sceneIndex}.${ttsConfig.outputExtension}`
        );

        const alreadyExists =
          !options.force &&
          typeof scene.actualSeconds === 'number' &&
          scene.actualSeconds > 0 &&
          (await fileExistsNonEmpty(scene.audioPath || expectedPath));

        if (alreadyExists) {
          logger.info('Skipping existing TTS scene audio (idempotent resume)', {
            videoId,
            sceneIndex: scene.sceneIndex,
            actualSeconds: scene.actualSeconds,
          });
          updatedScenes[i] = {
            ...scene,
            audioPath: scene.audioPath || expectedPath,
          };
          continue;
        }

        const audioBuffer = await synthesizeTextWithDeepgram(scene.narration, voiceId);
        await fs.writeFile(expectedPath, audioBuffer);
        const actualSeconds = await probeAudioDuration(expectedPath);

        updatedScenes[i] = {
          ...scene,
          audioPath: expectedPath,
          actualSeconds,
        };

        const percent = Math.min(95, Math.round(10 + ((i + 1) / updatedScenes.length) * 85));
        await videosRepo.update(videoId, {
          scenes: updatedScenes,
          progress: {
            stage: 'tts',
            percent,
            message: `Synthesized scene ${i + 1}/${updatedScenes.length} (${actualSeconds.toFixed(2)}s)`,
            updatedAt: Date.now(),
          },
        });
      }

      const { totalSeconds } = computeSceneTimingTotals(updatedScenes);
      const updated = await videosRepo.update(videoId, {
        scenes: updatedScenes,
        actualTotalSeconds: totalSeconds,
        progress: {
          stage: 'tts',
          percent: 100,
          message: `Completed TTS for ${updatedScenes.length} scenes (${totalSeconds.toFixed(2)}s total)`,
          updatedAt: Date.now(),
        },
      });

      logger.info('Completed TTS stage for video', {
        videoId,
        scenesCount: updatedScenes.length,
        actualTotalSeconds: totalSeconds,
      });

      return updated;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      await videosRepo.update(videoId, {
        status: 'failed',
        failedStage: 'tts',
        error: `[tts] ${msg}`,
        progress: {
          stage: 'tts',
          percent: 0,
          message: `Failed at TTS: ${msg}`,
          updatedAt: Date.now(),
        },
      });
      if (error instanceof PipelineStageError || error instanceof AllKeysExhaustedError || error instanceof ConfigurationError) {
        throw error;
      }
      throw new PipelineStageError('tts', msg);
    }
  },
};
