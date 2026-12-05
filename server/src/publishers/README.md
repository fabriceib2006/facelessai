# Publishers

Destination publishing abstraction for FacelessAI.

Each destination implements the `Publisher` interface (`id`, `isConnected()`, `publish(videoId, slot)`, `getMetrics(videoId)`).

## Supported & Planned Destinations

- `youtube` — Implemented via `YouTubePublisher` (YouTube Data API v3 resumable uploads, scheduled `publishAt`, visibility control, `#Shorts` formatting, and YouTube Analytics metrics).
- `instagram` — Stub only (`InstagramPublisher`, dynamically imported only if `'instagram'` is included in `channel.destinations`).
  - **Instagram integration requirements (for future implementation):** Instagram Reels publishing via the Meta Graph API **requires a public HTTPS video URL** (YouTube-style raw binary uploads are not supported directly) and an **Instagram Business account** linked to a Facebook Page.
