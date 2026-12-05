import { Router } from 'express';
import type { VideoFormat, VideoVisibility } from '../../../shared/src/index.js';
import { channelsRepo } from '../db/repositories/index.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';

export const channelsRouter = Router();

function parseOptionalFormat(raw: unknown): VideoFormat | undefined {
  if (raw === undefined) return undefined;
  if (raw === 'short' || raw === 'long') return raw;
  throw new ValidationError('Field "format" must be "short" or "long".');
}

function parseOptionalVisibility(raw: unknown): VideoVisibility | undefined {
  if (raw === undefined) return undefined;
  if (raw === 'public' || raw === 'unlisted' || raw === 'private') return raw;
  throw new ValidationError('Field "visibility" must be "public", "unlisted", or "private".');
}

function parseOptionalDestinations(raw: unknown): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new ValidationError('Field "destinations" must be an array of destination IDs.');
  }
  const normalized = Array.from(
    new Set(
      raw
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean)
    )
  );
  if (normalized.length === 0) {
    throw new ValidationError('Field "destinations" must contain at least one destination.');
  }
  return normalized;
}

function assertString(value: unknown, field: string, required = true): string | undefined {
  if (value === undefined) {
    if (required) throw new ValidationError(`Field "${field}" is required.`);
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new ValidationError(`Field "${field}" must be a string.`);
  }
  const trimmed = value.trim();
  if (required && trimmed.length === 0) {
    throw new ValidationError(`Field "${field}" cannot be empty.`);
  }
  return trimmed;
}

channelsRouter.get('/', async (_req, res, next) => {
  try {
    const channels = await channelsRepo.list();
    res.json({ ok: true, data: channels });
  } catch (error) {
    next(error);
  }
});

channelsRouter.get('/:channelId', async (req, res, next) => {
  try {
    const channel = await channelsRepo.getById(req.params.channelId);
    if (!channel) {
      throw new NotFoundError(`Channel "${req.params.channelId}" not found.`);
    }
    res.json({ ok: true, data: channel });
  } catch (error) {
    next(error);
  }
});

channelsRouter.post('/', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const format = parseOptionalFormat(body.format) ?? 'short';
    const created = await channelsRepo.create({
      name: assertString(body.name, 'name')!,
      niche: assertString(body.niche, 'niche')!,
      language: assertString(body.language, 'language')!,
      styleGuide: assertString(body.styleGuide, 'styleGuide', false) ?? '',
      voiceId: assertString(body.voiceId, 'voiceId', false) ?? '',
      format,
      visibility: parseOptionalVisibility(body.visibility) ?? 'public',
      destinations: parseOptionalDestinations(body.destinations) ?? ['youtube'],
      aspectRatio: format === 'short' ? '9:16' : body.aspectRatio === '9:16' ? '9:16' : '16:9',
      consistencyNotes: assertString(body.consistencyNotes, 'consistencyNotes', false),
      categoryId: assertString(body.categoryId, 'categoryId', false),
      aiDisclosure: typeof body.aiDisclosure === 'boolean' ? body.aiDisclosure : true,
      autoApplyStrategy:
        typeof body.autoApplyStrategy === 'boolean' ? body.autoApplyStrategy : false,
      titleTesting: typeof body.titleTesting === 'boolean' ? body.titleTesting : false,
    });
    res.status(201).json({ ok: true, data: created });
  } catch (error) {
    next(error);
  }
});

channelsRouter.patch('/:channelId', async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const format = parseOptionalFormat(body.format);
    const updated = await channelsRepo.update(req.params.channelId, {
      name: assertString(body.name, 'name', false),
      niche: assertString(body.niche, 'niche', false),
      language: assertString(body.language, 'language', false),
      styleGuide: assertString(body.styleGuide, 'styleGuide', false),
      voiceId: assertString(body.voiceId, 'voiceId', false),
      format,
      visibility: parseOptionalVisibility(body.visibility),
      destinations: parseOptionalDestinations(body.destinations),
      aspectRatio:
        format === 'short'
          ? '9:16'
          : body.aspectRatio !== undefined
            ? body.aspectRatio === '9:16'
              ? '9:16'
              : '16:9'
            : undefined,
      consistencyNotes: assertString(body.consistencyNotes, 'consistencyNotes', false),
      categoryId: assertString(body.categoryId, 'categoryId', false),
      aiDisclosure: typeof body.aiDisclosure === 'boolean' ? body.aiDisclosure : undefined,
      autoApplyStrategy:
        typeof body.autoApplyStrategy === 'boolean' ? body.autoApplyStrategy : undefined,
      titleTesting: typeof body.titleTesting === 'boolean' ? body.titleTesting : undefined,
    });
    res.json({ ok: true, data: updated });
  } catch (error) {
    next(error);
  }
});

channelsRouter.delete('/:channelId', async (req, res, next) => {
  try {
    await channelsRepo.remove(req.params.channelId);
    res.json({ ok: true, data: { deleted: true } });
  } catch (error) {
    next(error);
  }
});
