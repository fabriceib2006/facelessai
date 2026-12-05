import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Link2,
  Loader2,
  PauseCircle,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  SkipForward,
  Trash2,
  Unlink,
  X,
  Youtube,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  DEFAULT_CHANNEL_FORMAT,
  LONG_LENGTH_PRESETS,
  SHORT_LENGTH_PRESETS,
  SHORT_MAX_LENGTH_SECONDS,
  YOUTUBE_AUDIT_FORM_URL,
  YOUTUBE_AUDIT_RESTRICTED_WARNING,
  formatNextUploadLabel,
  getBrowserTimeZone,
  getNextUploadTimestamp,
  getSupportedIanaTimeZones,
  isValidHhmm,
  type Channel,
  type CreateScheduleInput,
  type Schedule,
  type ScheduleSlot,
  type SchedulerStatus,
  type YouTubeConnectionStatus,
} from '../../../shared/src/index.ts';
import { serverApi } from '../lib/api.ts';

interface SchedulesViewProps {
  schedules: Schedule[];
  channels: Channel[];
  loading: boolean;
  onCreate: (input: CreateScheduleInput) => Promise<void>;
  onUpdate: (id: string, input: Partial<CreateScheduleInput>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  modalOpen: boolean;
  onOpenModal: () => void;
  onCloseModal: () => void;
  onCreateContentProfile?: () => void;
}

const MAX_UPLOAD_TIMES = 6;
const SUGGESTED_DEFAULT_TIMES = ['09:00', '18:00', '12:00', '15:00', '21:00', '06:00'];

function normalizeHhmmInput(raw: string): string {
  const trimmed = raw.trim();
  const singleDigitHour = trimmed.match(/^(\d):([0-5]\d)$/);
  if (singleDigitHour) {
    return `0${singleDigitHour[1]}:${singleDigitHour[2]}`;
  }
  return trimmed;
}

function TimeZoneDropdown({
  value,
  onChange,
  timeZones,
}: {
  value: string;
  onChange: (tz: string) => void;
  timeZones: string[];
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => searchInputRef.current?.focus(), 0);
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const filteredZones = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return timeZones;
    const underscoreQuery = q.replace(/\s+/g, '_');
    return timeZones.filter((tz) => {
      const lower = tz.toLowerCase();
      return lower.includes(q) || lower.includes(underscoreQuery);
    });
  }, [timeZones, query]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="w-full px-3.5 py-2.5 text-sm font-mono text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center justify-between gap-2 hover:border-slate-300 focus:outline-none focus:border-slate-400 text-slate-900 dark:text-white"
      >
        <span className="truncate">{value || 'UTC'}</span>
        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
      </button>

      {open && (
        <div className="absolute z-40 mt-1 w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden">
          <div className="p-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search IANA timezone..."
                aria-label="Search IANA timezone"
                className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white"
              />
            </div>
          </div>
          <ul role="listbox" className="max-h-52 overflow-y-auto py-1 text-xs font-mono">
            {filteredZones.length === 0 ? (
              <li className="px-3 py-2 text-slate-400 font-sans">No matching timezones</li>
            ) : (
              filteredZones.map((tz) => {
                const selected = tz === value;
                return (
                  <li key={tz}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        onChange(tz);
                        setQuery('');
                        setOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                        selected ? 'bg-slate-100 dark:bg-slate-800 font-semibold text-slate-900 dark:text-white' : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span className="truncate">{tz}</span>
                      {selected && <Check className="w-3.5 h-3.5 text-slate-900 dark:text-white shrink-0" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

export function SchedulesView({
  schedules,
  channels,
  loading,
  onCreate,
  onUpdate,
  onDelete,
  modalOpen,
  onOpenModal,
  onCloseModal,
  onCreateContentProfile,
}: SchedulesViewProps) {
  const allTimeZones = useMemo(() => getSupportedIanaTimeZones(), []);
  const browserTimeZone = useMemo(() => getBrowserTimeZone(), []);

  const [editing, setEditing] = useState<Schedule | null>(null);
  const [channelId, setChannelId] = useState('');
  const [uploadTimes, setUploadTimes] = useState<string[]>(['09:00']);
  const [timezone, setTimezone] = useState<string>(() => browserTimeZone);
  const [videoLengthSeconds, setVideoLengthSeconds] = useState(60);
  const [active, setActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [ytStatus, setYtStatus] = useState<YouTubeConnectionStatus | null>(null);
  const [schedulerStatus, setSchedulerStatus] = useState<SchedulerStatus | null>(null);
  const [slots, setSlots] = useState<ScheduleSlot[]>([]);
  const [automationBusy, setAutomationBusy] = useState(false);
  const [automationError, setAutomationError] = useState<string | null>(null);
  const [slotBusyKey, setSlotBusyKey] = useState<string | null>(null);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 4000);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  const wasModalOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = modalOpen && !wasModalOpenRef.current;
    wasModalOpenRef.current = modalOpen;
    if (justOpened && !editing) {
      const defaultChannel = channels[0];
      const isShortDefault = (defaultChannel?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
      setChannelId(defaultChannel?.id ?? '');
      setUploadTimes(['09:00']);
      setTimezone(browserTimeZone);
      setVideoLengthSeconds(isShortDefault ? 30 : 60);
      setActive(true);
      setFormError(null);
    }
  }, [modalOpen, editing, channels, browserTimeZone]);

  const loadAutomationState = useCallback(async () => {
    try {
      const [yt, sched, upcoming] = await Promise.all([
        serverApi.getYouTubeStatus(),
        serverApi.getSchedulerStatus(),
        serverApi.getUpcomingSlots(),
      ]);
      setYtStatus(yt);
      setSchedulerStatus(sched);
      setSlots(upcoming);
    } catch (err) {
      setAutomationError(err instanceof Error ? err.message : 'Unable to load scheduler status.');
    }
  }, []);

  useEffect(() => {
    void loadAutomationState();
  }, [loadAutomationState, schedules.length]);

  const handleConnectYouTube = async () => {
    setAutomationBusy(true);
    setAutomationError(null);
    try {
      const { authUrl } = await serverApi.getYouTubeConnectUrl();
      window.open(authUrl, 'facelessai_youtube_oauth', 'width=560,height=680');
      setToastMessage('YouTube authorization opened.');
    } catch (err) {
      setAutomationError(err instanceof Error ? err.message : 'Unable to start YouTube OAuth.');
    } finally {
      setAutomationBusy(false);
    }
  };

  const handleDisconnectYouTube = async () => {
    setAutomationBusy(true);
    setAutomationError(null);
    try {
      await serverApi.disconnectYouTube();
      await loadAutomationState();
      setToastMessage('YouTube disconnected.');
    } catch (err) {
      setAutomationError(err instanceof Error ? err.message : 'Unable to disconnect YouTube.');
    } finally {
      setAutomationBusy(false);
    }
  };

  const handleToggleScheduler = async () => {
    if (!schedulerStatus) return;
    setAutomationBusy(true);
    setAutomationError(null);
    try {
      const next = schedulerStatus.running
        ? await serverApi.pauseScheduler()
        : await serverApi.resumeScheduler();
      setSchedulerStatus(next);
      setToastMessage(next.running ? 'Scheduler resumed.' : 'Scheduler paused.');
    } catch (err) {
      setAutomationError(err instanceof Error ? err.message : 'Unable to update scheduler.');
    } finally {
      setAutomationBusy(false);
    }
  };

  const handleManualTick = async () => {
    setAutomationBusy(true);
    setAutomationError(null);
    try {
      await serverApi.runSchedulerTick();
      await loadAutomationState();
      setToastMessage('Scheduler tick executed successfully.');
    } catch (err) {
      setAutomationError(err instanceof Error ? err.message : 'Scheduler tick failed.');
    } finally {
      setAutomationBusy(false);
    }
  };

  const channelMap = useMemo(() => {
    const map = new Map<string, Channel>();
    for (const c of channels) map.set(c.id, c);
    return map;
  }, [channels]);

  const timeZonesWithSelected = useMemo(() => {
    if (!timezone || allTimeZones.includes(timezone)) return allTimeZones;
    return [timezone, ...allTimeZones];
  }, [allTimeZones, timezone]);

  const selectedScheduleChannel = useMemo(() => {
    const resolvedId = channelId || channels[0]?.id || '';
    return channels.find((c) => c.id === resolvedId) ?? channels[0];
  }, [channels, channelId]);
  const isShortScheduleChannel =
    (selectedScheduleChannel?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
  const scheduleLengthPresets = isShortScheduleChannel
    ? SHORT_LENGTH_PRESETS
    : LONG_LENGTH_PRESETS;
  const maxScheduleLength = isShortScheduleChannel ? SHORT_MAX_LENGTH_SECONDS : 3600;

  const openCreate = () => {
    const defaultChannel = channels[0];
    const isShortDefault = (defaultChannel?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
    setEditing(null);
    setChannelId(defaultChannel?.id ?? '');
    setUploadTimes(['09:00']);
    setTimezone(browserTimeZone);
    setVideoLengthSeconds(isShortDefault ? 30 : 60);
    setActive(true);
    setFormError(null);
    onOpenModal();
  };

  const openEdit = (schedule: Schedule) => {
    setEditing(schedule);
    setChannelId(schedule.channelId);
    const existingTimes =
      schedule.uploadTimes.length > 0
        ? schedule.uploadTimes.slice(0, MAX_UPLOAD_TIMES)
        : ['09:00'];
    setUploadTimes(existingTimes);
    setTimezone(schedule.timezone || browserTimeZone);
    setVideoLengthSeconds(schedule.videoLengthSeconds);
    setActive(schedule.active);
    setFormError(null);
    onOpenModal();
  };

  const handleAddTimeRow = () => {
    if (uploadTimes.length >= MAX_UPLOAD_TIMES) return;
    const existingSet = new Set(uploadTimes.map(normalizeHhmmInput));
    const nextDefault =
      SUGGESTED_DEFAULT_TIMES.find((candidate) => !existingSet.has(candidate)) ?? '12:00';
    setUploadTimes((prev) => [...prev, nextDefault]);
    setFormError(null);
  };

  const handleUpdateTimeRow = (index: number, value: string) => {
    setUploadTimes((prev) => prev.map((t, idx) => (idx === index ? value : t)));
    setFormError(null);
  };

  const handleBlurTimeRow = (index: number) => {
    setUploadTimes((prev) =>
      prev.map((t, idx) => (idx === index ? normalizeHhmmInput(t) : t))
    );
  };

  const handleRemoveTimeRow = (index: number) => {
    if (uploadTimes.length <= 1) return;
    setUploadTimes((prev) => prev.filter((_, idx) => idx !== index));
    setFormError(null);
  };

  const timeAnalysis = useMemo(() => {
    const normalized = uploadTimes.map((t) => normalizeHhmmInput(t));
    const counts = new Map<string, number>();
    for (const t of normalized) {
      if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    const duplicates = Array.from(counts.entries())
      .filter(([, count]) => count > 1)
      .map(([t]) => t);

    const invalidRows = normalized.map((t) => !isValidHhmm(t));
    const duplicateRows = normalized.map((t) => Boolean(t && (counts.get(t) ?? 0) > 1));

    const uniqueValidTimes = Array.from(new Set(normalized.filter((t) => isValidHhmm(t))));
    const nowMs = Date.now();
    const upcomingPreviews = uniqueValidTimes
      .map((time) => ({
        time,
        nextMs: getNextUploadTimestamp(time, timezone, nowMs) ?? Number.MAX_SAFE_INTEGER,
        label: formatNextUploadLabel(time, timezone, nowMs),
      }))
      .filter((entry): entry is { time: string; nextMs: number; label: string } =>
        Boolean(entry.label)
      )
      .sort((a, b) => a.nextMs - b.nextMs);

    return {
      normalized,
      duplicates,
      invalidRows,
      duplicateRows,
      upcomingPreviews,
    };
  }, [uploadTimes, timezone]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const resolvedChannelId = (channelId || channels[0]?.id || '').trim();
    if (!resolvedChannelId) {
      setFormError('Select a channel profile for this schedule.');
      return;
    }

    const parsedTimes = timeAnalysis.normalized;
    if (parsedTimes.length < 1 || parsedTimes.length > MAX_UPLOAD_TIMES) {
      setFormError(`Configure between 1 and ${MAX_UPLOAD_TIMES} upload times.`);
      return;
    }

    if (parsedTimes.some((t) => !isValidHhmm(t))) {
      setFormError('Every upload time must use 24-hour HH:mm format (e.g. 09:00, 18:00).');
      return;
    }

    if (timeAnalysis.duplicates.length > 0) {
      setFormError(`Duplicate upload time (${timeAnalysis.duplicates.join(', ')}). Every slot must be unique.`);
      return;
    }

    if (
      !Number.isFinite(videoLengthSeconds) ||
      videoLengthSeconds < 5 ||
      videoLengthSeconds > maxScheduleLength
    ) {
      setFormError(
        `Target length must be between 5 and ${maxScheduleLength} seconds for this channel.`
      );
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const payload: CreateScheduleInput = {
        channelId: resolvedChannelId,
        videosPerDay: parsedTimes.length,
        uploadTimes: parsedTimes,
        timezone: timezone.trim() || browserTimeZone,
        videoLengthSeconds: Math.round(Number(videoLengthSeconds)),
        active,
      };
      if (editing) {
        await onUpdate(editing.id, payload);
        setToastMessage('Posting schedule updated.');
      } else {
        await onCreate(payload);
        setToastMessage('New posting schedule created.');
      }
      setEditing(null);
      onCloseModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed saving schedule.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 pb-20">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Posting Schedule
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Connect YouTube OAuth, configure automated daily upload times, and manage publish slots.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={automationBusy || !schedulerStatus}
            onClick={() => void handleToggleScheduler()}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border transition-colors ${
              schedulerStatus?.running
                ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-400 border-emerald-200'
                : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-400 border-amber-200'
            }`}
          >
            {schedulerStatus?.running ? (
              <>
                <PauseCircle className="w-4 h-4" />
                <span>Pause Scheduler</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                <span>Resume Scheduler</span>
              </>
            )}
          </button>
          <button
            type="button"
            disabled={automationBusy}
            onClick={() => void handleManualTick()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${automationBusy ? 'animate-spin' : ''}`} />
            <span>Run Tick</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-xl hover:bg-slate-800 dark:hover:bg-slate-200 shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>New Schedule</span>
          </button>
        </div>
      </div>

      {automationError && (
        <div className="p-3.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl flex items-center justify-between gap-2">
          <span>{automationError}</span>
          <button
            type="button"
            onClick={() => setAutomationError(null)}
            className="text-red-500 hover:text-red-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* YouTube Connection Status Card */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-6 shadow-xs">
        <div className="flex items-start gap-4">
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-100 dark:border-red-900 text-red-600 shrink-0">
            <Youtube className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">YouTube Connection</h3>
              {ytStatus?.connected ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-md">
                  Connected
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-md">
                  Not connected
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {ytStatus?.connected
                ? `Publishing to ${ytStatus.channelTitle || ytStatus.channelId || 'Connected YouTube Channel'}`
                : 'Authorize once via Google OAuth. Refresh tokens stay securely encrypted server-side.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {ytStatus?.connected ? (
            <button
              type="button"
              disabled={automationBusy}
              onClick={() => void handleDisconnectYouTube()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-red-700 dark:text-red-400 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              <Unlink className="w-4 h-4" />
              <span>Disconnect</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={automationBusy || ytStatus?.configured === false}
              onClick={() => void handleConnectYouTube()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-xl hover:bg-red-700 disabled:opacity-50 shadow-xs"
            >
              <Link2 className="w-4 h-4" />
              <span>Connect YouTube</span>
            </button>
          )}
        </div>
      </section>

      {/* Schedules Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">Active Posting Schedules</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Automated upload cadence rules per channel.</p>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2].map((n) => (
              <div key={n} className="h-12 bg-slate-100 dark:bg-slate-800 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : schedules.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <CalendarClock className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white">No schedules configured</h4>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              Add a schedule specifying daily upload times, timezone, and target length.
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-xl hover:bg-slate-800"
            >
              <Plus className="w-4 h-4" />
              <span>Create Schedule</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">Channel</th>
                  <th className="py-3 px-6">Cadence</th>
                  <th className="py-3 px-6">Upload Times</th>
                  <th className="py-3 px-6">Length</th>
                  <th className="py-3 px-6">Status</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {schedules.map((schedule) => {
                  const channel = channelMap.get(schedule.channelId);
                  return (
                    <tr key={schedule.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/45">
                      <td className="py-3.5 px-6 font-semibold text-slate-900 dark:text-white">
                        {channel?.name ?? schedule.channelId}
                      </td>
                      <td className="py-3.5 px-6 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                        {schedule.videosPerDay}/day · {schedule.timezone}
                      </td>
                      <td className="py-3.5 px-6 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400">
                        {schedule.uploadTimes.join(', ') || '—'}
                      </td>
                      <td className="py-3.5 px-6 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400">
                        {schedule.videoLengthSeconds}s
                      </td>
                      <td className="py-3.5 px-6 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void onUpdate(schedule.id, { active: !schedule.active })}
                          className="inline-flex items-center gap-1.5 text-xs font-medium hover:underline"
                        >
                          {schedule.active ? (
                            <>
                              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                              <span className="text-emerald-700 dark:text-emerald-400">Active</span>
                            </>
                          ) : (
                            <>
                              <PauseCircle className="w-4 h-4 text-slate-400" />
                              <span className="text-slate-500">Paused</span>
                            </>
                          )}
                        </button>
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(schedule)}
                            title="Edit schedule"
                            className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDelete(schedule.id)}
                            title="Delete schedule"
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
        )}
      </div>

      {toastMessage && (
        <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2.5 rounded-xl shadow-xl text-xs font-medium flex items-center gap-2">
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Modal / Full-screen Sheet */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="schedule-modal-title"
        >
          <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 sm:rounded-2xl shadow-2xl overflow-hidden min-h-screen sm:min-h-0 flex flex-col my-auto max-h-[92vh]">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h3 id="schedule-modal-title" className="text-base font-semibold text-slate-900 dark:text-white">
                {editing ? 'Edit Schedule' : 'New Schedule'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setEditing(null);
                  onCloseModal();
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-6 overflow-y-auto flex-1">
              {formError && (
                <div className="p-3.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl">
                  {formError}
                </div>
              )}

              {/* Section 1: Basics */}
              <div className="space-y-4">
                <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  1. Channel &amp; Timezone
                </h4>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Channel Profile
                  </label>
                  {channels.length === 0 ? (
                    <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-300">
                      <span>No channel profiles exist yet. Create one first.</span>
                      <button
                        type="button"
                        onClick={() => {
                          onCloseModal();
                          onCreateContentProfile?.();
                        }}
                        className="px-3 py-1.5 font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg"
                      >
                        Create channel
                      </button>
                    </div>
                  ) : (
                    <select
                      value={channelId || channels[0]?.id || ''}
                      onChange={(e) => setChannelId(e.target.value)}
                      required
                      aria-label="Channel Profile"
                      className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                    >
                      {channels.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.niche})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Timezone
                  </label>
                  <TimeZoneDropdown
                    value={timezone}
                    onChange={(tz) => setTimezone(tz)}
                    timeZones={timeZonesWithSelected}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Local timezone used to trigger automated uploads at the exact specified hours.
                  </p>
                </div>
              </div>

              {/* Section 2: Upload Times */}
              <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      2. Daily Upload Times (24h HH:mm)
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      {uploadTimes.length} video(s) per day
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={uploadTimes.length >= MAX_UPLOAD_TIMES}
                    onClick={handleAddTimeRow}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-xl hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add slot</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {uploadTimes.map((time, idx) => {
                    const isDup = timeAnalysis.duplicateRows[idx];
                    const isInvalid = timeAnalysis.invalidRows[idx];
                    return (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="text"
                          required
                          maxLength={5}
                          value={time}
                          onChange={(e) => handleUpdateTimeRow(idx, e.target.value)}
                          onBlur={() => handleBlurTimeRow(idx)}
                          placeholder="09:00"
                          aria-label={`Upload time slot ${idx + 1}`}
                          className={`flex-1 px-3.5 py-2.5 text-sm font-mono bg-white dark:bg-slate-900 border rounded-xl focus:outline-none text-slate-900 dark:text-white ${
                            isDup || isInvalid
                              ? 'border-red-400 dark:border-red-500 bg-red-50/40 dark:bg-red-950/30'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        />
                        <button
                          type="button"
                          disabled={uploadTimes.length <= 1}
                          onClick={() => handleRemoveTimeRow(idx)}
                          title="Remove time slot"
                          aria-label={`Remove time slot ${idx + 1}`}
                          className="p-3 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-xl border border-slate-200 dark:border-slate-800 disabled:opacity-40 transition-colors shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {timeAnalysis.upcomingPreviews.length > 0 && (
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl space-y-1">
                    <div className="text-[11px] font-medium text-slate-400 uppercase">
                      Next Scheduled Uploads
                    </div>
                    {timeAnalysis.upcomingPreviews.map((slot) => (
                      <div key={slot.time} className="flex items-center gap-1.5 text-xs font-mono text-slate-700 dark:text-slate-300">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        <span>{slot.label}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Section 3: Target Length & Active */}
              <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  3. Target Length
                </h4>

                <div className="flex flex-wrap items-center gap-1.5 mb-2">
                  {scheduleLengthPresets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setVideoLengthSeconds(preset)}
                      className={`px-3 py-1.5 text-xs font-mono rounded-lg border transition-colors ${
                        videoLengthSeconds === preset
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
                  max={maxScheduleLength}
                  required
                  value={videoLengthSeconds}
                  onChange={(e) => setVideoLengthSeconds(Number(e.target.value))}
                  aria-label="Target Length in seconds"
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                />

                <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 pt-2">
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={(e) => setActive(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Schedule active</span>
                </label>
              </div>

              {/* Sticky Footer */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3 shrink-0 bg-white dark:bg-slate-900 sticky bottom-0 pb-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(null);
                    onCloseModal();
                  }}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-xl hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50 shadow-xs"
                >
                  {submitting ? 'Saving...' : editing ? 'Save Changes' : 'Create Schedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
