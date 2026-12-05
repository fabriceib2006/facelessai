# Optional Royalty-Free Background Music

Place any `.mp3`, `.wav`, or `.m4a` royalty-free music file in this folder (`/server/assets/music`).
If a track is present, the FFmpeg renderer mixes it quietly at `-20 dB` underneath the voiceover narration and loops/trims it to the video length.
If this directory contains no audio files, background music is skipped automatically.
