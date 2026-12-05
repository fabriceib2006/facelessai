import {
  FIRESTORE_COLLECTIONS,
  type KeyProvider,
  type KeySlotClassification,
  type KeyState,
  type KeyStateId,
} from '../../../../shared/src/index.js';
import { getFirestoreDb } from '../firebase.js';

const COLLECTION = FIRESTORE_COLLECTIONS.KEY_STATE;

export function buildKeyStateId(provider: KeyProvider, keyIndex: number): KeyStateId {
  return `${provider}_${keyIndex}`;
}

function parseKeyStatus(raw: unknown): KeySlotClassification | undefined {
  if (raw === 'available' || raw === 'exhausted' || raw === 'invalid') {
    return raw;
  }
  return undefined;
}

function mapKeyStateDoc(id: string, data: Record<string, unknown>): KeyState {
  const sep = id.lastIndexOf('_');
  const rawProvider = sep >= 0 ? id.slice(0, sep) : id;
  const rawIdx = sep >= 0 ? id.slice(sep + 1) : '0';
  const provider = (typeof data.provider === 'string'
    ? data.provider
    : rawProvider) as KeyProvider;
  const keyIndex =
    typeof data.keyIndex === 'number' ? data.keyIndex : Number.parseInt(rawIdx, 10) || 0;

  return {
    id: buildKeyStateId(provider, keyIndex),
    provider,
    keyIndex,
    exhaustedUntil: typeof data.exhaustedUntil === 'number' ? data.exhaustedUntil : null,
    failCount: typeof data.failCount === 'number' ? data.failCount : 0,
    lastUsedAt: typeof data.lastUsedAt === 'number' ? data.lastUsedAt : null,
    keyStatus: parseKeyStatus(data.keyStatus),
    lastErrorCode: typeof data.lastErrorCode === 'number' ? data.lastErrorCode : null,
    lastReason: typeof data.lastReason === 'string' ? data.lastReason : null,
  };
}

/**
 * Data-access layer for keyState/{provider_keyIndex}.
 * Strictly stores operational state ONLY — never stores API keys or secrets.
 */
export const keyStateRepo = {
  async get(provider: KeyProvider, keyIndex: number): Promise<KeyState | null> {
    const db = getFirestoreDb();
    const id = buildKeyStateId(provider, keyIndex);
    const doc = await db.collection(COLLECTION).doc(id).get();
    if (!doc.exists) {
      return null;
    }
    return mapKeyStateDoc(doc.id, doc.data() ?? {});
  },

  async list(provider?: KeyProvider): Promise<KeyState[]> {
    const db = getFirestoreDb();
    const base = db.collection(COLLECTION);
    const query = provider ? base.where('provider', '==', provider) : base;
    const snapshot = await query.get();
    return snapshot.docs.map((doc) => mapKeyStateDoc(doc.id, doc.data()));
  },

  async upsert(state: Omit<KeyState, 'id'>): Promise<KeyState> {
    const db = getFirestoreDb();
    const id = buildKeyStateId(state.provider, state.keyIndex);
    // Explicitly pick ONLY allowed state fields so a secret can never leak into Firestore
    const safePayload = {
      provider: state.provider,
      keyIndex: state.keyIndex,
      exhaustedUntil: state.exhaustedUntil,
      failCount: state.failCount,
      lastUsedAt: state.lastUsedAt,
      keyStatus: state.keyStatus ?? 'available',
      lastErrorCode: state.lastErrorCode ?? null,
      lastReason: state.lastReason ?? null,
    };
    await db.collection(COLLECTION).doc(id).set(safePayload, { merge: true });
    return { id, ...safePayload };
  },
};
