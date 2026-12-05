import type { CaptionWord } from '../../../shared/src/index.js';
import { captionsConfig } from './config.js';

function normalizeToken(word: string): string {
  return word
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '')
    .replace(/['’]/g, '');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function tokenSimilarityScore(normA: string, normB: string): number {
  if (!normA && !normB) return 1;
  if (!normA || !normB) return -1;
  if (normA === normB) return 3;
  const maxLen = Math.max(normA.length, normB.length);
  const dist = levenshtein(normA, normB);
  const ratio = 1 - dist / maxLen;
  if (ratio >= 0.65) return 2;
  return -1;
}

export interface AlignmentResult {
  words: CaptionWord[];
  mode: 'script_aligned' | 'deepgram_fallback';
  matchRatio: number;
}

/**
 * Aligns known script words (truth for spelling/punctuation) against Deepgram STT words
 * (truth for timing). Falls back to Deepgram's words if sequence alignment fails.
 */
export function alignScriptWithDeepgramWords(
  scriptText: string,
  dgWords: CaptionWord[],
  sceneDurationSeconds: number,
  sceneIndex?: number
): AlignmentResult {
  const scriptTokens = scriptText
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);

  if (dgWords.length === 0) {
    // No Deepgram timing available; distribute script words evenly across scene duration
    const step = scriptTokens.length > 0 ? sceneDurationSeconds / scriptTokens.length : 0;
    return {
      words: scriptTokens.map((word, idx) => ({
        word,
        start: Math.round(idx * step * 1000) / 1000,
        end: Math.round((idx + 1) * step * 1000) / 1000,
        sceneIndex,
      })),
      mode: 'script_aligned',
      matchRatio: 0,
    };
  }

  if (scriptTokens.length === 0) {
    return {
      words: dgWords.map((w) => ({ ...w, sceneIndex })),
      mode: 'deepgram_fallback',
      matchRatio: 0,
    };
  }

  const normScript = scriptTokens.map(normalizeToken);
  const normDg = dgWords.map((w) => normalizeToken(w.word));

  const m = normScript.length;
  const n = normDg.length;
  const gapPenalty = -1;

  const dp = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i * gapPenalty;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j * gapPenalty;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const score = tokenSimilarityScore(normScript[i - 1], normDg[j - 1]);
      dp[i][j] = Math.max(
        dp[i - 1][j - 1] + score,
        dp[i - 1][j] + gapPenalty,
        dp[i][j - 1] + gapPenalty
      );
    }
  }

  // Backtrack matched indices: map scriptIndex -> dgIndex | null
  const scriptToDg = new Array<number | null>(m).fill(null);
  let i = m;
  let j = n;
  let matchedCount = 0;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const score = tokenSimilarityScore(normScript[i - 1], normDg[j - 1]);
      if (dp[i][j] === dp[i - 1][j - 1] + score) {
        if (score > 0) {
          scriptToDg[i - 1] = j - 1;
          matchedCount += 1;
        }
        i -= 1;
        j -= 1;
        continue;
      }
    }
    if (i > 0 && dp[i][j] === dp[i - 1][j] + gapPenalty) {
      i -= 1;
    } else {
      j -= 1;
    }
  }

  const matchRatio = matchedCount / Math.max(m, n);
  if (m >= 4 && n >= 4 && matchRatio < captionsConfig.minAlignmentSimilarityRatio) {
    return {
      words: dgWords.map((w) => ({ ...w, sceneIndex })),
      mode: 'deepgram_fallback',
      matchRatio,
    };
  }

  // Fill exact matched timestamps and interpolate any unmatched script spans smoothly
  const result: CaptionWord[] = scriptTokens.map((word) => ({
    word,
    start: 0,
    end: 0,
    sceneIndex,
  }));

  let cursor = 0;
  while (cursor < m) {
    if (scriptToDg[cursor] !== null) {
      const dgIdx = scriptToDg[cursor]!;
      result[cursor].start = dgWords[dgIdx].start;
      result[cursor].end = Math.max(dgWords[dgIdx].start + 0.05, dgWords[dgIdx].end);
      result[cursor].confidence = dgWords[dgIdx].confidence;
      cursor += 1;
      continue;
    }

    // Find run of unmatched script words [startUnmatched .. endUnmatched)
    const startUnmatched = cursor;
    while (cursor < m && scriptToDg[cursor] === null) {
      cursor += 1;
    }
    const endUnmatched = cursor;

    const prevMatchedIdx = startUnmatched - 1;
    const nextMatchedIdx = endUnmatched < m ? endUnmatched : -1;

    const windowStart =
      prevMatchedIdx >= 0
        ? result[prevMatchedIdx].end
        : dgWords[0]?.start ?? 0;

    const windowEnd =
      nextMatchedIdx >= 0
        ? dgWords[scriptToDg[nextMatchedIdx]!]?.start ?? sceneDurationSeconds
        : Math.max(dgWords[dgWords.length - 1]?.end ?? sceneDurationSeconds, windowStart + 0.2);

    const safeEnd = Math.max(windowEnd, windowStart + 0.1 * (endUnmatched - startUnmatched));
    const totalChars = scriptTokens
      .slice(startUnmatched, endUnmatched)
      .reduce((sum, tok) => sum + Math.max(1, tok.length), 0);

    let t = windowStart;
    for (let k = startUnmatched; k < endUnmatched; k += 1) {
      const share = Math.max(1, scriptTokens[k].length) / totalChars;
      const sliceDuration = (safeEnd - windowStart) * share;
      result[k].start = Math.round(t * 1000) / 1000;
      t += sliceDuration;
      result[k].end = Math.round(t * 1000) / 1000;
    }
  }

  // Ensure monotonic non-overlapping times
  for (let k = 0; k < result.length; k += 1) {
    if (k > 0 && result[k].start < result[k - 1].end) {
      result[k].start = result[k - 1].end;
    }
    if (result[k].end <= result[k].start) {
      result[k].end = Math.round((result[k].start + 0.08) * 1000) / 1000;
    }
  }

  return {
    words: result,
    mode: 'script_aligned',
    matchRatio,
  };
}
