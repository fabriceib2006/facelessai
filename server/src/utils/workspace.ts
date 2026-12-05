import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createLogger } from './logger.js';

const logger = createLogger('workspace');
const BASE_TEMP_DIR = path.join(os.tmpdir(), 'facelessai');
const RETENTION_MS = 48 * 60 * 60 * 1000;

export function getBaseWorkspaceDir(): string {
  return BASE_TEMP_DIR;
}

export function getVideoWorkspaceDir(videoId: string): string {
  const safeId = videoId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(BASE_TEMP_DIR, safeId);
}

export async function ensureVideoWorkspace(videoId: string): Promise<{
  root: string;
  audioDir: string;
  imagesDir: string;
  captionsDir: string;
  renderDir: string;
}> {
  const root = getVideoWorkspaceDir(videoId);
  const audioDir = path.join(root, 'audio');
  const imagesDir = path.join(root, 'images');
  const captionsDir = path.join(root, 'captions');
  const renderDir = path.join(root, 'render');

  await Promise.all([
    fs.mkdir(audioDir, { recursive: true }),
    fs.mkdir(imagesDir, { recursive: true }),
    fs.mkdir(captionsDir, { recursive: true }),
    fs.mkdir(renderDir, { recursive: true }),
  ]);

  return { root, audioDir, imagesDir, captionsDir, renderDir };
}

export async function fileExistsNonEmpty(filePath: string | undefined | null): Promise<boolean> {
  if (!filePath) return false;
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

export async function cleanupVideoWorkspace(videoId: string): Promise<void> {
  const dir = getVideoWorkspaceDir(videoId);
  try {
    await fs.rm(dir, { recursive: true, force: true });
    logger.info('Cleaned up video temp workspace', { videoId, dir });
  } catch (error) {
    logger.warn('Failed cleaning up video temp workspace', {
      videoId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function cleanupExpiredWorkspaces(maxAgeMs = RETENTION_MS): Promise<number> {
  let removed = 0;
  try {
    await fs.mkdir(BASE_TEMP_DIR, { recursive: true });
    const entries = await fs.readdir(BASE_TEMP_DIR, { withFileTypes: true });
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.join(BASE_TEMP_DIR, entry.name);
      try {
        const stat = await fs.stat(fullPath);
        if (now - stat.mtimeMs > maxAgeMs) {
          await fs.rm(fullPath, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        // Ignore individual stat/rm errors
      }
    }
    if (removed > 0) {
      logger.info('Cleaned up expired temp video workspaces (>48h)', { removed });
    }
  } catch (error) {
    logger.warn('Failed scanning temp workspace for cleanup', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return removed;
}
