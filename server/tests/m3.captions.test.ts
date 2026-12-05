import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { alignScriptWithDeepgramWords } from '../src/captions/aligner.js';
import {
  formatAssTimestamp,
  generateAssSubtitleContent,
  groupWordsIntoCues,
} from '../src/captions/assGenerator.js';
import { transcribeAudioWithDeepgram } from '../src/captions/captionsService.js';
import { KeyPoolManager } from '../src/keypool/keyPoolManager.js';

describe('M3 Captions: script alignment, cue grouping, ASS generation, and STT key rotation', () => {
  it('corrects Deepgram words with known script while preserving Deepgram timestamps', () => {
    const dgWords = [
      { word: 'mark', start: 0.1, end: 0.4, confidence: 0.8 },
      { word: 'aurelius', start: 0.42, end: 0.9, confidence: 0.9 },
      { word: 'wrote', start: 0.95, end: 1.3, confidence: 0.95 },
      { word: 'meditations.', start: 1.35, end: 2.0, confidence: 0.91 },
    ];
    const aligned = alignScriptWithDeepgramWords(
      'Marcus Aurelius wrote Meditations.',
      dgWords,
      2.2,
      1
    );

    assert.equal(aligned.mode, 'script_aligned');
    assert.deepEqual(
      aligned.words.map((w) => w.word),
      ['Marcus', 'Aurelius', 'wrote', 'Meditations.']
    );
    assert.equal(aligned.words[1].start, 0.42);
    assert.equal(aligned.words[2].start, 0.95);
    assert.equal(aligned.words[3].end, 2.0);
  });

  it('falls back to Deepgram words when script and audio completely diverge', () => {
    const dgWords = [
      { word: 'completely', start: 0.1, end: 0.5 },
      { word: 'unrelated', start: 0.5, end: 1.0 },
      { word: 'audio', start: 1.0, end: 1.4 },
      { word: 'transcript', start: 1.4, end: 1.9 },
    ];
    const aligned = alignScriptWithDeepgramWords(
      'Stoic emperors conquered ancient Rome',
      dgWords,
      2.0,
      1
    );
    assert.equal(aligned.mode, 'deepgram_fallback');
    assert.deepEqual(
      aligned.words.map((w) => w.word),
      ['completely', 'unrelated', 'audio', 'transcript']
    );
  });

  it('groups words into 2-4 word cues and builds valid ASS karaoke lines for 16:9 and 9:16', () => {
    const words = [
      { word: 'Every', start: 0.0, end: 0.3 },
      { word: 'empire', start: 0.3, end: 0.7 },
      { word: 'rises', start: 0.7, end: 1.1 },
      { word: 'on', start: 1.1, end: 1.25 },
      { word: 'discipline.', start: 1.25, end: 1.9 },
      { word: 'Never', start: 2.0, end: 2.3 },
      { word: 'forget', start: 2.3, end: 2.7 },
      { word: 'that.', start: 2.7, end: 3.1 },
    ];

    const cues = groupWordsIntoCues(words);
    assert.equal(cues.length, 3);
    assert.ok(cues.every((c) => c.words.length >= 2 && c.words.length <= 4));

    assert.equal(formatAssTimestamp(65.432), '0:01:05.43');

    const ass16 = generateAssSubtitleContent(cues, '16:9');
    assert.ok(ass16.includes('PlayResX: 1920'));
    assert.ok(ass16.includes('PlayResY: 1080'));
    assert.ok(ass16.includes('Dialogue: 0,0:00:00.00,'));
    assert.ok(ass16.includes('{\\k'));

    const ass916 = generateAssSubtitleContent(cues, '9:16');
    assert.ok(ass916.includes('PlayResX: 1080'));
    assert.ok(ass916.includes('PlayResY: 1920'));
    assert.ok(ass916.includes(',5,80,160,400,1')); // Middle-center Alignment=5 with Shorts safe-zone margins
  });

  it('rotates Deepgram STT keys on 429 and returns parsed word timestamps', async () => {
    const pool = new KeyPoolManager({
      keysByProvider: {
        deepgram: ['dg-stt-0', 'dg-stt-1'],
        nvidia_images: [],
        nvidia_scenes: [],
        gemini: [],
      },
    });

    const mockFetch = async (_url: string, init: RequestInit): Promise<Response> => {
      const auth = (init.headers as Record<string, string>).Authorization;
      if (auth === 'Token dg-stt-0') {
        return new Response('rate limit', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          results: {
            channels: [
              {
                alternatives: [
                  {
                    words: [
                      { word: 'hello', punctuated_word: 'Hello', start: 0.1, end: 0.4, confidence: 0.99 },
                      { word: 'world', punctuated_word: 'world.', start: 0.45, end: 0.8, confidence: 0.98 },
                    ],
                  },
                ],
              },
            ],
          },
        }),
        { status: 200 }
      );
    };

    const words = await transcribeAudioWithDeepgram(Buffer.from('AUDIO'), 'en', pool, mockFetch);
    assert.equal(words.length, 2);
    assert.equal(words[0].word, 'Hello');
    assert.equal(words[1].end, 0.8);
  });
});
