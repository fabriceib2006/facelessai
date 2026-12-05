import { Router } from 'express';
import { VIDEO_STATUSES, type VideoStatus } from '../../../shared/src/index.js';
import { videosRepo } from '../db/repositories/index.js';
import { youtubeSyncService } from '../uploader/index.js';
import { ValidationError } from '../utils/errors.js';

export const videosRouter = Router();

function assertStatus(raw: unknown): VideoStatus {
  if (typeof raw !== 'string' || !VIDEO_STATUSES.includes(raw as VideoStatus)) {
    throw new ValidationError(
      `Invalid status "${String(raw)}". Allowed values: ${VIDEO_STATUSES.join(', ')}.`
    );
  }
  return raw as VideoStatus;
}

videosRouter.get('/', async (req, res, next) => {
  try {
    const channelId =
      typeof req.query.channelId === 'string' && req.query.channelId.trim().length > 0
        ? req.query.channelId.trim()
        : undefined;
    const status =
      typeof req.query.status === 'string' && req.query.status.trim().length > 0
        ? assertStatus(req.query.status.trim())
        : undefined;

    const videos = await videosRepo.list({ channelId, status });
    res.json({ ok: true, data: videos });
  } catch (error) {
    next(error);
  }
});

videosRouter.post('/', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.channelId !== 'string' || body.channelId.trim().length === 0) {
      throw new ValidationError('Field "channelId" is required.');
    }
    if (typeof body.topic !== 'string' || body.topic.trim().length === 0) {
      throw new ValidationError('Field "topic" is required.');
    }
    if (typeof body.title !== 'string' || body.title.trim().length === 0) {
      throw new ValidationError('Field "title" is required.');
    }
    if (
      typeof body.targetLengthSeconds !== 'number' ||
      !Number.isFinite(body.targetLengthSeconds) ||
      body.targetLengthSeconds < 5 ||
      body.targetLengthSeconds > 3600
    ) {
      throw new ValidationError(
        'Field "targetLengthSeconds" must be between 5 and 3600 seconds.'
      );
    }

    const status = body.status !== undefined ? assertStatus(body.status) : 'planned';
    const scheduledFor =
      body.scheduledFor === null || body.scheduledFor === undefined
        ? null
        : typeof body.scheduledFor === 'number' && Number.isFinite(body.scheduledFor)
          ? body.scheduledFor
          : (() => {
              throw new ValidationError('Field "scheduledFor" must be a timestamp or null.');
            })();

    const created = await videosRepo.create({
      channelId: body.channelId.trim(),
      status,
      topic: body.topic.trim(),
      title: body.title.trim(),
      targetLengthSeconds: Math.round(body.targetLengthSeconds),
      scheduledFor,
      error: typeof body.error === 'string' ? body.error.trim() : null,
    });
    res.status(201).json({ ok: true, data: created });
  } catch (error) {
    next(error);
  }
});

videosRouter.patch('/:videoId', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updates: Record<string, unknown> = {};

    if (body.status !== undefined) updates.status = assertStatus(body.status);
    if (body.topic !== undefined) {
      if (typeof body.topic !== 'string' || body.topic.trim().length === 0) {
        throw new ValidationError('Field "topic" must be a non-empty string.');
      }
      updates.topic = body.topic.trim();
    }
    if (body.title !== undefined) {
      if (typeof body.title !== 'string' || body.title.trim().length === 0) {
        throw new ValidationError('Field "title" must be a non-empty string.');
      }
      updates.title = body.title.trim();
    }
    if (body.targetLengthSeconds !== undefined) {
      if (
        typeof body.targetLengthSeconds !== 'number' ||
        !Number.isFinite(body.targetLengthSeconds) ||
        body.targetLengthSeconds < 5 ||
        body.targetLengthSeconds > 3600
      ) {
        throw new ValidationError(
          'Field "targetLengthSeconds" must be between 5 and 3600 seconds.'
        );
      }
      updates.targetLengthSeconds = Math.round(body.targetLengthSeconds);
    }
    if (body.scheduledFor !== undefined) {
      if (body.scheduledFor !== null && typeof body.scheduledFor !== 'number') {
        throw new ValidationError('Field "scheduledFor" must be a timestamp or null.');
      }
      updates.scheduledFor = body.scheduledFor;
    }
    if (body.error !== undefined) {
      if (body.error !== null && typeof body.error !== 'string') {
        throw new ValidationError('Field "error" must be a string or null.');
      }
      updates.error = body.error;
    }

    const updated = await videosRepo.update(req.params.videoId, updates);
    res.json({ ok: true, data: updated });
  } catch (error) {
    next(error);
  }
});

videosRouter.delete('/:videoId', async (req, res, next) => {
  try {
    const deleteFromYouTube =
      req.query.deleteFromYouTube === 'true' ||
      req.query.deleteYouTube === 'true' ||
      (req.body &&
        typeof req.body === 'object' &&
        Boolean((req.body as Record<string, unknown>).deleteFromYouTube));

    const result = await youtubeSyncService.deleteVideo(req.params.videoId, {
      deleteFromYouTube,
    });
    res.json({ ok: true, data: result });
  } catch (error) {
    next(error);
  }
});

