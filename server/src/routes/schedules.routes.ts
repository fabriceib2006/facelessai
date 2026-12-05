import { Router } from 'express';
import {
  DEFAULT_CHANNEL_FORMAT,
  SHORT_MAX_LENGTH_SECONDS,
} from '../../../shared/src/index.js';
import { channelsRepo, schedulesRepo } from '../db/repositories/index.js';
import { ValidationError } from '../utils/errors.js';

export const schedulesRouter = Router();

const HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function parseUploadTimes(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ValidationError('uploadTimes must be a non-empty array of "HH:mm" strings.');
  }
  const seen = new Set<string>();
  return raw.map((item) => {
    if (typeof item !== 'string' || !HH_MM_PATTERN.test(item.trim())) {
      throw new ValidationError(`Invalid upload time "${String(item)}". Expected "HH:mm".`);
    }
    const normalized = item.trim();
    if (seen.has(normalized)) {
      throw new ValidationError(`Duplicate upload time "${normalized}". Each slot must be unique.`);
    }
    seen.add(normalized);
    return normalized;
  });
}

async function assertLengthMatchesChannelFormat(
  channelId: string,
  videoLengthSeconds: number
): Promise<void> {
  const channel = await channelsRepo.getById(channelId).catch(() => null);
  const format = channel?.format ?? DEFAULT_CHANNEL_FORMAT;
  if (format === 'short' && videoLengthSeconds > SHORT_MAX_LENGTH_SECONDS) {
    throw new ValidationError(
      `YouTube Shorts content profiles support up to ${SHORT_MAX_LENGTH_SECONDS} seconds (received ${videoLengthSeconds}s).`
    );
  }
}

schedulesRouter.get('/', async (req, res, next) => {
  try {
    const channelId =
      typeof req.query.channelId === 'string' && req.query.channelId.trim().length > 0
        ? req.query.channelId.trim()
        : undefined;
    const schedules = await schedulesRepo.list(channelId);
    res.json({ ok: true, data: schedules });
  } catch (error) {
    next(error);
  }
});

schedulesRouter.post('/', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.channelId !== 'string' || body.channelId.trim().length === 0) {
      throw new ValidationError('Field "channelId" is required.');
    }
    if (
      typeof body.videosPerDay !== 'number' ||
      !Number.isInteger(body.videosPerDay) ||
      body.videosPerDay < 1 ||
      body.videosPerDay > 24
    ) {
      throw new ValidationError('Field "videosPerDay" must be an integer between 1 and 24.');
    }
    if (typeof body.timezone !== 'string' || body.timezone.trim().length === 0) {
      throw new ValidationError('Field "timezone" is required.');
    }
    if (
      typeof body.videoLengthSeconds !== 'number' ||
      !Number.isFinite(body.videoLengthSeconds) ||
      body.videoLengthSeconds < 5 ||
      body.videoLengthSeconds > 3600
    ) {
      throw new ValidationError(
        'Field "videoLengthSeconds" must be between 5 and 3600 seconds.'
      );
    }

    const normalizedChannelId = body.channelId.trim();
    const roundedLength = Math.round(body.videoLengthSeconds);
    await assertLengthMatchesChannelFormat(normalizedChannelId, roundedLength);

    const created = await schedulesRepo.create({
      channelId: normalizedChannelId,
      videosPerDay: body.videosPerDay,
      uploadTimes: parseUploadTimes(body.uploadTimes),
      timezone: body.timezone.trim(),
      videoLengthSeconds: roundedLength,
      active: typeof body.active === 'boolean' ? body.active : true,
    });
    res.status(201).json({ ok: true, data: created });
  } catch (error) {
    next(error);
  }
});

schedulesRouter.patch('/:scheduleId', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updates: Record<string, unknown> = {};

    if (body.channelId !== undefined) {
      if (typeof body.channelId !== 'string' || body.channelId.trim().length === 0) {
        throw new ValidationError('Field "channelId" must be a non-empty string.');
      }
      updates.channelId = body.channelId.trim();
    }
    if (body.videosPerDay !== undefined) {
      if (
        typeof body.videosPerDay !== 'number' ||
        !Number.isInteger(body.videosPerDay) ||
        body.videosPerDay < 1 ||
        body.videosPerDay > 24
      ) {
        throw new ValidationError('Field "videosPerDay" must be an integer between 1 and 24.');
      }
      updates.videosPerDay = body.videosPerDay;
    }
    if (body.uploadTimes !== undefined) {
      updates.uploadTimes = parseUploadTimes(body.uploadTimes);
    }
    if (body.timezone !== undefined) {
      if (typeof body.timezone !== 'string' || body.timezone.trim().length === 0) {
        throw new ValidationError('Field "timezone" must be a non-empty string.');
      }
      updates.timezone = body.timezone.trim();
    }
    if (body.videoLengthSeconds !== undefined) {
      if (
        typeof body.videoLengthSeconds !== 'number' ||
        !Number.isFinite(body.videoLengthSeconds) ||
        body.videoLengthSeconds < 5 ||
        body.videoLengthSeconds > 3600
      ) {
        throw new ValidationError(
          'Field "videoLengthSeconds" must be between 5 and 3600 seconds.'
        );
      }
      updates.videoLengthSeconds = Math.round(body.videoLengthSeconds);
    }
    if (body.active !== undefined) {
      if (typeof body.active !== 'boolean') {
        throw new ValidationError('Field "active" must be a boolean.');
      }
      updates.active = body.active;
    }

    if (typeof updates.videoLengthSeconds === 'number') {
      const existing = await schedulesRepo.getById(req.params.scheduleId).catch(() => null);
      const targetChannelId =
        typeof updates.channelId === 'string'
          ? updates.channelId
          : existing?.channelId ?? '';
      if (targetChannelId) {
        await assertLengthMatchesChannelFormat(targetChannelId, updates.videoLengthSeconds);
      }
    }

    const updated = await schedulesRepo.update(req.params.scheduleId, updates);
    res.json({ ok: true, data: updated });
  } catch (error) {
    next(error);
  }
});

schedulesRouter.delete('/:scheduleId', async (req, res, next) => {
  try {
    await schedulesRepo.remove(req.params.scheduleId);
    res.json({ ok: true, data: { deleted: true } });
  } catch (error) {
    next(error);
  }
});
