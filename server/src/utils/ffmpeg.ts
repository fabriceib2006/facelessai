import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createLogger } from './logger.js';

const execFileAsync = promisify(execFile);
const logger = createLogger('ffmpeg-util');

export interface FfmpegAvailability {
  available: boolean;
  version: string | null;
}

export interface VideoProbeSummary {
  durationSeconds: number;
  hasVideoStream: boolean;
  hasAudioStream: boolean;
  width: number | null;
  height: number | null;
}

export async function checkFfmpegAvailable(): Promise<FfmpegAvailability> {
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version'], { timeout: 5000 });
    const firstLine = stdout.split('\n')[0]?.trim() || 'ffmpeg available';
    return { available: true, version: firstLine };
  } catch {
    return { available: false, version: null };
  }
}

export async function runFfmpeg(args: string[], timeoutMs = 300_000): Promise<void> {
  const startedAt = Date.now();
  try {
    await execFileAsync('ffmpeg', ['-y', ...args], {
      timeout: timeoutMs,
      maxBuffer: 10 * 1024 * 1024,
    });
    logger.info('FFmpeg command completed', {
      durationMs: Date.now() - startedAt,
      result: 'ok',
    });
  } catch (error) {
    const err = error as { stderr?: string; message?: string };
    const detail = err.stderr?.split('\n').slice(-6).join(' | ') || err.message || String(error);
    logger.error('FFmpeg command failed', {
      durationMs: Date.now() - startedAt,
      result: 'error',
      detail,
    });
    throw new Error(`FFmpeg failed: ${detail}`);
  }
}

export async function probeAudioDuration(filePath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { timeout: 15_000 }
    );
    const parsed = Number.parseFloat(stdout.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new Error(`Invalid duration returned by ffprobe: "${stdout.trim()}"`);
    }
    return Math.round(parsed * 1000) / 1000;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(`ffprobe audio duration check failed for ${filePath}: ${msg}`);
  }
}

export async function probeVideoStreams(filePath: string): Promise<VideoProbeSummary> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration:stream=codec_type,width,height',
      '-of',
      'json',
      filePath,
    ],
    { timeout: 15_000 }
  );

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
  };

  const durationSeconds = Number.parseFloat(parsed.format?.duration ?? '0');
  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  return {
    durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : 0,
    hasVideoStream: Boolean(videoStream),
    hasAudioStream: Boolean(audioStream),
    width: videoStream?.width ?? null,
    height: videoStream?.height ?? null,
  };
}
