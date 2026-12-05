import { RefreshCw, Settings, LogOut, ShieldCheck } from 'lucide-react';
import { useState, useRef, useEffect } from 'react';
import type { NavTab } from './Sidebar.tsx';
import { Brand } from './Brand.tsx';

interface TopBarProps {
  activeTab: NavTab;
  onRefreshServer: () => void;
  refreshing: boolean;
  userEmail: string | null;
  ownerStatus: string;
  connectionOk: boolean | null;
  firestoreErrorCode: string | null;
  onSignOut: () => void;
  onSelectTab: (tab: NavTab) => void;
}

export function TopBar({
  onRefreshServer,
  refreshing,
  userEmail,
  ownerStatus,
  connectionOk,
  firestoreErrorCode,
  onSignOut,
  onSelectTab,
}: TopBarProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const avatarMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
      if (avatarMenuRef.current && !avatarMenuRef.current.contains(e.target as Node)) {
        setAvatarMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const hasProblem = connectionOk === false || Boolean(firestoreErrorCode);
  const dotColor = hasProblem
    ? 'bg-red-500 animate-pulse'
    : connectionOk === true
    ? 'bg-emerald-500'
    : 'bg-amber-500 animate-pulse';

  const statusTooltip = hasProblem
    ? 'System has connection or auth errors'
    : connectionOk === true
    ? 'All systems operational'
    : 'Connecting...';

  const userInitial = userEmail ? userEmail[0].toUpperCase() : 'U';

  return (
    <header className="h-[56px] md:h-[64px] px-4 md:px-8 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0 relative z-30 select-none w-full">
      {/* Left: Brand (never clipped/wrapped) */}
      <div className="flex items-center gap-3 shrink-0">
        <div className="block md:hidden">
          <Brand size="sm" />
        </div>
        <div className="hidden md:block">
          <Brand size="md" />
        </div>
      </div>

      {/* Right: Status pill + Avatar button with menu */}
      <div className="flex items-center gap-3 shrink-0">
        {/* Status Pill / Dot */}
        <div className="relative" ref={popoverRef}>
          <button
            type="button"
            onClick={() => setPopoverOpen((prev) => !prev)}
            title={statusTooltip}
            aria-label={statusTooltip}
            className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors min-h-[44px]"
          >
            <span className={`w-2.5 h-2.5 rounded-full ${dotColor}`} />
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300 hidden md:inline">
              {hasProblem ? 'Attention' : connectionOk === true ? 'Operational' : 'Connecting'}
            </span>
          </button>

          {popoverOpen && (
            <div className="absolute right-0 mt-2 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl p-4 space-y-3 z-50 text-xs">
              <div className="font-semibold text-slate-900 dark:text-white pb-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <span>System Status</span>
                <span className={`px-2 py-0.5 rounded text-[10px] font-mono ${connectionOk ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400' : 'bg-red-50 text-red-700'}`}>
                  {connectionOk ? 'Connected' : 'Error'}
                </span>
              </div>
              <div className="space-y-1.5 text-slate-600 dark:text-slate-400 font-mono">
                <div>User: <strong className="text-slate-900 dark:text-white">{userEmail ?? 'None'}</strong></div>
                <div>Owner: <strong className="text-emerald-700 dark:text-emerald-400">{ownerStatus}</strong></div>
              </div>
            </div>
          )}
        </div>

        {/* Avatar Button with Menu */}
        <div className="relative" ref={avatarMenuRef}>
          <button
            type="button"
            onClick={() => setAvatarMenuOpen((prev) => !prev)}
            aria-label="Profile menu"
            className="w-10 h-10 rounded-full bg-gradient-to-tr from-indigo-600 to-violet-600 text-white font-bold flex items-center justify-center shadow-md shadow-indigo-500/20 hover:scale-105 transition-transform min-h-[44px] min-w-[44px]"
          >
            {userInitial}
          </button>

          {avatarMenuOpen && (
            <div className="absolute right-0 mt-2 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-4 space-y-3 z-50 text-xs">
              <div className="flex items-center gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-indigo-600 to-violet-600 text-white font-bold flex items-center justify-center shrink-0">
                  {userInitial}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-white truncate">
                    {userEmail ?? 'User'}
                  </div>
                  <div className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3" />
                    <span>{ownerStatus}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setAvatarMenuOpen(false);
                    onRefreshServer();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors min-h-[44px]"
                >
                  <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>Sync Server</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAvatarMenuOpen(false);
                    onSelectTab('settings');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors min-h-[44px]"
                >
                  <Settings className="w-4 h-4" />
                  <span>Settings</span>
                </button>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setAvatarMenuOpen(false);
                    onSignOut();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-xl transition-colors font-medium min-h-[44px]"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign out</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
