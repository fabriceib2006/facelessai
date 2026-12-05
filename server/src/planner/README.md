# Planner Module (Phase 2)

AI-powered topic planner, scriptwriter, and scene generator for automated YouTube video creation.

## Features

- **NVIDIA NIM & Gemini Orchestration**: Uses `nvidia_scenes` key pool primarily, falls back to `gemini` if configured.
- **Dynamic Model Resolution**: Automatically queries `GET /models` on model 404 and switches to the best match from `PREFERRED_NVIDIA_MODELS`.
- **Structured JSON & Zod Validation**: Validates full script and scene arrays against `VideoPlanZodSchema`, with up to 2 error-feedback retries.
- **Scene Prompt Prefixing**: Automatically prepends channel's `styleGuide` to all scene `visualPrompt` fields for Phase 4 rendering.
- **REST Endpoints**:
  - `POST /api/planner/plan`
  - `POST /api/planner/videos/:videoId/generate`
  - `POST /api/planner/suggest-topics`
  - `GET /api/planner/config`
