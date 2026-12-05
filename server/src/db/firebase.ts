import { cert, getApp, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { FIREBASE_PROJECT_ID } from '../../../shared/src/index.js';
import { serverEnv } from '../config/env.js';
import { ConfigurationError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';

import { getAuth, type Auth } from 'firebase-admin/auth';

const logger = createLogger('firebase-admin');

let firestoreInstance: Firestore | null = null;
let authInstance: Auth | null = null;
let initErrorMessage: string | null = null;
let initialized = false;

function initFirebaseAdmin(): void {
  if (initialized) {
    return;
  }
  initialized = true;

  const raw = serverEnv.firebaseServiceAccountRaw;
  if (!raw) {
    initErrorMessage =
      'FIREBASE_SERVICE_ACCOUNT environment variable is not set. Server-side Firestore operations are disabled until configured.';
    logger.warn(initErrorMessage);

    // Initialize with projectId so getAuth().verifyIdToken() works without IAM
    const app = getApps().length
      ? getApp()
      : initializeApp({
          projectId: FIREBASE_PROJECT_ID,
        });
    authInstance = getAuth(app);
    return;
  }

  try {
    const parsed = JSON.parse(raw) as ServiceAccount & { project_id?: string };
    const projectId = parsed.project_id ?? parsed.projectId ?? FIREBASE_PROJECT_ID;

    if (projectId !== FIREBASE_PROJECT_ID) {
      logger.warn('Service account project_id differs from expected project', {
        expected: FIREBASE_PROJECT_ID,
        actual: projectId,
      });
    }

    const app = getApps().length
      ? getApp()
      : initializeApp({
          credential: cert(parsed),
          projectId: FIREBASE_PROJECT_ID,
        });

    firestoreInstance = getFirestore(app);
    authInstance = getAuth(app);
    initErrorMessage = null;
    logger.info('Firebase Admin SDK initialized successfully', {
      projectId: FIREBASE_PROJECT_ID,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Invalid JSON';
    initErrorMessage = `Failed to initialize Firebase Admin SDK from FIREBASE_SERVICE_ACCOUNT: ${reason}`;
    logger.error(initErrorMessage);
    firestoreInstance = null;

    const app = getApps().length
      ? getApp()
      : initializeApp({
          projectId: FIREBASE_PROJECT_ID,
        });
    authInstance = getAuth(app);
  }
}

initFirebaseAdmin();

export function getFirebaseAuth(): Auth {
  if (!authInstance) {
    const app = getApps().length ? getApp() : initializeApp({ projectId: FIREBASE_PROJECT_ID });
    authInstance = getAuth(app);
  }
  return authInstance;
}

export function getFirestoreDb(): Firestore {
  if (!firestoreInstance) {
    throw new ConfigurationError(
      initErrorMessage ?? 'Firebase Admin Firestore is not initialized.'
    );
  }
  return firestoreInstance;
}

export function isFirebaseAdminReady(): boolean {
  return firestoreInstance !== null;
}

export function getFirebaseAdminStatus(): {
  initialized: boolean;
  projectId: string;
  error: string | null;
} {
  return {
    initialized: firestoreInstance !== null,
    projectId: FIREBASE_PROJECT_ID,
    error: initErrorMessage,
  };
}
