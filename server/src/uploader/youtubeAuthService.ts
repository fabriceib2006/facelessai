import crypto from 'node:crypto';
import type { Request } from 'express';
import {
  FIRESTORE_COLLECTIONS,
  YOUTUBE_INVALID_GRANT_WARNING,
  type YouTubeAuditStatus,
  type YouTubeConnectionStatus,
} from '../../../shared/src/index.js';
import { serverEnv } from '../config/env.js';
import { getFirestoreDb, isFirebaseAdminReady } from '../db/firebase.js';
import { AppError, PipelineStageError } from '../utils/errors.js';
import { fetchWithRetry } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { youtubeConfig } from './config.js';

const logger = createLogger('youtube-auth');
const YOUTUBE_SECRET_DOC = 'youtube';

interface StoredYoutubeSecret {
  refreshToken: string;
  accessToken?: string;
  accessTokenExpiresAt?: number;
  channelId: string | null;
  channelTitle: string | null;
  connectedAt: number;
  updatedAt: number;
  auditStatus?: YouTubeAuditStatus;
  auditWarning?: string | null;
  tokenErrorCode?: string | null;
  tokenWarning?: string | null;
}

interface QuotaRecord {
  dateKey: string;
  usedUnits: number;
  updatedAt: number;
}

const pendingOAuthStates = new Map<string, number>();

let cachedAuditStatus: YouTubeAuditStatus = 'unknown';
let cachedAuditWarning: string | null = null;
let cachedTokenWarning: string | null = null;
let cachedTokenErrorCode: string | null = null;

function cleanupExpiredStates(): void {
  const now = Date.now();
  for (const [k, exp] of pendingOAuthStates.entries()) {
    if (exp < now) pendingOAuthStates.delete(k);
  }
}

export function getTodayQuotaDateKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function canAffordYouTubeQuota(
  usedToday: number,
  cost = youtubeConfig.uploadQuotaCost,
  limit = youtubeConfig.dailyStopLimit
): boolean {
  return usedToday < limit && usedToday + cost <= limit;
}

export function parseYouTubeTokenRefreshError(
  status: number,
  bodyJson: { error?: string; error_description?: string }
): { isInvalidGrant: boolean; message: string } {
  const errCode = (bodyJson.error ?? '').toLowerCase();
  const errDesc = (bodyJson.error_description ?? '').toLowerCase();
  const isInvalidGrant =
    errCode === 'invalid_grant' ||
    errDesc.includes('invalid_grant') ||
    errDesc.includes('expired or revoked');

  if (isInvalidGrant) {
    return {
      isInvalidGrant: true,
      message: YOUTUBE_INVALID_GRANT_WARNING,
    };
  }

  return {
    isInvalidGrant: false,
    message:
      bodyJson.error_description ||
      bodyJson.error ||
      `Failed refreshing YouTube access token (HTTP ${status}).`,
  };
}

function assertOAuthConfigured(): { clientId: string; clientSecret: string } {
  if (!serverEnv.youtubeClientId || !serverEnv.youtubeClientSecret) {
    throw new AppError(
      'YOUTUBE_OAUTH_NOT_CONFIGURED',
      'Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in server environment.',
      400
    );
  }
  return {
    clientId: serverEnv.youtubeClientId,
    clientSecret: serverEnv.youtubeClientSecret,
  };
}

export function resolveYouTubeCallbackUri(req?: Request): string {
  const appUrl = process.env.APP_URL?.trim().replace(/\/$/, '');

  if (req) {
    const forwardedHost = req.headers['x-forwarded-host'];
    const rawHost =
      typeof forwardedHost === 'string' && forwardedHost.length > 0
        ? forwardedHost.split(',')[0].trim()
        : req.get('host');

    if (rawHost) {
      const isLocal =
        rawHost.startsWith('localhost') ||
        rawHost.startsWith('127.0.0.1') ||
        rawHost.startsWith('0.0.0.0');

      // If running behind a local proxy (e.g. Cloud Run container forwarding localhost) while APP_URL is set
      if (isLocal && appUrl && appUrl !== 'MY_APP_URL') {
        return `${appUrl}/api/youtube/callback`;
      }

      const forwardedProto = req.headers['x-forwarded-proto'];
      const rawProto =
        typeof forwardedProto === 'string' && forwardedProto.length > 0
          ? forwardedProto.split(',')[0].trim()
          : req.protocol || 'http';
      const proto = isLocal ? rawProto : 'https';
      return `${proto}://${rawHost}/api/youtube/callback`;
    }
  }

  if (appUrl && appUrl !== 'MY_APP_URL') {
    return `${appUrl}/api/youtube/callback`;
  }
  return `http://localhost:${serverEnv.port}/api/youtube/callback`;
}

async function readSecretDoc(): Promise<StoredYoutubeSecret | null> {
  if (!isFirebaseAdminReady()) return null;
  const db = getFirestoreDb();
  const snap = await db
    .collection(FIRESTORE_COLLECTIONS.SECRETS)
    .doc(YOUTUBE_SECRET_DOC)
    .get();
  if (!snap.exists) return null;
  const data = snap.data() ?? {};
  if (typeof data.refreshToken !== 'string' || !data.refreshToken) {
    return null;
  }
  const auditStatus: YouTubeAuditStatus =
    data.auditStatus === 'restricted' || data.auditStatus === 'passed'
      ? data.auditStatus
      : 'unknown';
  const auditWarning = typeof data.auditWarning === 'string' ? data.auditWarning : null;
  const tokenErrorCode = typeof data.tokenErrorCode === 'string' ? data.tokenErrorCode : null;
  const tokenWarning = typeof data.tokenWarning === 'string' ? data.tokenWarning : null;

  cachedAuditStatus = auditStatus;
  cachedAuditWarning = auditWarning;
  cachedTokenErrorCode = tokenErrorCode;
  cachedTokenWarning = tokenWarning;

  return {
    refreshToken: data.refreshToken,
    accessToken: typeof data.accessToken === 'string' ? data.accessToken : undefined,
    accessTokenExpiresAt:
      typeof data.accessTokenExpiresAt === 'number' ? data.accessTokenExpiresAt : undefined,
    channelId: typeof data.channelId === 'string' ? data.channelId : null,
    channelTitle: typeof data.channelTitle === 'string' ? data.channelTitle : null,
    connectedAt: typeof data.connectedAt === 'number' ? data.connectedAt : Date.now(),
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
    auditStatus,
    auditWarning,
    tokenErrorCode,
    tokenWarning,
  };
}

async function writeSecretDoc(secret: StoredYoutubeSecret): Promise<void> {
  const db = getFirestoreDb();
  await db
    .collection(FIRESTORE_COLLECTIONS.SECRETS)
    .doc(YOUTUBE_SECRET_DOC)
    .set(secret);
}

export async function getQuotaUsedToday(nowMs = Date.now()): Promise<number> {
  if (!isFirebaseAdminReady()) return 0;
  const db = getFirestoreDb();
  const dateKey = getTodayQuotaDateKey(nowMs);
  const doc = await db.collection(FIRESTORE_COLLECTIONS.QUOTA).doc(`youtube_${dateKey}`).get();
  if (!doc.exists) return 0;
  const data = doc.data() as Partial<QuotaRecord> | undefined;
  return typeof data?.usedUnits === 'number' ? data.usedUnits : 0;
}

export async function addYouTubeQuotaUsage(units: number, nowMs = Date.now()): Promise<number> {
  if (!isFirebaseAdminReady()) return units;
  const db = getFirestoreDb();
  const dateKey = getTodayQuotaDateKey(nowMs);
  const docRef = db.collection(FIRESTORE_COLLECTIONS.QUOTA).doc(`youtube_${dateKey}`);
  const current = await getQuotaUsedToday(nowMs);
  const nextUsed = current + units;
  await docRef.set({
    dateKey,
    usedUnits: nextUsed,
    updatedAt: nowMs,
  });
  logger.info('Updated YouTube daily quota estimate', {
    dateKey,
    addedUnits: units,
    usedUnits: nextUsed,
    limit: youtubeConfig.dailyStopLimit,
  });
  return nextUsed;
}

export const youtubeAuthService = {
  generateConsentUrl(req: Request): { authUrl: string; redirectUri: string } {
    const { clientId } = assertOAuthConfigured();
    cleanupExpiredStates();

    const state = crypto.randomBytes(20).toString('hex');
    pendingOAuthStates.set(state, Date.now() + 10 * 60_000);

    const redirectUri = resolveYouTubeCallbackUri(req);
    logger.info('Generated YouTube OAuth consent URL', { redirectUri });
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: youtubeConfig.scopes.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
    });

    return {
      authUrl: `${youtubeConfig.authBaseUrl}?${params.toString()}`,
      redirectUri,
    };
  },

  async handleCallback(params: {
    code: string;
    state?: string;
    req: Request;
  }): Promise<{ channelId: string | null; channelTitle: string | null }> {
    const { clientId, clientSecret } = assertOAuthConfigured();
    cleanupExpiredStates();

    if (params.state && pendingOAuthStates.has(params.state)) {
      pendingOAuthStates.delete(params.state);
    }

    const redirectUri = resolveYouTubeCallbackUri(params.req);
    const body = new URLSearchParams({
      code: params.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });

    const tokenRes = await fetchWithRetry(
      youtubeConfig.tokenUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      {
        module: 'youtube-auth',
        provider: 'youtube-oauth',
        timeoutMs: 20_000,
        maxRetries: 2,
      }
    );

    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };

    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new AppError(
        'YOUTUBE_TOKEN_EXCHANGE_FAILED',
        tokenJson.error_description || tokenJson.error || 'Failed exchanging OAuth code.',
        400
      );
    }

    const existing = await readSecretDoc();
    const refreshToken = tokenJson.refresh_token || existing?.refreshToken;
    if (!refreshToken) {
      throw new AppError(
        'YOUTUBE_MISSING_REFRESH_TOKEN',
        'Google did not return a refresh token. Revoke app access in Google Account and reconnect.',
        400
      );
    }

    // Fetch authenticated YouTube channel details
    let channelId: string | null = existing?.channelId ?? null;
    let channelTitle: string | null = existing?.channelTitle ?? null;
    try {
      const chRes = await fetchWithRetry(
        `${youtubeConfig.apiBaseUrl}/channels?part=snippet&mine=true`,
        {
          headers: { Authorization: `Bearer ${tokenJson.access_token}` },
        },
        { module: 'youtube-auth', provider: 'youtube-api', timeoutMs: 15_000, maxRetries: 1 }
      );
      if (chRes.ok) {
        const chJson = (await chRes.json()) as {
          items?: Array<{ id?: string; snippet?: { title?: string } }>;
        };
        const first = chJson.items?.[0];
        if (first) {
          channelId = first.id ?? channelId;
          channelTitle = first.snippet?.title ?? channelTitle;
        }
      }
    } catch {
      // Non-fatal: token was still obtained cleanly
    }

    const now = Date.now();
    cachedTokenErrorCode = null;
    cachedTokenWarning = null;
    await writeSecretDoc({
      refreshToken,
      accessToken: tokenJson.access_token,
      accessTokenExpiresAt: now + (tokenJson.expires_in ?? 3600) * 1000,
      channelId,
      channelTitle,
      connectedAt: existing?.connectedAt ?? now,
      updatedAt: now,
      auditStatus: existing?.auditStatus ?? cachedAuditStatus,
      auditWarning: existing?.auditWarning ?? cachedAuditWarning,
      tokenErrorCode: null,
      tokenWarning: null,
    });

    logger.info('Stored YouTube OAuth tokens securely in secrets/youtube', {
      channelId,
      channelTitle,
    });

    return { channelId, channelTitle };
  },

  async recordAuditStatus(
    auditStatus: YouTubeAuditStatus,
    auditWarning: string | null = null
  ): Promise<void> {
    cachedAuditStatus = auditStatus;
    cachedAuditWarning = auditWarning;

    if (!isFirebaseAdminReady()) return;
    try {
      const secret = await readSecretDoc();
      if (!secret) return;
      await writeSecretDoc({
        ...secret,
        auditStatus,
        auditWarning,
        updatedAt: Date.now(),
      });
    } catch (err) {
      logger.warn('Failed persisting YouTube API audit status', {
        auditStatus,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  async getValidAccessToken(): Promise<{
    accessToken: string;
    channelId: string | null;
    channelTitle: string | null;
  }> {
    const secret = await readSecretDoc();
    if (!secret) {
      throw new PipelineStageError(
        'upload',
        'YouTube account is not connected. Connect YouTube on the Schedules page first.',
        400
      );
    }

    if (
      secret.accessToken &&
      secret.accessTokenExpiresAt &&
      Date.now() < secret.accessTokenExpiresAt - 60_000
    ) {
      return {
        accessToken: secret.accessToken,
        channelId: secret.channelId,
        channelTitle: secret.channelTitle,
      };
    }

    const { clientId, clientSecret } = assertOAuthConfigured();
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: secret.refreshToken,
      grant_type: 'refresh_token',
    });

    const res = await fetchWithRetry(
      youtubeConfig.tokenUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      { module: 'youtube-auth', provider: 'youtube-oauth', timeoutMs: 20_000, maxRetries: 2 }
    );

    const json = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };

    if (!res.ok || !json.access_token) {
      const parsedError = parseYouTubeTokenRefreshError(res.status, json);
      if (parsedError.isInvalidGrant) {
        cachedTokenErrorCode = 'invalid_grant';
        cachedTokenWarning = parsedError.message;
        await writeSecretDoc({
          ...secret,
          accessToken: undefined,
          accessTokenExpiresAt: undefined,
          tokenErrorCode: 'invalid_grant',
          tokenWarning: parsedError.message,
          updatedAt: Date.now(),
        }).catch(() => undefined);
      }
      throw new PipelineStageError('upload', parsedError.message, 401);
    }

    const now = Date.now();
    cachedTokenErrorCode = null;
    cachedTokenWarning = null;
    await writeSecretDoc({
      ...secret,
      accessToken: json.access_token,
      accessTokenExpiresAt: now + (json.expires_in ?? 3600) * 1000,
      tokenErrorCode: null,
      tokenWarning: null,
      updatedAt: now,
    });

    return {
      accessToken: json.access_token,
      channelId: secret.channelId,
      channelTitle: secret.channelTitle,
    };
  },

  async getConnectionStatus(req?: Request): Promise<YouTubeConnectionStatus> {
    const configured = Boolean(serverEnv.youtubeClientId && serverEnv.youtubeClientSecret);
    const [initialSecret, quotaUsedToday] = await Promise.all([
      readSecretDoc(),
      getQuotaUsedToday(),
    ]);

    let secret = initialSecret;
    let tokenHealth: YouTubeConnectionStatus['tokenHealth'] = secret?.refreshToken
      ? secret.tokenErrorCode === 'invalid_grant'
        ? 'invalid_grant'
        : 'ok'
      : 'missing';
    let tokenWarning = secret?.tokenWarning ?? cachedTokenWarning;

    // Proactively verify expired access token once so Testing-mode 7-day invalid_grant surfaces immediately
    if (
      secret?.refreshToken &&
      tokenHealth !== 'invalid_grant' &&
      configured &&
      (!secret.accessToken ||
        !secret.accessTokenExpiresAt ||
        Date.now() >= secret.accessTokenExpiresAt - 60_000)
    ) {
      try {
        await this.getValidAccessToken();
        secret = await readSecretDoc();
        tokenHealth = 'ok';
        tokenWarning = null;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          cachedTokenErrorCode === 'invalid_grant' ||
          msg.includes(YOUTUBE_INVALID_GRANT_WARNING) ||
          msg.toLowerCase().includes('invalid_grant')
        ) {
          tokenHealth = 'invalid_grant';
          tokenWarning = YOUTUBE_INVALID_GRANT_WARNING;
        } else {
          tokenHealth = 'error';
          tokenWarning = msg;
        }
      }
    }

    return {
      connected: Boolean(secret?.refreshToken),
      configured,
      channelId: secret?.channelId ?? null,
      channelTitle: secret?.channelTitle ?? null,
      connectedAt: secret?.connectedAt ?? null,
      quotaUsedToday,
      quotaLimitDaily: youtubeConfig.dailyStopLimit,
      redirectUri: resolveYouTubeCallbackUri(req),
      tokenHealth,
      tokenWarning,
      auditStatus: secret?.auditStatus ?? cachedAuditStatus,
      auditWarning: secret?.auditWarning ?? cachedAuditWarning,
    };
  },

  async disconnect(): Promise<void> {
    cachedTokenErrorCode = null;
    cachedTokenWarning = null;
    cachedAuditStatus = 'unknown';
    cachedAuditWarning = null;
    if (!isFirebaseAdminReady()) return;
    const db = getFirestoreDb();
    await db.collection(FIRESTORE_COLLECTIONS.SECRETS).doc(YOUTUBE_SECRET_DOC).delete();
    logger.info('Disconnected YouTube account and cleared secrets/youtube');
  },
};
