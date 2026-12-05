import { onAuthStateChanged, type User } from 'firebase/auth';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { AlertTriangle, ExternalLink, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  FIRESTORE_COLLECTIONS,
  YOUTUBE_AUDIT_FORM_URL,
  YOUTUBE_AUDIT_RESTRICTED_WARNING,
  YOUTUBE_INVALID_GRANT_WARNING,
  type HealthResponse,
  type KeyPoolStatusResponse,
  type KeyProvider,
  type KeyTestAllResponse,
  type YouTubeConnectionStatus,
  type YouTubeSyncStatus,
} from '../../shared/src/index.ts';
import { ChannelsView } from './components/ChannelsView.tsx';
import { InsightsView } from './components/InsightsView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { SchedulesView } from './components/SchedulesView.tsx';
import { SettingsView, type ThemePreference } from './components/SettingsView.tsx';
import { Sidebar, type NavTab } from './components/Sidebar.tsx';
import { SignInGate } from './components/SignInGate.tsx';
import { TopBar } from './components/TopBar.tsx';
import { VideosView } from './components/VideosView.tsx';
import { useFirestoreData } from './hooks/useFirestoreData.ts';
import { serverApi, type ApiError } from './lib/api.ts';
import { auth, db, signInWithGoogle, signOutUser } from './lib/firebase.ts';

type ClaimStatus = 'idle' | 'checking' | 'verified_notice' | 'verified' | 'denied' | 'error';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [claimStatus, setClaimStatus] = useState<ClaimStatus>('idle');
  const [claimError, setClaimError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [themePreference, setThemePreference] = useState<ThemePreference>('system');
  const [systemDark, setSystemDark] = useState(() => {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [videoModalOpen, setVideoModalOpen] = useState(false);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [keyPool, setKeyPool] = useState<KeyPoolStatusResponse | null>(null);
  const [keyPoolError, setKeyPoolError] = useState<string | null>(null);
  const [ytStatus, setYtStatus] = useState<YouTubeConnectionStatus | null>(null);
  const [ytSyncStatusHttp, setYtSyncStatusHttp] = useState<YouTubeSyncStatus | null>(null);
  const [syncingYouTube, setSyncingYouTube] = useState(false);
  const [serverRefreshing, setServerRefreshing] = useState(false);

  // Follow live OS prefers-color-scheme changes
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  const resolvedTheme: 'light' | 'dark' =
    themePreference === 'system' ? (systemDark ? 'dark' : 'light') : themePreference;

  // Apply both .dark class and data-theme attribute to <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedTheme === 'dark');
    root.setAttribute('data-theme', resolvedTheme);
  }, [resolvedTheme]);

  // Load and stay synced with Firestore userSettings/{uid} after sign-in
  useEffect(() => {
    if (!user?.uid) {
      setThemePreference('system');
      return;
    }
    const settingsRef = doc(db, FIRESTORE_COLLECTIONS.USER_SETTINGS, user.uid);
    const unsub = onSnapshot(
      settingsRef,
      (snap) => {
        if (!snap.exists()) return;
        const raw = snap.data().themePreference;
        if (raw === 'system' || raw === 'light' || raw === 'dark') {
          setThemePreference(raw);
        }
      },
      () => {
        // Keep current preference if read isn't permitted yet
      }
    );
    return unsub;
  }, [user?.uid]);

  const handleChangeThemePreference = useCallback(
    (nextPref: ThemePreference) => {
      setThemePreference(nextPref);
      if (user?.uid) {
        const settingsRef = doc(db, FIRESTORE_COLLECTIONS.USER_SETTINGS, user.uid);
        void setDoc(
          settingsRef,
          { themePreference: nextPref, updatedAt: Date.now() },
          { merge: true }
        ).catch(() => {
          // Best-effort persistence in Firestore
        });
      }
    },
    [user?.uid]
  );

  const firestore = useFirestoreData(claimStatus === 'verified');

  const verifyOwnership = useCallback(async (currentUser: User) => {
    setClaimStatus('checking');
    setClaimError(null);
    try {
      const token = await currentUser.getIdToken();
      await serverApi.claimOwner(token);
      setClaimStatus('verified_notice');
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.statusCode === 403 || apiErr.code === 'FORBIDDEN') {
        setClaimStatus('denied');
      } else {
        setClaimError(
          err instanceof Error ? err.message : 'Failed to verify owner status.'
        );
        setClaimStatus('error');
      }
    }
  }, []);

  useEffect(() => {
    if (claimStatus !== 'verified_notice') return;
    const timer = window.setTimeout(() => {
      setClaimStatus('verified');
    }, 500);
    return () => window.clearTimeout(timer);
  }, [claimStatus]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);

      if (!currentUser) {
        setClaimStatus('idle');
        setClaimError(null);
        setKeyPool(null);
        setKeyPoolError(null);
        setYtSyncStatusHttp(null);
        return;
      }

      void verifyOwnership(currentUser);
    });

    return unsub;
  }, [verifyOwnership]);

  const refreshServerState = useCallback(async () => {
    if (claimStatus !== 'verified') return;
    setServerRefreshing(true);
    try {
      const [h, kp, yt, yts] = await Promise.allSettled([
        serverApi.getHealth(),
        serverApi.getKeyPoolStatus(),
        serverApi.getYouTubeStatus(),
        serverApi.getYouTubeSyncStatus(),
      ]);

      if (h.status === 'fulfilled') {
        setHealth(h.value);
        setHealthError(null);
      } else {
        setHealth(null);
        setHealthError(h.reason instanceof Error ? h.reason.message : 'Failed to reach /api/health');
      }

      if (kp.status === 'fulfilled') {
        setKeyPool(kp.value);
        setKeyPoolError(null);
      } else {
        setKeyPoolError(
          kp.reason instanceof Error ? kp.reason.message : 'Failed to reach /api/keypool'
        );
      }

      if (yt.status === 'fulfilled') {
        setYtStatus(yt.value);
      }

      if (yts.status === 'fulfilled') {
        setYtSyncStatusHttp(yts.value);
      }
    } finally {
      setServerRefreshing(false);
    }
  }, [claimStatus]);

  useEffect(() => {
    if (claimStatus === 'verified') {
      void refreshServerState();
    }
  }, [claimStatus, refreshServerState]);

  const handleSyncYouTube = useCallback(
    async (force = false): Promise<YouTubeSyncStatus | null> => {
      if (claimStatus !== 'verified') return null;
      setSyncingYouTube(true);
      try {
        const res = await serverApi.syncYouTube({ force });
        setYtSyncStatusHttp(res);
        return res;
      } catch {
        return null;
      } finally {
        setSyncingYouTube(false);
      }
    },
    [claimStatus]
  );

  const handleResetSlot = useCallback(
    async (provider: KeyProvider, keyIndex: number) => {
      await serverApi.resetKeySlot(provider, keyIndex);
      await refreshServerState();
    },
    [refreshServerState]
  );

  const handleTestAllKeys = useCallback(async (): Promise<KeyTestAllResponse> => {
    const report = await serverApi.testAllKeys();
    setKeyPool(report.poolStatus);
    setKeyPoolError(null);
    return report;
  }, []);

  const handleResetAllCooldowns = useCallback(async () => {
    const res = await serverApi.resetAllKeyCooldowns();
    setKeyPool(res.poolStatus);
    setKeyPoolError(null);
  }, []);

  const effectiveYtSyncStatus =
    firestore.ytSyncState &&
    (!ytSyncStatusHttp?.lastSyncAt ||
      (firestore.ytSyncState.lastSyncAt ?? 0) >= (ytSyncStatusHttp.lastSyncAt ?? 0))
      ? firestore.ytSyncState
      : ytSyncStatusHttp ?? firestore.ytSyncState;

  const activeVideosCount = firestore.videos.filter(
    (v) => v.status !== 'deleted' && !v.deletedAt
  ).length;

  if (!authReady) {
    return (
      <div className="h-[100dvh] w-full flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="w-8 h-8 border-2 border-slate-900 dark:border-white border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user || claimStatus !== 'verified') {
    const gateStatus = !user
      ? 'idle'
      : claimStatus === 'verified_notice'
        ? 'verified'
        : claimStatus;

    return (
      <SignInGate
        status={gateStatus}
        errorMessage={claimError}
        signedInEmail={user?.email ?? null}
        onRetry={() => {
          if (user) void verifyOwnership(user);
        }}
      />
    );
  }

  return (
    <div className="h-[100dvh] w-full overflow-hidden flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 select-none">
      <TopBar
        activeTab={activeTab}
        onRefreshServer={() => void refreshServerState()}
        refreshing={serverRefreshing}
        userEmail={user.email}
        ownerStatus="Owner verified"
        connectionOk={firestore.connectionOk}
        firestoreErrorCode={firestore.firestoreErrorDetails?.code ?? null}
        onSignOut={() => void signOutUser()}
        onSelectTab={setActiveTab}
      />

      <div className="flex-1 min-h-0 flex flex-row overflow-hidden relative">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          user={user}
          onSignIn={() => void signInWithGoogle()}
          onSignOut={() => void signOutUser()}
          counts={{
            channels: firestore.channels.length,
            schedules: firestore.schedules.length,
            videos: activeVideosCount,
          }}
        />

        <main className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden p-4 sm:p-6 md:p-8 max-w-[1200px] w-full mx-auto space-y-6 pb-24 md:pb-8">
          {firestore.firestoreErrorDetails && (
            <div className="p-4 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-2xl flex items-start justify-between gap-4 text-xs text-red-900 dark:text-red-300 min-w-0 max-w-full overflow-hidden">
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0">
                  <div className="font-semibold [overflow-wrap:anywhere]">
                    Firestore error ({firestore.firestoreErrorDetails.code}):{' '}
                    <span className="font-normal">{firestore.firestoreErrorDetails.message}</span>
                  </div>
                  <div className="text-red-700 dark:text-red-400 [overflow-wrap:anywhere]">
                    Hint: {firestore.firestoreErrorDetails.hint}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={firestore.clearError}
                className="p-1 text-red-700 dark:text-red-300 hover:text-red-950 dark:hover:text-white rounded shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center"
                aria-label="Dismiss error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {(ytStatus?.tokenHealth === 'invalid_grant' ||
            Boolean(health?.youtubeTokenWarning?.includes('Testing mode'))) && (
            <div className="p-4 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs text-red-900 dark:text-red-300">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span className="font-medium">
                  {ytStatus?.tokenWarning ||
                    health?.youtubeTokenWarning ||
                    YOUTUBE_INVALID_GRANT_WARNING}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('schedules')}
                className="px-3.5 py-2 font-medium text-white bg-red-600 rounded-xl hover:bg-red-700 transition-colors min-h-[44px]"
              >
                Reconnect in Schedule
              </button>
            </div>
          )}

          {(health?.youtubeAuditStatus === 'restricted' ||
            ytStatus?.auditStatus === 'restricted' ||
            firestore.videos.some(
              (v) =>
                v.status !== 'deleted' &&
                !v.deletedAt &&
                (v.destinations?.youtube?.status === 'restricted' ||
                  Boolean(v.publishRestrictionWarning?.includes('audit')))
            )) && (
            <div className="p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-300">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  <strong className="font-semibold">YouTube API audit required:</strong>{' '}
                  {ytStatus?.auditWarning || YOUTUBE_AUDIT_RESTRICTED_WARNING}. Submit Google&apos;s
                  YouTube API Services audit form to enable public &amp; scheduled releases.
                </span>
              </div>
              <a
                href={YOUTUBE_AUDIT_FORM_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium text-amber-950 dark:text-amber-200 bg-amber-100 dark:bg-amber-900 border border-amber-300 dark:border-amber-700 rounded-xl hover:bg-amber-200 dark:hover:bg-amber-800 transition-colors shrink-0 min-h-[44px]"
              >
                <span>Open YouTube Audit Form</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewView
              channels={firestore.channels}
              schedules={firestore.schedules}
              videos={firestore.videos}
              health={health}
              healthError={healthError}
              keyPool={keyPool}
              connectionOk={firestore.connectionOk}
              ytSyncStatus={effectiveYtSyncStatus}
              onSyncYouTube={() => void handleSyncYouTube(true)}
              syncingYouTube={syncingYouTube}
              onNavigate={setActiveTab}
              userEmail={user.email}
              onOpenCreateChannel={() => {
                setActiveTab('channels');
                setChannelModalOpen(true);
              }}
              onOpenCreateSchedule={() => {
                setActiveTab('schedules');
                setScheduleModalOpen(true);
              }}
              onOpenCreateVideo={() => {
                setActiveTab('videos');
                setVideoModalOpen(true);
              }}
            />
          )}

          {activeTab === 'channels' && (
            <ChannelsView
              channels={firestore.channels}
              loading={firestore.loading}
              onCreate={firestore.createChannel}
              onUpdate={firestore.updateChannel}
              onDelete={firestore.deleteChannel}
              modalOpen={channelModalOpen}
              onOpenModal={() => setChannelModalOpen(true)}
              onCloseModal={() => setChannelModalOpen(false)}
              onNavigateToKeys={() => setActiveTab('settings')}
            />
          )}

          {activeTab === 'schedules' && (
            <SchedulesView
              schedules={firestore.schedules}
              channels={firestore.channels}
              loading={firestore.loading}
              onCreate={firestore.createSchedule}
              onUpdate={firestore.updateSchedule}
              onDelete={firestore.deleteSchedule}
              modalOpen={scheduleModalOpen}
              onOpenModal={() => setScheduleModalOpen(true)}
              onCloseModal={() => setScheduleModalOpen(false)}
              onCreateContentProfile={() => {
                setScheduleModalOpen(false);
                setActiveTab('channels');
                setChannelModalOpen(true);
              }}
            />
          )}

          {activeTab === 'videos' && (
            <VideosView
              videos={firestore.videos}
              channels={firestore.channels}
              loading={firestore.loading}
              onUpdate={firestore.updateVideo}
              onDelete={firestore.deleteVideo}
              ytSyncStatus={effectiveYtSyncStatus}
              onSyncYouTube={handleSyncYouTube}
              syncingYouTube={syncingYouTube}
              modalOpen={videoModalOpen}
              onOpenModal={() => setVideoModalOpen(true)}
              onCloseModal={() => setVideoModalOpen(false)}
              onNavigateToKeys={() => setActiveTab('settings')}
            />
          )}

          {activeTab === 'insights' && (
            <InsightsView channels={firestore.channels} />
          )}

          {(activeTab === 'settings' || activeTab === 'keypool') && (
            <SettingsView
              themePreference={themePreference}
              resolvedTheme={resolvedTheme}
              onChangeThemePreference={handleChangeThemePreference}
              keyPool={keyPool}
              keyPoolError={keyPoolError}
              onResetSlot={handleResetSlot}
              onTestAllKeys={handleTestAllKeys}
              onResetAllCooldowns={handleResetAllCooldowns}
              ytStatus={ytStatus}
              onRefreshServer={() => void refreshServerState()}
              serverRefreshing={serverRefreshing}
              userEmail={user.email}
              ownerStatus="Owner verified"
              connectionOk={firestore.connectionOk}
            />
          )}
        </main>
      </div>
    </div>
  );
}
