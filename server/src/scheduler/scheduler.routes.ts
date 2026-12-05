import { Router } from 'express';
import { AppError } from '../utils/errors.js';
import { schedulerService } from './schedulerService.js';

export const schedulerRouter = Router();

schedulerRouter.get('/status', async (_req, res, next) => {
  try {
    const status = await schedulerService.getStatus();
    res.json({ ok: true, data: status });
  } catch (error) {
    next(error);
  }
});

schedulerRouter.post('/pause', async (_req, res, next) => {
  try {
    const status = await schedulerService.setRunning(false);
    res.json({ ok: true, data: status });
  } catch (error) {
    next(error);
  }
});

schedulerRouter.post('/resume', async (_req, res, next) => {
  try {
    const status = await schedulerService.setRunning(true);
    res.json({ ok: true, data: status });
  } catch (error) {
    next(error);
  }
});

schedulerRouter.get('/slots', async (_req, res, next) => {
  try {
    const slots = await schedulerService.listUpcomingSlots();
    res.json({ ok: true, data: slots });
  } catch (error) {
    next(error);
  }
});

schedulerRouter.post('/slots/generate-now', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as { slotKey?: string };
    if (!body.slotKey) {
      throw new AppError('VALIDATION_ERROR', 'slotKey is required.', 400);
    }
    const slot = await schedulerService.generateSlotNow(body.slotKey);
    res.json({ ok: true, data: slot });
  } catch (error) {
    next(error);
  }
});

schedulerRouter.post('/slots/skip', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as { slotKey?: string };
    if (!body.slotKey) {
      throw new AppError('VALIDATION_ERROR', 'slotKey is required.', 400);
    }
    await schedulerService.skipSlot(body.slotKey);
    res.json({ ok: true, data: { skipped: true, slotKey: body.slotKey } });
  } catch (error) {
    next(error);
  }
});

schedulerRouter.post('/tick', async (_req, res, next) => {
  try {
    const result = await schedulerService.runTick(Date.now(), { forceEvenIfPaused: true });
    res.json({ ok: true, data: result });
  } catch (error) {
    next(error);
  }
});
