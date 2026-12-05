import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_CHANNEL_FORMAT,
  type AspectRatio,
  type CaptionWord,
  type Scene,
  type Video,
} from '../../../shared/src/index.js';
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
import { fetchWithRetry } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { ensureVideoWorkspace, fileExistsNonEmpty } from '../utils/workspace.js';
import { alignScriptWithDeepgramWords } from './aligner.js';
import {
  formatCaptionPreviewText,
  generateAssSubtitleContent,
  groupWordsIntoCues,
} from './assGenerator.js';
import { captionsConfig } from './config.js';

const logger = createLogger('captions-service');

interface DeepgramListenResponse {
  results?: {
    channels?: Array<{
      alternatives?: Array<{
        words?: Array<{
          word?: string;
          punctuated_word?: string;
          start?: number;
          end?: number;
          confidence?: number;
        }>;
      }>;
    }>;
  };
}

export async function transcribeAudioWithDeepgram(
  audioBuffer: Buffer,
  language = 'en',
  pool: KeyPoolManager = keyPoolManager,
  fetchFn: typeof fetchWithRetry = fetchWithRetry
): Promise<CaptionWord[]> {
  const configuredCount = pool.getConfiguredCounts().deepgram;
  if (configuredCount === 0) {
    throw new ConfigurationError(
      'No Deepgram API keys configured. Set DEEPGRAM_KEYS in environment variables.'
    );
  }

  const triedKeys = new Set<number>();
  let lastError = 'Unknown Deepgram STT error';

  while (triedKeys.size < configuredCount) {
    let acquired;
    try {
      acquired = await pool.getKey('deepgram');
    } catch (err) {
      if (err instanceof KeyPoolExhaustedError) {
        throw new AllKeysExhaustedError(await pool.buildDiagnosticSummary(['deepgram']));
      }
      throw err;
    }

    if (triedKeys.has(acquired.keyIndex)) break;
    triedKeys.add(acquired.keyIndex);

    const normLang = language.trim().toLowerCase().split(/[-_]/)[0] || 'en';
    const url = `${captionsConfig.deepgramListenUrl}?model=${encodeURIComponent(
      captionsConfig.deepgramSttModel
    )}&smart_format=true&punctuate=true&language=${encodeURIComponent(normLang)}`;

    try {
      const res = await fetchFn(
        url,
        {
          method: 'POST',
          headers: {
            Authorization: `Token ${acquired.key}`,
            'Content-Type': 'audio/mpeg',
          },
          body: new Uint8Array(audioBuffer),
        },
        {
          module: 'captions-service',
          provider: 'deepgram',
          keyIndex: acquired.keyIndex,
          timeoutMs: captionsConfig.timeoutMs,
          maxRetries: 3,
        }
      );

      if (res.ok) {
        const json = (await res.json()) as DeepgramListenResponse;
        const rawWords = json.results?.channels?.[0]?.alternatives?.[0]?.words ?? [];
        await pool.markSuccess('deepgram', acquired.keyIndex);

        return rawWords
          .filter((w) => typeof w.word === 'string' && typeof w.start === 'number' && typeof w.end === 'number')
          .map((w) => ({
            word: (w.punctuated_word || w.word || '').trim(),
            start: w.start!,
            end: w.end!,
            confidence: w.confidence,
          }));
      }

      const body = await res.text();
      lastError = `Deepgram STT error (${res.status}): ${body.slice(0, 240)}`;
      const classified = classifyProviderHttpError(res.status, body);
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

      throw new PipelineStageError('captions', lastError, res.status);
    } catch (err) {
      if (err instanceof PipelineStageError) throw err;
      lastError = err instanceof Error ? err.message : String(err);
      throw new PipelineStageError('captions', lastError, 502);
    }
  }

  const diagnostic = await pool.buildDiagnosticSummary(['deepgram']);
  throw new AllKeysExhaustedError(`${diagnostic} (${lastError})`);
}

export const captionsService = {
  async generateVideoCaptions(
    videoId: string,
    options: { force?: boolean } = {}
  ): Promise<Video> {
    const video = await videosRepo.getById(videoId);
    if (!video) {
      throw new NotFoundError(`Video "${videoId}" not found.`);
    }
    if (!video.scenes || video.scenes.length === 0) {
      throw new PipelineStageError('captions', 'Video has no scenes.', 400);
    }

    const channel = await channelsRepo.getById(video.channelId);
    const isShort = (channel?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
    const aspectRatio: AspectRatio = isShort ? '9:16' : (channel?.aspectRatio ?? '16:9');
    const language = channel?.language || 'en';
    const workspace = await ensureVideoWorkspace(videoId);
    const assPath = path.join(workspace.captionsDir, 'captions.ass');

    if (
      !options.force &&
      video.captions &&
      video.captions.cues.length > 0 &&
      (await fileExistsNonEmpty(video.captions.assPath || assPath))
    ) {
      logger.info('Skipping captions stage (idempotent resume)', { videoId });
      return video;
    }

    await videosRepo.update(videoId, {
      status: 'generating',
      failedStage: null,
      error: null,
      progress: {
        stage: 'captions',
        percent: 5,
        message: 'Transcribing scene audio for word-level timestamps...',
        updatedAt: Date.now(),
      },
    });

    const updatedScenes: Scene[] = [...video.scenes];
    const globalWords: CaptionWord[] = [];
    let globalOffsetSeconds = 0;
    let usedFallbackAnywhere = false;

    try {
      for (let i = 0; i < updatedScenes.length; i += 1) {
        const scene = updatedScenes[i];
        const sceneDuration =
          typeof scene.actualSeconds === 'number' && scene.actualSeconds > 0
            ? scene.actualSeconds
            : scene.estimatedDurationSeconds;

        let localAlignedWords = scene.words;
        if (options.force || !localAlignedWords || localAlignedWords.length === 0) {
          if (!scene.audioPath || !(await fileExistsNonEmpty(scene.audioPath))) {
            throw new PipelineStageError(
              'captions',
              `Missing audio file for scene ${scene.sceneIndex}. Run TTS before captions.`,
              400
            );
          }

          const audioBytes = await fs.readFile(scene.audioPath);
          const dgWords = await transcribeAudioWithDeepgram(audioBytes, language);
          const aligned = alignScriptWithDeepgramWords(
            scene.narration,
            dgWords,
            sceneDuration,
            scene.sceneIndex
          );
          if (aligned.mode === 'deepgram_fallback') {
            usedFallbackAnywhere = true;
          }
          localAlignedWords = aligned.words;
          updatedScenes[i] = { ...scene, words: localAlignedWords };
        }

        // Shift scene-local timestamps by cumulative global offset
        for (const w of localAlignedWords) {
          globalWords.push({
            ...w,
            sceneIndex: scene.sceneIndex,
            start: Math.round((w.start + globalOffsetSeconds) * 1000) / 1000,
            end: Math.round((w.end + globalOffsetSeconds) * 1000) / 1000,
          });
        }

        globalOffsetSeconds += sceneDuration;

        const percent = Math.min(88, Math.round(10 + ((i + 1) / updatedScenes.length) * 78));
        await videosRepo.update(videoId, {
          scenes: updatedScenes,
          progress: {
            stage: 'captions',
            percent,
            message: `Aligned captions for scene ${i + 1}/${updatedScenes.length}`,
            updatedAt: Date.now(),
          },
        });
      }

      const cues = groupWordsIntoCues(globalWords);
      const assContent = generateAssSubtitleContent(cues, aspectRatio);
      await fs.writeFile(assPath, assContent, 'utf8');
      const previewText = formatCaptionPreviewText(cues);

      const captionsPayload = {
        assPath,
        words: globalWords,
        cues,
        previewText,
        alignmentMode: usedFallbackAnywhere
          ? ('deepgram_fallback' as const)
          : ('script_aligned' as const),
        generatedAt: Date.now(),
      };

      const updated = await videosRepo.update(videoId, {
        scenes: updatedScenes,
        captions: captionsPayload,
        progress: {
          stage: 'captions',
          percent: 100,
          message: `Generated ${cues.length} karaoke caption cues`,
          updatedAt: Date.now(),
        },
      });

      logger.info('Completed captions stage', {
        videoId,
        cuesCount: cues.length,
        wordsCount: globalWords.length,
        alignmentMode: captionsPayload.alignmentMode,
      });

      return updated;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      await videosRepo.update(videoId, {
        status: 'failed',
        failedStage: 'captions',
        error: `[captions] ${msg}`,
        progress: {
          stage: 'captions',
          percent: 0,
          message: `Failed at captions: ${msg}`,
          updatedAt: Date.now(),
        },
      });
      if (error instanceof PipelineStageError || error instanceof AllKeysExhaustedError || error instanceof ConfigurationError) {
        throw error;
      }
      throw new PipelineStageError('captions', msg);
    }
  },
};
