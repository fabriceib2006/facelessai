import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  Film,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Video as VideoIcon,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  VIDEO_STATUSES,
  VIDEO_STATUS_LABELS,
  type Channel,
  type CreateVideoInput,
  type Video,
  type VideoStatus,
  type YouTubeSyncStatus,
} from '../../../shared/src/index.ts';
import { serverApi } from '../lib/api.ts';
import { GeneratePlanModal } from './GeneratePlanModal.tsx';
import { PlanDetailModal } from './PlanDetailModal.tsx';

interface VideosViewProps {
  videos: Video[];
  channels: Channel[];
  loading: boolean;
  onUpdate: (id: string, input: Partial<CreateVideoInput>) => Promise<void>;
  onDelete: (id: string, options?: { deleteFromYouTube?: boolean }) => Promise<void>;
  ytSyncStatus: YouTubeSyncStatus | null;
  onSyncYouTube: (force?: boolean) => Promise<YouTubeSyncStatus | null>;
  syncingYouTube: boolean;
  modalOpen: boolean;
  onOpenModal: () => void;
  onCloseModal: () => void;
  onNavigateToKeys?: () => void;
}

function getFriendlyStageName(rawStage?: string): string {
  if (!rawStage) return 'Processing';
  const lower = rawStage.toLowerCase();
  if (lower.includes('plan') || lower.includes('script')) return 'Writing script';
  if (lower.includes('tts') || lower.includes('voice') || lower.includes('audio')) return 'Recording voice';
  if (lower.includes('image') || lower.includes('scene')) return 'Creating scenes';
  if (lower.includes('caption') || lower.includes('subtitle')) return 'Adding captions';
  if (lower.includes('render') || lower.includes('ffmpeg') || lower.includes('finish')) return 'Finishing video';
  if (lower.includes('upload')) return 'Uploading to YouTube';
  return rawStage;
}

function StatusBadge({ status, deletedFrom }: { status: VideoStatus; deletedFrom?: 'app' | 'youtube' | null }) {
  if (status === 'deleted') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 dark:bg-slate-800 dark:text-slate-300 rounded-lg border border-slate-200 dark:border-slate-700">
        <Trash2 className="w-3.5 h-3.5 text-slate-400" />
        <span>{deletedFrom === 'youtube' ? 'Removed on YouTube' : 'Deleted'}</span>
      </span>
    );
  }
  if (status === 'published' || status === 'ready') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-400 rounded-lg border border-emerald-200 dark:border-emerald-800">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>{VIDEO_STATUS_LABELS[status]}</span>
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 dark:bg-red-950/40 dark:text-red-400 rounded-lg border border-red-200 dark:border-red-800">
        <AlertCircle className="w-3.5 h-3.5" />
        <span>{VIDEO_STATUS_LABELS[status]}</span>
      </span>
    );
  }
  if (status === 'generating' || status === 'scheduled') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-amber-700 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-400 rounded-lg border border-amber-200 dark:border-amber-800">
        <Clock className="w-3.5 h-3.5" />
        <span>{VIDEO_STATUS_LABELS[status]}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 dark:bg-slate-800 dark:text-slate-300 rounded-lg border border-slate-200 dark:border-slate-700">
      <Clock className="w-3.5 h-3.5 text-slate-400" />
      <span>{VIDEO_STATUS_LABELS[status]}</span>
    </span>
  );
}

export function VideosView({
  videos,
  channels,
  loading,
  onUpdate,
  onDelete,
  ytSyncStatus,
  onSyncYouTube,
  syncingYouTube,
  modalOpen,
  onOpenModal,
  onCloseModal,
  onNavigateToKeys,
}: VideosViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | VideoStatus>('all');
  const [search, setSearch] = useState('');

  const [inspectingVideo, setInspectingVideo] = useState<Video | null>(null);
  const [planningVideoId, setPlanningVideoId] = useState<string | null>(null);
  const [generatingVideoId, setGeneratingVideoId] = useState<string | null>(null);
  const [previewVideo, setPreviewVideo] = useState<Video | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [downloadingVideoId, setDownloadingVideoId] = useState<string | null>(null);
  const [uploadingVideoId, setUploadingVideoId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<Video | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [lastDeleteMode, setLastDeleteMode] = useState<boolean>(false);

  const knownYoutubeDeletedIdsRef = useRef<Set<string> | null>(null);
  const didInitialSyncRef = useRef(false);

  useEffect(() => {
    return () => {
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    };
  }, [previewBlobUrl]);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 4000);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  // Run rate-limited YouTube sync once when Videos view opens
  useEffect(() => {
    if (didInitialSyncRef.current) return;
    didInitialSyncRef.current = true;
    void onSyncYouTube(false).then((res) => {
      if (res && typeof res.deleted === 'number' && res.deleted > 0) {
        setToastMessage('A video was removed on YouTube');
      }
    });
  }, [onSyncYouTube]);

  // Watch live Firestore updates for background YouTube deletions
  useEffect(() => {
    if (loading) return;
    const currentDeletedFromYt = new Set(
      videos
        .filter((v) => (v.status === 'deleted' || Boolean(v.deletedAt)) && v.deletedFrom === 'youtube')
        .map((v) => v.id)
    );
    if (knownYoutubeDeletedIdsRef.current === null) {
      knownYoutubeDeletedIdsRef.current = currentDeletedFromYt;
      return;
    }
    let newlyRemoved = false;
    for (const id of currentDeletedFromYt) {
      if (!knownYoutubeDeletedIdsRef.current.has(id)) {
        newlyRemoved = true;
        break;
      }
    }
    knownYoutubeDeletedIdsRef.current = currentDeletedFromYt;
    if (newlyRemoved) {
      setToastMessage('A video was removed on YouTube');
    }
  }, [videos, loading]);

  const activeVideos = useMemo(
    () => videos.filter((v) => v.status !== 'deleted' && !v.deletedAt),
    [videos]
  );

  const handleManualSync = async () => {
    setActionError(null);
    const res = await onSyncYouTube(true);
    if (!res) return;
    if (res.deleted && res.deleted > 0) {
      setToastMessage('A video was removed on YouTube');
    } else if (res.updated && res.updated > 0) {
      setToastMessage(`Synced ${res.updated} update(s) from YouTube.`);
    } else if (res.skipped === 'not_connected') {
      setToastMessage('Connect YouTube in Schedule to enable sync.');
    } else {
      setToastMessage('YouTube sync is up to date.');
    }
  };

  const openDeleteConfirm = (video: Video) => {
    setDeleteTarget(video);
    setDeleteError(null);
    setLastDeleteMode(Boolean(video.youtubeVideoId));
  };

  const executeConfirmDelete = async (deleteFromYouTube: boolean) => {
    if (!deleteTarget) return;
    setLastDeleteMode(deleteFromYouTube);
    setDeletingBusy(true);
    setDeleteError(null);
    try {
      await onDelete(deleteTarget.id, { deleteFromYouTube });
      setDeleteTarget(null);
      setToastMessage(
        deleteFromYouTube
          ? 'Video deleted from YouTube and removed from queue.'
          : 'Video removed from queue.'
      );
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Failed to delete video. Please try again.'
      );
    } finally {
      setDeletingBusy(false);
    }
  };

  const handlePlanExistingVideo = async (video: Video) => {
    setPlanningVideoId(video.id);
    setActionError(null);
    try {
      const res = await serverApi.generateVideoPlan(video.id);
      setInspectingVideo(res.video);
      setToastMessage('AI script and scene plan generated successfully.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to generate video plan.');
    } finally {
      setPlanningVideoId(null);
    }
  };

  const handleGenerateFullVideo = async (
    video: Video,
    options?: { resumeFromFailed?: boolean; force?: boolean }
  ) => {
    setGeneratingVideoId(video.id);
    setActionError(null);
    try {
      await serverApi.generateFullVideo(video.id, options);
      setToastMessage('Video rendered successfully!');
    } catch (err) {
      const apiErr = err as { stage?: string; message?: string };
      const msg = apiErr?.message || 'Video generation failed.';
      setActionError(apiErr?.stage ? `[${apiErr.stage}] ${msg}` : msg);
    } finally {
      setGeneratingVideoId(null);
    }
  };

  const handleOpenPreview = async (video: Video) => {
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
    setPreviewVideo(video);
    setPreviewLoading(true);
    setActionError(null);
    try {
      const url = await serverApi.fetchVideoStreamUrl(video.id);
      setPreviewBlobUrl(url);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to load MP4 stream.');
      setPreviewVideo(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDownloadMp4 = async (video: Video) => {
    setDownloadingVideoId(video.id);
    setActionError(null);
    try {
      await serverApi.downloadVideoMp4(video.id, video.title || video.id);
      setToastMessage('MP4 download started.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to download MP4.');
    } finally {
      setDownloadingVideoId(null);
    }
  };

  const handleUploadToYouTube = async (video: Video) => {
    setUploadingVideoId(video.id);
    setActionError(null);
    try {
      await serverApi.uploadVideoToYouTube(video.id, {
        publishAt: video.scheduledFor ?? null,
      });
      setToastMessage('Successfully uploaded video to YouTube!');
    } catch (err) {
      const apiErr = err as { stage?: string; message?: string };
      const msg = apiErr?.message || 'Failed uploading to YouTube.';
      setActionError(apiErr?.stage ? `[${apiErr.stage}] ${msg}` : msg);
    } finally {
      setUploadingVideoId(null);
    }
  };

  const channelMap = useMemo(() => {
    const map = new Map<string, Channel>();
    for (const c of channels) map.set(c.id, c);
    return map;
  }, [channels]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return videos.filter((v) => {
      const isDeleted = v.status === 'deleted' || Boolean(v.deletedAt);
      if (statusFilter === 'deleted') {
        if (!isDeleted) return false;
      } else {
        if (isDeleted) return false;
        if (statusFilter !== 'all' && v.status !== statusFilter) return false;
      }
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) ||
        v.topic.toLowerCase().includes(q) ||
        (channelMap.get(v.channelId)?.name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [videos, statusFilter, search, channelMap]);

  return (
    <div className="space-y-6 pb-20">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Videos
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Automated topic planner, script writer, scene generator, and render queue.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search titles or topics..."
              aria-label="Search videos"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-slate-900 dark:text-white"
            />
          </div>

          <button
            type="button"
            disabled={syncingYouTube}
            onClick={() => void handleManualSync()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingYouTube ? 'animate-spin' : ''}`} />
            <span>{syncingYouTube ? 'Syncing...' : 'Sync'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenModal}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 transition-colors shadow-xs"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Create a Video</span>
          </button>
        </div>
      </div>

      {ytSyncStatus?.quotaPaused && ytSyncStatus.quotaWarning && (
        <div className="p-3.5 text-xs text-amber-900 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>{ytSyncStatus.quotaWarning} Click Sync for an on-demand check.</span>
        </div>
      )}

      {actionError && (
        <div className="p-3.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl flex items-center justify-between gap-2">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-red-500 hover:text-red-800 dark:hover:text-red-200"
            aria-label="Dismiss action error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Interactive status filter tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            statusFilter === 'all'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          All ({activeVideos.length})
        </button>
        {VIDEO_STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatusFilter(s)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              statusFilter === s
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {VIDEO_STATUS_LABELS[s]}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-20 bg-slate-100 dark:bg-slate-800 rounded-2xl animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-20 px-6 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
          <Film className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            {activeVideos.length === 0 && statusFilter !== 'deleted'
              ? 'No video records in queue'
              : 'No matching videos'}
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
            {statusFilter === 'deleted'
              ? 'Deleted or YouTube-removed videos appear here.'
              : channels.length === 0
                ? 'Create a content profile first before creating a video.'
                : 'Use Create a Video to brainstorm a topic, generate a script, and render your video.'}
          </p>
          {channels.length > 0 && activeVideos.length === 0 && statusFilter !== 'deleted' && (
            <button
              type="button"
              onClick={onOpenModal}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 transition-colors shadow-xs"
            >
              <Sparkles className="w-4 h-4" />
              <span>Create a Video</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile Card List (< 768px) */}
          <div className="md:hidden space-y-4">
            {filtered.map((video) => {
              const channel = channelMap.get(video.channelId);
              const isDeleted = video.status === 'deleted' || Boolean(video.deletedAt);
              const isGeneratingThis = generatingVideoId === video.id || video.status === 'generating';
              const hasMp4 = Boolean(video.outputMp4Path);
              const canGenerate =
                !isDeleted &&
                !isGeneratingThis &&
                (video.status === 'planned' || (video.status === 'ready' && !hasMp4));

              return (
                <div
                  key={video.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {video.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {video.topic} · <span className="font-mono">{channel?.name ?? 'Channel'}</span>
                      </div>
                    </div>
                    <StatusBadge status={video.status} deletedFrom={video.deletedFrom} />
                  </div>

                  {video.status === 'generating' && video.progress && (
                    <div className="space-y-1.5 p-3 bg-amber-50 dark:bg-amber-950/30 rounded-xl border border-amber-200 dark:border-amber-800">
                      <div className="flex items-center justify-between text-xs text-amber-900 dark:text-amber-300 font-medium">
                        <span>{getFriendlyStageName(video.progress.stage)}</span>
                        <span className="font-mono">{video.progress.percent}%</span>
                      </div>
                      <div className="h-1.5 w-full bg-amber-200 dark:bg-amber-900 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-amber-600 dark:bg-amber-500 transition-all duration-300"
                          style={{ width: `${Math.max(4, Math.min(100, video.progress.percent))}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      {video.scheduledFor ? new Date(video.scheduledFor).toLocaleString() : `${video.targetLengthSeconds}s target`}
                    </span>

                    {!isDeleted && (
                      <div className="flex items-center gap-1.5">
                        {canGenerate && (
                          <button
                            type="button"
                            onClick={() => void handleGenerateFullVideo(video)}
                            className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg"
                          >
                            Generate
                          </button>
                        )}
                        {hasMp4 && (
                          <button
                            type="button"
                            onClick={() => void handleOpenPreview(video)}
                            aria-label={`Preview ${video.title}`}
                            className="p-1.5 text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 rounded-lg"
                          >
                            <Play className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handlePlanExistingVideo(video)}
                          aria-label={`AI script plan for ${video.title}`}
                          className="p-1.5 text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 rounded-lg"
                        >
                          <Sparkles className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openDeleteConfirm(video)}
                          aria-label={`Delete ${video.title}`}
                          className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table (>= 768px) */}
          <div className="hidden md:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-6">Title &amp; Topic</th>
                    <th className="py-3 px-6">Channel</th>
                    <th className="py-3 px-6">Length</th>
                    <th className="py-3 px-6">Status</th>
                    <th className="py-3 px-6">Scheduled For</th>
                    <th className="py-3 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {filtered.map((video) => {
                    const channel = channelMap.get(video.channelId);
                    const isDeleted = video.status === 'deleted' || Boolean(video.deletedAt);
                    const isGeneratingThis =
                      generatingVideoId === video.id || video.status === 'generating';
                    const hasMp4 = Boolean(video.outputMp4Path);
                    const canGenerate =
                      !isDeleted &&
                      !isGeneratingThis &&
                      (video.status === 'planned' || (video.status === 'ready' && !hasMp4));

                    return (
                      <tr key={video.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                        <td className="py-3.5 px-6 max-w-sm">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {video.title}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {video.topic}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 mt-1.5">
                            {video.scenes && video.scenes.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setInspectingVideo(video)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded"
                              >
                                <Eye className="w-3 h-3" />
                                <span>{video.scenes.length} Scenes · View Script</span>
                              </button>
                            )}
                            {video.youtubeUrl && !isDeleted && (
                              <a
                                href={video.youtubeUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>YouTube</span>
                              </a>
                            )}
                          </div>
                          {video.status === 'generating' && video.progress && (
                            <div className="mt-2 space-y-1 max-w-xs">
                              <div className="flex items-center justify-between text-[11px] text-amber-800 dark:text-amber-300">
                                <span className="font-medium">
                                  {getFriendlyStageName(video.progress.stage)}
                                </span>
                                <span className="font-mono">{video.progress.percent}%</span>
                              </div>
                              <div className="h-1.5 w-full bg-amber-100 dark:bg-amber-950 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-amber-600 dark:bg-amber-500 transition-all duration-300"
                                  style={{
                                    width: `${Math.max(4, Math.min(100, video.progress.percent))}%`,
                                  }}
                                />
                              </div>
                            </div>
                          )}
                          {video.error && (
                            <div className="text-xs text-red-600 dark:text-red-400 mt-1 break-words">
                              {video.error}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-6 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {channel?.name ?? video.channelId}
                        </td>
                        <td className="py-3.5 px-6 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          <div>{video.targetLengthSeconds}s</div>
                          {typeof video.actualTotalSeconds === 'number' && (
                            <div className="text-[10px] text-emerald-700 dark:text-emerald-400">
                              actual {video.actualTotalSeconds.toFixed(1)}s
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-6 whitespace-nowrap">
                          <StatusBadge status={video.status} deletedFrom={video.deletedFrom} />
                        </td>
                        <td className="py-3.5 px-6 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {video.scheduledFor
                            ? new Date(video.scheduledFor).toLocaleString()
                            : 'Unscheduled'}
                        </td>
                        <td className="py-3.5 px-6 text-right whitespace-nowrap">
                          {!isDeleted && (
                            <div className="inline-flex items-center gap-1.5">
                              {canGenerate && (
                                <button
                                  type="button"
                                  onClick={() => void handleGenerateFullVideo(video)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors"
                                >
                                  <VideoIcon className="w-3.5 h-3.5" />
                                  <span>Generate</span>
                                </button>
                              )}
                              {hasMp4 && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenPreview(video)}
                                    title="Preview rendered MP4 in 9:16 vertical player"
                                    className="p-1.5 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg transition-colors"
                                  >
                                    <Play className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={downloadingVideoId === video.id}
                                    onClick={() => void handleDownloadMp4(video)}
                                    className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                                  >
                                    <Download className="w-4 h-4" />
                                  </button>
                                  {!video.youtubeVideoId && video.status === 'ready' && (
                                    <button
                                      type="button"
                                      disabled={uploadingVideoId === video.id}
                                      onClick={() => void handleUploadToYouTube(video)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 rounded-lg hover:bg-red-100 dark:hover:bg-red-950/70 transition-colors"
                                    >
                                      <Upload className="w-3.5 h-3.5" />
                                      <span>Upload</span>
                                    </button>
                                  )}
                                </>
                              )}
                              <button
                                type="button"
                                disabled={planningVideoId === video.id}
                                onClick={() => void handlePlanExistingVideo(video)}
                                title="Generate AI Script & Scenes"
                                className="p-1.5 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-lg transition-colors"
                              >
                                <Sparkles className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openDeleteConfirm(video)}
                                title="Delete video"
                                aria-label={`Delete ${video.title}`}
                                className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-video-title"
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="delete-video-title" className="text-base font-semibold text-slate-900 dark:text-white">
                    Delete &ldquo;{deleteTarget.title}&rdquo;?
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {deleteTarget.youtubeVideoId
                      ? 'This permanently deletes the video from YouTube and cannot be undone.'
                      : 'This removes the video from your queue and cancels any pending generation jobs.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setDeleteTarget(null)}
                aria-label="Close delete dialog"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {deleteError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-300 space-y-2">
                <div>{deleteError}</div>
                <button
                  type="button"
                  disabled={deletingBusy}
                  onClick={() => void executeConfirmDelete(lastDeleteMode)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${deletingBusy ? 'animate-spin' : ''}`} />
                  <span>Retry</span>
                </button>
              </div>
            )}

            <div className="flex flex-col gap-2 pt-2">
              {deleteTarget.youtubeVideoId ? (
                <>
                  <button
                    type="button"
                    disabled={deletingBusy}
                    onClick={() => void executeConfirmDelete(true)}
                    className="w-full px-4 py-2.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl transition-colors disabled:opacity-50"
                  >
                    {deletingBusy && lastDeleteMode
                      ? 'Deleting from YouTube and App...'
                      : 'Delete from YouTube and App'}
                  </button>
                  <button
                    type="button"
                    disabled={deletingBusy}
                    onClick={() => void executeConfirmDelete(false)}
                    className="w-full px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors disabled:opacity-50"
                  >
                    {deletingBusy && !lastDeleteMode
                      ? 'Removing from app...'
                      : 'Delete from app only (keep on YouTube)'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={deletingBusy}
                  onClick={() => void executeConfirmDelete(false)}
                  className="w-full px-4 py-2.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl transition-colors disabled:opacity-50"
                >
                  {deletingBusy ? 'Deleting...' : 'Delete Video'}
                </button>
              )}

              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setDeleteTarget(null)}
                className="w-full px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 9:16 Vertical Video Preview Modal */}
      {previewVideo && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mp4-preview-title"
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 id="mp4-preview-title" className="text-base font-semibold text-slate-900 dark:text-white truncate">
                  {previewVideo.title}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">9:16 Vertical Preview</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
                  setPreviewBlobUrl(null);
                  setPreviewVideo(null);
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 bg-slate-950 flex items-center justify-center min-h-[420px]">
              {previewLoading ? (
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Loading video stream...</span>
                </div>
              ) : previewBlobUrl ? (
                <div className="w-full max-w-[260px] aspect-[9/16] bg-black rounded-xl overflow-hidden shadow-2xl flex items-center justify-center">
                  <video
                    src={previewBlobUrl}
                    controls
                    autoPlay
                    playsInline
                    className="w-full h-full object-contain"
                  />
                </div>
              ) : null}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-900/50">
              <button
                type="button"
                disabled={downloadingVideoId === previewVideo.id}
                onClick={() => void handleDownloadMp4(previewVideo)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                <Download className="w-4 h-4" />
                <span>Download MP4</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
                  setPreviewBlobUrl(null);
                  setPreviewVideo(null);
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-xl"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification (above bottom nav on mobile) */}
      {toastMessage && (
        <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2.5 rounded-xl shadow-xl text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {inspectingVideo && (
        <PlanDetailModal
          video={inspectingVideo}
          channelName={channelMap.get(inspectingVideo.channelId)?.name}
          onClose={() => setInspectingVideo(null)}
          onRegenerate={(v) => void handlePlanExistingVideo(v)}
          regenerating={planningVideoId === inspectingVideo.id}
        />
      )}

      {modalOpen && (
        <GeneratePlanModal
          channels={channels}
          onClose={onCloseModal}
          onPlanCreated={() => setToastMessage('Video plan created.')}
          onUpdateVideo={onUpdate}
          onApproveGenerate={(video) => void handleGenerateFullVideo(video)}
          onNavigateToKeys={onNavigateToKeys}
        />
      )}
    </div>
  );
}
