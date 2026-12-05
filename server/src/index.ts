import { createApiApp } from './app.js';
import { analyticsService, strategyService } from './analytics/index.js';
import { serverEnv } from './config/env.js';
import { registerAnalyticsSchedulerHooks, schedulerService } from './scheduler/index.js';
import { createLogger } from './utils/logger.js';

const logger = createLogger('server');
const app = createApiApp();

const server = app.listen(serverEnv.port, '0.0.0.0', () => {
  registerAnalyticsSchedulerHooks({
    runDailyAnalytics: async () => {
      await analyticsService.syncAnalytics();
    },
    runWeeklyStrategy: async () => {
      await strategyService.runAllChannelsWeeklyStrategy();
    },
  });
  schedulerService.start();
  logger.info('FacelessAI server listening', {
    port: serverEnv.port,
    nodeEnv: serverEnv.nodeEnv,
  });
});

function shutdown(signal: string): void {
  logger.info(`Received ${signal}; shutting down gracefully`);
  schedulerService.stop();
  server.close(() => {
    logger.info('HTTP server closed');
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
