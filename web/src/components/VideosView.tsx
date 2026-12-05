import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  Film,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Video as VideoIcon,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  DEFAULT_CHANNEL_FORMAT,
  LONG_LENGTH_PRESETS,
  SHORT_LENGTH_PRESETS,
  SHORT_MAX_LENGTH_SECONDS,
  VIDEO_STATUSES,
  VIDEO_STATUS_LABELS,
  YOUTUBE_AUDIT_FORM_URL,
  type Channel,
  type CreateVideoInput,
  type Video,
  type VideoStatus,
} from '../../../shared/src/index.ts';
import { serverApi } from '../lib/api.ts';
import { GeneratePlanModal } from './GeneratePlanModal.tsx';
import { PlanDetailModal } from './PlanDetailModal.tsx';

interface VideosViewProps {
  videos: Video[];
  channels: Channel[];
  loading: boolean;
  onCreate: (input: CreateVideoInput) => Promise<void>;
  onUpdate: (id: string, input: Partial<CreateVideoInput>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  modalOpen: boolean;
  onOpenModal: () => void;
  onCloseModal: () => void;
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

function StatusBadge({ status }: { status: VideoStatus }) {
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
  onCreate,
  onUpdate,
  onDelete,
  modalOpen,
  onOpenModal,
  onCloseModal,
}: VideosViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | VideoStatus>('all');
  const [search, setSearch] = useState('');

  const [channelId, setChannelId] = useState('');
  const [topic, setTopic] = useState('');
  const [title, setTitle] = useState('');
  const [targetLengthSeconds, setTargetLengthSeconds] = useState(60);
  const [status, setStatus] = useState<VideoStatus>('planned');
  const [scheduledForInput, setScheduledForInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [inspectingVideo, setInspectingVideo] = useState<Video | null>(null);
  const [generatePlanModalOpen, setGeneratePlanModalOpen] = useState(false);
  const [planningVideoId, setPlanningVideoId] = useState<string | null>(null);
  const [generatingVideoId, setGeneratingVideoId] = useState<string | null>(null);
  const [previewVideo, setPreviewVideo] = useState<Video | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [downloadingVideoId, setDownloadingVideoId] = useState<string | null>(null);
  const [uploadingVideoId, setUploadingVideoId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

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
      if (statusFilter !== 'all' && v.status !== statusFilter) return false;
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) ||
        v.topic.toLowerCase().includes(q) ||
        (channelMap.get(v.channelId)?.name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [videos, statusFilter, search, channelMap]);

  const selectedQueueChannel = useMemo(() => {
    const resolvedId = channelId || channels[0]?.id || '';
    return channels.find((c) => c.id === resolvedId) ?? channels[0];
  }, [channels, channelId]);
  const isShortQueueChannel =
    (selectedQueueChannel?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
  const queueLengthPresets = isShortQueueChannel
    ? SHORT_LENGTH_PRESETS
    : LONG_LENGTH_PRESETS;
  const maxQueueLength = isShortQueueChannel ? SHORT_MAX_LENGTH_SECONDS : 3600;

  const openCreate = () => {
    const defaultChannel = channels[0];
    const isShortDefault = (defaultChannel?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
    setChannelId(defaultChannel?.id ?? '');
    setTopic('');
    setTitle('');
    setTargetLengthSeconds(isShortDefault ? 30 : 60);
    setStatus('planned');
    setScheduledForInput('');
    setFormError(null);
    onOpenModal();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const resolvedChannel = channelId || channels[0]?.id || '';
    if (!resolvedChannel || !topic.trim() || !title.trim()) {
      setFormError('Content profile, topic, and title are required.');
      return;
    }

    if (
      !Number.isFinite(targetLengthSeconds) ||
      targetLengthSeconds < 5 ||
      targetLengthSeconds > maxQueueLength
    ) {
      setFormError(
        `Target length must be between 5 and ${maxQueueLength} seconds for this ${
          isShortQueueChannel ? 'Short' : 'Long'
        } content profile.`
      );
      return;
    }

    const scheduledFor = scheduledForInput ? new Date(scheduledForInput).getTime() : null;
    if (scheduledFor !== null && Number.isNaN(scheduledFor)) {
      setFormError('Invalid scheduled date/time.');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      await onCreate({
        channelId: resolvedChannel,
        topic: topic.trim(),
        title: title.trim(),
        targetLengthSeconds: Math.round(Number(targetLengthSeconds)),
        status,
        scheduledFor,
        error: null,
      });
      onCloseModal();
      setToastMessage('Video added to queue.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed creating video record.');
    } finally {
      setSubmitting(false);
    }
  };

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

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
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
            onClick={() => setGeneratePlanModalOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 transition-colors shadow-xs"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>AI Video Planner</span>
          </button>
        </div>
      </div>

      {actionError && (
        <div className="p-3.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl flex items-center justify-between gap-2">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-red-500 hover:text-red-800"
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
          All ({videos.length})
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
            {videos.length === 0 ? 'No video records in queue' : 'No matching videos'}
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
            {channels.length === 0
              ? 'Create a content profile first before adding planned videos to the queue.'
              : 'Log a planned video topic or use the AI Video Planner to generate scripts.'}
          </p>
          {channels.length > 0 && videos.length === 0 && (
            <button
              type="button"
              onClick={openCreate}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-xl hover:bg-slate-800 transition-colors shadow-xs"
            >
              <Plus className="w-4 h-4" />
              <span>Add Planned Video</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile Card List (< 768px) */}
          <div className="md:hidden space-y-4">
            {filtered.map((video) => {
              const channel = channelMap.get(video.channelId);
              const isGeneratingThis = generatingVideoId === video.id || video.status === 'generating';
              const hasMp4 = Boolean(video.outputMp4Path);
              const canGenerate =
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
                    <StatusBadge status={video.status} />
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
                    <span className="font-mono text-slate-500">
                      {video.scheduledFor ? new Date(video.scheduledFor).toLocaleString() : `${video.targetLengthSeconds}s target`}
                    </span>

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
                          className="p-1.5 text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 rounded-lg"
                        >
                          <Play className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handlePlanExistingVideo(video)}
                        className="p-1.5 text-indigo-600 bg-indigo-50 dark:bg-indigo-950/40 rounded-lg"
                      >
                        <Sparkles className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDelete(video.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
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
                    const isGeneratingThis =
                      generatingVideoId === video.id || video.status === 'generating';
                    const hasMp4 = Boolean(video.outputMp4Path);
                    const canGenerate =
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
                            {video.youtubeUrl && (
                              <a
                                href={video.youtubeUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-red-700 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded"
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
                            <div className="text-xs text-red-600 mt-1 break-words">
                              {video.error}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-6 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {channel?.name ?? video.channelId}
                        </td>
                        <td className="py-3.5 px-6 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          <div>{video.targetLengthSeconds}s</div>
                          {typeof video.actualTotalSeconds === 'number' && (
                            <div className="text-[10px] text-emerald-700 dark:text-emerald-400">
                              actual {video.actualTotalSeconds.toFixed(1)}s
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-6 whitespace-nowrap">
                          <StatusBadge status={video.status} />
                        </td>
                        <td className="py-3.5 px-6 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {video.scheduledFor
                            ? new Date(video.scheduledFor).toLocaleString()
                            : 'Unscheduled'}
                        </td>
                        <td className="py-3.5 px-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {canGenerate && (
                              <button
                                type="button"
                                onClick={() => void handleGenerateFullVideo(video)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg hover:bg-slate-800 transition-colors"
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
                                  className="p-1.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                                >
                                  <Download className="w-4 h-4" />
                                </button>
                                {!video.youtubeVideoId && video.status === 'ready' && (
                                  <button
                                    type="button"
                                    disabled={uploadingVideoId === video.id}
                                    onClick={() => void handleUploadToYouTube(video)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 dark:bg-red-950/40 rounded-lg hover:bg-red-100 transition-colors"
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
                              onClick={() => void onDelete(video.id)}
                              className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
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
                <p className="text-xs text-slate-500 font-mono">9:16 Vertical Preview</p>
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
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50"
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
        <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2.5 rounded-xl shadow-xl text-xs font-medium flex items-center gap-2 animate-fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Create Video Modal / Sheet */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="video-modal-title"
        >
          <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 sm:rounded-2xl shadow-2xl overflow-hidden min-h-screen sm:min-h-0 flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 id="video-modal-title" className="text-base font-semibold text-slate-900 dark:text-white">
                Queue Planned Video
              </h3>
              <button
                type="button"
                onClick={onCloseModal}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4 flex-1 overflow-y-auto">
              {formError && (
                <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Content Profile
                </label>
                <select
                  value={channelId || channels[0]?.id || ''}
                  onChange={(e) => setChannelId(e.target.value)}
                  required
                  aria-label="Content Profile"
                  className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                >
                  {channels.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({(c.format ?? DEFAULT_CHANNEL_FORMAT) === 'short' ? 'Short' : 'Long'})
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">
                  Select the channel guidelines and voice settings for this video.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Marcus Aurelius on Controlling Anger"
                  aria-label="Title"
                  className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Topic
                </label>
                <input
                  type="text"
                  required
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g. Stoic morning routine principles"
                  aria-label="Topic"
                  className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Target Length (seconds)
                </label>
                <div className="flex flex-wrap items-center gap-1.5 mb-2">
                  {queueLengthPresets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setTargetLengthSeconds(preset)}
                      className={`px-3 py-1.5 text-xs font-mono rounded-lg border transition-colors ${
                        targetLengthSeconds === preset
                          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-slate-900'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {preset}s
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={5}
                  max={maxQueueLength}
                  required
                  value={targetLengthSeconds}
                  onChange={(e) => setTargetLengthSeconds(Number(e.target.value))}
                  aria-label="Target Length in seconds"
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Scheduled For (optional)
                </label>
                <input
                  type="datetime-local"
                  value={scheduledForInput}
                  onChange={(e) => setScheduledForInput(e.target.value)}
                  aria-label="Scheduled For"
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={onCloseModal}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || channels.length === 0}
                  className="px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-xl hover:bg-slate-800 disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : 'Add Video'}
                </button>
              </div>
            </form>
          </div>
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

      {generatePlanModalOpen && (
        <GeneratePlanModal
          channels={channels}
          onClose={() => setGeneratePlanModalOpen(false)}
          onPlanCreated={() => setToastMessage('AI video plan successfully created.')}
        />
      )}
    </div>
  );
}
