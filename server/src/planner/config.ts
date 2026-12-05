export interface PlannerConfig {
  nvidiaBaseUrl: string;
  nvidiaDefaultModel: string;
  preferredNvidiaModels: string[];
  geminiDefaultModel: string;
  maxValidationRetries: number;
}

export const PREFERRED_NVIDIA_MODELS: string[] = [
  'meta/llama-3.3-70b-instruct',
  'meta/llama-3.1-70b-instruct',
  'meta/llama-3.1-8b-instruct',
  'mistralai/mistral-large-2-instruct',
  'mistralai/mixtral-8x22b-instruct-v0.1',
  'mistralai/mixtral-8x7b-instruct-v0.1',
  'nvidia/llama-3.1-nemotron-70b-instruct',
  'google/gemma-2-27b-it',
];

export const plannerConfig: PlannerConfig = {
  nvidiaBaseUrl:
    process.env.NVIDIA_BASE_URL?.trim() || 'https://integrate.api.nvidia.com/v1',
  nvidiaDefaultModel:
    process.env.NVIDIA_LLM_MODEL?.trim() || 'meta/llama-3.1-70b-instruct',
  preferredNvidiaModels: PREFERRED_NVIDIA_MODELS,
  geminiDefaultModel: process.env.GEMINI_LLM_MODEL?.trim() || 'gemini-2.5-flash',
  maxValidationRetries: 2,
};
