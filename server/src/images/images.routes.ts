import fs from 'node:fs/promises';
import { Router } from 'express';
import { videosRepo } from '../db/repositories/index.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { fileExistsNonEmpty } from '../utils/workspace.js';
import { imageService } from './imageService.js';

export const imagesRouter = Router();

imagesRouter.post('/videos/:videoId', async (req, res, next) => {
  try {
    const force = Boolean((req.body as { force?: boolean } | undefined)?.force);
    const updated = await imageService.generateVideoImages(req.params.videoId, { force });
    res.json({ ok: true, data: updated });
  } catch (error) {
    next(error);
  }
});

imagesRouter.post('/videos/:videoId/scenes/:sceneIndex/regenerate', async (req, res, next) => {
  try {
    const sceneIndex = Number.parseInt(req.params.sceneIndex, 10);
    if (!Number.isFinite(sceneIndex) || sceneIndex < 1) {
      throw new ValidationError('Invalid sceneIndex.');
    }
    const updated = await imageService.regenerateSingleScene(req.params.videoId, sceneIndex);
    res.json({ ok: true, data: updated });
  } catch (error) {
    next(error);
  }
});

imagesRouter.post('/videos/:videoId/scenes/:sceneIndex/upload', async (req, res, next) => {
  try {
    const sceneIndex = Number.parseInt(req.params.sceneIndex, 10);
    if (!Number.isFinite(sceneIndex) || sceneIndex < 1) {
      throw new ValidationError('Invalid sceneIndex.');
    }
    const body = (req.body ?? {}) as { imageBase64?: string };
    if (typeof body.imageBase64 !== 'string' || body.imageBase64.trim().length === 0) {
      throw new ValidationError('Field "imageBase64" is required.');
    }
    const cleaned = body.imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();
    const buf = Buffer.from(cleaned, 'base64');
    if (buf.length === 0) {
      throw new ValidationError('Decoded image buffer is empty.');
    }

    const updated = await imageService.saveUploadedSceneImage(req.params.videoId, sceneIndex, buf);
    res.json({ ok: true, data: updated });
  } catch (error) {
    next(error);
  }
});

imagesRouter.get('/videos/:videoId/scenes/:sceneIndex', async (req, res, next) => {
  try {
    const sceneIndex = Number.parseInt(req.params.sceneIndex, 10);
    const video = await videosRepo.getById(req.params.videoId);
    if (!video || !video.scenes) {
      throw new NotFoundError('Video not found.');
    }
    const scene = video.scenes.find((s) => s.sceneIndex === sceneIndex);
    if (!scene?.imagePath || !(await fileExistsNonEmpty(scene.imagePath))) {
      throw new NotFoundError('Scene image file not found on disk.');
    }
    const bytes = await fs.readFile(scene.imagePath);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.send(bytes);
  } catch (error) {
    next(error);
  }
});

imagesRouter.get('/videos/:videoId/thumbnail', async (req, res, next) => {
  try {
    const video = await videosRepo.getById(req.params.videoId);
    if (!video?.thumbnailPath || !(await fileExistsNonEmpty(video.thumbnailPath))) {
      throw new NotFoundError('Thumbnail file not found on disk.');
    }
    const bytes = await fs.readFile(video.thumbnailPath);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.send(bytes);
  } catch (error) {
    next(error);
  }
});
