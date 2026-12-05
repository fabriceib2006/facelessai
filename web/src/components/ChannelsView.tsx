import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Tv,
  Volume2,
  X,
  Youtube,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  DEFAULT_CHANNEL_CATEGORY_ID,
  DEFAULT_CHANNEL_DESTINATIONS,
  DEFAULT_CHANNEL_FORMAT,
  DEFAULT_CHANNEL_VISIBILITY,
  YOUTUBE_CATEGORY_OPTIONS,
  type AspectRatio,
  type Channel,
  type CreateChannelInput,
  type VideoFormat,
  type VideoVisibility,
  type VoiceOption,
  type YouTubeConnectionStatus,
} from '../../../shared/src/index.ts';
import { serverApi } from '../lib/api.ts';

interface ChannelsViewProps {
  channels: Channel[];
  loading: boolean;
  onCreate: (input: CreateChannelInput) => Promise<void>;
  onUpdate: (id: string, input: Partial<CreateChannelInput>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  modalOpen: boolean;
  onOpenModal: () => void;
  onCloseModal: () => void;
  onNavigateToKeys?: () => void;
}

const EMPTY_FORM: CreateChannelInput = {
  name: '',
  niche: '',
  language: 'en',
  styleGuide: '',
  voiceId: 'aura-orion-en',
  format: DEFAULT_CHANNEL_FORMAT,
  visibility: DEFAULT_CHANNEL_VISIBILITY,
  destinations: [...DEFAULT_CHANNEL_DESTINATIONS],
  aspectRatio: '9:16',
  consistencyNotes: '',
  categoryId: DEFAULT_CHANNEL_CATEGORY_ID,
  aiDisclosure: true,
  autoApplyStrategy: false,
  titleTesting: false,
};

function isVoiceSupportedForLanguage(
  voices: VoiceOption[],
  voiceId: string,
  language: string
): boolean {
  const normLang = language.trim().toLowerCase().split(/[-_]/)[0] || 'en';
  const match = voices.find((v) => v.id === voiceId);
  if (match) {
    return match.languages.includes(normLang);
  }
  const suffix = voiceId.trim().toLowerCase().match(/-([a-z]{2})$/)?.[1];
  if (suffix) return suffix === normLang;
  return normLang === 'en';
}

export function ChannelsView({
  channels,
  loading,
  onCreate,
  onUpdate,
  onDelete,
  modalOpen,
  onOpenModal,
  onCloseModal,
  onNavigateToKeys,
}: ChannelsViewProps) {
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Channel | null>(null);
  const [form, setForm] = useState<CreateChannelInput>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [defaultVoiceId, setDefaultVoiceId] = useState('aura-orion-en');
  const [previewingVoice, setPreviewingVoice] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [suggestingStyle, setSuggestingStyle] = useState(false);
  const [suggestStyleError, setSuggestStyleError] = useState<string | null>(null);
  const [ytStatus, setYtStatus] = useState<YouTubeConnectionStatus | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 4000);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  useEffect(() => {
    let active = true;
    serverApi
      .getTtsVoices()
      .then((res) => {
        if (!active) return;
        setVoices(res.voices);
        setDefaultVoiceId(res.defaultVoiceId);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (audioRef.current) audioRef.current.pause();
    };
  }, []);

  useEffect(() => {
    let active = true;
    serverApi
      .getYouTubeStatus()
      .then((status) => {
        if (active) setYtStatus(status);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [modalOpen]);

  const wasModalOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = modalOpen && !wasModalOpenRef.current;
    wasModalOpenRef.current = modalOpen;
    if (justOpened && !editing) {
      setForm({ ...EMPTY_FORM, voiceId: defaultVoiceId });
      setFormError(null);
      setPreviewError(null);
      setSuggestStyleError(null);
      setAdvancedOpen(false);
    }
  }, [modalOpen, editing, defaultVoiceId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.niche.toLowerCase().includes(q) ||
        c.language.toLowerCase().includes(q)
    );
  }, [channels, search]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, voiceId: defaultVoiceId });
    setFormError(null);
    setPreviewError(null);
    setSuggestStyleError(null);
    setAdvancedOpen(false);
    onOpenModal();
  };

  const openEdit = (channel: Channel) => {
    const format = channel.format ?? DEFAULT_CHANNEL_FORMAT;
    setEditing(channel);
    setForm({
      name: channel.name,
      niche: channel.niche,
      language: channel.language,
      styleGuide: channel.styleGuide,
      voiceId: channel.voiceId || defaultVoiceId,
      format,
      visibility: channel.visibility ?? DEFAULT_CHANNEL_VISIBILITY,
      destinations:
        channel.destinations && channel.destinations.length > 0
          ? channel.destinations
          : [...DEFAULT_CHANNEL_DESTINATIONS],
      aspectRatio: format === 'short' ? '9:16' : (channel.aspectRatio ?? '16:9'),
      consistencyNotes: channel.consistencyNotes ?? '',
      categoryId: channel.categoryId ?? DEFAULT_CHANNEL_CATEGORY_ID,
      aiDisclosure: channel.aiDisclosure ?? true,
      autoApplyStrategy: channel.autoApplyStrategy ?? false,
      titleTesting: channel.titleTesting ?? false,
    });
    setFormError(null);
    setPreviewError(null);
    setSuggestStyleError(null);
    setAdvancedOpen(false);
    onOpenModal();
  };

  const handleSuggestStyle = async () => {
    const niche = form.niche.trim();
    if (!niche) {
      setSuggestStyleError('Enter a niche first so the planner can suggest a tailored style.');
      return;
    }

    setSuggestingStyle(true);
    setSuggestStyleError(null);
    try {
      const suggestion = await serverApi.suggestStyle(niche, form.language.trim() || 'en');
      setForm((prev) => ({
        ...prev,
        styleGuide: suggestion.styleGuide,
        consistencyNotes: suggestion.consistencyNotes,
        voiceId: suggestion.voiceId || prev.voiceId,
      }));
      setToastMessage('Style suggestions filled by AI.');
    } catch (err) {
      setSuggestStyleError(
        err instanceof Error ? err.message : 'Failed to generate style suggestion.'
      );
    } finally {
      setSuggestingStyle(false);
    }
  };

  const handlePreviewVoice = async (voiceIdToTest: string) => {
    setPreviewingVoice(true);
    setPreviewError(null);
    try {
      const objectUrl = await serverApi.previewVoice(voiceIdToTest || defaultVoiceId);
      if (audioRef.current) audioRef.current.pause();
      const audio = new Audio(objectUrl);
      audioRef.current = audio;
      audio.onended = () => URL.revokeObjectURL(objectUrl);
      await audio.play();
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Voice preview failed.');
    } finally {
      setPreviewingVoice(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.niche.trim() || !form.language.trim()) {
      setFormError('Profile name, niche, and language are required.');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const format: VideoFormat = form.format ?? DEFAULT_CHANNEL_FORMAT;
      const destinations =
        form.destinations && form.destinations.length > 0
          ? form.destinations
          : [...DEFAULT_CHANNEL_DESTINATIONS];
      const payload: CreateChannelInput = {
        name: form.name.trim(),
        niche: form.niche.trim(),
        language: form.language.trim(),
        styleGuide: form.styleGuide.trim(),
        voiceId: form.voiceId.trim() || defaultVoiceId,
        format,
        visibility: form.visibility ?? DEFAULT_CHANNEL_VISIBILITY,
        destinations,
        aspectRatio: format === 'short' ? '9:16' : (form.aspectRatio ?? '16:9'),
        consistencyNotes: form.consistencyNotes?.trim() || '',
        categoryId: form.categoryId?.trim() || DEFAULT_CHANNEL_CATEGORY_ID,
        aiDisclosure: form.aiDisclosure ?? true,
        autoApplyStrategy: form.autoApplyStrategy ?? false,
        titleTesting: form.titleTesting ?? false,
      };
      if (editing) {
        await onUpdate(editing.id, payload);
        setToastMessage('Content profile updated.');
      } else {
        await onCreate(payload);
        setToastMessage('New content profile created.');
      }
      setEditing(null);
      setForm(EMPTY_FORM);
      onCloseModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed saving content profile.');
    } finally {
      setSubmitting(false);
    }
  };

  const currentFormat: VideoFormat = form.format ?? DEFAULT_CHANNEL_FORMAT;
  const currentVisibility: VideoVisibility = form.visibility ?? DEFAULT_CHANNEL_VISIBILITY;
  const currentDestinations =
    form.destinations && form.destinations.length > 0
      ? form.destinations
      : [...DEFAULT_CHANNEL_DESTINATIONS];
  const currentVoiceId = form.voiceId || defaultVoiceId;
  const currentCategoryId = form.categoryId || DEFAULT_CHANNEL_CATEGORY_ID;
  const languageCompatible = isVoiceSupportedForLanguage(
    voices,
    currentVoiceId,
    form.language || 'en'
  );
  const selectedVoiceMeta = voices.find((v) => v.id === currentVoiceId);
  const connectedYouTubeTitle =
    ytStatus?.channelTitle || ytStatus?.channelId || 'Connected YouTube Channel';

  return (
    <div className="space-y-6 pb-20">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            My Channels
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Manage channel content profiles, visual style guides, Deepgram Aura voices, and YouTube automation settings.
          </p>
          {ytStatus?.connected && (
            <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
              <Youtube className="w-3.5 h-3.5 text-red-600" />
              <span>
                Uploads to: <strong className="text-slate-900 dark:text-white">{connectedYouTubeTitle}</strong>
              </span>
            </p>
          )}
        </div>

        <div className="flex items-center gap-3">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter channels..."
              aria-label="Filter channels"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
            />
          </div>

          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-xl hover:bg-slate-800 transition-colors shadow-xs shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New Channel</span>
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-12 bg-slate-100 dark:bg-slate-800 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-20 px-6 text-center">
            <Tv className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {channels.length === 0 ? 'No channels configured' : 'No matching channels'}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              {channels.length === 0
                ? 'Create your first content profile with niche, language, voice, and image style guide.'
                : 'Try adjusting your search query.'}
            </p>
            {channels.length === 0 && (
              <button
                type="button"
                onClick={openCreate}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-xl hover:bg-slate-800 transition-colors shadow-xs"
              >
                <Plus className="w-4 h-4" />
                <span>Create First Channel</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">Channel Profile</th>
                  <th className="py-3 px-6">Niche &amp; Language</th>
                  <th className="py-3 px-6">Format &amp; Style</th>
                  <th className="py-3 px-6">Voice ID</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filtered.map((channel) => {
                  const voiceOk = isVoiceSupportedForLanguage(
                    voices,
                    channel.voiceId || defaultVoiceId,
                    channel.language
                  );
                  return (
                    <tr key={channel.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                      <td className="py-3.5 px-6 font-semibold text-slate-900 dark:text-white">
                        {channel.name}
                      </td>
                      <td className="py-3.5 px-6 text-slate-600 dark:text-slate-300">
                        <span>{channel.niche}</span>
                        <span className="mx-1.5 text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                        <span className="font-mono text-xs uppercase text-slate-500 dark:text-slate-400">
                          {channel.language}
                        </span>
                      </td>
                      <td className="py-3.5 px-6 text-xs text-slate-500 dark:text-slate-400 max-w-xs truncate">
                        <span className="font-mono text-slate-700 dark:text-slate-300 mr-1.5">
                          {(channel.format ?? DEFAULT_CHANNEL_FORMAT) === 'short'
                            ? 'Short 9:16'
                            : `Long ${channel.aspectRatio ?? '16:9'}`}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400 mr-1.5">
                          · {channel.visibility ?? DEFAULT_CHANNEL_VISIBILITY}
                        </span>
                      </td>
                      <td className="py-3.5 px-6 font-mono text-xs text-slate-600 dark:text-slate-300">
                        <div className="flex items-center gap-1.5">
                          <span>{channel.voiceId || defaultVoiceId}</span>
                          {!voiceOk && (
                            <span title="Voice language mismatch warning" className="text-amber-600 dark:text-amber-400">
                              <AlertTriangle className="w-3.5 h-3.5" />
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(channel)}
                            title="Edit channel"
                            className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDelete(channel.id)}
                            title="Delete channel"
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
          aria-labelledby="channel-modal-title"
        >
          <div className="w-full sm:max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 sm:rounded-2xl shadow-2xl overflow-hidden min-h-screen sm:min-h-0 flex flex-col my-auto max-h-[92vh]">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h3 id="channel-modal-title" className="text-base font-semibold text-slate-900 dark:text-white">
                {editing ? 'Edit Channel Profile' : 'New Channel Profile'}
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
              {ytStatus?.connected && (
                <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                  <Youtube className="w-4 h-4 text-red-600 shrink-0" />
                  <span>
                    Uploads to:{' '}
                    <strong className="font-semibold text-slate-900 dark:text-white">
                      {connectedYouTubeTitle}
                    </strong>
                  </span>
                </div>
              )}

              {formError && (
                <div className="p-3.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl">
                  {formError}
                </div>
              )}

              {/* Section 1: Basics */}
              <div className="space-y-4">
                <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  1. Basics
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Channel Name
                    </label>
                    <input
                      type="text"
                      required
                      value={form.name}
                      onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                      placeholder="e.g. Stoic Daily"
                      aria-label="Channel Name"
                      className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Label used to identify this channel in schedules and video queue.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Language Code
                    </label>
                    <input
                      type="text"
                      required
                      value={form.language}
                      onChange={(e) => setForm((f) => ({ ...f, language: e.target.value }))}
                      placeholder="en"
                      aria-label="Language Code"
                      className="w-full px-3.5 py-2.5 text-sm font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Two-letter ISO code (e.g. en, es) for script and voice synthesis.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Niche
                  </label>
                  <input
                    type="text"
                    required
                    value={form.niche}
                    onChange={(e) => setForm((f) => ({ ...f, niche: e.target.value }))}
                    placeholder="e.g. Philosophy & History"
                    aria-label="Niche"
                    className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Topic focus guiding AI topic brainstorming, script tone, and visual style.
                  </p>
                </div>
              </div>

              {/* Section 2: Look and Voice */}
              <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                    2. Look and Voice
                  </h4>
                  <button
                    type="button"
                    disabled={suggestingStyle || !form.niche.trim()}
                    onClick={() => void handleSuggestStyle()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-xl hover:bg-indigo-100 transition-colors disabled:opacity-50"
                  >
                    {suggestingStyle ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    <span>Suggest Style with AI</span>
                  </button>
                </div>

                {suggestStyleError && (
                  <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-words">{suggestStyleError}</span>
                    {onNavigateToKeys && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(null);
                          onCloseModal();
                          onNavigateToKeys();
                        }}
                        className="px-2.5 py-1 text-xs font-semibold text-red-800 dark:text-red-200 bg-red-100 dark:bg-red-900/60 hover:bg-red-200 dark:hover:bg-red-900 rounded-lg shrink-0"
                      >
                        Test keys
                      </button>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Format
                    </label>
                    <select
                      value={currentFormat}
                      onChange={(e) => {
                        const nextFormat = e.target.value as VideoFormat;
                        setForm((f) => ({
                          ...f,
                          format: nextFormat,
                          aspectRatio: nextFormat === 'short' ? '9:16' : '16:9',
                        }));
                      }}
                      aria-label="Format"
                      className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                    >
                      <option value="short">YouTube Short (9:16 vertical, up to 180s)</option>
                      <option value="long">Long video (widescreen 16:9 or 9:16)</option>
                    </select>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Shorts lock 9:16 vertical, safe-zone captions, and fast pacing.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Narrator Voice (Deepgram Aura)
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        value={currentVoiceId}
                        onChange={(e) => setForm((f) => ({ ...f, voiceId: e.target.value }))}
                        aria-label="Narrator Voice"
                        className="flex-1 px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                      >
                        {voices.length === 0 ? (
                          <option value={currentVoiceId}>{currentVoiceId}</option>
                        ) : (
                          voices.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name} [{v.languages.join(',').toUpperCase()}]
                            </option>
                          ))
                        )}
                      </select>
                      <button
                        type="button"
                        disabled={previewingVoice}
                        onClick={() => void handlePreviewVoice(currentVoiceId)}
                        aria-label="Preview voice"
                        className="px-3 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors shrink-0"
                      >
                        <Volume2 className="w-4 h-4" />
                      </button>
                    </div>
                    {previewError && <div className="mt-1 text-xs text-red-600 dark:text-red-400">{previewError}</div>}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Image Style Guide Prefix
                  </label>
                  <textarea
                    rows={2}
                    value={form.styleGuide}
                    onChange={(e) => setForm((f) => ({ ...f, styleGuide: e.target.value }))}
                    placeholder="Cinematic chiaroscuro lighting, oil painting texture, ultra-detailed..."
                    aria-label="Image Style Guide Prefix"
                    className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Prepended to every AI scene prompt for uniform lighting and texture.
                  </p>
                </div>
              </div>

              {/* Section 3: Publishing */}
              <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  3. Publishing
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Visibility
                    </label>
                    <select
                      value={currentVisibility}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          visibility: e.target.value as VideoVisibility,
                        }))
                      }
                      aria-label="Visibility"
                      className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                    >
                      <option value="public">Public (recommended)</option>
                      <option value="unlisted">Unlisted</option>
                      <option value="private">Private</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      YouTube Category
                    </label>
                    <select
                      value={currentCategoryId}
                      onChange={(e) => setForm((f) => ({ ...f, categoryId: e.target.value }))}
                      aria-label="YouTube Category"
                      className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white"
                    >
                      {YOUTUBE_CATEGORY_OPTIONS.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.label} ({cat.id})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Section 4: Advanced (Collapsible) */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((prev) => !prev)}
                  className="w-full flex items-center justify-between py-2 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider hover:text-slate-900 dark:hover:text-white"
                >
                  <span>4. Advanced Settings</span>
                  {advancedOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>

                {advancedOpen && (
                  <div className="space-y-3 pt-3">
                    <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={form.aiDisclosure ?? true}
                        onChange={(e) => setForm((f) => ({ ...f, aiDisclosure: e.target.checked }))}
                        className="rounded border-slate-300"
                      />
                      <span>YouTube Synthetic Media Disclosure (containsSyntheticMedia=true)</span>
                    </label>

                    <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={form.autoApplyStrategy ?? false}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, autoApplyStrategy: e.target.checked }))
                        }
                        className="rounded border-slate-300"
                      />
                      <span>Auto-apply weekly AI strategy posting hours to schedules</span>
                    </label>

                    <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={form.titleTesting ?? false}
                        onChange={(e) => setForm((f) => ({ ...f, titleTesting: e.target.checked }))}
                        className="rounded border-slate-300"
                      />
                      <span>Enable automatic 48h low-CTR alternative title test</span>
                    </label>
                  </div>
                )}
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
                  {submitting ? 'Saving...' : editing ? 'Save Changes' : 'Create Channel'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
