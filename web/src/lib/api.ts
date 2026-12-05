import type {
  ApiResponse,
  HealthResponse,
  KeyPoolStatusResponse,
  KeyProvider,
  KeyState,
  KeyTestAllResponse,
  PlanVideoRequest,
  PlanVideoResponse,
  SuggestStyleResponse,
  SuggestTopicsResponse,
  VoiceOption,
} from '../../../shared/src/index.ts';
import { auth } from './firebase.ts';

const API_BASE =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_API_BASE_URL?.replace(/\/$/, '') ?? '';

export interface ApiError extends Error {
  code?: string;
  statusCode?: number;
  stage?: string;
  details?: string;
}

async function getAuthHeaders(extra?: HeadersInit): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...((extra as Record<string, string>) ?? {}),
  };
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(await getAuthHeaders(init?.headers)),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  let payload: ApiResponse<T>;
  try {
    payload = (await res.json()) as ApiResponse<T>;
  } catch {
    const err: ApiError = new Error(`Request failed with status ${res.status}`);
    err.statusCode = res.status;
    err.code = `HTTP_${res.status}`;
    throw err;
  }

  if (!res.ok || !payload.ok) {
    const errorObj = !payload.ok
      ? payload.error
      : { code: `HTTP_${res.status}`, message: `Request failed with status ${res.status}` };
    const err: ApiError = new Error(errorObj.message);
    err.code = errorObj.code;
    err.statusCode = res.status;
    if ('stage' in errorObj && errorObj.stage) {
      err.stage = errorObj.stage;
    }
    if ('details' in errorObj && errorObj.details) {
      err.details = errorObj.details;
    }
    throw err;
  }
  return payload.data;
}

export async function fetchAuthorizedBlob(path: string, init?: RequestInit): Promise<Blob> {
  const headers = await getAuthHeaders(init?.headers);
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const json = (await res.json()) as { error?: { message?: string } };
      if (json.error?.message) msg = json.error.message;
    } catch {
      // ignore parse error
    }
    throw new Error(msg);
  }
  return res.blob();
}

export const serverApi = {
  claimOwner(token?: string): Promise<{ owner: boolean; uid: string; email: string | null; status: string }> {
    return requestJson('/api/auth/claim', {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  },

  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/api/health');
  },

  getKeyPoolStatus(): Promise<KeyPoolStatusResponse> {
    return requestJson<KeyPoolStatusResponse>('/api/keypool');
  },

  resetKeySlot(provider: KeyProvider, keyIndex: number): Promise<KeyState> {
    return requestJson<KeyState>(`/api/keypool/${provider}/${keyIndex}/reset`, {
      method: 'POST',
    });
  },

  testAllKeys(): Promise<KeyTestAllResponse> {
    return requestJson<KeyTestAllResponse>('/api/keys/test', {
      method: 'POST',
    });
  },

  resetAllKeyCooldowns(): Promise<{ resetCount: number; poolStatus: KeyPoolStatusResponse }> {
    return requestJson<{ resetCount: number; poolStatus: KeyPoolStatusResponse }>(
      '/api/keys/reset-cooldowns',
      {
        method: 'POST',
      }
    );
  },

  planVideo(req: PlanVideoRequest): Promise<PlanVideoResponse> {
    return requestJson<PlanVideoResponse>('/api/planner/plan', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  generateVideoPlan(videoId: string): Promise<PlanVideoResponse> {
    return requestJson<PlanVideoResponse>(`/api/planner/videos/${videoId}/generate`, {
      method: 'POST',
    });
  },

  suggestTopics(channelId: string, count = 5): Promise<SuggestTopicsResponse> {
    return requestJson<SuggestTopicsResponse>('/api/planner/suggest-topics', {
      method: 'POST',
      body: JSON.stringify({ channelId, count }),
    });
  },

  suggestStyle(niche: string, language: string): Promise<SuggestStyleResponse> {
    return requestJson<SuggestStyleResponse>('/api/planner/suggest-style', {
      method: 'POST',
      body: JSON.stringify({ niche, language }),
    });
  },

  getPlannerConfig(): Promise<{
    nvidiaBaseUrl: string;
    activeNvidiaModel: string;
    preferredNvidiaModels: string[];
    geminiModel: string;
    maxValidationRetries: number;
  }> {
    return requestJson('/api/planner/config');
  },

  getTtsVoices(): Promise<{ defaultVoiceId: string; voices: VoiceOption[] }> {
    return requestJson('/api/tts/voices');
  },

  async previewVoice(voiceId: string, text?: string): Promise<string> {
    const blob = await fetchAuthorizedBlob('/api/tts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voiceId, text }),
    });
    return URL.createObjectURL(blob);
  },

  regenerateSceneImage(videoId: string, sceneIndex: number): Promise<import('../../../shared/src/index.js').Video> {
    return requestJson(`/api/images/videos/${videoId}/scenes/${sceneIndex}/regenerate`, {
      method: 'POST',
    });
  },

  uploadSceneImage(
    videoId: string,
    sceneIndex: number,
    imageBase64: string
  ): Promise<import('../../../shared/src/index.js').Video> {
    return requestJson(`/api/images/videos/${videoId}/scenes/${sceneIndex}/upload`, {
      method: 'POST',
      body: JSON.stringify({ imageBase64 }),
    });
  },

  async fetchSceneImageUrl(videoId: string, sceneIndex: number): Promise<string> {
    const blob = await fetchAuthorizedBlob(`/api/images/videos/${videoId}/scenes/${sceneIndex}`);
    return URL.createObjectURL(blob);
  },

  async fetchThumbnailUrl(videoId: string): Promise<string> {
    const blob = await fetchAuthorizedBlob(`/api/images/videos/${videoId}/thumbnail`);
    return URL.createObjectURL(blob);
  },

  generateFullVideo(
    videoId: string,
    options?: { force?: boolean; resumeFromFailed?: boolean }
  ): Promise<import('../../../shared/src/index.js').Video> {
    return requestJson(`/api/render/videos/${videoId}/generate`, {
      method: 'POST',
      body: JSON.stringify(options ?? {}),
    });
  },

  getRenderQueue(): Promise<{
    activeVideoId: string | null;
    queuedVideoIds: string[];
    concurrency: number;
  }> {
    return requestJson('/api/render/queue');
  },

  async fetchVideoStreamUrl(videoId: string): Promise<string> {
    const blob = await fetchAuthorizedBlob(`/api/render/videos/${videoId}/stream`);
    return URL.createObjectURL(blob);
  },

  async downloadVideoMp4(videoId: string, fileName?: string): Promise<void> {
    const blob = await fetchAuthorizedBlob(`/api/render/videos/${videoId}/stream?download=1`);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(fileName || videoId).replace(/[^a-zA-Z0-9_-]+/g, '_')}.mp4`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },

  getYouTubeStatus(): Promise<import('../../../shared/src/index.js').YouTubeConnectionStatus> {
    return requestJson('/api/youtube/status');
  },

  getYouTubeConnectUrl(): Promise<{ authUrl: string; redirectUri: string }> {
    return requestJson('/api/youtube/connect');
  },

  disconnectYouTube(): Promise<{ disconnected: boolean }> {
    return requestJson('/api/youtube/disconnect', { method: 'POST' });
  },

  uploadVideoToYouTube(
    videoId: string,
    options?: { publishAt?: number | null }
  ): Promise<import('../../../shared/src/index.js').Video> {
    return requestJson(`/api/youtube/videos/${videoId}/upload`, {
      method: 'POST',
      body: JSON.stringify(options ?? {}),
    });
  },

  deleteVideo(
    videoId: string,
    options?: { deleteFromYouTube?: boolean }
  ): Promise<{ deleted: boolean; videoId: string; deletedFromYouTube: boolean }> {
    return requestJson(`/api/videos/${encodeURIComponent(videoId)}`, {
      method: 'DELETE',
      body: JSON.stringify({
        deleteFromYouTube: Boolean(options?.deleteFromYouTube),
      }),
    });
  },

  syncYouTube(options?: {
    force?: boolean;
    videoIds?: string[];
  }): Promise<import('../../../shared/src/index.js').YouTubeSyncStatus> {
    return requestJson('/api/youtube/sync', {
      method: 'POST',
      body: JSON.stringify({
        force: Boolean(options?.force),
        ...(options?.videoIds ? { videoIds: options.videoIds } : {}),
      }),
    });
  },

  getYouTubeSyncStatus(): Promise<import('../../../shared/src/index.js').YouTubeSyncStatus> {
    return requestJson('/api/youtube/sync/status');
  },

  getSchedulerStatus(): Promise<import('../../../shared/src/index.js').SchedulerStatus> {
    return requestJson('/api/scheduler/status');
  },

  pauseScheduler(): Promise<import('../../../shared/src/index.js').SchedulerStatus> {
    return requestJson('/api/scheduler/pause', { method: 'POST' });
  },

  resumeScheduler(): Promise<import('../../../shared/src/index.js').SchedulerStatus> {
    return requestJson('/api/scheduler/resume', { method: 'POST' });
  },

  getUpcomingSlots(): Promise<import('../../../shared/src/index.js').ScheduleSlot[]> {
    return requestJson('/api/scheduler/slots');
  },

  generateSlotNow(slotKey: string): Promise<import('../../../shared/src/index.js').ScheduleSlot> {
    return requestJson('/api/scheduler/slots/generate-now', {
      method: 'POST',
      body: JSON.stringify({ slotKey }),
    });
  },

  skipSlot(slotKey: string): Promise<{ skipped: boolean; slotKey: string }> {
    return requestJson('/api/scheduler/slots/skip', {
      method: 'POST',
      body: JSON.stringify({ slotKey }),
    });
  },

  runSchedulerTick(): Promise<{ ran: boolean; slotsChecked: number; actionsTriggered: number }> {
    return requestJson('/api/scheduler/tick', { method: 'POST' });
  },

  getAnalyticsInsights(channelId?: string): Promise<{
    metrics: import('../../../shared/src/index.js').VideoMetricSnapshot[];
    performance: {
      items: Array<{
        videoId: string;
        channelId: string;
        title: string;
        topic: string;
        views: number;
        likes: number;
        comments: number;
        averageViewDuration: number;
        averageViewPercentage: number;
        ctr: number | null;
        score: number;
      }>;
      bestTopics: Array<{
        videoId: string;
        channelId: string;
        title: string;
        topic: string;
        views: number;
        averageViewPercentage: number;
        score: number;
      }>;
      worstTopics: Array<{
        videoId: string;
        channelId: string;
        title: string;
        topic: string;
        views: number;
        averageViewPercentage: number;
        score: number;
      }>;
    };
    strategies: import('../../../shared/src/index.js').ChannelStrategy[];
  }> {
    const q = channelId ? `?channelId=${encodeURIComponent(channelId)}` : '';
    return requestJson(`/api/analytics/insights${q}`);
  },

  syncAnalytics(): Promise<{ syncedCount: number; errors: number }> {
    return requestJson('/api/analytics/sync', { method: 'POST' });
  },

  generateChannelStrategy(
    channelId: string
  ): Promise<import('../../../shared/src/index.js').ChannelStrategy> {
    return requestJson(`/api/analytics/strategies/${channelId}/generate`, {
      method: 'POST',
    });
  },

  applyChannelStrategy(
    channelId: string,
    weekId: string
  ): Promise<import('../../../shared/src/index.js').ChannelStrategy> {
    return requestJson(`/api/analytics/strategies/${channelId}/${weekId}/apply`, {
      method: 'POST',
    });
  },
};
