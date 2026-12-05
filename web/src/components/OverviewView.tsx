import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  Film,
  Plus,
  RefreshCw,
  Sparkles,
  Tv,
  Video as VideoIcon,
  Youtube,
} from 'lucide-react';
import {
  type Channel,
  type HealthResponse,
  type KeyPoolStatusResponse,
  type Schedule,
  type Video,
  type YouTubeSyncStatus,
} from '../../../shared/src/index.ts';
import type { NavTab } from './Sidebar.tsx';

interface OverviewViewProps {
  channels: Channel[];
  schedules: Schedule[];
  videos: Video[];
  health: HealthResponse | null;
  healthError: string | null;
  keyPool: KeyPoolStatusResponse | null;
  connectionOk: boolean | null;
  ytSyncStatus: YouTubeSyncStatus | null;
  onSyncYouTube?: () => void;
  syncingYouTube?: boolean;
  onNavigate: (tab: NavTab) => void;
  onOpenCreateChannel: () => void;
  onOpenCreateSchedule: () => void;
  onOpenCreateVideo: () => void;
  userEmail: string | null;
}

export function OverviewView({
  channels,
  schedules,
  videos,
  health,
  ytSyncStatus,
  onSyncYouTube,
  syncingYouTube,
  onNavigate,
  onOpenCreateChannel,
  onOpenCreateSchedule,
  onOpenCreateVideo,
  userEmail,
}: OverviewViewProps) {
  const activeVideos = videos.filter((v) => v.status !== 'deleted' && !v.deletedAt);
  const publishedVideosCount = activeVideos.filter((v) => v.status === 'published').length;
  const scheduledVideosCount = activeVideos.filter((v) => v.status === 'scheduled').length;
  const totalVideosMade = activeVideos.filter((v) =>
    ['ready', 'published', 'scheduled'].includes(v.status)
  ).length;

  const hasChannel = channels.length > 0;
  const hasSchedule = schedules.length > 0;
  const youtubeConnected = Boolean(health?.youtubeConnected);
  const hasVideo = activeVideos.length > 0;

  const completedStepsCount = [hasChannel, hasSchedule, youtubeConnected, hasVideo].filter(Boolean).length;
  const checklistProgressPct = Math.round((completedStepsCount / 4) * 100);

  // Time of day greeting
  const hour = new Date().getHours();
  const greetingTime = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const firstName = userEmail ? userEmail.split('@')[0] : 'Creator';
  const capitalizedName = firstName.charAt(0).toUpperCase() + firstName.slice(1);

  // Next scheduled video
  const nextScheduledVideo = activeVideos
    .filter((v) => v.status === 'scheduled' && v.scheduledFor && v.scheduledFor > Date.now())
    .sort((a, b) => (a.scheduledFor ?? 0) - (b.scheduledFor ?? 0))[0];

  const nextPostDateLabel = nextScheduledVideo?.scheduledFor
    ? new Date(nextScheduledVideo.scheduledFor).toLocaleString([], {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : null;

  const lastSyncLabel = ytSyncStatus?.lastSyncAt
    ? new Date(ytSyncStatus.lastSyncAt).toLocaleString([], {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : 'Never';
  const syncModeLabel = ytSyncStatus?.syncMode ?? 'polling only';
  const instantSyncOffLabel =
    !ytSyncStatus?.instantSyncActive
      ? ytSyncStatus?.instantSyncReason || 'Instant sync: off (polling every 2 min)'
      : null;

  return (
    <div className="space-y-6 pb-24 md:pb-12 max-w-5xl mx-auto select-none">
      {/* Greeting */}
      <div>
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {greetingTime}, {capitalizedName}
        </h2>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
          Here is the live status of your automated faceless video pipeline.
        </p>
      </div>

      {/* Hero Card with un-squeezed vertical button stack on desktop */}
      <section className="relative overflow-hidden bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 text-white rounded-3xl p-6 sm:p-8 shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-6 border border-slate-800">
        <div className="absolute inset-0 opacity-10 pointer-events-none">
          <svg className="w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none">
            <circle cx="90" cy="10" r="40" fill="url(#grad)" />
            <circle cx="10" cy="90" r="30" fill="url(#grad)" />
            <defs>
              <linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#6366f1" />
                <stop offset="100%" stopColor="#8b5cf6" />
              </linearGradient>
            </defs>
          </svg>
        </div>

        <div className="space-y-3 max-w-xl relative z-10">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-white/10 backdrop-blur-md text-xs font-medium text-emerald-400 border border-white/10">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>Automated Faceless Pipeline Active</span>
          </div>
          <h3 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            {nextPostDateLabel ? `Next video posts on ${nextPostDateLabel}` : 'Nothing scheduled yet'}
          </h3>
          <p className="text-sm text-slate-300">
            {nextScheduledVideo
              ? `Ready to publish: "${nextScheduledVideo.title}"`
              : 'Create your first content profile, set a posting schedule, and queue videos to automate your channel.'}
          </p>
        </div>

        <div className="flex flex-col gap-3 w-full md:w-auto md:min-w-[180px] shrink-0 relative z-10">
          {!hasChannel ? (
            <button
              type="button"
              onClick={onOpenCreateChannel}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-bold text-slate-900 bg-white rounded-2xl hover:bg-slate-100 transition-all shadow-md active:scale-95 whitespace-nowrap"
            >
              <Plus className="w-4 h-4 text-indigo-600" />
              <span>Create Channel</span>
            </button>
          ) : !hasSchedule ? (
            <button
              type="button"
              onClick={onOpenCreateSchedule}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-bold text-slate-900 bg-white rounded-2xl hover:bg-slate-100 transition-all shadow-md active:scale-95 whitespace-nowrap"
            >
              <Plus className="w-4 h-4 text-indigo-600" />
              <span>Set Schedule</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenCreateVideo}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-bold text-slate-900 bg-white rounded-2xl hover:bg-slate-100 transition-all shadow-md active:scale-95 whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4 text-indigo-600" />
              <span>Create a Video</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onNavigate('videos')}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-bold text-white bg-white/10 hover:bg-white/20 rounded-2xl transition-all border border-white/15 active:scale-95 whitespace-nowrap"
          >
            <Film className="w-4 h-4" />
            <span>View Videos</span>
          </button>
        </div>
      </section>

      {/* Checklist */}
      {completedStepsCount < 4 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Getting Started Checklist
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Complete these steps to activate your automated faceless pipeline.
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 px-3 py-1 rounded-full">
              {completedStepsCount} of 4 done ({checklistProgressPct}%)
            </div>
          </div>

          <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-indigo-600 to-violet-600 transition-all duration-500"
              style={{ width: `${checklistProgressPct}%` }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            {[
              { done: hasChannel, title: 'Create Channel', desc: 'Add niche & image style guide', action: onOpenCreateChannel, icon: Tv },
              { done: hasSchedule, title: 'Set Schedule', desc: 'Configure daily upload times', action: onOpenCreateSchedule, icon: CalendarClock },
              { done: youtubeConnected, title: 'Connect YouTube', desc: 'Authorize via Google OAuth', action: () => onNavigate('schedules'), icon: Youtube },
              { done: hasVideo, title: 'Create a Video', desc: 'Plan your first automated video', action: onOpenCreateVideo, icon: Sparkles },
            ].map((step, idx) => {
              return (
                <div
                  key={idx}
                  onClick={step.action}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                    step.done
                      ? 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800'
                      : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 font-bold text-xs ${
                        step.done
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {step.done ? <Check className="w-4 h-4" /> : idx + 1}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {step.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {step.desc}
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 1x3 Compact Stat Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('videos')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-all shadow-xs flex items-center justify-between gap-4"
        >
          <div>
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Videos Made
            </div>
            <div className="mt-1 text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
              {totalVideosMade}
            </div>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <VideoIcon className="w-5 h-5" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('schedules')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-all shadow-xs flex items-center justify-between gap-4"
        >
          <div>
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Scheduled
            </div>
            <div className="mt-1 text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
              {scheduledVideosCount}
            </div>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <CalendarClock className="w-5 h-5" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('videos')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-all shadow-xs flex items-center justify-between gap-4"
        >
          <div>
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Published
            </div>
            <div className="mt-1 text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
              {publishedVideosCount}
            </div>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </button>
      </div>

      {/* System Status & Two-Way YouTube Sync */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Youtube className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              System Status
            </h3>
          </div>

          {onSyncYouTube && (
            <button
              type="button"
              disabled={syncingYouTube}
              onClick={onSyncYouTube}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingYouTube ? 'animate-spin' : ''}`} />
              <span>{syncingYouTube ? 'Syncing...' : 'Sync YouTube'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700">
            <div className="text-slate-500 dark:text-slate-400 font-medium">
              Last YouTube sync: <span className="font-mono text-slate-900 dark:text-white">{lastSyncLabel}</span>
            </div>
          </div>
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700 space-y-0.5">
            <div className="text-slate-500 dark:text-slate-400 font-medium">
              Sync mode: <span className="font-mono text-slate-900 dark:text-white">{syncModeLabel}</span>
            </div>
            {instantSyncOffLabel && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {instantSyncOffLabel}
              </div>
            )}
          </div>
        </div>

        {ytSyncStatus?.quotaPaused && ytSyncStatus.quotaWarning && (
          <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-center gap-2 text-xs text-amber-900 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>{ytSyncStatus.quotaWarning}</span>
          </div>
        )}
      </section>
    </div>
  );
}
