import {
  DEFAULT_CHANNEL_CATEGORY_ID,
  DEFAULT_CHANNEL_DESTINATIONS,
  DEFAULT_CHANNEL_FORMAT,
  DEFAULT_CHANNEL_VISIBILITY,
  FIRESTORE_COLLECTIONS,
  type AspectRatio,
  type Channel,
  type CreateChannelInput,
  type UpdateChannelInput,
  type VideoFormat,
  type VideoVisibility,
} from '../../../../shared/src/index.js';
import { NotFoundError } from '../../utils/errors.js';
import { createLogger } from '../../utils/logger.js';
import { getFirestoreDb } from '../firebase.js';

const logger = createLogger('channels-repo');
const COLLECTION = FIRESTORE_COLLECTIONS.CHANNELS;

function parseFormat(raw: unknown): VideoFormat {
  return raw === 'long' ? 'long' : DEFAULT_CHANNEL_FORMAT;
}

function parseVisibility(raw: unknown): VideoVisibility {
  if (raw === 'public' || raw === 'unlisted' || raw === 'private') {
    return raw;
  }
  return DEFAULT_CHANNEL_VISIBILITY;
}

function parseDestinations(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_CHANNEL_DESTINATIONS];
  const normalized = Array.from(
    new Set(
      raw
        .filter((d): d is string => typeof d === 'string')
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean)
    )
  );
  return normalized.length > 0 ? normalized : [...DEFAULT_CHANNEL_DESTINATIONS];
}

function parseAspectRatio(raw: unknown, format: VideoFormat): AspectRatio {
  if (format === 'short') return '9:16';
  return raw === '9:16' ? '9:16' : '16:9';
}

function mapChannelDoc(id: string, data: Record<string, unknown>): Channel {
  const format = parseFormat(data.format);
  return {
    id,
    name: typeof data.name === 'string' ? data.name : '',
    niche: typeof data.niche === 'string' ? data.niche : '',
    language: typeof data.language === 'string' ? data.language : 'en',
    styleGuide: typeof data.styleGuide === 'string' ? data.styleGuide : '',
    voiceId: typeof data.voiceId === 'string' ? data.voiceId : '',
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : Date.now(),
    format,
    visibility: parseVisibility(data.visibility),
    destinations: parseDestinations(data.destinations),
    aspectRatio: parseAspectRatio(data.aspectRatio, format),
    consistencyNotes:
      typeof data.consistencyNotes === 'string' ? data.consistencyNotes : undefined,
    categoryId:
      typeof data.categoryId === 'string' && data.categoryId.trim()
        ? data.categoryId
        : DEFAULT_CHANNEL_CATEGORY_ID,
    aiDisclosure: typeof data.aiDisclosure === 'boolean' ? data.aiDisclosure : true,
    autoApplyStrategy:
      typeof data.autoApplyStrategy === 'boolean' ? data.autoApplyStrategy : false,
    titleTesting: typeof data.titleTesting === 'boolean' ? data.titleTesting : false,
  };
}

export const channelsRepo = {
  async list(limitCount = 100): Promise<Channel[]> {
    const db = getFirestoreDb();
    const snapshot = await db
      .collection(COLLECTION)
      .orderBy('createdAt', 'desc')
      .limit(limitCount)
      .get();
    return snapshot.docs.map((doc) => mapChannelDoc(doc.id, doc.data()));
  },

  async getById(channelId: string): Promise<Channel | null> {
    const db = getFirestoreDb();
    const doc = await db.collection(COLLECTION).doc(channelId).get();
    if (!doc.exists) {
      return null;
    }
    return mapChannelDoc(doc.id, doc.data() ?? {});
  },

  async create(input: CreateChannelInput): Promise<Channel> {
    const db = getFirestoreDb();
    const createdAt = Date.now();
    const format = parseFormat(input.format);
    const payload: Record<string, unknown> = {
      name: input.name.trim(),
      niche: input.niche.trim(),
      language: input.language.trim(),
      styleGuide: input.styleGuide.trim(),
      voiceId: input.voiceId.trim(),
      format,
      visibility: parseVisibility(input.visibility),
      destinations: parseDestinations(input.destinations),
      aspectRatio: parseAspectRatio(input.aspectRatio, format),
      categoryId: input.categoryId?.trim() || DEFAULT_CHANNEL_CATEGORY_ID,
      aiDisclosure: input.aiDisclosure ?? true,
      autoApplyStrategy: input.autoApplyStrategy ?? false,
      titleTesting: input.titleTesting ?? false,
      createdAt,
    };
    if (typeof input.consistencyNotes === 'string' && input.consistencyNotes.trim()) {
      payload.consistencyNotes = input.consistencyNotes.trim();
    }
    const docRef = await db.collection(COLLECTION).add(payload);
    logger.info('Created channel', { channelId: docRef.id, name: payload.name, format });
    return mapChannelDoc(docRef.id, payload);
  },

  async update(channelId: string, input: UpdateChannelInput): Promise<Channel> {
    const db = getFirestoreDb();
    const docRef = db.collection(COLLECTION).doc(channelId);
    const existing = await docRef.get();
    if (!existing.exists) {
      throw new NotFoundError(`Channel "${channelId}" not found.`);
    }

    const existingData = existing.data() ?? {};
    const nextFormat =
      input.format !== undefined ? parseFormat(input.format) : parseFormat(existingData.format);

    const updates: Record<string, unknown> = {};
    if (typeof input.name === 'string') updates.name = input.name.trim();
    if (typeof input.niche === 'string') updates.niche = input.niche.trim();
    if (typeof input.language === 'string') updates.language = input.language.trim();
    if (typeof input.styleGuide === 'string') updates.styleGuide = input.styleGuide.trim();
    if (typeof input.voiceId === 'string') updates.voiceId = input.voiceId.trim();
    if (input.format !== undefined) updates.format = nextFormat;
    if (input.visibility !== undefined) updates.visibility = parseVisibility(input.visibility);
    if (input.destinations !== undefined) updates.destinations = parseDestinations(input.destinations);
    if (nextFormat === 'short') {
      updates.aspectRatio = '9:16';
    } else if (input.aspectRatio !== undefined) {
      updates.aspectRatio = parseAspectRatio(input.aspectRatio, nextFormat);
    }
    if (typeof input.consistencyNotes === 'string') {
      updates.consistencyNotes = input.consistencyNotes.trim();
    }
    if (typeof input.categoryId === 'string') {
      updates.categoryId = input.categoryId.trim() || DEFAULT_CHANNEL_CATEGORY_ID;
    }
    if (typeof input.aiDisclosure === 'boolean') updates.aiDisclosure = input.aiDisclosure;
    if (typeof input.autoApplyStrategy === 'boolean') {
      updates.autoApplyStrategy = input.autoApplyStrategy;
    }
    if (typeof input.titleTesting === 'boolean') updates.titleTesting = input.titleTesting;

    if (Object.keys(updates).length > 0) {
      await docRef.update(updates);
      logger.info('Updated channel', { channelId });
    }

    const refreshed = await docRef.get();
    return mapChannelDoc(refreshed.id, refreshed.data() ?? {});
  },

  async remove(channelId: string): Promise<void> {
    const db = getFirestoreDb();
    const docRef = db.collection(COLLECTION).doc(channelId);
    const existing = await docRef.get();
    if (!existing.exists) {
      throw new NotFoundError(`Channel "${channelId}" not found.`);
    }
    await docRef.delete();
    logger.info('Deleted channel', { channelId });
  },
};
