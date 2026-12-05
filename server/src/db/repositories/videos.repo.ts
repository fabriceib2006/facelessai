import {
  FIRESTORE_COLLECTIONS,
  VIDEO_STATUSES,
  type CreateVideoInput,
  type UpdateVideoInput,
  type Video,
  type VideoStatus,
} from '../../../../shared/src/index.js';
import { NotFoundError } from '../../utils/errors.js';
import { createLogger } from '../../utils/logger.js';
import { getFirestoreDb } from '../firebase.js';

const logger = createLogger('videos-repo');
const COLLECTION = FIRESTORE_COLLECTIONS.VIDEOS;

function parseStatus(raw: unknown): VideoStatus {
  if (typeof raw === 'string' && VIDEO_STATUSES.includes(raw as VideoStatus)) {
    return raw as VideoStatus;
  }
  return 'planned';
}

function mapVideoDoc(id: string, data: Record<string, unknown>): Video {
  return {
    id,
    channelId: typeof data.channelId === 'string' ? data.channelId : '',
    status: parseStatus(data.status),
    topic: typeof data.topic === 'string' ? data.topic : '',
    title: typeof data.title === 'string' ? data.title : '',
    targetLengthSeconds:
      typeof data.targetLengthSeconds === 'number' ? data.targetLengthSeconds : 60,
    scheduledFor: typeof data.scheduledFor === 'number' ? data.scheduledFor : null,
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : Date.now(),
    error: typeof data.error === 'string' ? data.error : null,
    description: typeof data.description === 'string' ? data.description : undefined,
    fullScript: typeof data.fullScript === 'string' ? data.fullScript : undefined,
    scenes: Array.isArray(data.scenes) ? (data.scenes as Video['scenes']) : undefined,
    estimatedTotalSeconds:
      typeof data.estimatedTotalSeconds === 'number' ? data.estimatedTotalSeconds : undefined,
    plannedAt: typeof data.plannedAt === 'number' ? data.plannedAt : undefined,
    providerUsed: typeof data.providerUsed === 'string' ? data.providerUsed : undefined,
    modelUsed: typeof data.modelUsed === 'string' ? data.modelUsed : undefined,
    progress:
      data.progress && typeof data.progress === 'object'
        ? (data.progress as Video['progress'])
        : undefined,
    failedStage:
      typeof data.failedStage === 'string' ? (data.failedStage as Video['failedStage']) : null,
    retryCount: typeof data.retryCount === 'number' ? data.retryCount : undefined,
    nextRetryAt: typeof data.nextRetryAt === 'number' ? data.nextRetryAt : null,
    actualTotalSeconds:
      typeof data.actualTotalSeconds === 'number' ? data.actualTotalSeconds : undefined,
    thumbnailImagePrompt:
      typeof data.thumbnailImagePrompt === 'string' ? data.thumbnailImagePrompt : undefined,
    thumbnailText: typeof data.thumbnailText === 'string' ? data.thumbnailText : undefined,
    thumbnailPath: typeof data.thumbnailPath === 'string' ? data.thumbnailPath : undefined,
    captions:
      data.captions && typeof data.captions === 'object'
        ? (data.captions as Video['captions'])
        : undefined,
    outputMp4Path: typeof data.outputMp4Path === 'string' ? data.outputMp4Path : undefined,
    renderedAt: typeof data.renderedAt === 'number' ? data.renderedAt : undefined,
    tags: Array.isArray(data.tags)
      ? data.tags.filter((t): t is string => typeof t === 'string')
      : undefined,
    youtubeVideoId: typeof data.youtubeVideoId === 'string' ? data.youtubeVideoId : undefined,
    youtubeUrl: typeof data.youtubeUrl === 'string' ? data.youtubeUrl : undefined,
    publishAt: typeof data.publishAt === 'number' ? data.publishAt : null,
    publishedAt: typeof data.publishedAt === 'number' ? data.publishedAt : null,
    privacyStatus:
      data.privacyStatus === 'private' ||
      data.privacyStatus === 'public' ||
      data.privacyStatus === 'unlisted'
        ? data.privacyStatus
        : undefined,
    publishRestrictionWarning:
      typeof data.publishRestrictionWarning === 'string'
        ? data.publishRestrictionWarning
        : null,
    scheduleId: typeof data.scheduleId === 'string' ? data.scheduleId : undefined,
    slotKey: typeof data.slotKey === 'string' ? data.slotKey : undefined,
    titleTest:
      data.titleTest && typeof data.titleTest === 'object'
        ? (data.titleTest as Video['titleTest'])
        : undefined,
    destinations:
      data.destinations && typeof data.destinations === 'object'
        ? (data.destinations as Video['destinations'])
        : undefined,
    deletedAt: typeof data.deletedAt === 'number' ? data.deletedAt : null,
    deletedFrom:
      data.deletedFrom === 'app' || data.deletedFrom === 'youtube'
        ? data.deletedFrom
        : null,
  };
}

export interface ListVideosFilter {
  channelId?: string;
  status?: VideoStatus;
  limitCount?: number;
  includeDeleted?: boolean;
}

const OPTIONAL_FIELDS: Array<keyof UpdateVideoInput> = [
  'description',
  'fullScript',
  'scenes',
  'estimatedTotalSeconds',
  'plannedAt',
  'providerUsed',
  'modelUsed',
  'progress',
  'failedStage',
  'retryCount',
  'nextRetryAt',
  'actualTotalSeconds',
  'thumbnailImagePrompt',
  'thumbnailText',
  'thumbnailPath',
  'captions',
  'outputMp4Path',
  'renderedAt',
  'tags',
  'youtubeVideoId',
  'youtubeUrl',
  'publishAt',
  'publishedAt',
  'privacyStatus',
  'publishRestrictionWarning',
  'scheduleId',
  'slotKey',
  'titleTest',
  'destinations',
  'deletedAt',
  'deletedFrom',
];

export const videosRepo = {
  async list(filter: ListVideosFilter = {}): Promise<Video[]> {
    const db = getFirestoreDb();
    const limitCount = filter.limitCount ?? 100;
    const base = db.collection(COLLECTION);

    // Avoid composite Firestore indexes by never combining .where() with .orderBy() on another field.
    let items: Video[];
    if (filter.channelId) {
      const snapshot = await base.where('channelId', '==', filter.channelId).get();
      items = snapshot.docs.map((doc) => mapVideoDoc(doc.id, doc.data()));
    } else if (filter.status) {
      const snapshot = await base.where('status', '==', filter.status).get();
      items = snapshot.docs.map((doc) => mapVideoDoc(doc.id, doc.data()));
    } else {
      const fetchLimit = filter.includeDeleted ? limitCount : Math.max(limitCount, 200);
      const snapshot = await base.orderBy('createdAt', 'desc').limit(fetchLimit).get();
      items = snapshot.docs.map((doc) => mapVideoDoc(doc.id, doc.data()));
    }

    if (filter.status) {
      items = items.filter((v) => v.status === filter.status);
    } else if (!filter.includeDeleted) {
      items = items.filter((v) => v.status !== 'deleted' && !v.deletedAt);
    }

    items.sort((a, b) => b.createdAt - a.createdAt);
    return items.slice(0, limitCount);
  },

  async findBySlotKey(slotKey: string): Promise<Video | null> {
    const db = getFirestoreDb();
    const snap = await db.collection(COLLECTION).where('slotKey', '==', slotKey).limit(10).get();
    if (snap.empty) return null;
    const docs = snap.docs.map((doc) => mapVideoDoc(doc.id, doc.data()));
    return docs.find((v) => v.status !== 'deleted' && !v.deletedAt) ?? null;
  },

  async softDelete(videoId: string, deletedFrom: 'app' | 'youtube'): Promise<Video> {
    return this.update(videoId, {
      status: 'deleted',
      deletedAt: Date.now(),
      deletedFrom,
      scheduledFor: null,
    });
  },

  async listActiveYouTubeVideos(): Promise<Video[]> {
    const items = await this.list({ limitCount: 500, includeDeleted: false });
    return items.filter(
      (v) =>
        Boolean(v.youtubeVideoId) &&
        v.status !== 'deleted' &&
        !v.deletedAt &&
        (v.status === 'scheduled' || v.status === 'published')
    );
  },

  async getById(videoId: string): Promise<Video | null> {
    const db = getFirestoreDb();
    const doc = await db.collection(COLLECTION).doc(videoId).get();
    if (!doc.exists) {
      return null;
    }
    return mapVideoDoc(doc.id, doc.data() ?? {});
  },

  async create(input: CreateVideoInput): Promise<Video> {
    const db = getFirestoreDb();
    const createdAt = Date.now();
    const payload: Record<string, unknown> = {
      channelId: input.channelId.trim(),
      status: input.status,
      topic: input.topic.trim(),
      title: input.title.trim(),
      targetLengthSeconds: input.targetLengthSeconds,
      scheduledFor: input.scheduledFor ?? null,
      createdAt,
      error: input.error ?? null,
    };

    for (const key of OPTIONAL_FIELDS) {
      const value = input[key];
      if (value !== undefined) {
        payload[key] = typeof value === 'string' ? value.trim() : value;
      }
    }

    const docRef = await db.collection(COLLECTION).add(payload);
    logger.info('Created video record', {
      videoId: docRef.id,
      channelId: payload.channelId,
      status: payload.status,
    });
    return mapVideoDoc(docRef.id, payload);
  },

  async update(videoId: string, input: UpdateVideoInput): Promise<Video> {
    const db = getFirestoreDb();
    const docRef = db.collection(COLLECTION).doc(videoId);
    const existing = await docRef.get();
    if (!existing.exists) {
      throw new NotFoundError(`Video "${videoId}" not found.`);
    }

    const updates: Record<string, unknown> = {};
    if (typeof input.channelId === 'string') updates.channelId = input.channelId.trim();
    if (input.status !== undefined) updates.status = input.status;
    if (typeof input.topic === 'string') updates.topic = input.topic.trim();
    if (typeof input.title === 'string') updates.title = input.title.trim();
    if (typeof input.targetLengthSeconds === 'number') {
      updates.targetLengthSeconds = input.targetLengthSeconds;
    }
    if (input.scheduledFor !== undefined) updates.scheduledFor = input.scheduledFor;
    if (input.error !== undefined) updates.error = input.error;

    for (const key of OPTIONAL_FIELDS) {
      if (input[key] !== undefined) {
        updates[key] = input[key];
      }
    }

    if (Object.keys(updates).length > 0) {
      await docRef.update(updates);
      logger.info('Updated video record', { videoId, status: updates.status });
    }

    const refreshed = await docRef.get();
    return mapVideoDoc(refreshed.id, refreshed.data() ?? {});
  },

  async remove(videoId: string): Promise<void> {
    const db = getFirestoreDb();
    const docRef = db.collection(COLLECTION).doc(videoId);
    const existing = await docRef.get();
    if (!existing.exists) {
      throw new NotFoundError(`Video "${videoId}" not found.`);
    }
    await docRef.delete();
    logger.info('Deleted video record', { videoId });
  },
};
