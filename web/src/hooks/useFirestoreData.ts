import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
} from 'firebase/firestore';
import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_CHANNEL_DESTINATIONS,
  DEFAULT_CHANNEL_FORMAT,
  DEFAULT_CHANNEL_VISIBILITY,
  FIRESTORE_COLLECTIONS,
  VIDEO_STATUSES,
  type Channel,
  type CreateChannelInput,
  type CreateScheduleInput,
  type CreateVideoInput,
  type DestinationResult,
  type Schedule,
  type UpdateChannelInput,
  type UpdateScheduleInput,
  type UpdateVideoInput,
  type Video,
  type VideoFormat,
  type VideoStatus,
  type VideoVisibility,
  type YouTubeSyncStatus,
} from '../../../shared/src/index.ts';
import { serverApi } from '../lib/api.ts';
import {
  db,
  parseFirestoreError,
  testFirestoreConnection,
  type FirestoreErrorDetails,
} from '../lib/firebase.ts';

function parseVideoStatus(raw: unknown): VideoStatus {
  if (typeof raw === 'string' && VIDEO_STATUSES.includes(raw as VideoStatus)) {
    return raw as VideoStatus;
  }
  return 'planned';
}

export interface UseFirestoreDataResult {
  connectionOk: boolean | null;
  firestoreError: string | null;
  firestoreErrorDetails: FirestoreErrorDetails | null;
  loading: boolean;
  channels: Channel[];
  schedules: Schedule[];
  videos: Video[];
  ytSyncState: YouTubeSyncStatus | null;
  clearError: () => void;
  createChannel: (input: CreateChannelInput) => Promise<void>;
  updateChannel: (id: string, input: UpdateChannelInput) => Promise<void>;
  deleteChannel: (id: string) => Promise<void>;
  createSchedule: (input: CreateScheduleInput) => Promise<void>;
  updateSchedule: (id: string, input: UpdateScheduleInput) => Promise<void>;
  deleteSchedule: (id: string) => Promise<void>;
  createVideo: (input: CreateVideoInput) => Promise<void>;
  updateVideo: (id: string, input: UpdateVideoInput) => Promise<void>;
  deleteVideo: (id: string, options?: { deleteFromYouTube?: boolean }) => Promise<void>;
}

export function useFirestoreData(enabled: boolean): UseFirestoreDataResult {
  const [connectionOk, setConnectionOk] = useState<boolean | null>(null);
  const [firestoreError, setFirestoreError] = useState<string | null>(null);
  const [firestoreErrorDetails, setFirestoreErrorDetails] =
    useState<FirestoreErrorDetails | null>(null);

  const [channels, setChannels] = useState<Channel[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [videos, setVideos] = useState<Video[]>([]);
  const [ytSyncState, setYtSyncState] = useState<YouTubeSyncStatus | null>(null);
  const [loadedFlags, setLoadedFlags] = useState({
    channels: false,
    schedules: false,
    videos: false,
  });

  useEffect(() => {
    // Strictly do not read any Firestore data in the browser before the owner claim succeeds
    if (!enabled) {
      setConnectionOk(null);
      setFirestoreError(null);
      setFirestoreErrorDetails(null);
      return;
    }

    void testFirestoreConnection().then((res) => {
      setConnectionOk(res.ok);
      if (res.error) {
        setFirestoreError(res.error.raw);
        setFirestoreErrorDetails(res.error);
      }
    });

    const channelsQuery = query(
      collection(db, FIRESTORE_COLLECTIONS.CHANNELS),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const schedulesQuery = query(
      collection(db, FIRESTORE_COLLECTIONS.SCHEDULES),
      limit(100)
    );
    const videosQuery = query(
      collection(db, FIRESTORE_COLLECTIONS.VIDEOS),
      orderBy('createdAt', 'desc'),
      limit(100)
    );

    const unsubChannels = onSnapshot(
      channelsQuery,
      (snap) => {
        setChannels(
          snap.docs.map((d) => {
            const data = d.data();
            const format: VideoFormat =
              data.format === 'long' ? 'long' : DEFAULT_CHANNEL_FORMAT;
            const visibility: VideoVisibility =
              data.visibility === 'public' ||
              data.visibility === 'unlisted' ||
              data.visibility === 'private'
                ? data.visibility
                : DEFAULT_CHANNEL_VISIBILITY;
            const destinations = Array.isArray(data.destinations)
              ? data.destinations.filter((dest): dest is string => typeof dest === 'string')
              : [...DEFAULT_CHANNEL_DESTINATIONS];

            return {
              id: d.id,
              name: typeof data.name === 'string' ? data.name : '',
              niche: typeof data.niche === 'string' ? data.niche : '',
              language: typeof data.language === 'string' ? data.language : 'en',
              styleGuide: typeof data.styleGuide === 'string' ? data.styleGuide : '',
              voiceId: typeof data.voiceId === 'string' ? data.voiceId : '',
              createdAt: typeof data.createdAt === 'number' ? data.createdAt : Date.now(),
              format,
              visibility,
              destinations:
                destinations.length > 0 ? destinations : [...DEFAULT_CHANNEL_DESTINATIONS],
              aspectRatio:
                format === 'short'
                  ? '9:16'
                  : data.aspectRatio === '9:16' || data.aspectRatio === '16:9'
                    ? data.aspectRatio
                    : '16:9',
              consistencyNotes:
                typeof data.consistencyNotes === 'string' ? data.consistencyNotes : undefined,
              categoryId: typeof data.categoryId === 'string' ? data.categoryId : undefined,
              aiDisclosure:
                typeof data.aiDisclosure === 'boolean' ? data.aiDisclosure : undefined,
              autoApplyStrategy:
                typeof data.autoApplyStrategy === 'boolean' ? data.autoApplyStrategy : undefined,
              titleTesting:
                typeof data.titleTesting === 'boolean' ? data.titleTesting : undefined,
            };
          })
        );
        setLoadedFlags((prev) => ({ ...prev, channels: true }));
        setConnectionOk(true);
      },
      (err) => {
        const details = parseFirestoreError(err);
        setFirestoreError(details.raw);
        setFirestoreErrorDetails(details);
        setConnectionOk(false);
        setLoadedFlags((prev) => ({ ...prev, channels: true }));
      }
    );

    const unsubSchedules = onSnapshot(
      schedulesQuery,
      (snap) => {
        setSchedules(
          snap.docs.map((d) => {
            const data = d.data();
            const times = Array.isArray(data.uploadTimes) ? data.uploadTimes : [];
            return {
              id: d.id,
              channelId: typeof data.channelId === 'string' ? data.channelId : '',
              videosPerDay: typeof data.videosPerDay === 'number' ? data.videosPerDay : 1,
              uploadTimes: times.filter((t): t is string => typeof t === 'string'),
              timezone: typeof data.timezone === 'string' ? data.timezone : 'UTC',
              videoLengthSeconds:
                typeof data.videoLengthSeconds === 'number' ? data.videoLengthSeconds : 60,
              active: typeof data.active === 'boolean' ? data.active : false,
            };
          })
        );
        setLoadedFlags((prev) => ({ ...prev, schedules: true }));
        setConnectionOk(true);
      },
      (err) => {
        const details = parseFirestoreError(err);
        setFirestoreError(details.raw);
        setFirestoreErrorDetails(details);
        setConnectionOk(false);
        setLoadedFlags((prev) => ({ ...prev, schedules: true }));
      }
    );

    const unsubVideos = onSnapshot(
      videosQuery,
      (snap) => {
        setVideos(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              channelId: typeof data.channelId === 'string' ? data.channelId : '',
              status: parseVideoStatus(data.status),
              topic: typeof data.topic === 'string' ? data.topic : '',
              title: typeof data.title === 'string' ? data.title : '',
              targetLengthSeconds:
                typeof data.targetLengthSeconds === 'number' ? data.targetLengthSeconds : 60,
              scheduledFor:
                typeof data.scheduledFor === 'number' ? data.scheduledFor : null,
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
                typeof data.failedStage === 'string'
                  ? (data.failedStage as Video['failedStage'])
                  : null,
              retryCount: typeof data.retryCount === 'number' ? data.retryCount : undefined,
              nextRetryAt: typeof data.nextRetryAt === 'number' ? data.nextRetryAt : null,
              actualTotalSeconds:
                typeof data.actualTotalSeconds === 'number' ? data.actualTotalSeconds : undefined,
              thumbnailImagePrompt:
                typeof data.thumbnailImagePrompt === 'string'
                  ? data.thumbnailImagePrompt
                  : undefined,
              thumbnailText:
                typeof data.thumbnailText === 'string' ? data.thumbnailText : undefined,
              thumbnailPath:
                typeof data.thumbnailPath === 'string' ? data.thumbnailPath : undefined,
              captions:
                data.captions && typeof data.captions === 'object'
                  ? (data.captions as Video['captions'])
                  : undefined,
              outputMp4Path:
                typeof data.outputMp4Path === 'string' ? data.outputMp4Path : undefined,
              renderedAt: typeof data.renderedAt === 'number' ? data.renderedAt : undefined,
              tags: Array.isArray(data.tags)
                ? data.tags.filter((t): t is string => typeof t === 'string')
                : undefined,
              youtubeVideoId:
                typeof data.youtubeVideoId === 'string' ? data.youtubeVideoId : undefined,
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
                  ? (data.destinations as Record<string, DestinationResult>)
                  : undefined,
              deletedAt: typeof data.deletedAt === 'number' ? data.deletedAt : null,
              deletedFrom:
                data.deletedFrom === 'app' || data.deletedFrom === 'youtube'
                  ? data.deletedFrom
                  : null,
            };
          })
        );
        setLoadedFlags((prev) => ({ ...prev, videos: true }));
        setConnectionOk(true);
      },
      (err) => {
        const details = parseFirestoreError(err);
        setFirestoreError(details.raw);
        setFirestoreErrorDetails(details);
        setConnectionOk(false);
        setLoadedFlags((prev) => ({ ...prev, videos: true }));
      }
    );

    const syncDocRef = doc(db, FIRESTORE_COLLECTIONS.YOUTUBE_SYNC_STATE, 'status');
    const unsubSync = onSnapshot(
      syncDocRef,
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        setYtSyncState({
          lastSyncAt: typeof d.lastSyncAt === 'number' ? d.lastSyncAt : null,
          syncMode:
            d.syncMode === 'instant + 2 min polling' ? 'instant + 2 min polling' : 'polling only',
          instantSyncActive: Boolean(d.instantSyncActive),
          instantSyncReason: typeof d.instantSyncReason === 'string' ? d.instantSyncReason : null,
          quotaPaused: Boolean(d.quotaPaused),
          quotaWarning: typeof d.quotaWarning === 'string' ? d.quotaWarning : null,
          checked: typeof d.checked === 'number' ? d.checked : undefined,
          deleted: typeof d.deleted === 'number' ? d.deleted : undefined,
          updated: typeof d.updated === 'number' ? d.updated : undefined,
          skipped: typeof d.skipped === 'string' ? d.skipped : null,
        });
      },
      () => {
        // Fallback to HTTP endpoint if doc doesn't exist or isn't readable yet
      }
    );

    return () => {
      unsubChannels();
      unsubSchedules();
      unsubVideos();
      unsubSync();
    };
  }, [enabled]);

  const clearError = useCallback(() => {
    setFirestoreError(null);
    setFirestoreErrorDetails(null);
  }, []);

  const createChannel = useCallback(async (input: CreateChannelInput) => {
    try {
      const format: VideoFormat = input.format === 'long' ? 'long' : DEFAULT_CHANNEL_FORMAT;
      await addDoc(collection(db, FIRESTORE_COLLECTIONS.CHANNELS), {
        ...input,
        format,
        visibility: input.visibility ?? DEFAULT_CHANNEL_VISIBILITY,
        destinations:
          input.destinations && input.destinations.length > 0
            ? input.destinations
            : [...DEFAULT_CHANNEL_DESTINATIONS],
        aspectRatio: format === 'short' ? '9:16' : (input.aspectRatio ?? '16:9'),
        createdAt: Date.now(),
      });
    } catch (err) {
      const details = parseFirestoreError(err);
      setFirestoreError(details.raw);
      setFirestoreErrorDetails(details);
      throw err;
    }
  }, []);

  const updateChannel = useCallback(async (id: string, input: UpdateChannelInput) => {
    try {
      const normalized: UpdateChannelInput = {
        ...input,
        ...(input.format === 'short' ? { aspectRatio: '9:16' } : {}),
      };
      await updateDoc(doc(db, FIRESTORE_COLLECTIONS.CHANNELS, id), normalized);
    } catch (err) {
      const details = parseFirestoreError(err);
      setFirestoreError(details.raw);
      setFirestoreErrorDetails(details);
      throw err;
    }
  }, []);

  const deleteChannel = useCallback(async (id: string) => {
    try {
      await deleteDoc(doc(db, FIRESTORE_COLLECTIONS.CHANNELS, id));
    } catch (err) {
      const details = parseFirestoreError(err);
      setFirestoreError(details.raw);
      setFirestoreErrorDetails(details);
      throw err;
    }
  }, []);

  const createSchedule = useCallback(async (input: CreateScheduleInput) => {
    try {
      await addDoc(collection(db, FIRESTORE_COLLECTIONS.SCHEDULES), input);
    } catch (err) {
      const details = parseFirestoreError(err);
      setFirestoreError(details.raw);
      setFirestoreErrorDetails(details);
      throw err;
    }
  }, []);

  const updateSchedule = useCallback(async (id: string, input: UpdateScheduleInput) => {
    try {
      await updateDoc(doc(db, FIRESTORE_COLLECTIONS.SCHEDULES, id), input);
    } catch (err) {
      const details = parseFirestoreError(err);
      setFirestoreError(details.raw);
      setFirestoreErrorDetails(details);
      throw err;
    }
  }, []);

  const deleteSchedule = useCallback(async (id: string) => {
    try {
      await deleteDoc(doc(db, FIRESTORE_COLLECTIONS.SCHEDULES, id));
    } catch (err) {
      const details = parseFirestoreError(err);
      setFirestoreError(details.raw);
      setFirestoreErrorDetails(details);
      throw err;
    }
  }, []);

  const createVideo = useCallback(async (input: CreateVideoInput) => {
    try {
      await addDoc(collection(db, FIRESTORE_COLLECTIONS.VIDEOS), {
        ...input,
        createdAt: Date.now(),
      });
    } catch (err) {
      const details = parseFirestoreError(err);
      setFirestoreError(details.raw);
      setFirestoreErrorDetails(details);
      throw err;
    }
  }, []);

  const updateVideo = useCallback(async (id: string, input: UpdateVideoInput) => {
    try {
      await updateDoc(doc(db, FIRESTORE_COLLECTIONS.VIDEOS, id), input);
    } catch (err) {
      const details = parseFirestoreError(err);
      setFirestoreError(details.raw);
      setFirestoreErrorDetails(details);
      throw err;
    }
  }, []);

  const deleteVideo = useCallback(
    async (id: string, options?: { deleteFromYouTube?: boolean }) => {
      await serverApi.deleteVideo(id, options);
    },
    []
  );

  const loading = enabled
    ? !(loadedFlags.channels && loadedFlags.schedules && loadedFlags.videos)
    : false;

  return {
    connectionOk,
    firestoreError,
    firestoreErrorDetails,
    loading,
    channels,
    schedules,
    videos,
    ytSyncState,
    clearError,
    createChannel,
    updateChannel,
    deleteChannel,
    createSchedule,
    updateSchedule,
    deleteSchedule,
    createVideo,
    updateVideo,
    deleteVideo,
  };
}
