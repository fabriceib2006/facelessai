import type { AspectRatio } from '../../../shared/src/index.js';

export const PREFERRED_NVIDIA_IMAGE_MODELS: string[] = [
  'black-forest-labs/flux.1-dev',
  'black-forest-labs/flux.1-schnell',
  'stabilityai/stable-diffusion-xl-base-1.0',
  'stabilityai/stable-diffusion-3-medium',
];

export const PREFERRED_GEMINI_IMAGE_MODELS: string[] = [
  'gemini-3.1-flash-lite-image',
  'gemini-2.5-flash-image',
];

export const imagesConfig = {
  nvidiaImageBaseUrl:
    process.env.NVIDIA_IMAGE_BASE_URL?.trim() || 'https://ai.api.nvidia.com/v1/genai',
  nvidiaDefaultModel:
    process.env.NVIDIA_IMAGE_MODEL?.trim() || 'black-forest-labs/flux.1-dev',
  preferredNvidiaModels: PREFERRED_NVIDIA_IMAGE_MODELS,
  geminiDefaultImageModel:
    process.env.GEMINI_IMAGE_MODEL?.trim() || 'gemini-3.1-flash-lite-image',
  preferredGeminiImageModels: PREFERRED_GEMINI_IMAGE_MODELS,
  fixedNegativePrompt:
    'text, watermark, logo, distorted hands, blurry, deformed, low quality, signature, frame',
  timeoutMs: 90_000,
  thumbnailMaxBytes: 2 * 1024 * 1024, // 2 MB
};

export function getTargetDimensions(aspectRatio: AspectRatio = '16:9'): {
  requestWidth: number;
  requestHeight: number;
  targetWidth: number;
  targetHeight: number;
} {
  if (aspectRatio === '9:16') {
    return {
      requestWidth: 768,
      requestHeight: 1344,
      targetWidth: 1080,
      targetHeight: 1920,
    };
  }
  return {
    requestWidth: 1344,
    requestHeight: 768,
    targetWidth: 1920,
    targetHeight: 1080,
  };
}

export function buildSceneImagePrompt(params: {
  styleGuide?: string;
  channelConsistencyNotes?: string;
  sceneConsistencyNotes?: string;
  sceneVisualPrompt: string;
}): string {
  const parts: string[] = [];
  if (params.styleGuide?.trim()) {
    parts.push(params.styleGuide.trim());
  }
  const notes = [params.channelConsistencyNotes?.trim(), params.sceneConsistencyNotes?.trim()]
    .filter(Boolean)
    .join(', ');
  if (notes) {
    parts.push(notes);
  }
  parts.push(params.sceneVisualPrompt.trim());
  return parts.join(', ');
}
