import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const renderConfig = {
  fps: 30,
  crossfadeSeconds: 0.3,
  crf: 20,
  preset: 'veryfast',
  threads: 2,
  pixelFormat: 'yuv420p',
  audioBitrate: '192k',
  musicVolumeDb: '-20dB',
  durationToleranceRatio: 0.03, // 3% max difference between video & audio
  musicAssetsDir: path.resolve(__dirname, '../../../server/assets/music'),
  timeoutMs: 600_000,
};
