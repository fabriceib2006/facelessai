import { Router } from 'express';
import { captionsService } from './captionsService.js';

export const captionsRouter = Router();

captionsRouter.post('/videos/:videoId', async (req, res, next) => {
  try {
    const force = Boolean((req.body as { force?: boolean } | undefined)?.force);
    const updated = await captionsService.generateVideoCaptions(req.params.videoId, { force });
    res.json({ ok: true, data: updated });
  } catch (error) {
    next(error);
  }
});
