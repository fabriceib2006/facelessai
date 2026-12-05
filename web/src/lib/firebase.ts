import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  type UserCredential,
} from 'firebase/auth';
import { doc, getDoc, getFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: "AIzaSyCFSE1Cz6PZT2Ek8Zi5BPam9O947VpSdsA",
  authDomain: "proven-impact-377209.firebaseapp.com",
  projectId: "proven-impact-377209",
  storageBucket: "proven-impact-377209.firebasestorage.app",
  messagingSenderId: "210962266586",
  appId: "1:210962266586:web:63ee70e4c1dbe1ab2828e3",
  measurementId: "G-D4GLJXGDSY",
};

// Initialize with the default database (no custom database ID)
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);

// Check if returning from a redirect sign-in
getRedirectResult(auth).catch((err) => {
  console.warn('Redirect sign-in check:', err);
});

export interface FirestoreErrorDetails {
  code: string;
  message: string;
  hint: string;
  raw: string;
}

export function parseFirestoreError(error: unknown): FirestoreErrorDetails {
  let rawCode = '';
  let message = '';

  if (error && typeof error === 'object') {
    if ('code' in error && typeof (error as { code: unknown }).code === 'string') {
      rawCode = (error as { code: string }).code;
    }
    if ('message' in error && typeof (error as { message: unknown }).message === 'string') {
      message = (error as { message: string }).message;
    }
  }

  if (!message && error instanceof Error) {
    message = error.message;
  }
  if (!message) {
    message = String(error);
  }

  if (!rawCode) {
    const match = message.match(/\[code=([a-zA-Z0-9_-]+)\]/);
    if (match?.[1]) {
      rawCode = match[1];
    } else if (
      message.toLowerCase().includes('permission-denied') ||
      message.toLowerCase().includes('permission')
    ) {
      rawCode = 'permission-denied';
    } else if (
      message.toLowerCase().includes('unavailable') ||
      message.toLowerCase().includes('offline')
    ) {
      rawCode = 'unavailable';
    } else if (
      message.toLowerCase().includes('failed-precondition') ||
      message.toLowerCase().includes('failed_precondition') ||
      message.toLowerCase().includes('requires an index')
    ) {
      rawCode = 'failed-precondition';
    } else if (
      message.toLowerCase().includes('resource-exhausted') ||
      message.toLowerCase().includes('quota')
    ) {
      rawCode = 'resource-exhausted';
    } else {
      rawCode = 'error';
    }
  }

  const code = rawCode.replace(/^firestore\//, '').replace(/^auth\//, '');

  let hint = 'Check Firestore configuration and security rules for project proven-impact-377209.';
  switch (code) {
    case 'permission-denied':
      hint = 'Access denied by Firestore security rules. Access is restricted to the owner in config/admin.';
      break;
    case 'unavailable':
      hint = 'Firestore service is unreachable or network is offline. Reconnecting automatically.';
      break;
    case 'resource-exhausted':
      hint = 'Daily quota limit reached on the Spark plan. Quota resets at midnight Pacific time.';
      break;
    case 'not-found':
      hint = 'The requested document or database does not exist in project proven-impact-377209.';
      break;
    case 'unauthenticated':
      hint = 'Session expired or missing credentials. Please sign out and sign in again.';
      break;
    case 'failed-precondition':
      hint = "We're preparing your data, try again in a few minutes.";
      break;
  }

  return {
    code,
    message:
      code === 'failed-precondition'
        ? "We're preparing your data, try again in a few minutes"
        : message,
    hint,
    raw: `[${code}] ${message}`,
  };
}

export async function testFirestoreConnection(): Promise<{ ok: boolean; error: FirestoreErrorDetails | null }> {
  try {
    // Only test if user is signed in, by reading config/admin
    if (!auth.currentUser) {
      return { ok: false, error: null };
    }
    await getDoc(doc(db, 'config', 'admin'));
    return { ok: true, error: null };
  } catch (error) {
    const details = parseFirestoreError(error);
    return { ok: false, error: details };
  }
}

export async function signInWithGoogle(): Promise<UserCredential | void> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    return await signInWithPopup(auth, provider);
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (
      err?.code === 'auth/popup-blocked' ||
      err?.code === 'auth/cancelled-popup-request' ||
      err?.code === 'auth/popup-closed-by-user' ||
      err?.message?.includes('popup')
    ) {
      console.warn('Popup blocked or closed; falling back to signInWithRedirect');
      await signInWithRedirect(auth, provider);
      return;
    }
    throw error;
  }
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}
