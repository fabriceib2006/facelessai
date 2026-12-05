import { AlertTriangle, CheckCircle2, Clock, RotateCcw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { KeyPoolStatusResponse, KeyProvider } from '../../../shared/src/index.ts';

interface KeyPoolViewProps {
  keyPool: KeyPoolStatusResponse | null;
  error: string | null;
  loading: boolean;
  onResetSlot: (provider: KeyProvider, keyIndex: number) => Promise<void>;
}

export function KeyPoolView({ keyPool, error, loading, onResetSlot }: KeyPoolViewProps) {
  const [resettingId, setResettingId] = useState<string | null>(null);

  const handleReset = async (provider: KeyProvider, keyIndex: number, id: string) => {
    setResettingId(id);
    try {
      await onResetSlot(provider, keyIndex);
    } finally {
      setResettingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            API Key Pool State
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Server-managed provider slots synced with Firestore keyState. Raw keys remain exclusively in server environment variables.
          </p>
        </div>

        <div className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2 rounded-lg shrink-0">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <span>Keys never stored in Firestore or sent to browser</span>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl flex items-start gap-3 text-sm text-amber-800 dark:text-amber-300">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <div>{error}</div>
        </div>
      )}

      {loading && !keyPool ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-12 bg-slate-100 dark:bg-slate-800 rounded-md animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {(keyPool?.providers ?? []).map((provider) => (
            <section
              key={provider.provider}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
            >
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{provider.label}</h2>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                    {provider.envVar}
                  </div>
                </div>

                <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                  <span className="text-slate-600 dark:text-slate-300">
                    Configured: <strong className="text-slate-900 dark:text-white">{provider.configuredCount}</strong>
                  </span>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-400">
                    Available: <strong>{provider.availableCount}</strong>
                  </span>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-amber-700 dark:text-amber-400">
                    Cooldown: <strong>{provider.cooldownCount}</strong>
                  </span>
                </div>
              </div>

              {provider.slots.length === 0 ? (
                <div className="px-6 py-5 text-xs text-slate-500 dark:text-slate-400">
                  No keys configured in <code className="font-mono text-slate-700 dark:text-slate-300">{provider.envVar}</code>. Add comma-separated keys in server environment variables.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-2 px-6">Slot ID</th>
                        <th className="py-2 px-6">State</th>
                        <th className="py-2 px-6">Fail Count</th>
                        <th className="py-2 px-6">Cooldown Until</th>
                        <th className="py-2 px-6">Last Used</th>
                        <th className="py-2 px-6 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                      {provider.slots.map((slot) => (
                        <tr key={slot.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-6 font-mono text-xs text-slate-800 dark:text-slate-200">
                            {slot.id}
                          </td>
                          <td className="py-2.5 px-6 whitespace-nowrap">
                            {slot.status === 'available' ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Available</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                                <Clock className="w-3.5 h-3.5" />
                                <span>Cooldown</span>
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-6 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                            {slot.failCount}
                          </td>
                          <td className="py-2.5 px-6 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                            {slot.exhaustedUntil
                              ? new Date(slot.exhaustedUntil).toLocaleTimeString()
                              : '—'}
                          </td>
                          <td className="py-2.5 px-6 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                            {slot.lastUsedAt
                              ? new Date(slot.lastUsedAt).toLocaleString()
                              : 'Never'}
                          </td>
                          <td className="py-2.5 px-6 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={resettingId === slot.id}
                              onClick={() =>
                                void handleReset(slot.provider, slot.keyIndex, slot.id)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{resettingId === slot.id ? 'Resetting...' : 'Reset'}</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
