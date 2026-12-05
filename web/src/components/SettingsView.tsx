import { ShieldCheck, Sun, Moon, RotateCcw, CheckCircle2, Clock, AlertTriangle, Cpu, HardDrive } from 'lucide-react';
import type { KeyPoolStatusResponse, KeyProvider, YouTubeConnectionStatus } from '../../../shared/src/index.ts';

interface SettingsViewProps {
  darkMode: boolean;
  onToggleDarkMode: (dark: boolean) => void;
  keyPool: KeyPoolStatusResponse | null;
  keyPoolError: string | null;
  onResetSlot: (provider: KeyProvider, keyIndex: number) => Promise<void>;
  ytStatus: YouTubeConnectionStatus | null;
  onRefreshServer: () => void;
  serverRefreshing: boolean;
  userEmail: string | null;
  ownerStatus: string;
  connectionOk: boolean | null;
}

export function SettingsView({
  darkMode,
  onToggleDarkMode,
  keyPool,
  keyPoolError,
  onResetSlot,
  ytStatus,
  onRefreshServer,
  serverRefreshing,
  userEmail,
  ownerStatus,
  connectionOk,
}: SettingsViewProps) {
  return (
    <div className="space-y-8 max-w-4xl mx-auto pb-16">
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
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">Appearance</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Choose your preferred color theme for the dashboard.
          </p>
        </div>

        <div className="flex items-center justify-between pt-2">
          <div className="flex items-center gap-3">
            {darkMode ? <Moon className="w-5 h-5 text-indigo-400" /> : <Sun className="w-5 h-5 text-amber-500" />}
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-white">Dark Mode</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {darkMode ? 'Dark theme enabled' : 'Light theme enabled'}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onToggleDarkMode(!darkMode)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
              darkMode ? 'bg-indigo-600' : 'bg-slate-300'
            }`}
            role="switch"
            aria-checked={darkMode}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
                darkMode ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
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
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="text-slate-400 font-sans text-[11px] mb-1">Signed-in User</div>
            <div className="text-slate-900 dark:text-white truncate">{userEmail ?? 'None'}</div>
          </div>
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="text-slate-400 font-sans text-[11px] mb-1">Owner Claim</div>
            <div className="text-emerald-700 dark:text-emerald-400 font-medium font-sans">{ownerStatus}</div>
          </div>
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="text-slate-400 font-sans text-[11px] mb-1">Firestore Database</div>
            <div className={connectionOk ? 'text-emerald-700 dark:text-emerald-400 font-sans' : 'text-red-600 font-sans'}>
              {connectionOk ? 'Connected (default)' : 'Connecting...'}
            </div>
          </div>
        </div>
      </section>

      {/* Connections & Limits (API Key Pool) Section */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Connections &amp; Limits (API Key Pool)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Server-managed API key rotation slots synced with Firestore keyState. Raw keys remain secure in server environment variables.
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-1.5 rounded-lg shrink-0">
            <ShieldCheck className="w-4 h-4" />
            <span>Keys never exposed to browser</span>
          </div>
        </div>

        {keyPoolError && (
          <div className="p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl flex items-start gap-3 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <div>{keyPoolError}</div>
          </div>
        )}

        <div className="space-y-4">
          {(keyPool?.providers ?? []).map((provider) => (
            <div
              key={provider.provider}
              className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-slate-50/50 dark:bg-slate-800/30"
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {provider.label}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {provider.envVar}
                  </div>
                </div>

                <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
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
                      {provider.slots.map((slot) => (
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
                            ) : (
                              <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                                <Clock className="w-3.5 h-3.5" />
                                <span>Cooldown</span>
                              </span>
                            )}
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
                      ))}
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
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Advanced Diagnostics &amp; Sync
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Force sync server connection state and health checks.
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
