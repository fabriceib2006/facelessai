import type { NextFunction, Request, Response } from 'express';
import { getFirebaseAuth } from '../db/firebase.js';
import { ownerService } from '../services/owner.service.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('auth-middleware');

export async function requireOwnerAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required. Bearer token missing.',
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
        message: 'Authentication required. Empty Bearer token.',
      },
    });
    return;
  }

  try {
    const decoded = await getFirebaseAuth().verifyIdToken(token);

    const isOwner = await ownerService.verifyOwner(decoded.uid, decoded.email ?? null);
    if (!isOwner) {
      logger.warn('Forbidden access attempt by non-owner', {
        uid: decoded.uid,
        email: decoded.email,
        path: req.originalUrl,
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

    (req as Request & { user: typeof decoded }).user = decoded;
    next();
  } catch (error) {
    logger.warn('Failed verifying Firebase ID token', {
      error: error instanceof Error ? error.message : String(error),
      path: req.originalUrl,
    });
    res.status(401).json({
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired Firebase ID token.',
      },
    });
  }
}
