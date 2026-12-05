import { Check, Lightbulb, Loader2, Pencil, Play, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  DEFAULT_CHANNEL_FORMAT,
  LONG_LENGTH_PRESETS,
  SHORT_LENGTH_PRESETS,
  SHORT_MAX_LENGTH_SECONDS,
  type Channel,
  type CreateVideoInput,
  type Scene,
  type TopicSuggestion,
  type Video,
} from '../../../shared/src/index.ts';
import { serverApi } from '../lib/api.ts';

interface GeneratePlanModalProps {
  channels: Channel[];
  onClose: () => void;
  onPlanCreated: (video: Video) => void;
  onUpdateVideo: (id: string, input: Partial<CreateVideoInput>) => Promise<void>;
  onApproveGenerate: (video: Video) => void;
  onNavigateToKeys?: () => void;
}

const LOADING_STEPS = ['Choosing topic', 'Writing script', 'Planning scenes'] as const;

function buildDynamicTopicPlaceholder(channel?: Channel): string {
  const niche = channel?.niche?.trim();
  if (!niche) {
    return 'e.g. One simple habit that changes your day in 60 seconds';
  }
  const lower = niche.toLowerCase();
  if (lower.includes('baby') || lower.includes('toddler') || lower.includes('parent')) {
    return 'e.g. Calm bedtime routine tips for overtired toddlers';
  }
  if (lower.includes('finance') || lower.includes('money') || lower.includes('invest')) {
    return 'e.g. Three quiet money habits that compound every decade';
  }
  if (lower.includes('stoic') || lower.includes('philosoph')) {
    return 'e.g. How Marcus Aurelius handled difficult people every morning';
  }
  if (lower.includes('history') || lower.includes('ancient')) {
    return 'e.g. Why ancient Roman concrete repaired its own cracks';
  }
  return `e.g. Surprising insights about ${niche}`;
}

function buildDynamicTitlePlaceholder(channel?: Channel): string {
  const niche = channel?.niche?.trim();
  if (!niche) {
    return 'Optional custom title (auto-generated if left blank)';
  }
  const lower = niche.toLowerCase();
  if (lower.includes('baby') || lower.includes('toddler') || lower.includes('parent')) {
    return 'e.g. The 2-Minute Bedtime Reset Every New Parent Needs';
  }
  return `e.g. What Most People Miss About ${niche.split(/[,:–-]/)[0].trim()}`;
}

export function GeneratePlanModal({
  channels,
  onClose,
  onPlanCreated,
  onUpdateVideo,
  onApproveGenerate,
  onNavigateToKeys,
}: GeneratePlanModalProps) {
  const [channelId, setChannelId] = useState(channels[0]?.id || '');
  const [topic, setTopic] = useState('');
  const [title, setTitle] = useState('');
  const initialIsShort = (channels[0]?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
  const [targetLengthSeconds, setTargetLengthSeconds] = useState(initialIsShort ? 30 : 60);
  const [scheduledForInput, setScheduledForInput] = useState('');

  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [suggestions, setSuggestions] = useState<TopicSuggestion[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [plannedVideo, setPlannedVideo] = useState<Video | null>(null);
  const [editingScenes, setEditingScenes] = useState(false);
  const [editedScenes, setEditedScenes] = useState<Scene[]>([]);
  const [savingScenes, setSavingScenes] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!channelId && channels[0]?.id) {
      const nextCh = channels[0];
      setChannelId(nextCh.id);
      if ((nextCh.format ?? DEFAULT_CHANNEL_FORMAT) === 'short') {
        setTargetLengthSeconds(30);
      }
    }
  }, [channels, channelId]);

  useEffect(() => {
    if (!generating) {
      setStepIndex(0);
      return;
    }
    const timer = window.setInterval(() => {
      setStepIndex((prev) => (prev < LOADING_STEPS.length - 1 ? prev + 1 : prev));
    }, 1800);
    return () => window.clearInterval(timer);
  }, [generating]);

  const selectedChannel = useMemo(
    () => channels.find((c) => c.id === channelId),
    [channels, channelId]
  );
  const isShort = (selectedChannel?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
  const lengthPresets = isShort ? SHORT_LENGTH_PRESETS : LONG_LENGTH_PRESETS;
  const maxLengthSeconds = isShort ? SHORT_MAX_LENGTH_SECONDS : 3600;

  const isKeyFailure = Boolean(
    error &&
      (error.includes('NVIDIA:') ||
        error.includes('Gemini:') ||
        error.includes('authentication failed') ||
        error.includes('cooldown') ||
        error.includes('key') ||
        error.includes('401') ||
        error.includes('429'))
  );

  const handleSuggestTopics = async () => {
    if (!channelId) {
      setError('Select a content profile first.');
      return;
    }
    setLoadingSuggestions(true);
    setError(null);
    try {
      const res = await serverApi.suggestTopics(channelId, 5);
      setSuggestions(res.suggestions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch topic suggestions.');
    } finally {
      setLoadingSuggestions(false);
    }
  };

  const handleSelectSuggestion = (item: TopicSuggestion) => {
    setTopic(item.topic);
    setTitle(item.title);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!channelId) {
      setError('Please select a content profile to continue.');
      return;
    }
    if (
      !Number.isFinite(targetLengthSeconds) ||
      targetLengthSeconds < 5 ||
      targetLengthSeconds > maxLengthSeconds
    ) {
      setError(
        `Duration must be between 5 and ${maxLengthSeconds} seconds for this ${
          isShort ? 'Short' : 'Long'
        } content profile.`
      );
      return;
    }

    const scheduledFor = scheduledForInput ? new Date(scheduledForInput).getTime() : null;
    if (scheduledFor !== null && Number.isNaN(scheduledFor)) {
      setError('Invalid scheduled date/time.');
      return;
    }

    setGenerating(true);
    setStepIndex(0);
    setError(null);
    try {
      const res = await serverApi.planVideo({
        channelId,
        topic: topic.trim() || undefined,
        title: title.trim() || undefined,
        targetLengthSeconds: Math.round(Number(targetLengthSeconds)),
        scheduledFor,
      });
      setPlannedVideo(res.video);
      setEditedScenes(res.video.scenes ?? []);
      setEditingScenes(false);
      onPlanCreated(res.video);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate video plan.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSceneFieldChange = (
    sceneIndex: number,
    field: 'narration' | 'visualPrompt',
    value: string
  ) => {
    setEditedScenes((prev) =>
      prev.map((s) => (s.sceneIndex === sceneIndex ? { ...s, [field]: value } : s))
    );
  };

  const handleSaveScenes = async (): Promise<Video | null> => {
    if (!plannedVideo) return null;
    setSavingScenes(true);
    setError(null);
    try {
      const nextFullScript = editedScenes
        .map((s) => s.narration.trim())
        .filter(Boolean)
        .join(' ');
      await onUpdateVideo(plannedVideo.id, {
        scenes: editedScenes,
        ...(nextFullScript ? { fullScript: nextFullScript } : {}),
      });
      const updated = {
        ...plannedVideo,
        scenes: editedScenes,
        ...(nextFullScript ? { fullScript: nextFullScript } : {}),
      };
      setPlannedVideo(updated);
      setEditingScenes(false);
      return updated;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed saving edited scenes.');
      return null;
    } finally {
      setSavingScenes(false);
    }
  };

  const handleApproveAndGenerate = async () => {
    if (!plannedVideo) return;
    let videoToRender = plannedVideo;
    if (editingScenes) {
      const saved = await handleSaveScenes();
      if (!saved) return;
      videoToRender = saved;
    }
    onClose();
    onApproveGenerate(videoToRender);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-video-title"
    >
      <div className="w-full sm:max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 sm:rounded-2xl shadow-xl overflow-hidden min-h-screen sm:min-h-0 max-h-[94vh] flex flex-col my-auto">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h2
              id="create-video-title"
              className="text-base font-semibold text-slate-900 dark:text-white"
            >
              Create a Video
            </h2>
          </div>
          <button
            type="button"
            disabled={generating || savingScenes}
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {generating ? (
          <div className="p-8 space-y-6 flex-1 overflow-y-auto">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Creating your video plan...
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Preparing a tailored script and visual scene breakdown for {selectedChannel?.name || 'your channel'}.
              </p>
            </div>

            <div className="max-w-sm mx-auto space-y-3">
              {LOADING_STEPS.map((label, idx) => {
                const done = idx < stepIndex;
                const active = idx === stepIndex;
                return (
                  <div
                    key={label}
                    className={`flex items-center gap-3 p-3.5 rounded-xl border text-xs font-medium transition-colors ${
                      active
                        ? 'bg-indigo-50/70 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800 text-indigo-900 dark:text-indigo-200'
                        : done
                          ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                          : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {done ? (
                      <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : active ? (
                      <Loader2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 animate-spin shrink-0" />
                    ) : (
                      <span className="w-4 h-4 rounded-full border border-current shrink-0" />
                    )}
                    <span>{label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : plannedVideo ? (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="p-6 space-y-5 overflow-y-auto flex-1">
              {error && (
                <div className="p-3.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl break-words">
                  {error}
                </div>
              )}

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>{selectedChannel?.name}</span>
                  <span className="font-mono tabular-nums">
                    {plannedVideo.estimatedTotalSeconds ?? plannedVideo.targetLengthSeconds}s ·{' '}
                    {editedScenes.length} scenes
                  </span>
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {plannedVideo.title}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Topic: {plannedVideo.topic}
                </p>
              </div>

              {plannedVideo.fullScript && !editingScenes && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Script Preview
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap max-h-40 overflow-y-auto">
                    {plannedVideo.fullScript}
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Scenes ({editedScenes.length})
                  </span>
                  {editingScenes && (
                    <button
                      type="button"
                      disabled={savingScenes}
                      onClick={() => void handleSaveScenes()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg hover:bg-emerald-100"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{savingScenes ? 'Saving...' : 'Save scene edits'}</span>
                    </button>
                  )}
                </div>

                <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                  {editedScenes.map((scene) => (
                    <div
                      key={scene.sceneIndex}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          Scene {scene.sceneIndex}
                        </span>
                        <span className="font-mono tabular-nums">
                          {scene.estimatedDurationSeconds}s
                        </span>
                      </div>

                      {editingScenes ? (
                        <div className="space-y-2">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                              Narration
                            </label>
                            <textarea
                              rows={2}
                              value={scene.narration}
                              onChange={(e) =>
                                handleSceneFieldChange(scene.sceneIndex, 'narration', e.target.value)
                              }
                              className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                              Visual Prompt
                            </label>
                            <textarea
                              rows={2}
                              value={scene.visualPrompt}
                              onChange={(e) =>
                                handleSceneFieldChange(
                                  scene.sceneIndex,
                                  'visualPrompt',
                                  e.target.value
                                )
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                            />
                          </div>
                        </div>
                      ) : (
                        <>
                          <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                            &ldquo;{scene.narration}&rdquo;
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            Visual: {scene.visualPrompt}
                          </p>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-900 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                Keep in queue
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={savingScenes}
                  onClick={() => setEditingScenes((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{editingScenes ? 'Done editing' : 'Edit scenes'}</span>
                </button>

                <button
                  type="button"
                  disabled={savingScenes}
                  onClick={() => void handleApproveAndGenerate()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Approve and generate video</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto flex-1">
            {error && (
              <div className="p-3.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words">{error}</span>
                {onNavigateToKeys && isKeyFailure && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigateToKeys();
                    }}
                    className="px-2.5 py-1 text-xs font-semibold text-red-800 dark:text-red-200 bg-red-100 dark:bg-red-900/60 hover:bg-red-200 dark:hover:bg-red-900 rounded-lg shrink-0"
                  >
                    Test keys
                  </button>
                )}
              </div>
            )}

            {/* Content Profile selector */}
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Content Profile <span className="text-red-500">*</span>
              </label>
              <select
                value={channelId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setChannelId(nextId);
                  setSuggestions([]);
                  const nextCh = channels.find((c) => c.id === nextId);
                  if (
                    (nextCh?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short' &&
                    targetLengthSeconds > SHORT_MAX_LENGTH_SECONDS
                  ) {
                    setTargetLengthSeconds(30);
                  }
                }}
                required
                aria-label="Content Profile"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              >
                {channels.length === 0 ? (
                  <option value="">No content profiles available</option>
                ) : (
                  channels.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.niche} · {c.language} ·{' '}
                      {(c.format ?? DEFAULT_CHANNEL_FORMAT) === 'short' ? 'Short' : 'Long'})
                    </option>
                  ))
                )}
              </select>
              {!channelId ? (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                  {channels.length === 0
                    ? 'Create a content profile in My Channels before creating a video.'
                    : 'Select a content profile to enable video plan generation.'}
                </p>
              ) : selectedChannel?.styleGuide ? (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
                  Style Guide: &ldquo;{selectedChannel.styleGuide}&rdquo;
                </p>
              ) : null}
            </div>

            {/* Topic (optional) & Suggest button */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Topic Idea <span className="text-slate-400 font-normal">(optional)</span>
                </label>
                <button
                  type="button"
                  onClick={handleSuggestTopics}
                  disabled={loadingSuggestions || !channelId}
                  className="inline-flex items-center gap-1.5 text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 font-medium disabled:opacity-50"
                >
                  <Lightbulb className={`w-3.5 h-3.5 ${loadingSuggestions ? 'animate-bounce' : ''}`} />
                  <span>{loadingSuggestions ? 'Brainstorming...' : 'Suggest Viral Topics'}</span>
                </button>
              </div>

              <input
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder={buildDynamicTopicPlaceholder(selectedChannel)}
                aria-label="Topic Idea"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Leave blank to auto-pick an optimized topic for this channel&apos;s niche.
              </p>
            </div>

            {/* Suggested topics strip */}
            {suggestions.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Select an AI Suggestion:
                </div>
                <div className="space-y-1.5 max-h-44 overflow-y-auto">
                  {suggestions.map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleSelectSuggestion(item)}
                      className="w-full text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-300 dark:hover:border-indigo-600 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/30 text-xs transition-colors"
                    >
                      <div className="font-medium text-slate-900 dark:text-white">{item.title}</div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5">{item.hook}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Title Override (optional) */}
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Title Override <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={buildDynamicTitlePlaceholder(selectedChannel)}
                aria-label="Title Override"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>

            {/* Target Duration */}
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Target Duration (seconds)
              </label>
              <div className="flex flex-wrap items-center gap-1.5 mb-2">
                {lengthPresets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTargetLengthSeconds(preset)}
                    className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors ${
                      targetLengthSeconds === preset
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-slate-900 dark:border-slate-100'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    {preset}s
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={5}
                  max={maxLengthSeconds}
                  value={targetLengthSeconds}
                  onChange={(e) => setTargetLengthSeconds(Number(e.target.value))}
                  aria-label="Custom duration in seconds"
                  className="w-28 px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                />
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {isShort
                    ? `Custom 5–${SHORT_MAX_LENGTH_SECONDS}s · ~${Math.round(
                        targetLengthSeconds * 2.3
                      )} words across ${Math.max(3, Math.round(targetLengthSeconds / 3))} scenes`
                    : `Custom 5–3600s · ~${Math.round(
                        targetLengthSeconds * 2.3
                      )} words split across ${Math.max(4, Math.round(targetLengthSeconds / 6))} scenes`}
                </span>
              </div>
            </div>

            {/* Scheduled For (optional) */}
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Scheduled For <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <input
                type="datetime-local"
                value={scheduledForInput}
                onChange={(e) => setScheduledForInput(e.target.value)}
                aria-label="Scheduled For"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>

            {/* Footer Actions */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!channelId}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Generate Plan</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
