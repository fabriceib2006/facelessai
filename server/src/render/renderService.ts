import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_CHANNEL_FORMAT,
  type AspectRatio,
  type Scene,
  type SceneMotion,
  type Video,
} from '../../../shared/src/index.js';
import { channelsRepo, videosRepo } from '../db/repositories/index.js';
import { NotFoundError, PipelineStageError } from '../utils/errors.js';
import { probeAudioDuration, probeVideoStreams, runFfmpeg } from '../utils/ffmpeg.js';
import { createLogger } from '../utils/logger.js';
import { ensureVideoWorkspace, fileExistsNonEmpty } from '../utils/workspace.js';
import { renderConfig } from './config.js';

const logger = createLogger('render-service');

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac']);

export async function findOptionalMusicTrack(): Promise<string | null> {
  try {
    const entries = await fs.readdir(renderConfig.musicAssetsDir, { withFileTypes: true });
    const track = entries.find(
      (e) => e.isFile() && AUDIO_EXTENSIONS.has(path.extname(e.name).toLowerCase())
    );
    return track ? path.join(renderConfig.musicAssetsDir, track.name) : null;
  } catch {
    return null;
  }
}

function escapeFfmpegFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

export function buildMotionZoompanFilter(params: {
  motion: SceneMotion;
  width: number;
  height: number;
  durationSeconds: number;
  fps: number;
}): string {
  const frames = Math.max(1, Math.round(params.durationSeconds * params.fps));
  const w = params.width;
  const h = params.height;
  // Scale up 1.5x before zoompan so sub-pixel panning/zooming is crisp without jitter
  const scaleUpW = Math.round(w * 1.5);
  const scaleUpH = Math.round(h * 1.5);

  let zoomExpr = '1.0';
  let xExpr = 'iw/2-(iw/zoom/2)';
  let yExpr = 'ih/2-(ih/zoom/2)';

  switch (params.motion) {
    case 'zoom_in':
      zoomExpr = `min(zoom+0.0012,1.22)`;
      break;
    case 'zoom_out':
      zoomExpr = `if(lte(zoom,1.0),1.22,max(1.0,zoom-0.0012))`;
      break;
    case 'pan_left':
      zoomExpr = '1.15';
      xExpr = `max(0,(iw-iw/zoom)*(1-on/${frames}))`;
      break;
    case 'pan_right':
      zoomExpr = '1.15';
      xExpr = `min(iw-iw/zoom,(iw-iw/zoom)*(on/${frames}))`;
      break;
    case 'none':
    default:
      zoomExpr = '1.0';
      break;
  }

  return [
    `scale=${scaleUpW}:${scaleUpH}:force_original_aspect_ratio=increase`,
    `crop=${scaleUpW}:${scaleUpH}`,
    `zoompan=z='${zoomExpr}':x='${xExpr}':y='${yExpr}':d=${frames}:s=${w}x${h}:fps=${params.fps}`,
    'setsar=1',
    'format=yuv420p',
  ].join(',');
}

export async function renderVideoMp4(params: {
  scenes: Scene[];
  aspectRatio: AspectRatio;
  assPath?: string;
  outMp4Path: string;
  musicTrackPath?: string | null;
}): Promise<{
  mp4Path: string;
  durationSeconds: number;
  audioDurationSeconds: number;
}> {
  if (params.scenes.length === 0) {
    throw new PipelineStageError('render', 'No scenes available to render.', 400);
  }

  const width = params.aspectRatio === '9:16' ? 1080 : 1920;
  const height = params.aspectRatio === '9:16' ? 1920 : 1080;
  const fps = renderConfig.fps;
  const fade = renderConfig.crossfadeSeconds;

  const workDir = path.dirname(params.outMp4Path);
  const narrationPath = path.join(workDir, 'narration_concat.mp3');
  const mixedAudioPath = path.join(workDir, 'audio_mixed.aac');
  const silentVideoPath = path.join(workDir, 'video_silent.mp4');

  // 1. Validate scene inputs and collect exact durations
  const sceneDurations: number[] = [];
  for (let i = 0; i < params.scenes.length; i += 1) {
    const s = params.scenes[i];
    if (!s.imagePath || !(await fileExistsNonEmpty(s.imagePath))) {
      throw new PipelineStageError('render', `Missing image for scene ${s.sceneIndex}.`, 400);
    }
    if (!s.audioPath || !(await fileExistsNonEmpty(s.audioPath))) {
      throw new PipelineStageError('render', `Missing audio for scene ${s.sceneIndex}.`, 400);
    }
    const dur =
      typeof s.actualSeconds === 'number' && s.actualSeconds > 0
        ? s.actualSeconds
        : await probeAudioDuration(s.audioPath);
    sceneDurations.push(dur);
  }

  // 2. Concatenate scene narration audio files
  if (params.scenes.length === 1) {
    await fs.copyFile(params.scenes[0].audioPath!, narrationPath);
  } else {
    const audioInputs: string[] = [];
    const concatRefs: string[] = [];
    for (let i = 0; i < params.scenes.length; i += 1) {
      audioInputs.push('-i', params.scenes[i].audioPath!);
      concatRefs.push(`[${i}:a]`);
    }
    await runFfmpeg([
      ...audioInputs,
      '-filter_complex',
      `${concatRefs.join('')}concat=n=${params.scenes.length}:v=0:a=1[aout]`,
      '-map',
      '[aout]',
      '-c:a',
      'libmp3lame',
      '-q:a',
      '2',
      narrationPath,
    ]);
  }

  const audioDurationSeconds = await probeAudioDuration(narrationPath);

  // 3. Mix optional royalty-free music at -20dB under voice narration
  const musicPath =
    params.musicTrackPath !== undefined ? params.musicTrackPath : await findOptionalMusicTrack();
  if (musicPath && (await fileExistsNonEmpty(musicPath))) {
    logger.info('Mixing background music track at -20dB', { musicPath });
    await runFfmpeg([
      '-i',
      narrationPath,
      '-stream_loop',
      '-1',
      '-i',
      musicPath,
      '-filter_complex',
      `[1:a]volume=${renderConfig.musicVolumeDb}[bg];[0:a][bg]amix=inputs=2:duration=first:dropout_transition=2[aout]`,
      '-map',
      '[aout]',
      '-c:a',
      'aac',
      '-b:a',
      renderConfig.audioBitrate,
      mixedAudioPath,
    ]);
  } else {
    await runFfmpeg([
      '-i',
      narrationPath,
      '-c:a',
      'aac',
      '-b:a',
      renderConfig.audioBitrate,
      mixedAudioPath,
    ]);
  }

  // 4. Build video stream per scene with zoompan + xfade crossfades
  const videoInputs: string[] = [];
  const filterSteps: string[] = [];
  const defaultMotions: SceneMotion[] = ['zoom_in', 'pan_right', 'zoom_out', 'pan_left'];

  for (let i = 0; i < params.scenes.length; i += 1) {
    const s = params.scenes[i];
    const isLast = i === params.scenes.length - 1;
    const baseDur = sceneDurations[i];
    const canFadeOut = !isLast && baseDur > fade * 2;
    const clipDuration = canFadeOut ? baseDur + fade : baseDur;
    const motion = s.motion ?? defaultMotions[i % defaultMotions.length];

    videoInputs.push('-i', s.imagePath!);
    const zoomFilter = buildMotionZoompanFilter({
      motion,
      width,
      height,
      durationSeconds: clipDuration,
      fps,
    });
    filterSteps.push(`[${i}:v]${zoomFilter}[v${i}]`);
  }

  let finalVideoLabel = '[v0]';
  if (params.scenes.length > 1) {
    let runningOffset = 0;
    let prevLabel = '[v0]';
    for (let i = 1; i < params.scenes.length; i += 1) {
      runningOffset += sceneDurations[i - 1];
      const outLabel = i === params.scenes.length - 1 ? '[vxf]' : `[vx${i}]`;
      const prevBaseDur = sceneDurations[i - 1];
      const effectiveFade = prevBaseDur > fade * 2 ? fade : 0.05;
      const offset = Math.max(0, Math.round((runningOffset - (prevBaseDur > fade * 2 ? 0 : effectiveFade)) * 1000) / 1000);
      filterSteps.push(
        `${prevLabel}[v${i}]xfade=transition=fade:duration=${effectiveFade}:offset=${offset}${outLabel}`
      );
      prevLabel = outLabel;
    }
    finalVideoLabel = '[vxf]';
  }

  // Burn in ASS captions if available
  if (params.assPath && (await fileExistsNonEmpty(params.assPath))) {
    const escapedAss = escapeFfmpegFilterPath(params.assPath);
    filterSteps.push(`${finalVideoLabel}ass='${escapedAss}'[vout]`);
    finalVideoLabel = '[vout]';
  }

  await runFfmpeg(
    [
      ...videoInputs,
      '-filter_complex',
      filterSteps.join(';'),
      '-map',
      finalVideoLabel,
      '-r',
      String(fps),
      '-c:v',
      'libx264',
      '-preset',
      renderConfig.preset,
      '-crf',
      String(renderConfig.crf),
      '-pix_fmt',
      renderConfig.pixelFormat,
      '-threads',
      String(renderConfig.threads),
      silentVideoPath,
    ],
    renderConfig.timeoutMs
  );

  // 5. Mux video + mixed audio with +faststart
  await runFfmpeg([
    '-i',
    silentVideoPath,
    '-i',
    mixedAudioPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'copy',
    '-c:a',
    'copy',
    '-shortest',
    '-movflags',
    '+faststart',
    params.outMp4Path,
  ]);

  // Clean up intermediate temp files in renderDir
  await Promise.all([
    fs.rm(narrationPath, { force: true }),
    fs.rm(mixedAudioPath, { force: true }),
    fs.rm(silentVideoPath, { force: true }),
  ]);

  // 6. Validate final MP4 with ffprobe
  const probe = await probeVideoStreams(params.outMp4Path);
  if (!probe.hasVideoStream || !probe.hasAudioStream) {
    throw new PipelineStageError(
      'render',
      `Rendered MP4 failed stream validation (video=${probe.hasVideoStream}, audio=${probe.hasAudioStream}).`
    );
  }

  const diffRatio =
    audioDurationSeconds > 0
      ? Math.abs(probe.durationSeconds - audioDurationSeconds) / audioDurationSeconds
      : 0;
  if (diffRatio > renderConfig.durationToleranceRatio) {
    throw new PipelineStageError(
      'render',
      `Rendered MP4 duration (${probe.durationSeconds.toFixed(2)}s) differs by ${(
        diffRatio * 100
      ).toFixed(1)}% from audio (${audioDurationSeconds.toFixed(2)}s).`
    );
  }

  return {
    mp4Path: params.outMp4Path,
    durationSeconds: Math.round(probe.durationSeconds * 100) / 100,
    audioDurationSeconds: Math.round(audioDurationSeconds * 100) / 100,
  };
}

export const renderService = {
  async renderVideo(videoId: string, options: { force?: boolean } = {}): Promise<Video> {
    const video = await videosRepo.getById(videoId);
    if (!video) {
      throw new NotFoundError(`Video "${videoId}" not found.`);
    }
    if (!video.scenes || video.scenes.length === 0) {
      throw new PipelineStageError('render', 'Video has no scenes to render.', 400);
    }

    const workspace = await ensureVideoWorkspace(videoId);
    const outMp4Path = path.join(workspace.renderDir, 'final.mp4');

    if (
      !options.force &&
      video.outputMp4Path &&
      (await fileExistsNonEmpty(video.outputMp4Path))
    ) {
      logger.info('Skipping render stage (idempotent resume)', { videoId });
      return video;
    }

    const channel = await channelsRepo.getById(video.channelId);
    const isShort = (channel?.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';
    const aspectRatio: AspectRatio = isShort ? '9:16' : (channel?.aspectRatio ?? '16:9');

    await videosRepo.update(videoId, {
      status: 'generating',
      failedStage: null,
      error: null,
      progress: {
        stage: 'render',
        percent: 10,
        message: 'Rendering H.264 MP4 with FFmpeg (zoompan, crossfades, ASS captions)...',
        updatedAt: Date.now(),
      },
    });

    try {
      const result = await renderVideoMp4({
        scenes: video.scenes,
        aspectRatio,
        assPath: video.captions?.assPath,
        outMp4Path,
      });

      const updated = await videosRepo.update(videoId, {
        status: 'ready',
        outputMp4Path: result.mp4Path,
        actualTotalSeconds: result.durationSeconds,
        renderedAt: Date.now(),
        failedStage: null,
        error: null,
        progress: {
          stage: 'render',
          percent: 100,
          message: `Render complete (${result.durationSeconds.toFixed(1)}s MP4 ready)`,
          updatedAt: Date.now(),
        },
      });

      logger.info('Completed MP4 render', {
        videoId,
        durationSeconds: result.durationSeconds,
      });

      return updated;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      await videosRepo.update(videoId, {
        status: 'failed',
        failedStage: 'render',
        error: `[render] ${msg}`,
        progress: {
          stage: 'render',
          percent: 0,
          message: `Failed at render: ${msg}`,
          updatedAt: Date.now(),
        },
      });
      if (error instanceof PipelineStageError) throw error;
      throw new PipelineStageError('render', msg);
    }
  },
};
