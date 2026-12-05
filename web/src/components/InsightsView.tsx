import {
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { Channel, ChannelStrategy, VideoMetricSnapshot } from '../../../shared/src/index.ts';
import { serverApi, type ApiError } from '../lib/api.ts';

interface InsightsViewProps {
  channels: Channel[];
}

interface PerformanceEntry {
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
}

interface InsightsErrorState {
  message: string;
  details?: string;
}

function formatInsightsError(err: unknown, fallbackMessage: string): InsightsErrorState {
  const apiErr = err as ApiError | undefined;
  const rawMessage = err instanceof Error ? err.message : fallbackMessage;
  const rawDetails = apiErr?.details || (rawMessage.includes('http') ? rawMessage : undefined);
  const lower = rawMessage.toLowerCase();

  if (
    apiErr?.code === 'FAILED_PRECONDITION' ||
    lower.includes('failed_precondition') ||
    lower.includes('requires an index')
  ) {
    return {
      message: "We're preparing your data, try again in a few minutes",
      details: apiErr?.details || rawMessage,
    };
  }

  return {
    message: rawMessage || fallbackMessage,
    ...(rawDetails ? { details: rawDetails } : {}),
  };
}

export function InsightsView({ channels }: InsightsViewProps) {
  const [selectedChannelId, setSelectedChannelId] = useState<string>(channels[0]?.id ?? '');
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [generatingStrategy, setGeneratingStrategy] = useState(false);
  const [applyingStrategy, setApplyingStrategy] = useState(false);
  const [error, setError] = useState<InsightsErrorState | null>(null);
  const [errorDetailsOpen, setErrorDetailsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [metrics, setMetrics] = useState<VideoMetricSnapshot[]>([]);
  const [items, setItems] = useState<PerformanceEntry[]>([]);
  const [bestTopics, setBestTopics] = useState<
    Array<{ videoId: string; title: string; topic: string; views: number; averageViewPercentage: number; score: number }>
  >([]);
  const [worstTopics, setWorstTopics] = useState<
    Array<{ videoId: string; title: string; topic: string; views: number; averageViewPercentage: number; score: number }>
  >([]);
  const [strategies, setStrategies] = useState<ChannelStrategy[]>([]);

  useEffect(() => {
    if (!selectedChannelId && channels[0]?.id) {
      setSelectedChannelId(channels[0].id);
    }
  }, [channels, selectedChannelId]);

  const loadInsights = useCallback(async () => {
    setLoading(true);
    setError(null);
    setErrorDetailsOpen(false);
    try {
      const res = await serverApi.getAnalyticsInsights(selectedChannelId || undefined);
      setMetrics(res.metrics);
      setItems(res.performance.items);
      setBestTopics(res.performance.bestTopics);
      setWorstTopics(res.performance.worstTopics);
      setStrategies(res.strategies);
    } catch (err) {
      setError(formatInsightsError(err, 'Unable to load analytics insights.'));
    } finally {
      setLoading(false);
    }
  }, [selectedChannelId]);

  useEffect(() => {
    void loadInsights();
  }, [loadInsights]);

  const handleSyncAnalytics = async () => {
    setSyncing(true);
    setError(null);
    setErrorDetailsOpen(false);
    setNotice(null);
    try {
      const res = await serverApi.syncAnalytics();
      setNotice(`Synced metrics for ${res.syncedCount} YouTube video(s).`);
      await loadInsights();
    } catch (err) {
      setError(formatInsightsError(err, 'Analytics sync failed.'));
    } finally {
      setSyncing(false);
    }
  };

  const handleGenerateStrategy = async () => {
    const chId = selectedChannelId || channels[0]?.id;
    if (!chId) {
      setError({ message: 'Select a content profile first.' });
      return;
    }
    setGeneratingStrategy(true);
    setError(null);
    setErrorDetailsOpen(false);
    setNotice(null);
    try {
      await serverApi.generateChannelStrategy(chId);
      setNotice('Generated updated weekly growth strategy.');
      await loadInsights();
    } catch (err) {
      setError(formatInsightsError(err, 'Strategy generation failed.'));
    } finally {
      setGeneratingStrategy(false);
    }
  };

  const handleApplyStrategy = async (strategy: ChannelStrategy) => {
    setApplyingStrategy(true);
    setError(null);
    setErrorDetailsOpen(false);
    setNotice(null);
    try {
      await serverApi.applyChannelStrategy(strategy.channelId, strategy.weekId);
      setNotice('Applied recommended posting hours to content profile schedules.');
      await loadInsights();
    } catch (err) {
      setError(formatInsightsError(err, 'Failed applying strategy.'));
    } finally {
      setApplyingStrategy(false);
    }
  };

  const maxViews = Math.max(1, ...items.map((i) => i.views));
  const latestStrategy = strategies[0] ?? null;

  return (
    <div className="space-y-6 pb-16 min-w-0 max-w-full overflow-x-hidden">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Analytics &amp; Strategy Insights
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Track YouTube views and retention per video, rank winning topics, and feed weekly AI recommendations back into planning.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {channels.length > 0 && (
            <select
              value={selectedChannelId}
              onChange={(e) => setSelectedChannelId(e.target.value)}
              aria-label="Filter insights by channel"
              className="px-3 py-2 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 max-w-full"
            >
              <option value="">All Content Profiles</option>
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSyncAnalytics()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>Sync Analytics</span>
          </button>
          <button
            type="button"
            disabled={generatingStrategy || channels.length === 0}
            onClick={() => void handleGenerateStrategy()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
          >
            {generatingStrategy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>Generate Strategy</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl min-w-0 max-w-full overflow-hidden space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <span className="font-medium [overflow-wrap:anywhere]">{error.message}</span>
            {error.details && (
              <button
                type="button"
                onClick={() => setErrorDetailsOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-800 dark:text-red-200 hover:underline shrink-0"
              >
                <span>Details</span>
                {errorDetailsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
          {error.details && errorDetailsOpen && (
            <div className="p-2.5 rounded-lg bg-red-100/70 dark:bg-red-950/70 border border-red-200 dark:border-red-800 font-mono text-[11px] break-all [overflow-wrap:anywhere] overflow-x-auto max-w-full select-text">
              {error.details}
            </div>
          )}
        </div>
      )}

      {notice && (
        <div className="p-3.5 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl break-words">
          {notice}
        </div>
      )}

      {/* Charts: Views & Average View Percentage */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 min-w-0">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Views per Video</h2>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0">{metrics.length} tracked</span>
          </div>
          {loading ? (
            <div className="h-36 bg-slate-100 dark:bg-slate-800 rounded-lg animate-pulse" />
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              <BarChart3 className="w-7 h-7 text-slate-300 dark:text-slate-700 mx-auto mb-2" />
              No YouTube video metrics synced yet. Upload videos and click Sync Analytics.
            </div>
          ) : (
            <div className="space-y-3">
              {items.slice(0, 8).map((item) => {
                const widthPct = Math.max(4, Math.round((item.views / maxViews) * 100));
                return (
                  <div key={item.videoId} className="space-y-1 min-w-0">
                    <div className="flex items-center justify-between text-xs gap-2 min-w-0">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{item.title}</span>
                      <span className="font-mono text-slate-600 dark:text-slate-300 shrink-0">
                        {item.views.toLocaleString()} views
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-indigo-600 dark:bg-indigo-500 rounded-full"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Average View Percentage (Retention)
            </h2>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0">0–100%+</span>
          </div>
          {loading ? (
            <div className="h-36 bg-slate-100 dark:bg-slate-800 rounded-lg animate-pulse" />
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Retention metrics appear here after YouTube Analytics data is synced.
            </div>
          ) : (
            <div className="space-y-3">
              {items.slice(0, 8).map((item) => {
                const pct = Math.min(100, Math.max(2, Math.round(item.averageViewPercentage)));
                return (
                  <div key={item.videoId} className="space-y-1 min-w-0">
                    <div className="flex items-center justify-between text-xs gap-2 min-w-0">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{item.title}</span>
                      <span className="font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
                        {item.averageViewPercentage.toFixed(1)}% ({item.averageViewDuration.toFixed(0)}s)
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 dark:bg-emerald-500 rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Best & Worst Performing Topics */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 min-w-0">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 min-w-0">
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
            <TrendingUp className="w-4 h-4 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Best Performing Topics</h2>
          </div>
          {bestTopics.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">No ranked topics yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {bestTopics.map((t) => (
                <li key={t.videoId} className="py-2 flex items-center justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-white truncate">{t.topic}</div>
                    <div className="text-slate-500 dark:text-slate-400 truncate">{t.title}</div>
                  </div>
                  <span className="font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
                    {t.views} views · {t.averageViewPercentage.toFixed(0)}%
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 min-w-0">
          <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
            <TrendingDown className="w-4 h-4 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Lowest Performing Topics</h2>
          </div>
          {worstTopics.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">No ranked topics yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {worstTopics.map((t) => (
                <li key={t.videoId} className="py-2 flex items-center justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-white truncate">{t.topic}</div>
                    <div className="text-slate-500 dark:text-slate-400 truncate">{t.title}</div>
                  </div>
                  <span className="font-mono text-slate-600 dark:text-slate-300 shrink-0">
                    {t.views} views · {t.averageViewPercentage.toFixed(0)}%
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Latest Strategy & Applied Changes */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Weekly AI Growth Strategy
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {latestStrategy
                ? `Week ${latestStrategy.weekId} · Generated ${new Date(latestStrategy.generatedAt).toLocaleString()}`
                : 'Click "Generate Strategy" to synthesize winning patterns and posting recommendations.'}
            </p>
          </div>
          {latestStrategy && latestStrategy.recommendedPostingHours.length > 0 && (
            <button
              type="button"
              disabled={applyingStrategy}
              onClick={() => void handleApplyStrategy(latestStrategy)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50 shrink-0"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Apply Posting Hours ({latestStrategy.recommendedPostingHours.join(', ')})</span>
            </button>
          )}
        </div>

        {latestStrategy && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs min-w-0">
            <div className="p-4 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/80 space-y-1.5 min-w-0">
              <div className="font-semibold text-emerald-900 dark:text-emerald-300">Winning Patterns</div>
              <ul className="list-disc pl-4 space-y-1 text-emerald-950 dark:text-emerald-200 break-words">
                {latestStrategy.winningPatterns.map((p, idx) => (
                  <li key={idx}>{p}</li>
                ))}
              </ul>
            </div>

            <div className="p-4 rounded-xl bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/80 space-y-1.5 min-w-0">
              <div className="font-semibold text-amber-900 dark:text-amber-300">Losing Patterns to Avoid</div>
              {latestStrategy.losingPatterns.length === 0 ? (
                <p className="text-amber-900/70 dark:text-amber-300/80">None identified yet.</p>
              ) : (
                <ul className="list-disc pl-4 space-y-1 text-amber-950 dark:text-amber-200 break-words">
                  {latestStrategy.losingPatterns.map((p, idx) => (
                    <li key={idx}>{p}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5 min-w-0">
              <div className="font-semibold text-slate-900 dark:text-white">Recommended Next Topics</div>
              <ul className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-300 break-words">
                {latestStrategy.recommendedTopics.map((t, idx) => (
                  <li key={idx}>{t}</li>
                ))}
              </ul>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5 min-w-0 break-words">
              <div className="font-semibold text-slate-900 dark:text-white">Hook, Length &amp; Title Advice</div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Hook style:</span>{' '}
                <span className="text-slate-900 dark:text-slate-100">{latestStrategy.recommendedHookStyle}</span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Recommended length:</span>{' '}
                <span className="font-mono text-slate-900 dark:text-slate-100">
                  {latestStrategy.recommendedLengthSeconds}s
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Title advice:</span>{' '}
                <span className="text-slate-900 dark:text-slate-100">{latestStrategy.titleAdvice}</span>
              </div>
              {latestStrategy.notes && (
                <div className="text-slate-600 dark:text-slate-300 pt-1">{latestStrategy.notes}</div>
              )}
            </div>

            {latestStrategy.appliedChanges && latestStrategy.appliedChanges.length > 0 && (
              <div className="md:col-span-2 p-4 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 space-y-1 min-w-0">
                <div className="font-semibold text-indigo-950 dark:text-indigo-200">Changes Applied</div>
                <ul className="list-disc pl-4 space-y-0.5 text-indigo-900 dark:text-indigo-300 break-words">
                  {latestStrategy.appliedChanges.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
