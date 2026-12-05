import {
  DEFAULT_CHANNEL_CATEGORY_ID,
  YOUTUBE_DAILY_QUOTA_STOP_UNITS,
  YOUTUBE_UPLOAD_QUOTA_COST,
} from '../../../shared/src/index.js';

export const youtubeConfig = {
  scopes: [
    'https://www.googleapis.com/auth/youtube.upload',
    'https://www.googleapis.com/auth/youtube',
    'https://www.googleapis.com/auth/yt-analytics.readonly',
  ],
  authBaseUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  apiBaseUrl: 'https://www.googleapis.com/youtube/v3',
  uploadBaseUrl: 'https://www.googleapis.com/upload/youtube/v3',
  analyticsBaseUrl: 'https://youtubeanalytics.googleapis.com/v2',
  defaultCategoryId: DEFAULT_CHANNEL_CATEGORY_ID,
  dailyStopLimit: YOUTUBE_DAILY_QUOTA_STOP_UNITS,
  uploadQuotaCost: YOUTUBE_UPLOAD_QUOTA_COST,
  thumbnailQuotaCost: 50,
  timeoutMs: 120_000,
};
