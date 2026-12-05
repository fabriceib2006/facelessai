import { Router } from 'express';
import { KEY_PROVIDERS, type KeyProvider } from '../../../shared/src/index.js';
import { keyPoolManager } from '../keypool/index.js';
import { ValidationError } from '../utils/errors.js';

export const keypoolRouter = Router();

keypoolRouter.get('/', async (_req, res, next) => {
  try {
    const status = await keyPoolManager.getPoolStatus();
    res.json({ ok: true, data: status });
  } catch (error) {
    next(error);
  }
});

keypoolRouter.post('/:provider/:keyIndex/reset', async (req, res, next) => {
  try {
    const rawProvider = req.params.provider;
    if (!KEY_PROVIDERS.includes(rawProvider as KeyProvider)) {
      throw new ValidationError(`Invalid provider "${rawProvider}".`);
    }

    const keyIndex = Number.parseInt(req.params.keyIndex, 10);
    if (!Number.isInteger(keyIndex) || keyIndex < 0) {
      throw new ValidationError('keyIndex must be a non-negative integer.');
    }

    const updated = await keyPoolManager.resetKey(rawProvider as KeyProvider, keyIndex);
    res.json({ ok: true, data: updated });
  } catch (error) {
    next(error);
  }
});
