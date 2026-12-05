import { Router } from 'express';
import { DEEPGRAM_VOICES, ttsConfig } from './config.js';
import { ttsService } from './ttsService.js';

export const ttsRouter = Router();

ttsRouter.get('/voices', (_req, res) => {
  res.json({
    ok: true,
    data: {
      defaultVoiceId: ttsConfig.defaultVoiceId,
      voices: DEEPGRAM_VOICES,
    },
  });
});

ttsRouter.post('/preview', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as { voiceId?: string; text?: string };
    const buffer = await ttsService.previewVoice(body.voiceId, body.text);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', String(buffer.length));
    res.send(buffer);
  } catch (error) {
    next(error);
  }
});

ttsRouter.post('/videos/:videoId', async (req, res, next) => {
  try {
    const force = Boolean((req.body as { force?: boolean } | undefined)?.force);
    const updated = await ttsService.synthesizeVideoScenes(req.params.videoId, { force });
    res.json({ ok: true, data: updated });
  } catch (error) {
    next(error);
  }
});
