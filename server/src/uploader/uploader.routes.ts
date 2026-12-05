import { Router } from 'express';
import { videosRepo } from '../db/repositories/index.js';
import { NotFoundError } from '../utils/errors.js';
import { youtubeAuthService } from './youtubeAuthService.js';
import { youtubeUploadService } from './youtubeUploadService.js';

export const youtubeCallbackRouter = Router();

youtubeCallbackRouter.get('/callback', async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : undefined;
  const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

  if (oauthError || !code) {
    const safeMsg = (oauthError || 'Authorization cancelled').replace(/[<>"'&]/g, '');
    res.status(400).setHeader('Content-Type', 'text/html; charset=utf-8').send(`<!doctype html>
<html><body>
<script>
  if (window.opener) {
    window.opener.postMessage({ type: 'YOUTUBE_OAUTH_ERROR', message: '${safeMsg}' }, '*');
  }
  window.close();
</script>
<p>YouTube connection cancelled: ${safeMsg}. You can close this window.</p>
</body></html>`);
    return;
  }

  try {
    const result = await youtubeAuthService.handleCallback({ code, state, req });
    const safeTitle = (result.channelTitle || 'YouTube Channel').replace(/[<>"'&]/g, '');
    res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(`<!doctype html>
<html><body>
<script>
  if (window.opener) {
    window.opener.postMessage({ type: 'YOUTUBE_OAUTH_SUCCESS', channelTitle: '${safeTitle}' }, '*');
  }
  window.close();
</script>
<p>Connected to YouTube (${safeTitle}). You can close this window.</p>
</body></html>`);
  } catch (err) {
    const msg = (err instanceof Error ? err.message : 'OAuth exchange failed').replace(/[<>"'&]/g, '');
    res.status(500).setHeader('Content-Type', 'text/html; charset=utf-8').send(`<!doctype html>
<html><body>
<script>
  if (window.opener) {
    window.opener.postMessage({ type: 'YOUTUBE_OAUTH_ERROR', message: '${msg}' }, '*');
  }
  window.close();
</script>
<p>YouTube OAuth error: ${msg}. You can close this window.</p>
</body></html>`);
  }
});

export const uploaderRouter = Router();

uploaderRouter.get('/status', async (req, res, next) => {
  try {
    const status = await youtubeAuthService.getConnectionStatus(req);
    res.json({ ok: true, data: status });
  } catch (error) {
    next(error);
  }
});

uploaderRouter.get('/connect', (req, res, next) => {
  try {
    const result = youtubeAuthService.generateConsentUrl(req);
    res.json({ ok: true, data: result });
  } catch (error) {
    next(error);
  }
});

uploaderRouter.post('/disconnect', async (_req, res, next) => {
  try {
    await youtubeAuthService.disconnect();
    res.json({ ok: true, data: { disconnected: true } });
  } catch (error) {
    next(error);
  }
});

uploaderRouter.post('/videos/:videoId/upload', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as {
      publishAt?: number | null;
      tags?: string[];
      categoryId?: string;
      aiDisclosure?: boolean;
    };
    const updated = await youtubeUploadService.uploadVideo(req.params.videoId, body);
    res.json({ ok: true, data: updated });
  } catch (error) {
    next(error);
  }
});

uploaderRouter.post('/videos/:videoId/sync-status', async (req, res, next) => {
  try {
    const video = await videosRepo.getById(req.params.videoId);
    if (!video) throw new NotFoundError(`Video "${req.params.videoId}" not found.`);
    const updated = await youtubeUploadService.syncPublishStatusIfDue(video);
    res.json({ ok: true, data: updated });
  } catch (error) {
    next(error);
  }
});
