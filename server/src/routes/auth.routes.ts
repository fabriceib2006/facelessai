import { Router } from 'express';
import { getFirebaseAuth } from '../db/firebase.js';
import { requireOwnerAuth } from '../middleware/auth.middleware.js';
import { ownerService } from '../services/owner.service.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('auth-routes');

export const authRouter = Router();

authRouter.post('/claim', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Bearer token required to verify owner.',
      },
    });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Empty Bearer token provided.',
      },
    });
    return;
  }

  try {
    const decoded = await getFirebaseAuth().verifyIdToken(token);
    const result = await ownerService.claimOwner(decoded.uid, decoded.email ?? null, token);

    if (!result.isOwner) {
      logger.warn('Claim denied: system already has an owner', {
        callerUid: decoded.uid,
        callerEmail: decoded.email,
        ownerEmail: result.ownerEmail,
      });
      res.status(403).json({
        ok: false,
        error: {
          code: 'FORBIDDEN',
          message: 'Access denied: this system already has an owner',
        },
      });
      return;
    }

    logger.info('Owner claim/verification successful', {
      uid: decoded.uid,
      email: decoded.email,
    });

    res.status(200).json({
      ok: true,
      data: {
        owner: true,
        uid: decoded.uid,
        email: decoded.email ?? null,
        status: 'verified',
      },
    });
  } catch (error) {
    logger.error('Failed processing owner claim', {
      error: error instanceof Error ? error.message : String(error),
    });
    res.status(401).json({
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired authentication token.',
      },
    });
  }
});

authRouter.get('/status', requireOwnerAuth, async (_req, res) => {
  const owner = await ownerService.getOwnerInfo();
  res.json({
    ok: true,
    data: {
      hasOwner: Boolean(owner),
      ownerEmailMasked: owner?.email
        ? owner.email.replace(/(.{2})(.*)(@.*)/, '$1***$3')
        : null,
    },
  });
});
