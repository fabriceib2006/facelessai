import { AlertTriangle, Lock, LogOut, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { signInWithGoogle, signOutUser } from '../lib/firebase.ts';

interface SignInGateProps {
  status: 'idle' | 'checking' | 'verified' | 'denied' | 'error';
  errorMessage: string | null;
  signedInEmail: string | null;
  onRetry: () => void;
}

export function SignInGate({
  status,
  errorMessage,
  signedInEmail,
  onRetry,
}: SignInGateProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('popup-closed-by-user') && !msg.includes('cancelled')) {
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  // State: Owner Verified (brief confirmation before dashboard loads)
  if (status === 'verified') {
    return (
      <div className="min-h-screen w-full flex items-center justify-center p-6 bg-slate-50 text-slate-900">
        <div className="w-full max-w-sm bg-white border border-emerald-200 rounded-2xl shadow-sm p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-emerald-800">Owner verified</h2>
            <p className="text-xs text-slate-500 truncate">
              {signedInEmail ? `Loading control plane for ${signedInEmail}...` : 'Loading dashboard...'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // State: Access Denied (403 from POST /api/auth/claim)
  if (status === 'denied') {
    return (
      <div className="min-h-screen w-full flex items-center justify-center p-6 bg-slate-50 text-slate-900">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-8 text-center space-y-6">
          <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>

          <div className="space-y-2">
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              Access denied: this system already has an owner
            </h1>
            <p className="text-xs text-slate-500 leading-relaxed">
              Signed in as <strong className="font-mono text-slate-700">{signedInEmail}</strong>.
              Firestore rules and the control plane restrict access exclusively to the system owner stored in <code className="font-mono text-slate-700">config/admin</code>.
            </p>
          </div>

          <div className="pt-2 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // State: Checking owner status
  if (status === 'checking') {
    return (
      <div className="min-h-screen w-full flex items-center justify-center p-6 bg-slate-50 text-slate-900">
        <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl shadow-sm p-8 text-center space-y-4">
          <div className="w-10 h-10 border-2 border-slate-900 border-t-transparent rounded-full animate-spin mx-auto" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900">Verifying ownership...</h2>
            <p className="text-xs text-slate-500 truncate">
              {signedInEmail ? `Checking ${signedInEmail}` : 'Validating authentication token'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // State: Claim / Verification error
  if (status === 'error') {
    return (
      <div className="min-h-screen w-full flex items-center justify-center p-6 bg-slate-50 text-slate-900">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-8 text-center space-y-6">
          <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>

          <div className="space-y-2">
            <h1 className="text-lg font-semibold tracking-tight text-slate-900">
              Ownership Verification Failed
            </h1>
            <p className="text-xs text-slate-500 leading-relaxed">
              {errorMessage || 'Could not verify system owner credentials.'}
            </p>
          </div>

          <div className="pt-2 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={onRetry}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Default: Not Signed In — Full Screen Sign In Page
  return (
    <div className="min-h-screen w-full flex items-center justify-center p-6 bg-slate-50 text-slate-900">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 text-xs font-medium text-slate-600 mb-2">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Owner Protected Control Plane</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            FacelessAI
          </h1>
          <p className="text-xs text-slate-500 leading-relaxed">
            Automated faceless YouTube video pipeline. Sign in with your Google account to access channel management, video schedules, and planner.
          </p>
        </div>

        {authError && (
          <div className="p-3.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl">
            {authError}
          </div>
        )}

        <div className="space-y-3">
          <button
            type="button"
            onClick={() => void handleSignIn()}
            disabled={signingIn}
            className="w-full flex items-center justify-center gap-3 px-4 py-3 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 hover:border-slate-400 rounded-xl shadow-sm transition-colors disabled:opacity-50"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
              />
            </svg>
            <span>{signingIn ? 'Opening Google Sign-in...' : 'Sign in with Google'}</span>
          </button>
        </div>

        <div className="pt-2 border-t border-slate-100 text-center">
          <div className="text-[11px] text-slate-400 font-mono">
            Firebase Project: proven-impact-377209 (default database)
          </div>
        </div>
      </div>
    </div>
  );
}
