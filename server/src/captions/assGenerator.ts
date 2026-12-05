import type { AspectRatio, CaptionCue, CaptionWord } from '../../../shared/src/index.js';
import { captionsConfig, getAssPlayRes } from './config.js';

export function formatAssTimestamp(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const totalCentiseconds = Math.round(clamped * 100);
  const cs = totalCentiseconds % 100;
  const totalSeconds = Math.floor(totalCentiseconds / 100);
  const s = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const m = totalMinutes % 60;
  const h = Math.floor(totalMinutes / 60);

  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function groupWordsIntoCues(
  words: CaptionWord[],
  minWords = captionsConfig.minWordsPerLine,
  maxWords = captionsConfig.maxWordsPerLine
): CaptionCue[] {
  if (words.length === 0) return [];

  // 1. Group into sentence/major-clause segments first so cues never straddle sentence boundaries
  const segments: CaptionWord[][] = [];
  let currentSeg: CaptionWord[] = [];
  for (const w of words) {
    currentSeg.push(w);
    if (/[.!?]$/.test(w.word)) {
      segments.push(currentSeg);
      currentSeg = [];
    }
  }
  if (currentSeg.length > 0) {
    segments.push(currentSeg);
  }

  // 2. Partition each segment cleanly into chunks of [minWords..maxWords]
  const cues: CaptionCue[] = [];
  for (const seg of segments) {
    let idx = 0;
    while (idx < seg.length) {
      const remaining = seg.length - idx;
      let take = maxWords;
      if (remaining <= maxWords) {
        take = remaining;
      } else if (remaining - maxWords < minWords) {
        // Balance so we don't leave a 1-word orphan at the end of the segment
        take = Math.ceil(remaining / 2);
      }

      const slice = seg.slice(idx, idx + take);
      cues.push({
        index: cues.length + 1,
        start: slice[0].start,
        end: slice[slice.length - 1].end,
        text: slice.map((w) => w.word).join(' '),
        words: slice,
      });
      idx += take;
    }
  }

  return cues;
}

function escapeAssText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}');
}

export function generateAssSubtitleContent(
  cues: CaptionCue[],
  aspectRatio: AspectRatio = '16:9'
): string {
  const layout = getAssPlayRes(aspectRatio);
  const style = captionsConfig.assStyle;

  const header = `[Script Info]
Title: FacelessAI Karaoke Captions
ScriptType: v4.00+
WrapStyle: 2
ScaledBorderAndShadow: yes
PlayResX: ${layout.playResX}
PlayResY: ${layout.playResY}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${style.fontName},${layout.fontSize},${style.highlightColor},${style.baseColor},${style.outlineColor},${style.backColor},-1,0,0,0,100,100,0,0,1,${style.outlineWidth},${style.shadowDepth},${layout.alignment},${layout.marginL},${layout.marginR},${layout.marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

  const lines: string[] = [header];

  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    const nextCue = cues[i + 1];
    const cueStart = cue.start;
    const cueEnd = nextCue ? Math.min(cue.end, nextCue.start) : cue.end;
    const safeEnd = Math.max(cueEnd, cueStart + 0.15);

    const karaokeParts: string[] = [];
    let cursor = cueStart;

    for (const w of cue.words) {
      const gap = Math.max(0, w.start - cursor);
      const wordDuration = Math.max(0.05, w.end - Math.max(cursor, w.start));
      const gapCs = Math.round(gap * 100);
      const wordCs = Math.max(5, Math.round(wordDuration * 100));

      if (gapCs > 0) {
        karaokeParts.push(`{\\k${gapCs}}`);
      }
      karaokeParts.push(`{\\k${wordCs}}${escapeAssText(w.word)}`);
      cursor = Math.max(cursor, w.end);
    }

    lines.push(
      `Dialogue: 0,${formatAssTimestamp(cueStart)},${formatAssTimestamp(safeEnd)},Default,,0,0,0,,${karaokeParts.join(' ')}`
    );
  }

  return `${lines.join('\n')}\n`;
}

export function formatCaptionPreviewText(cues: CaptionCue[]): string {
  return cues
    .map(
      (c) =>
        `[${c.start.toFixed(2)}s → ${c.end.toFixed(2)}s] ${c.text}`
    )
    .join('\n');
}
