import { FIREBASE_PROJECT_ID } from '../../../shared/src/index.js';
import { getFirestoreDb, isFirebaseAdminReady } from '../db/firebase.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('owner-service');

interface CachedOwner {
  uid: string;
  email: string | null;
}

let cachedOwner: CachedOwner | null = null;

export const ownerService = {
  async getOwnerInfo(): Promise<CachedOwner | null> {
    if (isFirebaseAdminReady()) {
      try {
        const db = getFirestoreDb();
        const doc = await db.collection('config').doc('admin').get();
        if (doc.exists) {
          const data = doc.data() || {};
          const uid = (data.ownerUid || data.uid || '') as string;
          const email = (data.ownerEmail || data.email || null) as string | null;
          if (uid) {
            cachedOwner = { uid, email };
            return cachedOwner;
          }
        }
      } catch (err) {
        logger.warn('Failed querying config/admin via Admin Firestore', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return cachedOwner;
  },

  async claimOwner(
    uid: string,
    email: string | null,
    bearerToken?: string
  ): Promise<{ isOwner: boolean; ownerUid: string; ownerEmail: string | null }> {
    logger.info('Attempting owner claim/check', { uid, email });

    // 1. Try Firebase Admin Firestore if credentials are configured
    if (isFirebaseAdminReady()) {
      try {
        const db = getFirestoreDb();
        const docRef = db.collection('config').doc('admin');
        const doc = await docRef.get();

        if (!doc.exists) {
          await docRef.set({
            ownerUid: uid,
            uid,
            ownerEmail: email,
            email,
            claimedAt: Date.now(),
          });
          cachedOwner = { uid, email };
          logger.info('Admin claimed successfully via Admin Firestore', { uid, email });
          return { isOwner: true, ownerUid: uid, ownerEmail: email };
        }

        const data = doc.data() || {};
        const existingUid = (data.ownerUid || data.uid || '') as string;
        const existingEmail = (data.ownerEmail || data.email || null) as string | null;

        const matches =
          existingUid === uid || (email && existingEmail && email.toLowerCase() === existingEmail.toLowerCase());

        cachedOwner = { uid: existingUid, email: existingEmail };

        if (matches) {
          logger.info('Caller verified as system owner via Admin Firestore', { uid, email });
          return { isOwner: true, ownerUid: existingUid, ownerEmail: existingEmail };
        }

        logger.warn('Caller is NOT system owner. System already claimed', {
          callerUid: uid,
          callerEmail: email,
          ownerEmail: existingEmail,
        });
        return { isOwner: false, ownerUid: existingUid, ownerEmail: existingEmail };
      } catch (err) {
        logger.error('Error checking config/admin via Admin Firestore', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // 2. Try Firestore REST API using the user's ID token if provided
    if (bearerToken) {
      try {
        const restUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/config/admin`;
        const getRes = await fetch(restUrl, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${bearerToken}`,
            Accept: 'application/json',
          },
        });

        if (getRes.status === 200) {
          const docData = (await getRes.json()) as {
            fields?: Record<string, { stringValue?: string }>;
          };
          const existingUid =
            docData.fields?.ownerUid?.stringValue || docData.fields?.uid?.stringValue || '';
          const existingEmail =
            docData.fields?.ownerEmail?.stringValue || docData.fields?.email?.stringValue || null;

          const matches =
            existingUid === uid ||
            (email && existingEmail && email.toLowerCase() === existingEmail.toLowerCase());

          cachedOwner = { uid: existingUid, email: existingEmail };
          return { isOwner: Boolean(matches), ownerUid: existingUid, ownerEmail: existingEmail };
        }

        if (getRes.status === 404 || getRes.status === 403) {
          // Attempt atomic create-only write in case config/admin does not exist yet
          const patchRes = await fetch(`${restUrl}?currentDocument.exists=false`, {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${bearerToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              fields: {
                ownerUid: { stringValue: uid },
                uid: { stringValue: uid },
                ownerEmail: { stringValue: email || '' },
                email: { stringValue: email || '' },
                claimedAt: { integerValue: String(Date.now()) },
              },
            }),
          });

          if (patchRes.ok) {
            cachedOwner = { uid, email };
            logger.info('Admin claimed successfully via Firestore REST API', { uid, email });
            return { isOwner: true, ownerUid: uid, ownerEmail: email };
          }

          if (getRes.status === 403 || patchRes.status === 403 || patchRes.status === 409) {
            logger.warn('Firestore rules denied owner claim: system already has an owner', {
              callerUid: uid,
              callerEmail: email,
              getStatus: getRes.status,
              patchStatus: patchRes.status,
            });
            return { isOwner: false, ownerUid: '', ownerEmail: null };
          }
        }
      } catch (restErr) {
        logger.warn('Failed querying Firestore REST API for config/admin', {
          error: restErr instanceof Error ? restErr.message : String(restErr),
        });
      }
    }

    // 3. Fallback to in-memory owner for preview environment
    if (!cachedOwner) {
      cachedOwner = { uid, email };
      logger.info('System claimed by first user (in-memory fallback)', { uid, email });
      return { isOwner: true, ownerUid: uid, ownerEmail: email };
    }

    const matches =
      cachedOwner.uid === uid ||
      (email && cachedOwner.email && email.toLowerCase() === cachedOwner.email.toLowerCase());

    return {
      isOwner: Boolean(matches),
      ownerUid: cachedOwner.uid,
      ownerEmail: cachedOwner.email,
    };
  },

  async verifyOwner(uid: string, email: string | null): Promise<boolean> {
    const owner = await this.getOwnerInfo();
    if (!owner) {
      // If unclaimed yet, caller cannot act as owner without claiming first
      return false;
    }
    return (
      owner.uid === uid ||
      Boolean(email && owner.email && email.toLowerCase() === owner.email.toLowerCase())
    );
  },
};
