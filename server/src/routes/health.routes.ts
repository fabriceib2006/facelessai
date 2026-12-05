import { Router } from 'express';
import type { HealthResponse } from '../../../shared/src/index.js';
import { getFirebaseAdminStatus } from '../db/firebase.js';
import { keyPoolManager } from '../keypool/index.js';
import { schedulerService } from '../scheduler/index.js';
import { youtubeAuthService } from '../uploader/index.js';
import { checkFfmpegAvailable } from '../utils/ffmpeg.js';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res) => {
  const firebase = getFirebaseAdminStatus();
  const [ffmpeg, ytStatus, schedStatus] = await Promise.all([
    checkFfmpegAvailable().catch(() => ({ available: false, version: null })),
    youtubeAuthService.getConnectionStatus().catch(() => ({
      connected: false,
      auditStatus: 'unknown' as const,
      tokenWarning: null,
    })),
    schedulerService.getStatus().catch(() => ({ lastTickAt: null, nextSlotAt: null })),
  ]);

  const payload: HealthResponse = {
    status: firebase.initialized && ffmpeg.available ? 'ok' : 'degraded',
    service: 'faceless-ai-server',
    phase: 8,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: Date.now(),
    firebaseAdminInitialized: firebase.initialized,
    firebaseProjectId: firebase.projectId,
    firebaseError: firebase.error,
    keyPoolConfigured: keyPoolManager.getConfiguredCounts(),
    ffmpegAvailable: ffmpeg.available,
    ffmpegVersion: ffmpeg.version,
    youtubeConnected: ytStatus.connected,
    youtubeAuditStatus: ytStatus.auditStatus ?? 'unknown',
    youtubeTokenWarning: ytStatus.tokenWarning ?? null,
    schedulerLastTickAt: schedStatus.lastTickAt,
    schedulerNextSlotAt: schedStatus.nextSlotAt,
  };

  res.status(200).json({ ok: true, data: payload });
});
