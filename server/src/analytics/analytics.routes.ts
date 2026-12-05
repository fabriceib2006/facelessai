import { Router } from 'express';
import { analyticsService } from './analyticsService.js';
import { strategyService } from './strategyService.js';

export const analyticsRouter = Router();

analyticsRouter.get('/insights', async (req, res, next) => {
  try {
    const channelId =
      typeof req.query.channelId === 'string' && req.query.channelId.trim()
        ? req.query.channelId.trim()
        : undefined;
    const data = await analyticsService.getInsights(channelId);
    res.json({ ok: true, data });
  } catch (error) {
    next(error);
  }
});

analyticsRouter.post('/sync', async (_req, res, next) => {
  try {
    const data = await analyticsService.syncAnalytics();
    res.json({ ok: true, data });
  } catch (error) {
    next(error);
  }
});

analyticsRouter.post('/strategies/:channelId/generate', async (req, res, next) => {
  try {
    const data = await strategyService.generateWeeklyStrategy(req.params.channelId);
    res.json({ ok: true, data });
  } catch (error) {
    next(error);
  }
});

analyticsRouter.post('/strategies/:channelId/:weekId/apply', async (req, res, next) => {
  try {
    const data = await strategyService.applyStrategy(
      req.params.channelId,
      req.params.weekId
    );
    res.json({ ok: true, data });
  } catch (error) {
    next(error);
  }
});
