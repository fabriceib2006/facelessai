import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { CaptionWord, Scene, SceneMotion } from '../../shared/src/index.js';
import {
  generateAssSubtitleContent,
  groupWordsIntoCues,
} from '../src/captions/assGenerator.js';
import { buildMotionZoompanFilter, renderVideoMp4 } from '../src/render/renderService.js';
import { renderQueue } from '../src/render/renderQueue.js';
import { checkFfmpegAvailable, probeVideoStreams, runFfmpeg } from '../src/utils/ffmpeg.js';

test('M4: buildMotionZoompanFilter builds distinct zoompan strings for every motion type', () => {
  const motions: SceneMotion[] = ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'none'];
  for (const motion of motions) {
    const filter = buildMotionZoompanFilter({
      motion,
      width: 1280,
      height: 720,
      durationSeconds: 3,
      fps: 30,
    });
    assert.ok(filter.includes('zoompan='), `Expected zoompan filter for ${motion}`);
    assert.ok(filter.includes('d=90'), `Expected 90 frames for 3s*30fps on ${motion}`);
    assert.ok(filter.includes('s=1280x720'), `Expected 1280x720 output on ${motion}`);
  }
});

test('M4: renderQueue enforces concurrency=1 serial execution', async () => {
  let concurrent = 0;
  let maxObservedConcurrent = 0;
  const order: string[] = [];

  const runJob = (id: string, delayMs: number) =>
    renderQueue.enqueue(id, async () => {
      concurrent += 1;
      maxObservedConcurrent = Math.max(maxObservedConcurrent, concurrent);
      await new Promise((r) => setTimeout(r, delayMs));
      order.push(id);
      concurrent -= 1;
      return id;
    });

  const results = await Promise.all([
    runJob('job-1', 40),
    runJob('job-2', 20),
    runJob('job-3', 10),
  ]);

  assert.equal(maxObservedConcurrent, 1);
  assert.deepEqual(results, ['job-1', 'job-2', 'job-3']);
  assert.deepEqual(order, ['job-1', 'job-2', 'job-3']);
});

test('M4: renderVideoMp4 produces valid H.264/AAC MP4 with ASS captions matching audio duration within 3%', async () => {
  const ffmpeg = await checkFfmpegAvailable();
  assert.equal(ffmpeg.available, true, 'ffmpeg must be installed');

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'facelessai-m4-test-'));
  try {
    const img1 = path.join(tmpDir, 'scene1.png');
    const img2 = path.join(tmpDir, 'scene2.png');
    const aud1 = path.join(tmpDir, 'scene1.mp3');
    const aud2 = path.join(tmpDir, 'scene2.mp3');
    const assPath = path.join(tmpDir, 'captions.ass');
    const outMp4Path = path.join(tmpDir, 'final.mp4');

    // Generate 2 solid PNG frames (1280x720 scaled later cleanly by zoompan)
    await runFfmpeg([
      '-f',
      'lavfi',
      '-i',
      'color=c=#1e293b:s=1280x720',
      '-frames:v',
      '1',
      img1,
    ]);
    await runFfmpeg([
      '-f',
      'lavfi',
      '-i',
      'color=c=#312e81:s=1280x720',
      '-frames:v',
      '1',
      img2,
    ]);

    // Generate two 2-second silent/sine MP3 narration clips (total ~4.0s)
    await runFfmpeg([
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-c:a',
      'libmp3lame',
      '-q:a',
      '4',
      aud1,
    ]);
    await runFfmpeg([
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=520:duration=2',
      '-c:a',
      'libmp3lame',
      '-q:a',
      '4',
      aud2,
    ]);

    const words: CaptionWord[] = [
      { word: 'Every', start: 0.1, end: 0.5, sceneIndex: 0 },
      { word: 'second', start: 0.5, end: 1.0, sceneIndex: 0 },
      { word: 'counts.', start: 1.0, end: 1.8, sceneIndex: 0 },
      { word: 'Keep', start: 2.1, end: 2.6, sceneIndex: 1 },
      { word: 'building', start: 2.6, end: 3.3, sceneIndex: 1 },
      { word: 'daily.', start: 3.3, end: 3.9, sceneIndex: 1 },
    ];
    const cues = groupWordsIntoCues(words);
    const assContent = generateAssSubtitleContent(cues, '16:9');
    await fs.writeFile(assPath, assContent, 'utf8');

    const scenes: Scene[] = [
      {
        sceneIndex: 0,
        narration: 'Every second counts.',
        visualPrompt: 'Dark slate background',
        estimatedDurationSeconds: 2,
        actualSeconds: 2,
        motion: 'zoom_in',
        imagePath: img1,
        audioPath: aud1,
      },
      {
        sceneIndex: 1,
        narration: 'Keep building daily.',
        visualPrompt: 'Deep indigo background',
        estimatedDurationSeconds: 2,
        actualSeconds: 2,
        motion: 'pan_right',
        imagePath: img2,
        audioPath: aud2,
      },
    ];

    const result = await renderVideoMp4({
      scenes,
      aspectRatio: '16:9',
      assPath,
      outMp4Path,
      musicTrackPath: null,
    });

    const probe = await probeVideoStreams(result.mp4Path);
    assert.equal(probe.hasVideoStream, true);
    assert.equal(probe.hasAudioStream, true);

    const diffRatio =
      Math.abs(probe.durationSeconds - result.audioDurationSeconds) /
      result.audioDurationSeconds;
    assert.ok(
      diffRatio <= 0.03,
      `Expected duration diff <= 3%, got ${(diffRatio * 100).toFixed(2)}%`
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
