# FacelessAI — Automated Faceless YouTube Video System

End-to-end automated faceless YouTube channel pipeline built with TypeScript across `/web` (React + Vite + Tailwind), `/server` (Node + Express + FFmpeg), and `/shared`.

## Monorepo Architecture

```text
/
├── Dockerfile              # Node 22 + FFmpeg + DejaVu fonts for Railway
├── firestore.rules         # Owner-only rules + server-only secrets/ collection
├── shared/                 # Shared TypeScript types & Firestore constants
├── web/                    # React + Vite + Tailwind control-plane dashboard
└── server/                 # Long-lived Node + Express backend (Railway-ready)
    ├── assets/music/       # Optional royalty-free background music (-20dB mix)
    ├── tests/              # Unit & integration tests (m1..m6)
    └── src/
        ├── config/         # Environment variable loader & validation
        ├── db/             # Firebase Admin initialization & typed repositories
        ├── keypool/        # Reusable API key pool manager with cooldown state
        ├── planner/        # AI Planner (NVIDIA NIM + Gemini fallback, Zod schema)
        ├── tts/            # Deepgram Aura TTS + ffprobe scene duration sync
        ├── images/         # NVIDIA NIM / Gemini image gen + FFmpeg cards + thumbnails
        ├── captions/       # Deepgram Nova-2 STT + DP script aligner + ASS karaoke
        ├── render/         # Serial FFmpeg queue (concurrency 1) + zoompan/xfade/ASS
        ├── uploader/       # YouTube OAuth2 + resumable upload + daily quota guard
        ├── scheduler/      # Timezone-aware cron scheduler + retries + 48h cleanup
        └── analytics/      # YouTube Data/Analytics sync + weekly AI growth strategy
```

## Environment Variables

### Required
1. `FIREBASE_SERVICE_ACCOUNT` — Single-line Firebase Admin SDK service account JSON string.
2. `NVIDIA_SCENES_KEYS` — Comma-separated NVIDIA NIM API keys for script planning & strategy.
3. `NVIDIA_IMAGES_KEYS` — Comma-separated NVIDIA NIM API keys for visual scene generation.
4. `DEEPGRAM_KEYS` — Comma-separated Deepgram API keys for Aura TTS & Nova-2 STT captions.
5. `YOUTUBE_CLIENT_ID` — Google Cloud OAuth 2.0 Client ID for YouTube Data & Analytics.
6. `YOUTUBE_CLIENT_SECRET` — Google Cloud OAuth 2.0 Client Secret for YouTube Data & Analytics.

### Optional (Built-in defaults live in config files)
- `GEMINI_KEYS` / `GEMINI_API_KEY` — Optional fallback LLM & image provider.
- `NVIDIA_BASE_URL` — Defaults to `https://integrate.api.nvidia.com/v1`.
- `NVIDIA_LLM_MODEL` — Defaults to `meta/llama-3.1-70b-instruct`.
- `GEMINI_LLM_MODEL` — Defaults to `gemini-2.5-flash`.
- `PORT` — Defaults to `3000` (Railway injects `PORT` automatically).
- `ALLOWED_ORIGIN`, `VITE_API_BASE_URL` — Optional cross-origin deployment overrides.

## Running & Testing

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure `.env` from `.env.example`.
3. Run unit & FFmpeg integration tests:
   ```bash
   npx tsx --test server/tests/*.test.ts
   ```
4. Run the full-stack server (port `3000`):
   ```bash
   npm run dev
   ```

## Google Cloud & YouTube OAuth Setup

1. Enable **YouTube Data API v3** and **YouTube Analytics API** in Google Cloud Console.
2. Create an **OAuth 2.0 Client ID** (Web application) and add authorized redirect URI(s):
   - `https://<your-domain>/api/youtube/callback`
   - `http://localhost:3000/api/youtube/callback` (for local dev)
3. Set `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`, then click **Connect YouTube** on the **Schedules** page. Refresh tokens are stored server-only in Firestore `secrets/youtube` (blocked from all client reads/writes in `firestore.rules`).

## Deploying on Railway

- Uses `/Dockerfile` (installs Node 22, `ffmpeg`, and `fonts-dejavu-core`).
- **Start command**: `npm start`
