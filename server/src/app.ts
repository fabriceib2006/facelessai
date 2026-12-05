import cors from 'cors';
import express, { type Express } from 'express';
import { serverEnv } from './config/env.js';
import { authRouter } from './routes/auth.routes.js';
import { channelsRouter } from './routes/channels.routes.js';
import { healthRouter } from './routes/health.routes.js';
import { keypoolRouter } from './routes/keypool.routes.js';
import { keysRouter } from './routes/keys.routes.js';
import { schedulesRouter } from './routes/schedules.routes.js';
import { videosRouter } from './routes/videos.routes.js';
import { plannerRouter } from './planner/index.js';
import { ttsRouter } from './tts/index.js';
import { imagesRouter } from './images/index.js';
import { captionsRouter } from './captions/index.js';
import { renderRouter } from './render/index.js';
import { schedulerRouter } from './scheduler/index.js';
import { uploaderRouter, youtubeCallbackRouter } from './uploader/index.js';
import { analyticsRouter } from './analytics/index.js';
import { requireOwnerAuth } from './middleware/auth.middleware.js';
import { errorMiddleware } from './utils/errors.js';
import { createLogger } from './utils/logger.js';

const logger = createLogger('http');

export function createApiApp(): Express {
  const app = express();

  app.set('trust proxy', true);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (serverEnv.allowedOrigin && origin === serverEnv.allowedOrigin) {
          callback(null, true);
          return;
        }
        if (
          serverEnv.nodeEnv !== 'production' &&
          (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:'))
        ) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
    })
  );

  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.originalUrl.startsWith('/api')) {
        logger.info(`${req.method} ${req.originalUrl}`, {
          status: res.statusCode,
          durationMs: Date.now() - start,
        });
      }
    });
    next();
  });

  // Public health check and Google OAuth redirect callback
  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/youtube', youtubeCallbackRouter);

  // All application API routes require owner authentication
  app.use('/api/keypool', requireOwnerAuth, keypoolRouter);
  app.use('/api/keys', requireOwnerAuth, keysRouter);
  app.use('/api/channels', requireOwnerAuth, channelsRouter);
  app.use('/api/schedules', requireOwnerAuth, schedulesRouter);
  app.use('/api/videos', requireOwnerAuth, videosRouter);
  app.use('/api/planner', requireOwnerAuth, plannerRouter);
  app.use('/api/tts', requireOwnerAuth, ttsRouter);
  app.use('/api/images', requireOwnerAuth, imagesRouter);
  app.use('/api/captions', requireOwnerAuth, captionsRouter);
  app.use('/api/render', requireOwnerAuth, renderRouter);
  app.use('/api/youtube', requireOwnerAuth, uploaderRouter);
  app.use('/api/scheduler', requireOwnerAuth, schedulerRouter);
  app.use('/api/analytics', requireOwnerAuth, analyticsRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: 'API route not found.',
      },
    });
  });

  app.use(errorMiddleware);

  return app;
}
