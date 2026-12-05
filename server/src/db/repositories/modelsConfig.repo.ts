import { getFirestoreDb, isFirebaseAdminReady } from '../firebase.js';

export type ModelCacheSlot =
  | 'nvidia_scenes'
  | 'gemini'
  | 'nvidia_images'
  | 'deepgram'
  | 'gemini_image';

export interface CachedProviderModelRecord {
  model: string;
  updatedAt: number;
  autoSelected?: boolean;
  previousModel?: string | null;
  configuredDefault?: string | null;
}

export type ModelsConfigDocument = Partial<Record<ModelCacheSlot, CachedProviderModelRecord>> & {
  updatedAt?: number;
};

const CONFIG_COLLECTION = 'config';
const MODELS_DOC_ID = 'models';

export const modelsConfigRepo = {
  async getAll(): Promise<ModelsConfigDocument> {
    if (!isFirebaseAdminReady()) {
      return {};
    }
    const snap = await getFirestoreDb().collection(CONFIG_COLLECTION).doc(MODELS_DOC_ID).get();
    if (!snap.exists) {
      return {};
    }
    return (snap.data() as ModelsConfigDocument) ?? {};
  },

  async setSlot(slot: ModelCacheSlot, entry: CachedProviderModelRecord): Promise<void> {
    if (!isFirebaseAdminReady()) {
      return;
    }
    await getFirestoreDb()
      .collection(CONFIG_COLLECTION)
      .doc(MODELS_DOC_ID)
      .set(
        {
          [slot]: entry,
          updatedAt: Date.now(),
        },
        { merge: true }
      );
  },

  async clearAll(): Promise<void> {
    if (!isFirebaseAdminReady()) {
      return;
    }
    await getFirestoreDb().collection(CONFIG_COLLECTION).doc(MODELS_DOC_ID).delete();
  },
};
