import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CHANNEL_CATEGORY_ID,
  formatNextUploadLabel,
  getNextUploadTimestamp,
  type Channel,
  type Schedule,
  type Video,
} from '../../shared/src/index.js';
import { StyleSuggestionZodSchema } from '../src/planner/schema.js';
import {
  buildSlotKey,
  computeScheduleSlotTimestamps,
  computeUpcomingSlots,
  formatLocalDateKey,
  zonedDateTimeToUtcMs,
} from '../src/scheduler/slotCalculator.js';
import { canAffordYouTubeQuota } from '../src/uploader/youtubeAuthService.js';

describe('M5 Scheduler & YouTube Quota', () => {
  it('converts wall-clock local times accurately across UTC, America/New_York (EST/EDT), and Asia/Tokyo', () => {
    // 2026-01-15 09:00 EST (UTC-5) === 2026-01-15T14:00:00.000Z
    const winterEst = zonedDateTimeToUtcMs('2026-01-15', '09:00', 'America/New_York');
    assert.equal(new Date(winterEst).toISOString(), '2026-01-15T14:00:00.000Z');

    // 2026-07-15 09:00 EDT (UTC-4) === 2026-07-15T13:00:00.000Z
    const summerEdt = zonedDateTimeToUtcMs('2026-07-15', '09:00', 'America/New_York');
    assert.equal(new Date(summerEdt).toISOString(), '2026-07-15T13:00:00.000Z');

    // 2026-07-15 09:00 JST (UTC+9) === 2026-07-15T00:00:00.000Z
    const tokyo = zonedDateTimeToUtcMs('2026-07-15', '09:00', 'Asia/Tokyo');
    assert.equal(new Date(tokyo).toISOString(), '2026-07-15T00:00:00.000Z');

    // Local date formatting respects timezone rollover
    assert.equal(
      formatLocalDateKey(Date.parse('2026-07-15T20:00:00.000Z'), 'Asia/Tokyo'),
      '2026-07-16'
    );
  });

  it('generates upcoming slots respecting videosPerDay and skipped/existing status', () => {
    const schedule: Schedule = {
      id: 'sched_1',
      channelId: 'ch_1',
      videosPerDay: 2,
      uploadTimes: ['09:00', '15:00', '21:00'],
      timezone: 'UTC',
      videoLengthSeconds: 60,
      active: true,
    };

    const nowMs = Date.parse('2026-12-04T10:00:00.000Z');
    const rawSlots = computeScheduleSlotTimestamps(schedule, nowMs, 2, 24);

    // videosPerDay=2 slices sorted times ['09:00', '15:00'], omitting '21:00'
    assert.ok(rawSlots.every((s) => s.timeHhmm === '09:00' || s.timeHhmm === '15:00'));
    assert.equal(rawSlots[0].slotKey, buildSlotKey('sched_1', '2026-12-04', '09:00'));

    const channelsMap = new Map<string, Channel>([
      [
        'ch_1',
        {
          id: 'ch_1',
          name: 'Daily Stoic',
          niche: 'Philosophy',
          language: 'en',
          styleGuide: 'Dark bronze',
          voiceId: 'aura-2-orion-en',
          createdAt: nowMs,
        },
      ],
    ]);

    const skipped = new Set([buildSlotKey('sched_1', '2026-12-04', '15:00')]);
    const videos: Video[] = [
      {
        id: 'vid_1',
        channelId: 'ch_1',
        status: 'ready',
        topic: 'Focus',
        title: 'Stay Focused',
        targetLengthSeconds: 60,
        scheduledFor: rawSlots[0].slotTimestamp,
        createdAt: nowMs,
        error: null,
        slotKey: rawSlots[0].slotKey,
      },
    ];

    const upcoming = computeUpcomingSlots({
      schedules: [schedule],
      channelsMap,
      videos,
      skippedSlotKeys: skipped,
      nowMs,
      lookbackHours: 2,
      lookaheadHours: 24,
    });

    assert.equal(upcoming[0].videoStatus, 'ready');
    assert.equal(upcoming[1].skipped, true);
    assert.equal(upcoming[1].videoStatus, 'skipped');
  });

  it('enforces YouTube 9000-unit daily stop threshold', () => {
    assert.equal(canAffordYouTubeQuota(0, 1600, 9000), true);
    assert.equal(canAffordYouTubeQuota(7400, 1600, 9000), true);
    assert.equal(canAffordYouTubeQuota(7401, 1600, 9000), false);
    assert.equal(canAffordYouTubeQuota(9000, 1600, 9000), false);
  });

  it('formats next upload preview dates accurately in the selected IANA timezone', () => {
    // 2026-12-05T10:00:00Z is 12:00 in Africa/Kigali (UTC+2)
    const nowMs = Date.parse('2026-12-05T10:00:00.000Z');

    // 09:00 Kigali has passed for Dec 5, so next occurrence is Sun 06 Dec
    assert.equal(
      formatNextUploadLabel('09:00', 'Africa/Kigali', nowMs),
      'Next: Sun 06 Dec, 09:00 (Africa/Kigali)'
    );

    // 18:00 Kigali is still ahead on Sat 05 Dec
    assert.equal(
      formatNextUploadLabel('18:00', 'Africa/Kigali', nowMs),
      'Next: Sat 05 Dec, 18:00 (Africa/Kigali)'
    );

    // Next timestamps should be distinct when two distinct times are given
    const slotA = getNextUploadTimestamp('09:00', 'Africa/Kigali', nowMs);
    const slotB = getNextUploadTimestamp('18:00', 'Africa/Kigali', nowMs);
    assert.ok(slotA !== null && slotB !== null && slotA !== slotB);

    // Invalid HH:mm returns null
    assert.equal(formatNextUploadLabel('25:99', 'UTC', nowMs), null);
  });

  it('validates default Education category ID and style suggestion schema', () => {
    assert.equal(DEFAULT_CHANNEL_CATEGORY_ID, '27');

    const parsed = StyleSuggestionZodSchema.parse({
      styleGuide: 'Cinematic chiaroscuro lighting, rich bronze tones, 35mm film grain',
      voiceId: 'aura-orion-en',
    });
    assert.equal(parsed.consistencyNotes, '');
  });
});
