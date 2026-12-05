import { Lightbulb, Sparkles, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  DEFAULT_CHANNEL_FORMAT,
  LONG_LENGTH_PRESETS,
  SHORT_LENGTH_PRESETS,
  SHORT_MAX_LENGTH_SECONDS,
  type Channel,
  type TopicSuggestion,
} from '../../../shared/src/index.ts';
import { serverApi } from '../lib/api.ts';

interface GeneratePlanModalProps {
  channels: Channel[];
  onClose: () => void;
  onPlanCreated: () => void;
}

export function GeneratePlanModal({
  channels,
  onClose,
  onPlanCreated,
}: GeneratePlanModalProps) {
  const [channelId, setChannelId] = useState(channels[0]?.id || '');
  const [topic, setTopic] = useState('');
  const [title, setTitle] = useState('');
  const initialIsShort =
    (channels[0]?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
  const [targetLengthSeconds, setTargetLengthSeconds] = useState(
    initialIsShort ? 30 : 60
  );

  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [suggestions, setSuggestions] = useState<TopicSuggestion[]>([]);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedChannel = channels.find((c) => c.id === channelId) || channels[0];
  const isShort = (selectedChannel?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
  const lengthPresets = isShort ? SHORT_LENGTH_PRESETS : LONG_LENGTH_PRESETS;
  const maxLengthSeconds = isShort ? SHORT_MAX_LENGTH_SECONDS : 3600;

  const handleSuggestTopics = async () => {
    if (!channelId) {
      setError('Please select a content profile first.');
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
      setError('Please select a content profile.');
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

    setGenerating(true);
    setError(null);
    try {
      await serverApi.planVideo({
        channelId,
        topic: topic.trim() || undefined,
        title: title.trim() || undefined,
        targetLengthSeconds: Math.round(Number(targetLengthSeconds)),
      });
      onPlanCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate plan.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="generate-plan-title"
    >
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden my-8">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-indigo-600" />
            <h2 id="generate-plan-title" className="text-base font-semibold text-slate-900">
              AI Video Planner (Phase 2)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div className="p-3.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl">
              {error}
            </div>
          )}

          {/* Content Profile selector */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Target Content Profile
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
              className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
            >
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.niche} · {c.language} ·{' '}
                  {(c.format ?? DEFAULT_CHANNEL_FORMAT) === 'short' ? 'Short' : 'Long'})
                </option>
              ))}
            </select>
            {selectedChannel?.styleGuide && (
              <p className="mt-1 text-xs text-slate-500 truncate">
                Style Guide: &ldquo;{selectedChannel.styleGuide}&rdquo;
              </p>
            )}
          </div>

          {/* Topic & Suggest button */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-medium text-slate-700">Topic Idea</label>
              <button
                type="button"
                onClick={handleSuggestTopics}
                disabled={loadingSuggestions || !channelId}
                className="inline-flex items-center gap-1.5 text-xs text-indigo-600 hover:text-indigo-800 font-medium disabled:opacity-50"
              >
                <Lightbulb className={`w-3.5 h-3.5 ${loadingSuggestions ? 'animate-bounce' : ''}`} />
                <span>{loadingSuggestions ? 'Brainstorming...' : 'Suggest Viral Topics'}</span>
              </button>
            </div>

            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. Why ancient Roman concrete was self-healing"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
            />
            <p className="text-[11px] text-slate-500">
              Leave blank to have the AI planner invent an optimized topic for this content profile&apos;s niche.
            </p>
          </div>

          {/* Suggested topics strip */}
          {suggestions.length > 0 && (
            <div className="space-y-2 pt-1 border-t border-slate-100">
              <div className="text-xs font-medium text-slate-600">Select an AI Suggestion:</div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {suggestions.map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelectSuggestion(item)}
                    className="w-full text-left p-2.5 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 text-xs transition-colors"
                  >
                    <div className="font-medium text-slate-900">{item.title}</div>
                    <div className="text-slate-500 mt-0.5">{item.hook}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Title */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Title Override (optional)
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. The 2,000-Year-Old Secret of Roman Concrete"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
            />
          </div>

          {/* Target Length */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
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
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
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
                className="w-28 px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
              />
              <span className="text-xs text-slate-500">
                {isShort
                  ? `Custom 5–${SHORT_MAX_LENGTH_SECONDS}s · ~${Math.round(
                      targetLengthSeconds * 2.3
                    )} words across ${Math.max(3, Math.round(targetLengthSeconds / 3))} fast Short scenes (2–4s each)`
                  : `Custom 5–3600s · ~${Math.round(
                      targetLengthSeconds * 2.3
                    )} words split across ${Math.max(4, Math.round(targetLengthSeconds / 6))} visual scenes`}
              </span>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="pt-3 border-t border-slate-200 flex items-center justify-between">
            <div className="text-xs text-slate-500">
              Runs NVIDIA NIM (Llama 3.1) with Gemini fallback
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={generating || channels.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                <Sparkles className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
                <span>{generating ? 'Generating Plan...' : 'Generate Plan'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
