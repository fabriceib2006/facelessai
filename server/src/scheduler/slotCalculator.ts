import {
  formatLocalDateKey,
  getLocalDateParts,
  safeNormalizeTimeZone,
  zonedDateTimeToUtcMs,
  type Channel,
  type Schedule,
  type ScheduleSlot,
  type Video,
} from '../../../shared/src/index.js';

export {
  formatLocalDateKey,
  getLocalDateParts,
  safeNormalizeTimeZone,
  zonedDateTimeToUtcMs,
};

export function buildSlotKey(scheduleId: string, localDate: string, timeHhmm: string): string {
  return `${scheduleId}_${localDate}_${timeHhmm}`;
}

export function computeScheduleSlotTimestamps(
  schedule: Schedule,
  nowMs = Date.now(),
  lookbackHours = 2,
  lookaheadHours = 36
): Array<{
  slotKey: string;
  localDate: string;
  timeHhmm: string;
  slotTimestamp: number;
  timezone: string;
}> {
  const tz = safeNormalizeTimeZone(schedule.timezone);
  const sortedTimes = [...schedule.uploadTimes]
    .filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))
    .sort()
    .slice(0, Math.max(1, schedule.videosPerDay));

  if (sortedTimes.length === 0) return [];

  const minWindow = nowMs - lookbackHours * 3600_000;
  const maxWindow = nowMs + lookaheadHours * 3600_000;

  // Inspect candidate local dates spanning -1 to +3 UTC days around nowMs
  const candidateDates = new Set<string>();
  for (let dayOffset = -1; dayOffset <= 3; dayOffset += 1) {
    candidateDates.add(formatLocalDateKey(nowMs + dayOffset * 86_400_000, tz));
  }

  const results: Array<{
    slotKey: string;
    localDate: string;
    timeHhmm: string;
    slotTimestamp: number;
    timezone: string;
  }> = [];

  for (const localDate of Array.from(candidateDates).sort()) {
    for (const timeHhmm of sortedTimes) {
      const slotTimestamp = zonedDateTimeToUtcMs(localDate, timeHhmm, tz);
      if (slotTimestamp >= minWindow && slotTimestamp <= maxWindow) {
        results.push({
          slotKey: buildSlotKey(schedule.id, localDate, timeHhmm),
          localDate,
          timeHhmm,
          slotTimestamp,
          timezone: tz,
        });
      }
    }
  }

  results.sort((a, b) => a.slotTimestamp - b.slotTimestamp);
  return results;
}

export function computeUpcomingSlots(params: {
  schedules: Schedule[];
  channelsMap: Map<string, Channel>;
  videos: Video[];
  skippedSlotKeys: Set<string>;
  nowMs?: number;
  lookbackHours?: number;
  lookaheadHours?: number;
}): ScheduleSlot[] {
  const nowMs = params.nowMs ?? Date.now();
  const videosBySlotKey = new Map<string, Video>();
  for (const v of params.videos) {
    if (v.slotKey && v.status !== 'deleted' && !v.deletedAt) {
      videosBySlotKey.set(v.slotKey, v);
    }
  }

  const slots: ScheduleSlot[] = [];

  for (const sched of params.schedules) {
    if (!sched.active) continue;
    const channel = params.channelsMap.get(sched.channelId);
    const channelName = channel?.name ?? sched.channelId;
    const rawSlots = computeScheduleSlotTimestamps(
      sched,
      nowMs,
      params.lookbackHours ?? 2,
      params.lookaheadHours ?? 36
    );

    for (const s of rawSlots) {
      const video = videosBySlotKey.get(s.slotKey);
      const skipped = params.skippedSlotKeys.has(s.slotKey);
      slots.push({
        slotKey: s.slotKey,
        scheduleId: sched.id,
        channelId: sched.channelId,
        channelName,
        slotTimestamp: s.slotTimestamp,
        slotIso: new Date(s.slotTimestamp).toISOString(),
        localTimeLabel: `${s.localDate} ${s.timeHhmm}`,
        timezone: s.timezone,
        videoId: video?.id ?? null,
        videoTitle: video?.title ?? null,
        videoStatus: skipped ? 'skipped' : video?.status ?? 'pending_slot',
        skipped,
      });
    }
  }

  slots.sort((a, b) => a.slotTimestamp - b.slotTimestamp);
  return slots;
}
