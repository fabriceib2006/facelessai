FROM node:22-bookworm-slim

# Install FFmpeg (with libass/fontconfig for ASS subtitle burn-in and drawtext)
RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core ca-certificates && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY . .

RUN npm run build && npm run build:server

ENV NODE_ENV=production
EXPOSE 3000

CMD ["npm", "run", "start"]
