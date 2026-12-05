import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { Router } from 'express';
import { videosRepo } from '../db/repositories/index.js';
import { NotFoundError } from '../utils/errors.js';
import { fileExistsNonEmpty } from '../utils/workspace.js';
import { generateVideo } from './orchestrator.js';
import { renderQueue } from './renderQueue.js';

export const renderRouter = Router();

renderRouter.get('/queue', (_req, res) => {
  res.json({ ok: true, data: renderQueue.getStatus() });
});

renderRouter.post('/videos/:videoId/generate', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as { force?: boolean; resumeFromFailed?: boolean };
    const updated = await generateVideo(req.params.videoId, {
      force: Boolean(body.force),
      resumeFromFailed: Boolean(body.resumeFromFailed),
    });
    res.json({ ok: true, data: updated });
  } catch (error) {
    next(error);
  }
});

renderRouter.get('/videos/:videoId/stream', async (req, res, next) => {
  try {
    const video = await videosRepo.getById(req.params.videoId);
    if (!video?.outputMp4Path || !(await fileExistsNonEmpty(video.outputMp4Path))) {
      throw new NotFoundError('Rendered MP4 file not found on disk.');
    }

    const filePath = video.outputMp4Path;
    const stat = await fs.stat(filePath);
    const total = stat.size;
    const range = req.headers.range;

    if (req.query.download === '1') {
      const safeName = (video.title || video.id).replace(/[^a-zA-Z0-9_-]+/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.mp4"`);
    }

    if (range) {
      const match = range.match(/bytes=(\d+)-(\d*)/);
      const start = match?.[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match?.[2] ? Number.parseInt(match[2], 10) : total - 1;
      const safeEnd = Math.min(end, total - 1);
      const chunkSize = safeEnd - start + 1;

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${safeEnd}/${total}`);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Length', String(chunkSize));
      res.setHeader('Content-Type', 'video/mp4');
      createReadStream(filePath, { start, end: safeEnd }).pipe(res);
      return;
    }

    res.status(200);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(total));
    res.setHeader('Content-Type', 'video/mp4');
    createReadStream(filePath).pipe(res);
  } catch (error) {
    next(error);
  }
});
