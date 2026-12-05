import { z } from 'zod';

export const SceneZodSchema = z.object({
  sceneIndex: z.number().int().min(1),
  narration: z.string().min(3, 'Scene narration must be at least 3 characters.'),
  visualPrompt: z.string().min(5, 'Visual prompt must be at least 5 characters.'),
  estimatedDurationSeconds: z
    .number()
    .min(1, 'Scene duration must be at least 1 second.')
    .max(120, 'Scene duration cannot exceed 120 seconds.'),
  textOverlay: z.string().optional(),
  sceneType: z.enum(['image', 'text_card', 'stat_callout']).optional(),
  motion: z.enum(['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'none']).optional(),
  consistencyNotes: z.string().optional(),
});

export const VideoPlanZodSchema = z.object({
  topic: z.string().min(2, 'Topic must be at least 2 characters.'),
  title: z.string().min(3, 'Title must be at least 3 characters.'),
  description: z.string().min(10, 'Description must be at least 10 characters.'),
  targetLengthSeconds: z.number().int().min(5, 'Target length must be at least 5 seconds.'),
  estimatedTotalSeconds: z.number().min(5, 'Estimated total seconds must be at least 5.'),
  fullScript: z.string().min(15, 'Full script must be at least 15 characters.'),
  scenes: z.array(SceneZodSchema).min(1, 'Video must contain at least 1 visual scene.'),
  thumbnailImagePrompt: z.string().optional(),
  thumbnailText: z.string().optional(),
  tags: z.array(z.string()).optional(),
});

export const TopicSuggestionZodSchema = z.object({
  topic: z.string().min(2, 'Topic must be at least 2 characters.'),
  title: z.string().min(3, 'Title must be at least 3 characters.'),
  hook: z.string().min(5, 'Hook must be at least 5 characters.'),
});

export const TopicSuggestionsZodSchema = z.object({
  suggestions: z.array(TopicSuggestionZodSchema).min(1, 'Must provide at least 1 topic suggestion.'),
});

export const StyleSuggestionZodSchema = z.object({
  styleGuide: z.string().min(5, 'Style guide must be at least 5 characters.'),
  consistencyNotes: z.string().optional().default(''),
  voiceId: z.string().min(3, 'Voice ID must be at least 3 characters.'),
});

export type ValidatedVideoPlan = z.infer<typeof VideoPlanZodSchema>;
export type ValidatedTopicSuggestions = z.infer<typeof TopicSuggestionsZodSchema>;
export type ValidatedStyleSuggestion = z.infer<typeof StyleSuggestionZodSchema>;
