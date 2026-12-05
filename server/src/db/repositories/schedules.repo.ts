import {
  FIRESTORE_COLLECTIONS,
  type CreateScheduleInput,
  type Schedule,
  type UpdateScheduleInput,
} from '../../../../shared/src/index.js';
import { NotFoundError } from '../../utils/errors.js';
import { createLogger } from '../../utils/logger.js';
import { getFirestoreDb } from '../firebase.js';

const logger = createLogger('schedules-repo');
const COLLECTION = FIRESTORE_COLLECTIONS.SCHEDULES;

function mapScheduleDoc(id: string, data: Record<string, unknown>): Schedule {
  const rawTimes = Array.isArray(data.uploadTimes) ? data.uploadTimes : [];
  return {
    id,
    channelId: typeof data.channelId === 'string' ? data.channelId : '',
    videosPerDay: typeof data.videosPerDay === 'number' ? data.videosPerDay : 1,
    uploadTimes: rawTimes.filter((t): t is string => typeof t === 'string'),
    timezone: typeof data.timezone === 'string' ? data.timezone : 'UTC',
    videoLengthSeconds:
      typeof data.videoLengthSeconds === 'number' ? data.videoLengthSeconds : 60,
    active: typeof data.active === 'boolean' ? data.active : false,
  };
}

export const schedulesRepo = {
  async list(channelId?: string, limitCount = 100): Promise<Schedule[]> {
    const db = getFirestoreDb();
    const base = db.collection(COLLECTION);
    const query = channelId
      ? base.where('channelId', '==', channelId).limit(limitCount)
      : base.limit(limitCount);
    const snapshot = await query.get();
    return snapshot.docs.map((doc) => mapScheduleDoc(doc.id, doc.data()));
  },

  async getById(scheduleId: string): Promise<Schedule | null> {
    const db = getFirestoreDb();
    const doc = await db.collection(COLLECTION).doc(scheduleId).get();
    if (!doc.exists) {
      return null;
    }
    return mapScheduleDoc(doc.id, doc.data() ?? {});
  },

  async create(input: CreateScheduleInput): Promise<Schedule> {
    const db = getFirestoreDb();
    const payload: CreateScheduleInput = {
      channelId: input.channelId.trim(),
      videosPerDay: input.videosPerDay,
      uploadTimes: input.uploadTimes.map((t) => t.trim()),
      timezone: input.timezone.trim(),
      videoLengthSeconds: input.videoLengthSeconds,
      active: input.active,
    };
    const docRef = await db.collection(COLLECTION).add(payload);
    logger.info('Created schedule', {
      scheduleId: docRef.id,
      channelId: payload.channelId,
    });
    return { id: docRef.id, ...payload };
  },

  async update(scheduleId: string, input: UpdateScheduleInput): Promise<Schedule> {
    const db = getFirestoreDb();
    const docRef = db.collection(COLLECTION).doc(scheduleId);
    const existing = await docRef.get();
    if (!existing.exists) {
      throw new NotFoundError(`Schedule "${scheduleId}" not found.`);
    }

    const updates: Partial<CreateScheduleInput> = {};
    if (typeof input.channelId === 'string') updates.channelId = input.channelId.trim();
    if (typeof input.videosPerDay === 'number') updates.videosPerDay = input.videosPerDay;
    if (Array.isArray(input.uploadTimes)) {
      updates.uploadTimes = input.uploadTimes.map((t) => t.trim());
    }
    if (typeof input.timezone === 'string') updates.timezone = input.timezone.trim();
    if (typeof input.videoLengthSeconds === 'number') {
      updates.videoLengthSeconds = input.videoLengthSeconds;
    }
    if (typeof input.active === 'boolean') updates.active = input.active;

    if (Object.keys(updates).length > 0) {
      await docRef.update(updates);
      logger.info('Updated schedule', { scheduleId });
    }

    const refreshed = await docRef.get();
    return mapScheduleDoc(refreshed.id, refreshed.data() ?? {});
  },

  async remove(scheduleId: string): Promise<void> {
    const db = getFirestoreDb();
    const docRef = db.collection(COLLECTION).doc(scheduleId);
    const existing = await docRef.get();
    if (!existing.exists) {
      throw new NotFoundError(`Schedule "${scheduleId}" not found.`);
    }
    await docRef.delete();
    logger.info('Deleted schedule', { scheduleId });
  },
};
