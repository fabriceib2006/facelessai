import type { AspectRatio } from '../../../shared/src/index.js';

export const captionsConfig = {
  deepgramListenUrl:
    process.env.DEEPGRAM_STT_URL?.trim() || 'https://api.deepgram.com/v1/listen',
  deepgramSttModel: process.env.DEEPGRAM_STT_MODEL?.trim() || 'nova-2',
  timeoutMs: 45_000,
  minWordsPerLine: 2,
  maxWordsPerLine: 4,
  minAlignmentSimilarityRatio: 0.25,
  assStyle: {
    fontName: 'DejaVu Sans',
    fontSize16x9: 74,
    fontSize9x16: 82,
    // ASS colors are &HAABBGGRR
    highlightColor: '&H0000FFFF', // Yellow (PrimaryColour for \k karaoke fill)
    baseColor: '&H00FFFFFF',      // White (SecondaryColour before spoken)
    outlineColor: '&H00000000',   // Black outline
    backColor: '&H80000000',      // Semi-transparent shadow
    outlineWidth: 5,
    shadowDepth: 3,
    marginL: 60,
    marginR: 60,
    marginL9x16: 80,
    marginR9x16: 160, // Avoid right-edge YouTube Shorts action overlay
    marginV16x9: 100, // Bottom third for 16:9
    marginV9x16: 400, // Avoid bottom 20% (384px on 1920h) while centered (Alignment=5)
  },
};

export function getAssPlayRes(aspectRatio: AspectRatio = '16:9'): {
  playResX: number;
  playResY: number;
  alignment: number;
  fontSize: number;
  marginL: number;
  marginR: number;
  marginV: number;
} {
  if (aspectRatio === '9:16') {
    return {
      playResX: 1080,
      playResY: 1920,
      alignment: 5, // Middle-center inside Shorts safe zone
      fontSize: captionsConfig.assStyle.fontSize9x16,
      marginL: captionsConfig.assStyle.marginL9x16,
      marginR: captionsConfig.assStyle.marginR9x16,
      marginV: captionsConfig.assStyle.marginV9x16,
    };
  }
  return {
    playResX: 1920,
    playResY: 1080,
    alignment: 2, // Bottom-center for 16:9
    fontSize: captionsConfig.assStyle.fontSize16x9,
    marginL: captionsConfig.assStyle.marginL,
    marginR: captionsConfig.assStyle.marginR,
    marginV: captionsConfig.assStyle.marginV16x9,
  };
}
