import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  FlaskConical,
  HardDrive,
  Loader2,
  Monitor,
  Moon,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import type {
  KeyPoolStatusResponse,
  KeyProvider,
  KeyTestAllResponse,
  KeyTestStatus,
  YouTubeConnectionStatus,
} from '../../../shared/src/index.ts';

export type ThemePreference = 'system' | 'light' | 'dark';

interface SettingsViewProps {
  themePreference: ThemePreference;
  resolvedTheme: 'light' | 'dark';
  onChangeThemePreference: (pref: ThemePreference) => void;
  keyPool: KeyPoolStatusResponse | null;
  keyPoolError: string | null;
  onResetSlot: (provider: KeyProvider, keyIndex: number) => Promise<void>;
  onTestAllKeys: () => Promise<KeyTestAllResponse>;
  onResetAllCooldowns: () => Promise<void>;
  ytStatus: YouTubeConnectionStatus | null;
  onRefreshServer: () => void;
  serverRefreshing: boolean;
  userEmail: string | null;
  ownerStatus: string;
  connectionOk: boolean | null;
}

const THEME_OPTIONS: Array<{
  id: ThemePreference;
  label: string;
  icon: typeof Monitor;
}> = [
  { id: 'system', label: 'System', icon: Monitor },
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
];

function TestStatusPill({ status }: { status: KeyTestStatus }) {
  if (status === 'ok') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
        <CheckCircle2 className="w-3 h-3" />
        <span>OK</span>
      </span>
    );
  }
  if (status === 'invalid') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
        <XCircle className="w-3 h-3" />
        <span>Invalid</span>
      </span>
    );
  }
  if (status === 'rate_limited') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
        <Clock className="w-3 h-3" />
        <span>Rate Limited</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
      <AlertTriangle className="w-3 h-3" />
      <span>Error</span>
    </span>
  );
}

export function SettingsView({
  themePreference,
  resolvedTheme,
  onChangeThemePreference,
  keyPool,
  keyPoolError,
  onResetSlot,
  onTestAllKeys,
  onResetAllCooldowns,
  ytStatus,
  onRefreshServer,
  serverRefreshing,
  userEmail,
  ownerStatus,
  connectionOk,
}: SettingsViewProps) {
  const [testingKeys, setTestingKeys] = useState(false);
  const [testReport, setTestReport] = useState<KeyTestAllResponse | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resettingAll, setResettingAll] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  const handleRunTestAll = async () => {
    setTestingKeys(true);
    setTestError(null);
    setResetNotice(null);
    try {
      const report = await onTestAllKeys();
      setTestReport(report);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Failed testing configured API keys.');
    } finally {
      setTestingKeys(false);
    }
  };

  const handleConfirmResetAll = async () => {
    setResettingAll(true);
    setTestError(null);
    try {
      await onResetAllCooldowns();
      setConfirmResetOpen(false);
      setResetNotice('Cleared all cooldown and error states across all providers.');
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Failed clearing cooldown states.');
    } finally {
      setResettingAll(false);
    }
  };

  return (
    <div className="space-y-8 max-w-4xl mx-auto pb-16 min-w-0">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Settings &amp; Advanced
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Manage appearance, server connection limits, API key slots, and advanced system diagnostics.
        </p>
      </div>

      {/* Appearance Section */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Appearance</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              {themePreference === 'system'
                ? `Matches your device setting automatically (currently ${resolvedTheme === 'dark' ? 'Dark' : 'Light'}).`
                : `Forced ${themePreference === 'dark' ? 'Dark' : 'Light'} theme saved to your account.`}
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Theme preference"
            className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 self-start sm:self-auto"
          >
            {THEME_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const selected = themePreference === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onChangeThemePreference(opt.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-all min-h-[40px] ${
                    selected
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs border border-slate-200 dark:border-slate-700'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Account & Security Section */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">Account &amp; Owner Status</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Authenticated session and secure database ownership claims.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs font-mono">
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 min-w-0">
            <div className="text-slate-400 font-sans text-[11px] mb-1">Signed-in User</div>
            <div className="text-slate-900 dark:text-white truncate">{userEmail ?? 'None'}</div>
          </div>
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 min-w-0">
            <div className="text-slate-400 font-sans text-[11px] mb-1">Owner Claim</div>
            <div className="text-emerald-700 dark:text-emerald-400 font-medium font-sans">{ownerStatus}</div>
          </div>
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 min-w-0">
            <div className="text-slate-400 font-sans text-[11px] mb-1">Firestore Database</div>
            <div className={connectionOk ? 'text-emerald-700 dark:text-emerald-400 font-sans' : 'text-red-600 font-sans'}>
              {connectionOk ? 'Connected (default)' : 'Connecting...'}
            </div>
          </div>
        </div>
      </section>

      {/* Connections & Limits (API Key Pool) Section */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Connections &amp; Limits (API Key Pool)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Server-managed API key rotation slots synced with Firestore keyState. Raw keys remain secure in server environment variables.
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-1.5 rounded-lg shrink-0 self-start">
            <ShieldCheck className="w-4 h-4" />
            <span>Keys never exposed to browser</span>
          </div>
        </div>

        {/* Key Diagnostics & Bulk Actions */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={testingKeys}
            onClick={() => void handleRunTestAll()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-colors disabled:opacity-50 min-h-[40px]"
          >
            {testingKeys ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FlaskConical className="w-3.5 h-3.5" />
            )}
            <span>{testingKeys ? 'Testing Keys...' : 'Test all keys'}</span>
          </button>

          {!confirmResetOpen ? (
            <button
              type="button"
              disabled={resettingAll}
              onClick={() => setConfirmResetOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-xl transition-colors disabled:opacity-50 min-h-[40px]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset cooldowns</span>
            </button>
          ) : (
            <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs">
              <span className="text-amber-900 dark:text-amber-200 font-medium">
                Clear all key cooldown &amp; error states?
              </span>
              <button
                type="button"
                disabled={resettingAll}
                onClick={() => void handleConfirmResetAll()}
                className="px-2.5 py-1 font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg disabled:opacity-50"
              >
                {resettingAll ? 'Resetting...' : 'Confirm Reset'}
              </button>
              <button
                type="button"
                disabled={resettingAll}
                onClick={() => setConfirmResetOpen(false)}
                className="px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-amber-100 dark:hover:bg-amber-900/60 rounded-lg"
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        {resetNotice && (
          <div className="p-3.5 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl">
            {resetNotice}
          </div>
        )}

        {(keyPoolError || testError) && (
          <div className="p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl flex items-start gap-3 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <div>{testError || keyPoolError}</div>
          </div>
        )}

        {/* Live Key Test Report */}
        {testReport && (
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-slate-50/70 dark:bg-slate-800/30">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                Live API Key Test Results ({testReport.results.length} key{testReport.results.length === 1 ? '' : 's'})
              </span>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Tested at {new Date(testReport.testedAt).toLocaleTimeString()}
              </span>
            </div>
            {testReport.results.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                No keys are configured in server environment variables.
              </div>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                {testReport.results.map((item) => (
                  <div
                    key={`${item.provider}_${item.index}`}
                    className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <TestStatusPill status={item.status} />
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {item.providerLabel}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        key #{item.index + 1}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300">
                      <span className="text-xs">{item.reason}</span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {item.httpCode !== null ? `HTTP ${item.httpCode}` : 'No HTTP'} · {item.latencyMs}ms
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="space-y-4">
          {(keyPool?.providers ?? []).map((provider) => (
            <div
              key={provider.provider}
              className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-slate-50/50 dark:bg-slate-800/30"
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {provider.label}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {provider.envVar}
                  </div>
                  {provider.activeModel && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      <span>Active model:</span>
                      <span className="font-semibold text-slate-900 dark:text-white [overflow-wrap:anywhere]">
                        {provider.activeModel}
                      </span>
                      {provider.modelAutoSelected && (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[10px] font-sans font-medium">
                          auto-selected
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
                  <span className="text-slate-600 dark:text-slate-300">
                    Configured: <strong className="text-slate-900 dark:text-white">{provider.configuredCount}</strong>
                  </span>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                  <span className="text-emerald-700 dark:text-emerald-400">
                    Available: <strong>{provider.availableCount}</strong>
                  </span>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                  <span className="text-amber-700 dark:text-amber-400">
                    Cooldown: <strong>{provider.cooldownCount}</strong>
                  </span>
                </div>
              </div>

              {provider.slots.length === 0 ? (
                <div className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
                  No keys configured in <code className="font-mono">{provider.envVar}</code>. Add comma-separated keys in server environment variables.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-800/50 font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-5">Slot ID</th>
                        <th className="py-2.5 px-5">Status</th>
                        <th className="py-2.5 px-5">Fail Count</th>
                        <th className="py-2.5 px-5">Cooldown Until</th>
                        <th className="py-2.5 px-5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {provider.slots.map((slot) => {
                        const isInvalid = slot.status !== 'available' && slot.keyStatus === 'invalid';
                        const isExhausted = slot.status !== 'available' && !isInvalid;

                        return (
                          <tr key={slot.id} className="hover:bg-slate-100/40 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 px-5 font-mono text-slate-800 dark:text-slate-200">
                              {slot.id}
                            </td>
                            <td className="py-2.5 px-5">
                              {slot.status === 'available' ? (
                                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Available</span>
                                </span>
                              ) : isInvalid ? (
                                <span className="inline-flex items-center gap-1.5 font-medium text-red-700 dark:text-red-400">
                                  <XCircle className="w-3.5 h-3.5" />
                                  <span>
                                    Invalid{slot.lastErrorCode ? ` (${slot.lastErrorCode})` : ''}
                                  </span>
                                </span>
                              ) : isExhausted ? (
                                <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                                  <Clock className="w-3.5 h-3.5" />
                                  <span>{slot.lastReason || 'Exhausted'}</span>
                                </span>
                              ) : null}
                            </td>
                            <td className="py-2.5 px-5 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {slot.failCount}
                            </td>
                            <td className="py-2.5 px-5 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {slot.exhaustedUntil ? new Date(slot.exhaustedUntil).toLocaleTimeString() : '—'}
                            </td>
                            <td className="py-2.5 px-5 text-right">
                              <button
                                type="button"
                                onClick={() => void onResetSlot(slot.provider, slot.keyIndex)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Reset Slot</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Advanced Diagnostics & Server Action Section */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Advanced Diagnostics &amp; Sync
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Force sync server connection state, inspect AI routing, and monitor quota usage.
            </p>
          </div>
          <button
            type="button"
            disabled={serverRefreshing}
            onClick={onRefreshServer}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-xl hover:bg-slate-800 transition-colors"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${serverRefreshing ? 'animate-spin' : ''}`} />
            <span>Sync Server State</span>
          </button>
        </div>

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-6 text-xs text-slate-500 dark:text-slate-400 font-mono">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-slate-400" />
            <span>Planner Engine: <strong>Runs NVIDIA NIM (Llama 3.1) with Gemini fallback</strong></span>
          </div>
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-slate-400" />
            <span>YouTube Quota Used: <strong>{ytStatus?.quotaUsedToday ?? 0} / {ytStatus?.quotaLimitDaily ?? 9000}</strong></span>
          </div>
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-slate-400" />
            <span>Project: <strong>proven-impact-377209</strong></span>
          </div>
        </div>
      </section>
    </div>
  );
}
