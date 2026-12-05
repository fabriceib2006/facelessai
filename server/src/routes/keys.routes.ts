import { Router } from 'express';
import { keyPoolManager } from '../keypool/index.js';
import { testAllConfiguredKeys } from '../keypool/keyTester.js';

export const keysRouter = Router();

keysRouter.post('/test', async (_req, res, next) => {
  try {
    const report = await testAllConfiguredKeys(keyPoolManager);
    res.json({ ok: true, data: report });
  } catch (error) {
    next(error);
  }
});

keysRouter.post('/reset-cooldowns', async (_req, res, next) => {
  try {
    const result = await keyPoolManager.resetAllCooldowns();
    res.json({ ok: true, data: result });
  } catch (error) {
    next(error);
  }
});
