import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_CHANNEL_FORMAT,
  type AspectRatio,
  type Scene,
  type SceneType,
  type Video,
} from '../../../shared/src/index.js';
import { channelsRepo, videosRepo } from '../db/repositories/index.js';
import {
  classifyProviderHttpError,
  getEffectiveModel,
  isExplicitEnvModelConfigured,
  keyPoolManager,
  saveWorkingModel,
} from '../keypool/index.js';
import type { KeyPoolManager } from '../keypool/keyPoolManager.js';
import { discoverNvidiaImageModels } from '../planner/modelResolver.js';
import { ConfigurationError, KeyPoolExhaustedError, NotFoundError, PipelineStageError } from '../utils/errors.js';
import { runFfmpeg } from '../utils/ffmpeg.js';
import { fetchWithRetry } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { ensureVideoWorkspace, fileExistsNonEmpty } from '../utils/workspace.js';
import { buildSceneImagePrompt, getTargetDimensions, imagesConfig } from './config.js';

const logger = createLogger('image-service');

function modelSupportsNegativePrompt(model: string): boolean {
  const lower = model.toLowerCase();
  return lower.includes('stable-diffusion') || lower.includes('sdxl') || lower.includes('sd-3');
}

function extractBase64Image(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;

  if (typeof obj.image === 'string' && obj.image.length > 50) {
    return obj.image;
  }
  if (Array.isArray(obj.artifacts) && obj.artifacts[0] && typeof obj.artifacts[0] === 'object') {
    const first = obj.artifacts[0] as Record<string, unknown>;
    if (typeof first.base64 === 'string') return first.base64;
  }
  if (Array.isArray(obj.data) && obj.data[0] && typeof obj.data[0] === 'object') {
    const first = obj.data[0] as Record<string, unknown>;
    if (typeof first.b64_json === 'string') return first.b64_json;
    if (typeof first.base64 === 'string') return first.base64;
  }
  // Gemini generateContent inlineData response
  if (Array.isArray(obj.candidates)) {
    for (const candidate of obj.candidates) {
      const parts = (candidate as { content?: { parts?: Array<{ inlineData?: { data?: string } }> } })
        ?.content?.parts;
      if (Array.isArray(parts)) {
        for (const p of parts) {
          if (p?.inlineData?.data) return p.inlineData.data;
        }
      }
    }
  }
  return null;
}

function wrapDrawtextLines(text: string, maxCharsPerLine: number): string {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxCharsPerLine) {
      current = `${current} ${w}`;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 4).join('\n');
}

function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%');
}

export async function renderGradientFallbackCard(params: {
  text: string;
  outPath: string;
  width: number;
  height: number;
}): Promise<void> {
  const wrapped = escapeDrawtext(wrapDrawtextLines(params.text, params.width < params.height ? 22 : 34));
  const fontSize = params.width < params.height ? 58 : 64;
  const filter = [
    `color=c=#0f172a:s=${params.width}x${params.height}:d=1`,
    `drawbox=x=0:y=0:w=iw:h=ih/2:color=#1e293b@0.55:t=fill`,
    `drawbox=x=60:y=60:w=iw-120:h=ih-120:color=#334155@0.35:t=4`,
    `drawtext=text='${wrapped}':fontcolor=white:fontsize=${fontSize}:line_spacing=18:x=(w-text_w)/2:y=(h-text_h)/2:borderw=4:bordercolor=#020617:shadowx=2:shadowy=2:shadowcolor=black@0.7`,
  ].join(',');

  await runFfmpeg(['-f', 'lavfi', '-i', filter, '-frames:v', '1', params.outPath], 30_000);
}

export async function stylizeTextSlide(params: {
  backgroundPath: string;
  overlayText: string;
  sceneType: SceneType;
  outPath: string;
  width: number;
  height: number;
}): Promise<void> {
  const isStat = params.sceneType === 'stat_callout';
  const wrapped = escapeDrawtext(
    wrapDrawtextLines(params.overlayText, params.width < params.height ? 18 : 28)
  );
  const fontSize = isStat ? (params.width < params.height ? 74 : 84) : params.width < params.height ? 58 : 68;
  const fontColor = isStat ? '#facc15' : '#ffffff';

  const vf = [
    `scale=${params.width}:${params.height}:force_original_aspect_ratio=increase`,
    `crop=${params.width}:${params.height}`,
    `boxblur=18:2`,
    `drawbox=x=0:y=0:w=iw:h=ih:color=#020617@0.58:t=fill`,
    `drawtext=text='${wrapped}':fontcolor=${fontColor}:fontsize=${fontSize}:line_spacing=20:x=(w-text_w)/2:y=(h-text_h)/2:borderw=5:bordercolor=#020617:shadowx=3:shadowy=3:shadowcolor=black@0.8`,
  ].join(',');

  await runFfmpeg(['-i', params.backgroundPath, '-vf', vf, '-frames:v', '1', params.outPath], 30_000);
}

export async function renderThumbnailJpg(params: {
  backgroundPath: string;
  thumbnailText: string;
  outPath: string;
}): Promise<void> {
  const wrapped = escapeDrawtext(wrapDrawtextLines(params.thumbnailText.toUpperCase(), 20));
  const vf = [
    'scale=1280:720:force_original_aspect_ratio=increase',
    'crop=1280:720',
    'drawbox=x=0:y=0:w=iw:h=ih:color=black@0.28:t=fill',
    `drawtext=text='${wrapped}':fontcolor=#ffffff:fontsize=82:line_spacing=16:x=(w-text_w)/2:y=(h-text_h)/2:borderw=7:bordercolor=#000000:shadowx=4:shadowy=4:shadowcolor=black@0.9`,
  ].join(',');

  for (const q of [3, 6, 10]) {
    await runFfmpeg(
      ['-i', params.backgroundPath, '-vf', vf, '-frames:v', '1', '-q:v', String(q), params.outPath],
      30_000
    );
    const stat = await fs.stat(params.outPath);
    if (stat.size <= imagesConfig.thumbnailMaxBytes) {
      return;
    }
  }
}

export interface GeneratedImageResult {
  buffer: Buffer | null;
  providerUsed: string;
  fallbackUsed: boolean;
}

export async function generateImageWithFallbacks(params: {
  prompt: string;
  aspectRatio: AspectRatio;
  pool?: KeyPoolManager;
  fetchFn?: typeof fetchWithRetry;
}): Promise<GeneratedImageResult> {
  const pool = params.pool ?? keyPoolManager;
  const fetchFn = params.fetchFn ?? fetchWithRetry;
  const dims = getTargetDimensions(params.aspectRatio);

  // 1. Primary: NVIDIA NIM image generation ("nvidia_images" pool)
  const nvidiaCount = pool.getConfiguredCounts().nvidia_images;
  if (nvidiaCount > 0) {
    const triedKeys = new Set<number>();
    const effectiveImg = await getEffectiveModel('nvidia_images');
    const initialImageModel = effectiveImg.model;
    const candidateModels = Array.from(
      new Set([initialImageModel, ...imagesConfig.preferredNvidiaModels])
    );

    while (triedKeys.size < nvidiaCount) {
      let acquired;
      try {
        acquired = await pool.getKey('nvidia_images');
      } catch (err) {
        if (err instanceof KeyPoolExhaustedError || err instanceof ConfigurationError) {
          break;
        }
        throw err;
      }

      if (triedKeys.has(acquired.keyIndex)) break;
      triedKeys.add(acquired.keyIndex);

      let rotateKey = false;
      const triedModels = new Set<string>();
      const queue = [...candidateModels];
      let discoveredExtra = false;

      for (let i = 0; i < queue.length; i += 1) {
        const model = queue[i];
        if (triedModels.has(model.toLowerCase())) continue;
        triedModels.add(model.toLowerCase());

        const endpoint = `${imagesConfig.nvidiaImageBaseUrl.replace(/\/$/, '')}/${model}`;
        const body: Record<string, unknown> = {
          prompt: params.prompt,
          width: dims.requestWidth,
          height: dims.requestHeight,
          steps: model.includes('schnell') ? 4 : 25,
        };
        if (modelSupportsNegativePrompt(model)) {
          body.negative_prompt = imagesConfig.fixedNegativePrompt;
          body.cfg_scale = 5;
        }

        try {
          const res = await fetchFn(
            endpoint,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${acquired.key}`,
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: JSON.stringify(body),
            },
            {
              module: 'image-service',
              provider: 'nvidia_images',
              keyIndex: acquired.keyIndex,
              timeoutMs: imagesConfig.timeoutMs,
              maxRetries: i === 0 ? 3 : 1,
            }
          );

          const rawText = await res.text();
          if (res.ok) {
            const json = JSON.parse(rawText) as unknown;
            const b64 = extractBase64Image(json);
            if (b64) {
              if (!effectiveImg.cachedRecord || model !== initialImageModel) {
                await saveWorkingModel('nvidia_images', model, {
                  autoSelected: model !== imagesConfig.nvidiaDefaultModel,
                  previousModel: initialImageModel,
                });
              }
              await pool.markSuccess('nvidia_images', acquired.keyIndex);
              return {
                buffer: Buffer.from(b64, 'base64'),
                providerUsed: `nvidia_images:${model}`,
                fallbackUsed: false,
              };
            }
          }

          const classified = classifyProviderHttpError(res.status, rawText);
          if (classified.category === 'rate_limit') {
            await pool.markExhausted('nvidia_images', acquired.keyIndex, classified.cooldownMs, {
              httpStatus: res.status,
              reason: classified.reason,
            });
            rotateKey = true;
            break;
          }

          if (classified.category === 'auth_invalid') {
            await pool.markInvalid('nvidia_images', acquired.keyIndex, res.status, classified.reason);
            rotateKey = true;
            break;
          }

          if (classified.category === 'model_not_found') {
            const explicitImgEnv = isExplicitEnvModelConfigured('nvidia_images');
            if (explicitImgEnv && explicitImgEnv === model) {
              logger.warn(
                'Configured NVIDIA_IMAGE_MODEL failed with model error; falling back to automatic discovery',
                { configuredModel: explicitImgEnv, status: res.status }
              );
            } else {
              logger.warn('NVIDIA image model unavailable; trying fallback image models (key state untouched)', {
                model,
                status: res.status,
              });
            }
            if (!discoveredExtra) {
              discoveredExtra = true;
              const extraModels = await discoverNvidiaImageModels(acquired.key);
              for (const em of extraModels) {
                if (!triedModels.has(em.toLowerCase()) && !queue.includes(em)) {
                  queue.push(em);
                }
              }
            }
            continue;
          }

          logger.warn('NVIDIA image endpoint returned non-OK response (key state untouched)', {
            model,
            status: res.status,
            category: classified.category,
          });
        } catch (err) {
          logger.warn('NVIDIA image fetch failed (key state untouched)', {
            model,
            error: err instanceof Error ? err.message : String(err),
          });
          rotateKey = true;
          break;
        }
      }

      if (!rotateKey && triedKeys.size >= nvidiaCount) {
        break;
      }
    }
  }

  // 2. Secondary: Gemini image generation if Gemini keys exist
  const geminiCount = pool.getConfiguredCounts().gemini;
  if (geminiCount > 0) {
    const triedGemini = new Set<number>();
    while (triedGemini.size < geminiCount) {
      let acquired;
      try {
        acquired = await pool.getKey('gemini');
      } catch (err) {
        if (err instanceof KeyPoolExhaustedError || err instanceof ConfigurationError) {
          break;
        }
        throw err;
      }

      if (triedGemini.has(acquired.keyIndex)) break;
      triedGemini.add(acquired.keyIndex);

      const model = imagesConfig.geminiDefaultImageModel;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${acquired.key}`;

      try {
        const res = await fetchFn(
          url,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `${params.prompt}. Avoid: ${imagesConfig.fixedNegativePrompt}. Aspect ratio ${params.aspectRatio}.`,
                    },
                  ],
                },
              ],
              generationConfig: {
                responseModalities: ['IMAGE'],
              },
            }),
          },
          {
            module: 'image-service',
            provider: 'gemini',
            keyIndex: acquired.keyIndex,
            timeoutMs: imagesConfig.timeoutMs,
            maxRetries: 3,
          }
        );

        const rawText = await res.text();
        if (res.ok) {
          const json = JSON.parse(rawText) as unknown;
          const b64 = extractBase64Image(json);
          if (b64) {
            await pool.markSuccess('gemini', acquired.keyIndex);
            return {
              buffer: Buffer.from(b64, 'base64'),
              providerUsed: `gemini:${model}`,
              fallbackUsed: false,
            };
          }
        }

        const classified = classifyProviderHttpError(res.status, rawText);
        if (classified.category === 'rate_limit') {
          await pool.markExhausted('gemini', acquired.keyIndex, classified.cooldownMs, {
            httpStatus: res.status,
            reason: classified.reason,
          });
          continue;
        }
        if (classified.category === 'auth_invalid') {
          await pool.markInvalid('gemini', acquired.keyIndex, res.status, classified.reason);
          continue;
        }
      } catch (err) {
        logger.warn('Gemini image generation fallback failed (key state untouched)', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // 3. Final deterministic fallback: signal caller to generate FFmpeg gradient card
  return {
    buffer: null,
    providerUsed: 'ffmpeg_gradient_fallback',
    fallbackUsed: true,
  };
}

export const imageService = {
  async generateSceneImage(params: {
    video: Video;
    scene: Scene;
    aspectRatio: AspectRatio;
    styleGuide: string;
    channelConsistencyNotes?: string;
    outPath: string;
  }): Promise<Scene> {
    const dims = getTargetDimensions(params.aspectRatio);
    const fullPrompt = buildSceneImagePrompt({
      styleGuide: params.styleGuide,
      channelConsistencyNotes: params.channelConsistencyNotes,
      sceneConsistencyNotes: params.scene.consistencyNotes,
      sceneVisualPrompt: params.scene.visualPrompt,
    });

    const result = await generateImageWithFallbacks({
      prompt: fullPrompt,
      aspectRatio: params.aspectRatio,
    });

    const rawPath = `${params.outPath}.raw.png`;
    if (result.buffer) {
      await fs.writeFile(rawPath, result.buffer);
    } else {
      await renderGradientFallbackCard({
        text: params.scene.textOverlay || params.scene.narration,
        outPath: rawPath,
        width: dims.targetWidth,
        height: dims.targetHeight,
      });
    }

    const sceneType = params.scene.sceneType ?? 'image';
    if (sceneType === 'text_card' || sceneType === 'stat_callout') {
      await stylizeTextSlide({
        backgroundPath: rawPath,
        overlayText: params.scene.textOverlay || params.scene.narration,
        sceneType,
        outPath: params.outPath,
        width: dims.targetWidth,
        height: dims.targetHeight,
      });
      await fs.rm(rawPath, { force: true });
    } else {
      await runFfmpeg(
        [
          '-i',
          rawPath,
          '-vf',
          `scale=${dims.targetWidth}:${dims.targetHeight}:force_original_aspect_ratio=increase,crop=${dims.targetWidth}:${dims.targetHeight}`,
          '-frames:v',
          '1',
          params.outPath,
        ],
        30_000
      );
      await fs.rm(rawPath, { force: true });
    }

    return {
      ...params.scene,
      imagePath: params.outPath,
      imagePromptUsed: fullPrompt,
      imageProviderUsed: result.providerUsed,
      fallbackUsed: result.fallbackUsed,
      customImageUploaded: false,
    };
  },

  async generateVideoImages(
    videoId: string,
    options: { force?: boolean } = {}
  ): Promise<Video> {
    const video = await videosRepo.getById(videoId);
    if (!video) {
      throw new NotFoundError(`Video "${videoId}" not found.`);
    }
    if (!video.scenes || video.scenes.length === 0) {
      throw new PipelineStageError('images', 'Video has no scenes. Run planner first.', 400);
    }

    const channel = await channelsRepo.getById(video.channelId);
    const isShort = (channel?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
    const aspectRatio: AspectRatio = isShort ? '9:16' : (channel?.aspectRatio ?? '16:9');
    const styleGuide = channel?.styleGuide ?? '';
    const workspace = await ensureVideoWorkspace(videoId);

    await videosRepo.update(videoId, {
      status: 'generating',
      failedStage: null,
      error: null,
      progress: {
        stage: 'images',
        percent: 5,
        message: `Generating ${video.scenes.length} scene visuals (${aspectRatio})...`,
        updatedAt: Date.now(),
      },
    });

    const updatedScenes: Scene[] = [...video.scenes];

    try {
      for (let i = 0; i < updatedScenes.length; i += 1) {
        const scene = updatedScenes[i];
        const expectedPath = path.join(workspace.imagesDir, `scene_${scene.sceneIndex}.png`);
        const existingExists = await fileExistsNonEmpty(scene.imagePath || expectedPath);

        if (existingExists && (scene.customImageUploaded || !options.force)) {
          logger.info('Keeping existing scene image (idempotent resume)', {
            videoId,
            sceneIndex: scene.sceneIndex,
            custom: Boolean(scene.customImageUploaded),
          });
          updatedScenes[i] = { ...scene, imagePath: scene.imagePath || expectedPath };
          continue;
        }

        updatedScenes[i] = await this.generateSceneImage({
          video,
          scene,
          aspectRatio,
          styleGuide,
          channelConsistencyNotes: channel?.consistencyNotes,
          outPath: expectedPath,
        });

        const percent = Math.min(88, Math.round(10 + ((i + 1) / updatedScenes.length) * 78));
        await videosRepo.update(videoId, {
          scenes: updatedScenes,
          progress: {
            stage: 'images',
            percent,
            message: `Generated image ${i + 1}/${updatedScenes.length}`,
            updatedAt: Date.now(),
          },
        });
      }

      // Generate Thumbnail (1280x720 JPG < 2MB)
      const thumbPath = path.join(workspace.imagesDir, 'thumbnail.jpg');
      let finalThumbPath = video.thumbnailPath || thumbPath;
      const thumbExists = await fileExistsNonEmpty(finalThumbPath);

      if (!thumbExists || options.force) {
        const thumbPrompt = buildSceneImagePrompt({
          styleGuide,
          channelConsistencyNotes: channel?.consistencyNotes,
          sceneVisualPrompt:
            video.thumbnailImagePrompt ||
            updatedScenes[0]?.visualPrompt ||
            video.title,
        });
        const thumbResult = await generateImageWithFallbacks({
          prompt: thumbPrompt,
          aspectRatio: '16:9',
        });

        const rawThumb = `${thumbPath}.raw.png`;
        if (thumbResult.buffer) {
          await fs.writeFile(rawThumb, thumbResult.buffer);
        } else {
          await renderGradientFallbackCard({
            text: video.thumbnailText || video.title,
            outPath: rawThumb,
            width: 1280,
            height: 720,
          });
        }

        await renderThumbnailJpg({
          backgroundPath: rawThumb,
          thumbnailText: video.thumbnailText || video.title,
          outPath: thumbPath,
        });
        await fs.rm(rawThumb, { force: true });
        finalThumbPath = thumbPath;
      }

      return videosRepo.update(videoId, {
        scenes: updatedScenes,
        thumbnailPath: finalThumbPath,
        progress: {
          stage: 'images',
          percent: 100,
          message: `Completed ${updatedScenes.length} scene visuals + thumbnail`,
          updatedAt: Date.now(),
        },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      await videosRepo.update(videoId, {
        status: 'failed',
        failedStage: 'images',
        error: `[images] ${msg}`,
        progress: {
          stage: 'images',
          percent: 0,
          message: `Failed at images: ${msg}`,
          updatedAt: Date.now(),
        },
      });
      throw new PipelineStageError('images', msg);
    }
  },

  async regenerateSingleScene(videoId: string, sceneIndex: number): Promise<Video> {
    const video = await videosRepo.getById(videoId);
    if (!video || !video.scenes) {
      throw new NotFoundError(`Video "${videoId}" or scenes not found.`);
    }
    const idx = video.scenes.findIndex((s) => s.sceneIndex === sceneIndex);
    if (idx === -1) {
      throw new NotFoundError(`Scene ${sceneIndex} not found on video "${videoId}".`);
    }

    const channel = await channelsRepo.getById(video.channelId);
    const isShort = (channel?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
    const aspectRatio: AspectRatio = isShort ? '9:16' : (channel?.aspectRatio ?? '16:9');
    const workspace = await ensureVideoWorkspace(videoId);
    const outPath = path.join(workspace.imagesDir, `scene_${sceneIndex}.png`);

    const updatedScene = await this.generateSceneImage({
      video,
      scene: video.scenes[idx],
      aspectRatio,
      styleGuide: channel?.styleGuide ?? '',
      channelConsistencyNotes: channel?.consistencyNotes,
      outPath,
    });

    const nextScenes = [...video.scenes];
    nextScenes[idx] = updatedScene;
    return videosRepo.update(videoId, { scenes: nextScenes });
  },

  async saveUploadedSceneImage(
    videoId: string,
    sceneIndex: number,
    imageBuffer: Buffer
  ): Promise<Video> {
    const video = await videosRepo.getById(videoId);
    if (!video || !video.scenes) {
      throw new NotFoundError(`Video "${videoId}" or scenes not found.`);
    }
    const idx = video.scenes.findIndex((s) => s.sceneIndex === sceneIndex);
    if (idx === -1) {
      throw new NotFoundError(`Scene ${sceneIndex} not found on video "${videoId}".`);
    }

    const channel = await channelsRepo.getById(video.channelId);
    const isShort = (channel?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
    const dims = getTargetDimensions(isShort ? '9:16' : (channel?.aspectRatio ?? '16:9'));
    const workspace = await ensureVideoWorkspace(videoId);
    const outPath = path.join(workspace.imagesDir, `scene_${sceneIndex}.png`);
    const rawUpload = `${outPath}.upload`;

    await fs.writeFile(rawUpload, imageBuffer);
    await runFfmpeg(
      [
        '-i',
        rawUpload,
        '-vf',
        `scale=${dims.targetWidth}:${dims.targetHeight}:force_original_aspect_ratio=increase,crop=${dims.targetWidth}:${dims.targetHeight}`,
        '-frames:v',
        '1',
        outPath,
      ],
      30_000
    );
    await fs.rm(rawUpload, { force: true });

    const nextScenes = [...video.scenes];
    nextScenes[idx] = {
      ...nextScenes[idx],
      imagePath: outPath,
      imageProviderUsed: 'user_upload',
      fallbackUsed: false,
      customImageUploaded: true,
    };

    return videosRepo.update(videoId, { scenes: nextScenes });
  },
};
