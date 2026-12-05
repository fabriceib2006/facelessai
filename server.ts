import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { analyticsService, strategyService } from './server/src/analytics/index.js';
import { createApiApp } from './server/src/app.js';
import { serverEnv } from './server/src/config/env.js';
import { registerAnalyticsSchedulerHooks, schedulerService } from './server/src/scheduler/index.js';
import { createLogger } from './server/src/utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const logger = createLogger('preview-server');

async function start(): Promise<void> {
  const app = createApiApp();

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(serverEnv.port, '0.0.0.0', () => {
    registerAnalyticsSchedulerHooks({
      runDailyAnalytics: async () => {
        await analyticsService.syncAnalytics();
      },
      runWeeklyStrategy: async () => {
        await strategyService.runAllChannelsWeeklyStrategy();
      },
    });
    schedulerService.start();
    logger.info('FacelessAI full-stack server running', {
      port: serverEnv.port,
      mode: process.env.NODE_ENV ?? 'development',
    });
  });
}

start().catch((error) => {
  logger.error('Failed starting server', {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
