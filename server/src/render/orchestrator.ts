import type { PipelineStage, Video } from '../../../shared/src/index.js';
import { captionsService } from '../captions/index.js';
import { videosRepo } from '../db/repositories/index.js';
import { imageService } from '../images/index.js';
import { plannerService } from '../planner/index.js';
import { ttsService } from '../tts/index.js';
import { NotFoundError, PipelineStageError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { fileExistsNonEmpty } from '../utils/workspace.js';
import { renderQueue } from './renderQueue.js';
import { renderService } from './renderService.js';

const logger = createLogger('pipeline-orchestrator');

export interface GenerateVideoOptions {
  force?: boolean;
  resumeFromFailed?: boolean;
}

const STAGE_ORDER: PipelineStage[] = ['plan', 'tts', 'images', 'captions', 'render'];

function shouldRunStage(
  stage: PipelineStage,
  failedStage: PipelineStage | null | undefined,
  resumeFromFailed: boolean
): boolean {
  if (!resumeFromFailed || !failedStage) return true;
  const failedIdx = STAGE_ORDER.indexOf(failedStage);
  const currentIdx = STAGE_ORDER.indexOf(stage);
  if (failedIdx === -1) return true;
  return currentIdx >= failedIdx;
}

export async function generateVideo(
  videoId: string,
  options: GenerateVideoOptions = {}
): Promise<Video> {
  return renderQueue.enqueue(videoId, async () => {
    const initial = await videosRepo.getById(videoId);
    if (!initial) {
      throw new NotFoundError(`Video "${videoId}" not found.`);
    }

    const force = Boolean(options.force);
    const resume = Boolean(options.resumeFromFailed);
    const failedStage = initial.failedStage;
    let current = initial;

    logger.info('Starting video generation orchestrator', {
      videoId,
      force,
      resumeFromFailed: resume,
      failedStage: failedStage ?? null,
    });

    await videosRepo.update(videoId, {
      status: 'generating',
      error: null,
      failedStage: null,
    });

    // Stage 1: Plan (if missing or forced)
    const needsPlan = force || !current.scenes || current.scenes.length === 0;
    if (needsPlan && shouldRunStage('plan', failedStage, resume)) {
      try {
        await videosRepo.update(videoId, {
          progress: {
            stage: 'plan',
            percent: 15,
            message: 'Planning script and visual scenes...',
            updatedAt: Date.now(),
          },
        });
        const planned = await plannerService.planVideo({
          channelId: current.channelId,
          videoId: current.id,
          topic: current.topic,
          title: current.title,
          targetLengthSeconds: current.targetLengthSeconds,
        });
        current = planned.video;
        // Keep status generating while continuing pipeline
        current = await videosRepo.update(videoId, {
          status: 'generating',
          progress: {
            stage: 'plan',
            percent: 100,
            message: `Planned ${current.scenes?.length ?? 0} scenes`,
            updatedAt: Date.now(),
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await videosRepo.update(videoId, {
          status: 'failed',
          failedStage: 'plan',
          error: `[plan] ${msg}`,
          progress: {
            stage: 'plan',
            percent: 0,
            message: `Failed at plan: ${msg}`,
            updatedAt: Date.now(),
          },
        });
        throw new PipelineStageError('plan', msg);
      }
    }

    // Stage 2: TTS
    if (shouldRunStage('tts', failedStage, resume)) {
      current = await ttsService.synthesizeVideoScenes(videoId, { force });
    }

    // Stage 3: Images + Thumbnail
    if (shouldRunStage('images', failedStage, resume)) {
      current = await imageService.generateVideoImages(videoId, { force });
    }

    // Stage 4: Captions (Deepgram STT + Script Alignment + ASS)
    if (shouldRunStage('captions', failedStage, resume)) {
      current = await captionsService.generateVideoCaptions(videoId, { force });
    }

    // Stage 5: FFmpeg Render + ffprobe validation
    const hasMp4 = await fileExistsNonEmpty(current.outputMp4Path);
    if (force || !hasMp4 || shouldRunStage('render', failedStage, resume)) {
      current = await renderService.renderVideo(videoId, { force });
    } else {
      current = await videosRepo.update(videoId, { status: 'ready' });
    }

    logger.info('Full pipeline orchestrator finished video', {
      videoId,
      status: current.status,
      actualTotalSeconds: current.actualTotalSeconds,
    });
    return current;
  });
}
