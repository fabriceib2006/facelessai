import {
  BarChart3,
  CalendarClock,
  Film,
  Home,
  KeyRound,
  LogOut,
  Menu,
  Settings,
  Tv,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { useState } from 'react';

export type NavTab = 'overview' | 'channels' | 'schedules' | 'videos' | 'insights' | 'settings' | 'keypool';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  user: User | null;
  onSignIn: () => void;
  onSignOut: () => void;
  counts: {
    channels: number;
    schedules: number;
    videos: number;
  };
}

const CREATE_ITEMS = [
  { id: 'overview' as NavTab, label: 'Home', shortLabel: 'Home', icon: Home },
  { id: 'videos' as NavTab, label: 'Videos', shortLabel: 'Videos', icon: Film },
  { id: 'channels' as NavTab, label: 'My Channels', shortLabel: 'Channels', icon: Tv },
  { id: 'schedules' as NavTab, label: 'Posting Schedule', shortLabel: 'Schedule', icon: CalendarClock },
];

const GROW_ITEMS = [
  { id: 'insights' as NavTab, label: 'Performance', shortLabel: 'Insights', icon: BarChart3 },
];

const MOBILE_TAB_ITEMS = [
  { id: 'overview' as NavTab, label: 'Home', icon: Home },
  { id: 'videos' as NavTab, label: 'Videos', icon: Film },
  { id: 'schedules' as NavTab, label: 'Schedule', icon: CalendarClock },
  { id: 'channels' as NavTab, label: 'Channels', icon: Tv },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  user,
  onSignOut,
  counts,
}: SidebarProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  const getCount = (id: NavTab): number | null => {
    if (id === 'channels') return counts.channels;
    if (id === 'schedules') return counts.schedules;
    if (id === 'videos') return counts.videos;
    return null;
  };

  return (
    <>
      {/* Desktop (>= 1024px): Full 240px Sidebar */}
      <aside
        className="hidden lg:flex flex-col shrink-0 w-[240px] border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 select-none"
        aria-label="Desktop Sidebar"
      >
        <div className="flex-1 overflow-y-auto p-3 space-y-6 pt-6">
          {/* Create Group */}
          <div className="space-y-1">
            <div className="px-3 pb-2 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
              Create
            </div>
            {CREATE_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const count = getCount(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-medium rounded-xl transition-all duration-150 min-h-[44px] ${
                    isActive
                      ? 'bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  {isActive && (
                    <span className="absolute left-0 top-2 bottom-2 w-1 bg-indigo-600 rounded-r-full" />
                  )}
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {count !== null && (
                    <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-200/60 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Grow Group */}
          <div className="space-y-1">
            <div className="px-3 pb-2 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
              Grow
            </div>
            {GROW_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-medium rounded-xl transition-all duration-150 min-h-[44px] ${
                    isActive
                      ? 'bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  {isActive && (
                    <span className="absolute left-0 top-2 bottom-2 w-1 bg-indigo-600 rounded-r-full" />
                  )}
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Pinned Bottom: Settings & Sign out */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-1">
          <button
            type="button"
            onClick={() => onSelectTab('settings')}
            aria-label="Settings"
            aria-current={activeTab === 'settings' ? 'page' : undefined}
            className={`relative w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-medium rounded-xl transition-all min-h-[44px] ${
              activeTab === 'settings'
                ? 'bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {activeTab === 'settings' && (
              <span className="absolute left-0 top-2 bottom-2 w-1 bg-indigo-600 rounded-r-full" />
            )}
            <span className="flex items-center gap-3">
              <Settings className="w-4 h-4 shrink-0" />
              <span>Settings</span>
            </span>
          </button>

          {user && (
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
              className="w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-medium text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-xl transition-colors min-h-[44px]"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>Sign out</span>
            </button>
          )}
        </div>
      </aside>

      {/* Tablet (768px - 1023px): 80px wide, icon with short label under each icon */}
      <aside
        className="hidden md:flex lg:hidden flex-col shrink-0 w-[80px] border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 select-none py-4 items-center justify-between"
        aria-label="Tablet Sidebar"
      >
        <div className="flex flex-col items-center gap-2 w-full px-2">
          {[...CREATE_ITEMS, ...GROW_ITEMS, { id: 'settings' as NavTab, label: 'Settings', shortLabel: 'Settings', icon: Settings }].map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                title={item.label}
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                className={`flex flex-col items-center justify-center w-full py-2.5 px-1 rounded-xl transition-colors min-h-[64px] ${
                  isActive
                    ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <Icon className="w-5 h-5 mb-1 shrink-0" />
                <span className="text-[11px] leading-tight tracking-tight truncate w-full text-center">
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>

        {user && (
          <button
            type="button"
            onClick={onSignOut}
            title="Sign out"
            aria-label="Sign out"
            className="p-3 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-xl transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center"
          >
            <LogOut className="w-5 h-5" />
          </button>
        )}
      </aside>

      {/* Mobile (< 768px): Floating Pill-Style Bottom Tab Bar */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="md:hidden fixed bottom-4 left-3 right-3 z-40 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border border-slate-200/80 dark:border-slate-800/80 h-[64px] pb-[env(safe-area-inset-bottom)] px-3 flex items-center justify-around shadow-xl rounded-[24px] select-none"
      >
        {MOBILE_TAB_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setMoreOpen(false);
                onSelectTab(item.id);
              }}
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              className={`flex flex-col items-center justify-center flex-1 h-full py-1 text-[11px] font-medium transition-all min-h-[44px] ${
                isActive ? 'text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <div className={`p-1 rounded-xl transition-all ${isActive ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400' : ''}`}>
                <Icon className={`w-5 h-5 ${isActive ? 'stroke-[2.5px]' : ''}`} />
              </div>
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMoreOpen((prev) => !prev)}
          aria-label="More options"
          aria-current={moreOpen || ['insights', 'settings', 'keypool'].includes(activeTab) ? 'page' : undefined}
          className={`flex flex-col items-center justify-center flex-1 h-full py-1 text-[11px] font-medium transition-all min-h-[44px] ${
            moreOpen || ['insights', 'settings', 'keypool'].includes(activeTab)
              ? 'text-indigo-600 dark:text-indigo-400 font-semibold'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <div className={`p-1 rounded-xl transition-all ${moreOpen || ['insights', 'settings', 'keypool'].includes(activeTab) ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400' : ''}`}>
            <Menu className="w-5 h-5" />
          </div>
          <span>More</span>
        </button>
      </nav>

      {/* Mobile "More" Bottom Sheet */}
      {moreOpen && (
        <div className="md:hidden fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex flex-col justify-end">
          <div className="bg-white dark:bg-slate-900 rounded-t-3xl p-6 space-y-4 border-t border-slate-200 dark:border-slate-800 shadow-2xl max-h-[75vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <span className="text-sm font-semibold text-slate-900 dark:text-white">More Options</span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-xl bg-slate-100 dark:bg-slate-800 min-h-[44px] min-w-[44px] flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onSelectTab('insights');
                }}
                aria-label="Performance"
                className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium rounded-xl text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[44px]"
              >
                <BarChart3 className="w-5 h-5" />
                <span>Performance</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onSelectTab('settings');
                }}
                aria-label="Settings"
                className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium rounded-xl text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[44px]"
              >
                <Settings className="w-5 h-5" />
                <span>Settings</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onSelectTab('keypool');
                }}
                aria-label="Connections & Limits"
                className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium rounded-xl text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[44px]"
              >
                <KeyRound className="w-5 h-5" />
                <span>Connections &amp; Limits</span>
              </button>
            </div>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="text-xs text-slate-500 truncate max-w-[200px]">
                {user?.email ?? 'Not signed in'}
              </div>
              {user && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onSignOut();
                  }}
                  aria-label="Sign out"
                  className="px-4 py-2.5 text-xs font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-xl min-h-[44px] flex items-center justify-center"
                >
                  Sign out
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
