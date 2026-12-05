import type { KeyProvider, VideoFormat, VideoStatus, VideoVisibility } from './types.js';

export const FIREBASE_PROJECT_ID = 'proven-impact-377209';

export const FIRESTORE_COLLECTIONS = {
  CHANNELS: 'channels',
  SCHEDULES: 'schedules',
  VIDEOS: 'videos',
  KEY_STATE: 'keyState',
  SECRETS: 'secrets',
  VIDEO_METRICS: 'videoMetrics',
  STRATEGIES: 'strategies',
  QUOTA: 'quota',
  SKIPPED_SLOTS: 'skippedSlots',
  SCHEDULER_STATE: 'schedulerState',
  USER_SETTINGS: 'userSettings',
  YOUTUBE_SYNC_STATE: 'youtubeSyncState',
} as const;

export const KEY_PROVIDERS: readonly KeyProvider[] = [
  'nvidia_images',
  'nvidia_scenes',
  'deepgram',
  'gemini',
] as const;

export const PROVIDER_META: Record<
  KeyProvider,
  { label: string; envVar: string; defaultCooldownMs: number }
> = {
  nvidia_images: {
    label: 'NVIDIA Images',
    envVar: 'NVIDIA_IMAGES_KEYS',
    defaultCooldownMs: 60_000,
  },
  nvidia_scenes: {
    label: 'NVIDIA Scenes',
    envVar: 'NVIDIA_SCENES_KEYS',
    defaultCooldownMs: 60_000,
  },
  deepgram: {
    label: 'Deepgram TTS/STT',
    envVar: 'DEEPGRAM_KEYS',
    defaultCooldownMs: 60_000,
  },
  gemini: {
    label: 'Gemini',
    envVar: 'GEMINI_KEYS',
    defaultCooldownMs: 60_000,
  },
};

export const VIDEO_STATUSES: readonly VideoStatus[] = [
  'planned',
  'generating',
  'ready',
  'scheduled',
  'published',
  'failed',
  'deleted',
] as const;

export const VIDEO_STATUS_LABELS: Record<VideoStatus, string> = {
  planned: 'Planned',
  generating: 'Generating',
  ready: 'Ready',
  scheduled: 'Scheduled',
  published: 'Published',
  failed: 'Failed',
  deleted: 'Deleted',
};

export const YOUTUBE_CATEGORY_OPTIONS = [
  { id: '27', label: 'Education' },
  { id: '28', label: 'Science & Tech' },
  { id: '24', label: 'Entertainment' },
  { id: '25', label: 'News & Politics' },
  { id: '22', label: 'People & Blogs' },
  { id: '26', label: 'Howto & Style' },
  { id: '1', label: 'Film & Animation' },
] as const;

export const DEFAULT_CHANNEL_CATEGORY_ID = '27'; // YouTube Education
export const DEFAULT_CHANNEL_FORMAT: VideoFormat = 'short';
export const DEFAULT_CHANNEL_VISIBILITY: VideoVisibility = 'public';
export const DEFAULT_CHANNEL_DESTINATIONS: readonly string[] = ['youtube'];
export const SHORT_MAX_LENGTH_SECONDS = 180;
export const SHORT_LENGTH_PRESETS = [10, 20, 30, 45, 60, 90, 180] as const;
export const LONG_LENGTH_PRESETS = [60, 120, 180, 300, 600] as const;
export const YOUTUBE_AUDIT_FORM_URL = 'https://support.google.com/youtube/contact/yt_api_form';
export const YOUTUBE_AUDIT_RESTRICTED_WARNING =
  'YouTube API audit required: video stays private';
export const YOUTUBE_INVALID_GRANT_WARNING =
  'Reconnect YouTube (consent screen may be in Testing mode)';
export const YOUTUBE_DAILY_QUOTA_STOP_UNITS = 9000;
export const YOUTUBE_UPLOAD_QUOTA_COST = 1600;
export const YOUTUBE_DELETE_QUOTA_COST = 50;
export const YOUTUBE_LIST_QUOTA_COST = 1;
export const YOUTUBE_DAILY_QUOTA_SYNC_CAP = 8500;

