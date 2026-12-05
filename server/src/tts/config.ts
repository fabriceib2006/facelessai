import type { VoiceOption } from '../../../shared/src/index.js';

export const DEEPGRAM_VOICES: VoiceOption[] = [
  {
    id: 'aura-orion-en',
    name: 'Orion (Male · US)',
    gender: 'male',
    languages: ['en'],
    accent: 'American',
    description: 'Deep, authoritative male narrator ideal for history, stoicism, and documentary channels.',
    sampleSentence: 'Every empire rises on discipline, and falls the moment curiosity turns into complacency.',
  },
  {
    id: 'aura-asteria-en',
    name: 'Asteria (Female · US)',
    gender: 'female',
    languages: ['en'],
    accent: 'American',
    description: 'Crisp, engaging female voice suited for explainers, science, and tech storytelling.',
    sampleSentence: 'What happens inside the first three seconds of a video decides whether millions keep watching.',
  },
  {
    id: 'aura-arcas-en',
    name: 'Arcas (Male · US)',
    gender: 'male',
    languages: ['en'],
    accent: 'American',
    description: 'Clear, natural, conversational male narration for finance and productivity.',
    sampleSentence: 'Most people overlook the single compounding habit that silently doubles results every year.',
  },
  {
    id: 'aura-luna-en',
    name: 'Luna (Female · US)',
    gender: 'female',
    languages: ['en'],
    accent: 'American',
    description: 'Warm, calm female narration great for psychology, wellness, and mystery.',
    sampleSentence: 'Notice how quiet the room becomes right before a major realization changes everything.',
  },
  {
    id: 'aura-perseus-en',
    name: 'Perseus (Male · US)',
    gender: 'male',
    languages: ['en'],
    accent: 'American',
    description: 'Energetic, bold male voice tailored for fast-paced facts and sports.',
    sampleSentence: 'In less than sixty seconds, this overlooked strategy completely rewrote the record books.',
  },
  {
    id: 'aura-athena-en',
    name: 'Athena (Female · British)',
    gender: 'female',
    languages: ['en'],
    accent: 'British',
    description: 'Polished British female voice suited for luxury, culture, and deep-dive essays.',
    sampleSentence: 'Behind every timeless masterpiece lies a series of deliberate constraints.',
  },
  {
    id: 'aura-helios-en',
    name: 'Helios (Male · British)',
    gender: 'male',
    languages: ['en'],
    accent: 'British',
    description: 'Refined British male voice ideal for educational and historical narration.',
    sampleSentence: 'At the edge of the known map, early navigators relied on nothing more than starlight and grit.',
  },
  {
    id: 'aura-angus-en',
    name: 'Angus (Male · Irish)',
    gender: 'male',
    languages: ['en'],
    accent: 'Irish',
    description: 'Storytelling Irish male voice with natural warmth and cadence.',
    sampleSentence: 'Some stories survive centuries simply because they refuse to be forgotten.',
  },
  {
    id: 'aura-stella-en',
    name: 'Stella (Female · US)',
    gender: 'female',
    languages: ['en'],
    accent: 'American',
    description: 'Bright, upbeat female voice suited for lifestyle and short-form trivia.',
    sampleSentence: 'Here are three surprising facts hidden right in plain sight.',
  },
  {
    id: 'aura-zeus-en',
    name: 'Zeus (Male · US)',
    gender: 'male',
    languages: ['en'],
    accent: 'American',
    description: 'Commanding, cinematic male voice for dramatic hooks and trailers.',
    sampleSentence: 'One decision changed the course of an entire century.',
  },
  {
    id: 'aura-2-celeste-es',
    name: 'Celeste (Female · Spanish)',
    gender: 'female',
    languages: ['es'],
    accent: 'Spanish',
    description: 'Clear, expressive Spanish female narrator (Deepgram Aura 2).',
    sampleSentence: 'Cada gran descubrimiento comienza con una pregunta que nadie se atrevía a hacer.',
  },
  {
    id: 'aura-2-nestor-es',
    name: 'Néstor (Male · Spanish)',
    gender: 'male',
    languages: ['es'],
    accent: 'Spanish',
    description: 'Steady, authoritative Spanish male narrator (Deepgram Aura 2).',
    sampleSentence: 'La historia recuerda a quienes supieron esperar el momento exacto.',
  },
];

export const ttsConfig = {
  speakEndpoint: process.env.DEEPGRAM_TTS_URL?.trim() || 'https://api.deepgram.com/v1/speak',
  defaultVoiceId: process.env.DEEPGRAM_DEFAULT_VOICE?.trim() || 'aura-orion-en',
  outputExtension: 'mp3' as const,
  timeoutMs: 45_000,
};

export function findVoiceOption(voiceId: string): VoiceOption | undefined {
  return DEEPGRAM_VOICES.find((v) => v.id === voiceId);
}

export function isVoiceCompatibleWithLanguage(voiceId: string, channelLanguage: string): boolean {
  const normalizedLang = channelLanguage.trim().toLowerCase().split(/[-_]/)[0] || 'en';
  const voice = findVoiceOption(voiceId);
  if (voice) {
    return voice.languages.includes(normalizedLang);
  }
  // Heuristic fallback for custom Deepgram Aura voice IDs ending in -en / -es / etc.
  const suffixMatch = voiceId.trim().toLowerCase().match(/-([a-z]{2})$/);
  if (suffixMatch?.[1]) {
    return suffixMatch[1] === normalizedLang;
  }
  return normalizedLang === 'en';
}
