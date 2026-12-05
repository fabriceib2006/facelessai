import { Router } from 'express';
import { videosRepo } from '../db/repositories/index.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { plannerConfig } from './config.js';
import { getActiveNvidiaModel } from './modelResolver.js';
import { plannerService } from './plannerService.js';

export const plannerRouter = Router();

plannerRouter.get('/config', (_req, res) => {
  res.json({
    ok: true,
    data: {
      nvidiaBaseUrl: plannerConfig.nvidiaBaseUrl,
      activeNvidiaModel: getActiveNvidiaModel(),
      preferredNvidiaModels: plannerConfig.preferredNvidiaModels,
      geminiModel: plannerConfig.geminiDefaultModel,
      maxValidationRetries: plannerConfig.maxValidationRetries,
    },
  });
});

plannerRouter.post('/plan', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const channelId = typeof body.channelId === 'string' ? body.channelId.trim() : '';
    if (!channelId) {
      throw new ValidationError('Field "channelId" is required.');
    }

    const topic = typeof body.topic === 'string' ? body.topic.trim() : undefined;
    const title = typeof body.title === 'string' ? body.title.trim() : undefined;
    const videoId = typeof body.videoId === 'string' ? body.videoId.trim() : undefined;
    const targetLengthSeconds =
      typeof body.targetLengthSeconds === 'number' && Number.isFinite(body.targetLengthSeconds)
        ? Math.round(body.targetLengthSeconds)
        : undefined;

    const result = await plannerService.planVideo({
      channelId,
      topic,
      title,
      videoId,
      targetLengthSeconds,
    });

    res.status(200).json({ ok: true, data: result });
  } catch (error) {
    next(error);
  }
});

plannerRouter.post('/videos/:videoId/generate', async (req, res, next) => {
  try {
    const videoId = req.params.videoId;
    const video = await videosRepo.getById(videoId);
    if (!video) {
      throw new NotFoundError(`Video "${videoId}" not found.`);
    }

    const result = await plannerService.planVideo({
      channelId: video.channelId,
      topic: video.topic,
      title: video.title,
      videoId: video.id,
      targetLengthSeconds: video.targetLengthSeconds,
    });

    res.status(200).json({ ok: true, data: result });
  } catch (error) {
    next(error);
  }
});

plannerRouter.post('/suggest-topics', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const channelId = typeof body.channelId === 'string' ? body.channelId.trim() : '';
    if (!channelId) {
      throw new ValidationError('Field "channelId" is required.');
    }

    const count =
      typeof body.count === 'number' && Number.isInteger(body.count) && body.count > 0 && body.count <= 10
        ? body.count
        : 5;

    const result = await plannerService.suggestTopics(channelId, count);
    res.status(200).json({ ok: true, data: result });
  } catch (error) {
    next(error);
  }
});

plannerRouter.post('/suggest-style', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const niche = typeof body.niche === 'string' ? body.niche.trim() : '';
    const language = typeof body.language === 'string' ? body.language.trim() : 'en';
    if (!niche) {
      throw new ValidationError('Field "niche" is required.');
    }

    const result = await plannerService.suggestStyle({
      niche,
      language: language || 'en',
    });
    res.status(200).json({ ok: true, data: result });
  } catch (error) {
    next(error);
  }
});
