export type KeyProvider = 'nvidia_images' | 'nvidia_scenes' | 'deepgram' | 'gemini';

export type VideoStatus =
  | 'planned'
  | 'generating'
  | 'ready'
  | 'scheduled'
  | 'published'
  | 'failed'
  | 'deleted';

export type AspectRatio = '16:9' | '9:16';

export type VideoFormat = 'short' | 'long';

export type VideoVisibility = 'public' | 'unlisted' | 'private';

export type YouTubeAuditStatus = 'unknown' | 'restricted' | 'passed';

export type DestinationPublishStatus =
  | 'pending'
  | 'scheduled'
  | 'published'
  | 'restricted'
  | 'failed';

export interface DestinationResult {
  status: DestinationPublishStatus;
  remoteId?: string;
  url?: string;
  error?: string;
  updatedAt?: number;
}

export type SceneType = 'image' | 'text_card' | 'stat_callout';

export type SceneMotion = 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right' | 'none';

export type PipelineStage =
  | 'plan'
  | 'tts'
  | 'images'
  | 'captions'
  | 'render'
  | 'upload';

export interface PipelineProgress {
  stage: PipelineStage;
  percent: number;
  message?: string;
  updatedAt: number;
}

export interface Channel {
  id: string;
  name: string;
  niche: string;
  language: string;
  styleGuide: string;
  voiceId: string;
  createdAt: number;
  // Additive Phase 4-8 fields
  format?: VideoFormat;
  visibility?: VideoVisibility;
  destinations?: string[];
  aspectRatio?: AspectRatio;
  consistencyNotes?: string;
  categoryId?: string;
  aiDisclosure?: boolean;
  autoApplyStrategy?: boolean;
  titleTesting?: boolean;
}

export type CreateChannelInput = Omit<Channel, 'id' | 'createdAt'>;
export type UpdateChannelInput = Partial<CreateChannelInput>;

export interface Schedule {
  id: string;
  channelId: string;
  videosPerDay: number;
  uploadTimes: string[]; // Array of "HH:mm"
  timezone: string;
  videoLengthSeconds: number;
  active: boolean;
}

export type CreateScheduleInput = Omit<Schedule, 'id'>;
export type UpdateScheduleInput = Partial<CreateScheduleInput>;

export interface CaptionWord {
  word: string;
  start: number; // seconds (global or scene-local depending on context)
  end: number;   // seconds
  confidence?: number;
  sceneIndex?: number;
}

export interface CaptionCue {
  index: number;
  start: number;
  end: number;
  text: string;
  words: CaptionWord[];
}

export interface VideoCaptions {
  assPath?: string;
  words: CaptionWord[];
  cues: CaptionCue[];
  previewText: string;
  alignmentMode: 'script_aligned' | 'deepgram_fallback';
  generatedAt: number;
}

export interface Scene {
  sceneIndex: number;
  narration: string;
  visualPrompt: string;
  estimatedDurationSeconds: number;
  textOverlay?: string;
  // Additive Phase 3-6 fields
  actualSeconds?: number;
  audioPath?: string;
  sceneType?: SceneType;
  motion?: SceneMotion;
  consistencyNotes?: string;
  imagePath?: string;
  imagePromptUsed?: string;
  imageProviderUsed?: string;
  fallbackUsed?: boolean;
  customImageUploaded?: boolean;
  words?: CaptionWord[];
}

export interface VideoPlan {
  topic: string;
  title: string;
  description: string;
  targetLengthSeconds: number;
  estimatedTotalSeconds: number;
  fullScript: string;
  scenes: Scene[];
  thumbnailImagePrompt?: string;
  thumbnailText?: string;
  tags?: string[];
}

export interface TitleTestRecord {
  tested: boolean;
  originalTitle: string;
  alternativeTitle: string;
  testedAt: number;
  ctrBefore: number | null;
  ctrAfter: number | null;
  viewsBefore: number | null;
  viewsAfter: number | null;
}

export interface Video {
  id: string;
  channelId: string;
  status: VideoStatus;
  topic: string;
  title: string;
  targetLengthSeconds: number;
  scheduledFor: number | null;
  createdAt: number;
  error: string | null;
  description?: string;
  fullScript?: string;
  scenes?: Scene[];
  estimatedTotalSeconds?: number;
  plannedAt?: number;
  providerUsed?: string;
  modelUsed?: string;
  // Additive Phase 3-8 fields
  progress?: PipelineProgress;
  failedStage?: PipelineStage | null;
  retryCount?: number;
  nextRetryAt?: number | null;
  actualTotalSeconds?: number;
  thumbnailImagePrompt?: string;
  thumbnailText?: string;
  thumbnailPath?: string;
  captions?: VideoCaptions;
  outputMp4Path?: string;
  renderedAt?: number;
  tags?: string[];
  youtubeVideoId?: string;
  youtubeUrl?: string;
  publishAt?: number | null;
  publishedAt?: number | null;
  privacyStatus?: 'private' | 'public' | 'unlisted';
  publishRestrictionWarning?: string | null;
  scheduleId?: string;
  slotKey?: string;
  titleTest?: TitleTestRecord;
  destinations?: Record<string, DestinationResult>;
  deletedAt?: number | null;
  deletedFrom?: 'app' | 'youtube' | null;
}

export interface YouTubeSyncStatus {
  lastSyncAt: number | null;
  syncMode: 'instant + 2 min polling' | 'polling only';
  instantSyncActive: boolean;
  instantSyncReason?: string | null;
  quotaPaused?: boolean;
  quotaWarning?: string | null;
  checked?: number;
  deleted?: number;
  updated?: number;
  skipped?: string | null;
}

export type CreateVideoInput = Omit<Video, 'id' | 'createdAt'>;
export type UpdateVideoInput = Partial<Omit<Video, 'id' | 'createdAt'>>;

export interface PlanVideoRequest {
  channelId: string;
  topic?: string;
  title?: string;
  targetLengthSeconds?: number;
  scheduledFor?: number | null;
  videoId?: string;
}

export interface PlanVideoResponse {
  video: Video;
  plan: VideoPlan;
  providerUsed: string;
  modelUsed: string;
  modelSwitchNotice?: string;
}

export interface SuggestTopicsRequest {
  channelId: string;
  count?: number;
}

export interface TopicSuggestion {
  topic: string;
  title: string;
  hook: string;
}

export interface SuggestTopicsResponse {
  suggestions: TopicSuggestion[];
  providerUsed: string;
  modelUsed: string;
  modelSwitchNotice?: string;
}

export interface SuggestStyleRequest {
  niche: string;
  language: string;
}

export interface SuggestStyleResponse {
  styleGuide: string;
  consistencyNotes: string;
  voiceId: string;
  providerUsed: string;
  modelUsed: string;
  modelSwitchNotice?: string;
}

export interface VoiceOption {
  id: string;
  name: string;
  gender: 'female' | 'male';
  languages: string[];
  accent: string;
  description: string;
  sampleSentence: string;
}

export interface YouTubeConnectionStatus {
  connected: boolean;
  configured: boolean;
  channelId: string | null;
  channelTitle: string | null;
  connectedAt: number | null;
  quotaUsedToday: number;
  quotaLimitDaily: number;
  redirectUri?: string;
  tokenHealth?: 'ok' | 'invalid_grant' | 'missing' | 'error';
  tokenWarning?: string | null;
  auditStatus?: YouTubeAuditStatus;
  auditWarning?: string | null;
}

export interface ScheduleSlot {
  slotKey: string;
  scheduleId: string;
  channelId: string;
  channelName: string;
  slotTimestamp: number;
  slotIso: string;
  localTimeLabel: string;
  timezone: string;
  videoId: string | null;
  videoTitle: string | null;
  videoStatus: VideoStatus | 'pending_slot' | 'skipped';
  skipped: boolean;
}

export interface VideoMetricSnapshot {
  id?: string;
  videoId: string;
  channelId: string;
  youtubeVideoId: string;
  capturedAt: number;
  milestoneLabel: string;
  views: number;
  likes: number;
  comments: number;
  averageViewDuration: number;
  averageViewPercentage: number;
  impressions: number | null;
  impressionClickThroughRate: number | null;
  estimatedMinutesWatched: number;
  subscribersGained: number;
  topComments?: string[];
}

export interface ChannelStrategy {
  channelId: string;
  weekId: string;
  generatedAt: number;
  appliedAt?: number | null;
  winningPatterns: string[];
  losingPatterns: string[];
  recommendedTopics: string[];
  recommendedLengthSeconds: number;
  recommendedHookStyle: string;
  recommendedPostingHours: string[]; // "HH:mm"
  titleAdvice: string;
  notes: string;
  appliedChanges?: string[];
}

export interface SchedulerStatus {
  running: boolean;
  lastTickAt: number | null;
  nextSlotAt: number | null;
  activeGenerationVideoId: string | null;
}

/**
 * Stored in Firestore under keyState/{provider_keyIndex}.
 * Stores STATE ONLY — never the raw API key or secret.
 */
export type KeyStateId = `${KeyProvider}_${number}`;

export type KeySlotClassification = 'available' | 'exhausted' | 'invalid';

export type KeyTestStatus = 'ok' | 'invalid' | 'rate_limited' | 'error';

export interface KeyState {
  id: KeyStateId;
  provider: KeyProvider;
  keyIndex: number;
  exhaustedUntil: number | null;
  failCount: number;
  lastUsedAt: number | null;
  keyStatus?: KeySlotClassification;
  lastErrorCode?: number | null;
  lastReason?: string | null;
}

export interface KeySlotStatus {
  id: KeyStateId;
  provider: KeyProvider;
  keyIndex: number;
  status: 'available' | 'cooldown';
  keyStatus?: KeySlotClassification;
  exhaustedUntil: number | null;
  failCount: number;
  lastUsedAt: number | null;
  lastErrorCode?: number | null;
  lastReason?: string | null;
}

export interface KeyTestResultItem {
  provider: KeyProvider;
  providerLabel: string;
  index: number;
  status: KeyTestStatus;
  httpCode: number | null;
  latencyMs: number;
  reason: string;
  activeModel?: string | null;
  modelOutdated?: boolean;
}

export interface KeyTestAllResponse {
  testedAt: number;
  results: KeyTestResultItem[];
  poolStatus: KeyPoolStatusResponse;
}

export interface ModelRedetectItem {
  provider: KeyProvider;
  providerLabel: string;
  previousModel: string | null;
  activeModel: string | null;
  switched: boolean;
  status: 'ok' | 'unconfigured' | 'error';
  message: string;
}

export interface RedetectModelsResponse {
  detectedAt: number;
  results: ModelRedetectItem[];
  poolStatus: KeyPoolStatusResponse;
}

export interface ProviderPoolSummary {
  provider: KeyProvider;
  label: string;
  envVar: string;
  configuredCount: number;
  availableCount: number;
  cooldownCount: number;
  slots: KeySlotStatus[];
  activeModel?: string | null;
  defaultModel?: string | null;
  modelAutoSelected?: boolean;
  modelUpdatedAt?: number | null;
}

export interface KeyPoolStatusResponse {
  updatedAt: number;
  providers: ProviderPoolSummary[];
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  phase: number;
  uptimeSeconds: number;
  timestamp: number;
  firebaseAdminInitialized: boolean;
  firebaseProjectId: string;
  firebaseError: string | null;
  keyPoolConfigured: Record<KeyProvider, number>;
  ffmpegAvailable?: boolean;
  ffmpegVersion?: string | null;
  youtubeConnected?: boolean;
  youtubeAuditStatus?: YouTubeAuditStatus;
  youtubeTokenWarning?: string | null;
  schedulerLastTickAt?: number | null;
  schedulerNextSlotAt?: number | null;
}

export interface ApiSuccess<T> {
  ok: true;
  data: T;
}

export interface ApiFailure {
  ok: false;
  error: {
    code: string;
    message: string;
    stage?: PipelineStage;
    details?: string;
  };
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;
