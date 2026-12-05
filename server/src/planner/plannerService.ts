import type { z } from 'zod';
import {
  DEFAULT_CHANNEL_FORMAT,
  SHORT_MAX_LENGTH_SECONDS,
  type Channel,
  type PlanVideoRequest,
  type PlanVideoResponse,
  type Scene,
  type SuggestStyleRequest,
  type SuggestStyleResponse,
  type SuggestTopicsResponse,
  type TopicSuggestion,
  type VideoPlan,
} from '../../../shared/src/index.js';
import { analyticsService } from '../analytics/analyticsService.js';
import { channelsRepo, schedulesRepo, videosRepo } from '../db/repositories/index.js';
import {
  DEEPGRAM_VOICES,
  findVoiceOption,
  isVoiceCompatibleWithLanguage,
  ttsConfig,
} from '../tts/config.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { plannerConfig } from './config.js';
import { executeLlmPrompt } from './llmRunner.js';
import {
  StyleSuggestionZodSchema,
  TopicSuggestionsZodSchema,
  VideoPlanZodSchema,
  type ValidatedStyleSuggestion,
  type ValidatedTopicSuggestions,
  type ValidatedVideoPlan,
} from './schema.js';

const logger = createLogger('planner-service');

function extractJsonFromText(raw: string): unknown {
  let cleaned = raw.trim();

  // Strip markdown code fences if present (```json ... ``` or ``` ... ```)
  const codeBlockMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (codeBlockMatch?.[1]) {
    cleaned = codeBlockMatch[1].trim();
  } else {
    // If wrapped in commentary, extract between first { and last }
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      cleaned = cleaned.slice(firstBrace, lastBrace + 1).trim();
    }
  }

  return JSON.parse(cleaned);
}

async function generateWithZodValidation<T>(
  systemPrompt: string,
  initialUserPrompt: string,
  schema: z.ZodType<T>,
  schemaName: string
): Promise<{ data: T; provider: string; model: string }> {
  let currentUserPrompt = initialUserPrompt;
  let lastError: string | null = null;

  for (let attempt = 0; attempt <= plannerConfig.maxValidationRetries; attempt += 1) {
    if (attempt > 0) {
      logger.warn(
        `Retrying ${schemaName} generation due to validation error (attempt ${attempt}/${plannerConfig.maxValidationRetries})`
      );
    }

    const { content, provider, model } = await executeLlmPrompt(systemPrompt, currentUserPrompt);

    try {
      const parsedJson = extractJsonFromText(content);
      const validationResult = schema.safeParse(parsedJson);

      if (validationResult.success) {
        logger.info(
          `Successfully validated ${schemaName} with Zod on attempt ${attempt} (${provider}/${model})`
        );
        return {
          data: validationResult.data,
          provider,
          model,
        };
      }

      const issues = validationResult.error.issues
        .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
        .join('; ');
      lastError = `Validation errors: ${issues}`;
      logger.warn(`${schemaName} validation failed on attempt ${attempt}: ${issues}`);

      currentUserPrompt = `The previous JSON response did not match the required schema.\nValidation Errors:\n${issues}\n\nYour previous output:\n${content}\n\nPlease fix the validation errors and return ONLY the corrected, strictly valid raw JSON object. Do not output markdown code fences or conversational text.`;
    } catch (parseError) {
      const msg = parseError instanceof Error ? parseError.message : String(parseError);
      lastError = `JSON syntax error: ${msg}`;
      logger.warn(`${schemaName} JSON parsing failed on attempt ${attempt}: ${msg}`);

      currentUserPrompt = `Your previous output was not valid JSON (${msg}).\n\nYour previous output:\n${content}\n\nPlease output ONLY strictly valid JSON adhering to the schema, with properly closed brackets and escaped quotes.`;
    }
  }

  throw new ValidationError(
    `Failed generating valid ${schemaName} after ${plannerConfig.maxValidationRetries} retries. ${lastError}`
  );
}

export const plannerService = {
  async planVideo(req: PlanVideoRequest): Promise<PlanVideoResponse> {
    const channel = await channelsRepo.getById(req.channelId);
    if (!channel) {
      throw new NotFoundError(`Channel "${req.channelId}" not found.`);
    }

    const format = channel.format ?? DEFAULT_CHANNEL_FORMAT;
    const isShort = format === 'short';

    // Determine targetLengthSeconds: explicit req -> active schedule -> default (30s for Shorts, 60s for Long)
    let targetLengthSeconds = req.targetLengthSeconds;
    if (!targetLengthSeconds || targetLengthSeconds < 5) {
      const schedules = await schedulesRepo.list(channel.id);
      const activeSchedule = schedules.find((s) => s.active) ?? schedules[0];
      targetLengthSeconds = activeSchedule?.videoLengthSeconds ?? (isShort ? 30 : 60);
    }
    targetLengthSeconds = Math.round(targetLengthSeconds);
    if (isShort) {
      targetLengthSeconds = Math.min(SHORT_MAX_LENGTH_SECONDS, Math.max(5, targetLengthSeconds));
    }

    const approxWords = Math.round(targetLengthSeconds * 2.3);
    const minScenes = isShort ? Math.max(3, Math.ceil(targetLengthSeconds / 4)) : 4;
    const maxScenes = isShort ? Math.max(minScenes, Math.floor(targetLengthSeconds / 2)) : 12;
    const performanceContext = await analyticsService.buildPlannerPerformanceContext(channel.id);

    const systemPrompt = `You are an expert YouTube faceless video producer and scriptwriter${
      isShort ? ' specializing in viral vertical YouTube Shorts' : ''
    }.
You produce viral, high-retention video plans including an optimized title, YouTube description, full spoken voiceover script, and scene-by-scene visual descriptions.
You MUST output ONLY a valid JSON object matching this schema:
{
  "topic": string,
  "title": string,
  "description": string,
  "targetLengthSeconds": integer,
  "estimatedTotalSeconds": number,
  "fullScript": string,
  "thumbnailImagePrompt": string,
  "thumbnailText": string,
  "tags": string[],
  "scenes": [
    {
      "sceneIndex": integer,
      "narration": string,
      "visualPrompt": string,
      "estimatedDurationSeconds": number,
      "textOverlay": string,
      "sceneType": "image" | "text_card" | "stat_callout",
      "motion": "zoom_in" | "zoom_out" | "pan_left" | "pan_right" | "none"
    }
  ]
}`;

    const pacingRequirements = isShort
      ? `2. "scenes": FAST SHORTS PACING — split into ${minScenes} to ${maxScenes} punchy visual scenes, with a new scene every 2 to 4 seconds (each scene estimatedDurationSeconds strictly between 2 and 4 seconds).
3. Scene 1 MUST deliver an immediate spoken and visual hook in the first 2 seconds (around 1.5–2.5s) that stops the scroll.
4. LOOPABLE ENDING: Write the final scene's narration so the closing phrase flows seamlessly back into Scene 1's opening sentence when the Short loops (NO goodbye, NO "thanks for watching", NO "subscribe" outro).
5. "visualPrompt": Highly descriptive 9:16 vertical image generation prompt with the main subject framed in the center/upper-middle safe zone (avoid critical detail in the bottom 20% or right edge UI overlay). Incorporate the channel's style guide ("${channel.styleGuide}").
6. "title": Punchy vertical Shorts title strictly under 100 characters.
7. "description": 1-2 short paragraphs including "#Shorts" and 3-5 relevant hashtags.`
      : `2. "scenes": Split into 4 to 12 coherent visual scenes. Scene 1 must be a powerful 3-5s visual hook. Each scene should last between 4 and 9 seconds.
3. "visualPrompt": Highly descriptive 16:9 image generation prompt. Incorporate the channel's style guide ("${channel.styleGuide}").
4. "description": 2-3 paragraph YouTube video description with 3-5 relevant hashtags.`;

    const userPrompt = `Create a complete faceless video plan for ${
      isShort ? 'YouTube Shorts (vertical 9:16, 1080x1920)' : 'YouTube (16:9 widescreen)'
    }.

CHANNEL PROFILE:
- Channel Name: "${channel.name}"
- Format: ${isShort ? 'YouTube Short (9:16 vertical, max 180s)' : 'Long-form YouTube Video'}
- Niche: "${channel.niche}"
- Spoken Language: "${channel.language}"
- Visual Style Guide Prefix: "${channel.styleGuide || 'Cinematic, ultra-detailed, photorealistic'}"
- Visual Consistency Notes: "${channel.consistencyNotes || 'Consistent lighting and color mood'}"
- Target Duration: ${targetLengthSeconds} seconds (approx. ${approxWords} spoken words)
${req.topic ? `- Requested Topic: "${req.topic}"` : '- Topic: Brainstorm a high-retention viral topic for this niche'}
${req.title ? `- Requested Title: "${req.title}"` : '- Title: Create an engaging high-CTR YouTube title'}
${performanceContext ? `\nRECENT PERFORMANCE FEEDBACK (APPLY THESE INSIGHTS):\n${performanceContext}\n` : ''}
CRITICAL SCRIPT & SCENE REQUIREMENTS:
1. "fullScript": Natural, spoken voiceover text in "${channel.language}". Pace: ~2.3 words/sec. Target ${approxWords} total words.
${pacingRequirements}
- Sum of "estimatedDurationSeconds" across all scenes must equal approximately ${targetLengthSeconds} seconds.
- "textOverlay": 2 to 5 words to highlight on screen (e.g. hook phrases or keywords).
- "thumbnailImagePrompt" & "thumbnailText": High-contrast thumbnail visual prompt and 2-4 word hook text.
- "tags": 5-10 relevant YouTube search tags.

Return ONLY the raw JSON object.`;

    const { data: rawPlan, provider, model } = await generateWithZodValidation<ValidatedVideoPlan>(
      systemPrompt,
      userPrompt,
      VideoPlanZodSchema,
      'VideoPlan'
    );

    // Post-process scenes to ensure style guide prefix is prepended if not present
    const stylePrefix = channel.styleGuide.trim();
    const processedScenes: Scene[] = rawPlan.scenes.map((scene, idx) => {
      let visualPrompt = scene.visualPrompt.trim();
      if (stylePrefix && !visualPrompt.toLowerCase().startsWith(stylePrefix.toLowerCase())) {
        visualPrompt = `${stylePrefix}, ${visualPrompt}`;
      }
      return {
        sceneIndex: scene.sceneIndex ?? idx + 1,
        narration: scene.narration.trim(),
        visualPrompt,
        estimatedDurationSeconds: Number(scene.estimatedDurationSeconds),
        textOverlay: scene.textOverlay?.trim() || undefined,
        sceneType: scene.sceneType,
        motion: scene.motion,
        consistencyNotes: scene.consistencyNotes?.trim() || undefined,
      };
    });

    const estimatedTotalSeconds = processedScenes.reduce(
      (sum, s) => sum + s.estimatedDurationSeconds,
      0
    );

    let normalizedTitle = rawPlan.title.trim();
    if (isShort && normalizedTitle.length >= 100) {
      normalizedTitle = normalizedTitle.slice(0, 99).trim();
    }
    let normalizedDescription = rawPlan.description.trim();
    if (isShort && !/#shorts\b/i.test(normalizedDescription)) {
      normalizedDescription = `${normalizedDescription}\n\n#Shorts`;
    }

    const plan: VideoPlan = {
      topic: rawPlan.topic.trim(),
      title: normalizedTitle,
      description: normalizedDescription,
      targetLengthSeconds,
      estimatedTotalSeconds: Math.round(estimatedTotalSeconds * 10) / 10,
      fullScript: rawPlan.fullScript.trim(),
      scenes: processedScenes,
      thumbnailImagePrompt: rawPlan.thumbnailImagePrompt?.trim() || undefined,
      thumbnailText: rawPlan.thumbnailText?.trim() || undefined,
      tags: rawPlan.tags?.map((t) => t.trim()).filter(Boolean),
    };

    // Save to Firestore
    let video;
    if (req.videoId) {
      video = await videosRepo.update(req.videoId, {
        topic: plan.topic,
        title: plan.title,
        status: 'ready',
        targetLengthSeconds: plan.targetLengthSeconds,
        ...(req.scheduledFor !== undefined ? { scheduledFor: req.scheduledFor } : {}),
        description: plan.description,
        fullScript: plan.fullScript,
        scenes: plan.scenes,
        estimatedTotalSeconds: plan.estimatedTotalSeconds,
        thumbnailImagePrompt: plan.thumbnailImagePrompt,
        thumbnailText: plan.thumbnailText,
        tags: plan.tags,
        plannedAt: Date.now(),
        providerUsed: provider,
        modelUsed: model,
        error: null,
      });
      logger.info('Updated existing video with new plan', {
        videoId: video.id,
        title: plan.title,
        scenesCount: plan.scenes.length,
      });
    } else {
      video = await videosRepo.create({
        channelId: channel.id,
        topic: plan.topic,
        title: plan.title,
        status: 'ready',
        targetLengthSeconds: plan.targetLengthSeconds,
        scheduledFor: req.scheduledFor ?? null,
        error: null,
        description: plan.description,
        fullScript: plan.fullScript,
        scenes: plan.scenes,
        estimatedTotalSeconds: plan.estimatedTotalSeconds,
        thumbnailImagePrompt: plan.thumbnailImagePrompt,
        thumbnailText: plan.thumbnailText,
        tags: plan.tags,
        plannedAt: Date.now(),
        providerUsed: provider,
        modelUsed: model,
      });
      logger.info('Created new video from planner', {
        videoId: video.id,
        title: plan.title,
        scenesCount: plan.scenes.length,
      });
    }

    return {
      video,
      plan,
      providerUsed: provider,
      modelUsed: model,
    };
  },

  async suggestTopics(channelId: string, count = 5): Promise<SuggestTopicsResponse> {
    const channel = await channelsRepo.getById(channelId);
    if (!channel) {
      throw new NotFoundError(`Channel "${channelId}" not found.`);
    }

    const isShort = (channel.format ?? DEFAULT_CHANNEL_FORMAT) === 'short';

    const systemPrompt = `You are an elite YouTube strategist. You generate viral, high-CTR video topics and titles.
You MUST output ONLY a valid JSON object matching this schema:
{
  "suggestions": [
    {
      "topic": string,
      "title": string,
      "hook": string
    }
  ]
}`;

    const performanceContext = await analyticsService.buildPlannerPerformanceContext(channel.id);
    const pastVideos = await videosRepo.list({ channelId, includeDeleted: true, limitCount: 60 });
    const pastTopics = Array.from(
      new Set(pastVideos.map((v) => v.topic.trim()).filter(Boolean))
    );
    const doNotRepeatPrompt =
      pastTopics.length > 0
        ? `\nDO NOT REPEAT THESE PREVIOUSLY USED TOPICS (including archived/deleted topics):\n${pastTopics
            .slice(0, 40)
            .map((t) => `- "${t}"`)
            .join('\n')}\n`
        : '';

    const userPrompt = `Generate ${count} viral ${
      isShort ? 'YouTube Shorts (vertical, fast-paced, <100 char title, 2-second hook)' : 'YouTube'
    } video topic ideas for this channel:
- Channel Name: "${channel.name}"
- Format: ${isShort ? 'YouTube Short' : 'Long-form YouTube Video'}
- Niche: "${channel.niche}"
- Language: "${channel.language}"
- Image Style: "${channel.styleGuide}"
${performanceContext ? `\nRECENT PERFORMANCE FEEDBACK:\n${performanceContext}\n` : ''}${doNotRepeatPrompt}
${
  isShort
    ? 'Keep every title strictly under 100 characters and make every "hook" an instant 2-second scroll-stopper.'
    : 'Provide compelling topics that spark curiosity, strong emotional pull, or intense interest for this niche.'
}
Return ONLY the raw JSON object.`;

    const { data, provider, model } = await generateWithZodValidation<ValidatedTopicSuggestions>(
      systemPrompt,
      userPrompt,
      TopicSuggestionsZodSchema,
      'TopicSuggestions'
    );

    const suggestions = (data.suggestions as TopicSuggestion[]).map((item) => ({
      ...item,
      title: isShort && item.title.length >= 100 ? item.title.slice(0, 99).trim() : item.title,
    }));

    return {
      suggestions,
      providerUsed: provider,
      modelUsed: model,
    };
  },

  async suggestStyle(req: SuggestStyleRequest): Promise<SuggestStyleResponse> {
    const niche = req.niche.trim();
    const language = req.language.trim() || 'en';
    if (!niche) {
      throw new ValidationError('Field "niche" is required.');
    }

    const compatibleVoices = DEEPGRAM_VOICES.filter((v) =>
      isVoiceCompatibleWithLanguage(v.id, language)
    );
    const candidateVoices = compatibleVoices.length > 0 ? compatibleVoices : DEEPGRAM_VOICES;
    const voiceMenu = candidateVoices
      .map((v) => `- "${v.id}": ${v.name} — ${v.description}`)
      .join('\n');

    const systemPrompt = `You are a creative director for automated faceless YouTube channels.
Given a niche and language, craft a concise visual style guide prefix for AI image prompts, optional visual consistency notes, and pick the single best narrator voiceId from the provided list.
You MUST output ONLY a valid JSON object matching this schema:
{
  "styleGuide": string,
  "consistencyNotes": string,
  "voiceId": string
}`;

    const userPrompt = `Recommend a visual style and narrator voice for this faceless YouTube content profile:
- Niche: "${niche}"
- Spoken Language: "${language}"

AVAILABLE NARRATOR VOICES (choose the exact "voiceId" from this list):
${voiceMenu}

RULES:
1. "styleGuide": 12-25 words describing lighting, composition, texture, and mood suitable as a prefix prepended to every AI image prompt (e.g. "Cinematic chiaroscuro lighting, rich bronze and charcoal tones, 35mm film grain, ultra-detailed editorial photography"). Do NOT include camera resolution buzzwords like 8k.
2. "consistencyNotes": 0-20 words of recurring palette, framing, or visual motif rules to keep scenes cohesive (may be "" if not needed).
3. "voiceId": MUST be one of the exact IDs from AVAILABLE NARRATOR VOICES above that fits "${niche}" best.

Return ONLY the raw JSON object.`;

    const { data, provider, model } = await generateWithZodValidation<ValidatedStyleSuggestion>(
      systemPrompt,
      userPrompt,
      StyleSuggestionZodSchema,
      'StyleSuggestion'
    );

    const requestedVoice = data.voiceId.trim();
    const validChoice =
      candidateVoices.find((v) => v.id === requestedVoice)?.id ??
      findVoiceOption(requestedVoice)?.id ??
      candidateVoices[0]?.id ??
      ttsConfig.defaultVoiceId;

    return {
      styleGuide: data.styleGuide.trim(),
      consistencyNotes: (data.consistencyNotes ?? '').trim(),
      voiceId: validChoice,
      providerUsed: provider,
      modelUsed: model,
    };
  },
};
