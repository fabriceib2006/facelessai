const HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const FALLBACK_IANA_TIMEZONES: readonly string[] = [
  'UTC',
  'Africa/Cairo',
  'Africa/Johannesburg',
  'Africa/Kigali',
  'Africa/Lagos',
  'Africa/Nairobi',
  'America/Anchorage',
  'America/Argentina/Buenos_Aires',
  'America/Bogota',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Mexico_City',
  'America/New_York',
  'America/Phoenix',
  'America/Sao_Paulo',
  'America/Toronto',
  'America/Vancouver',
  'Asia/Bangkok',
  'Asia/Dubai',
  'Asia/Hong_Kong',
  'Asia/Jakarta',
  'Asia/Kolkata',
  'Asia/Seoul',
  'Asia/Shanghai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Melbourne',
  'Australia/Sydney',
  'Europe/Amsterdam',
  'Europe/Berlin',
  'Europe/Dublin',
  'Europe/Istanbul',
  'Europe/London',
  'Europe/Madrid',
  'Europe/Paris',
  'Europe/Rome',
  'Pacific/Auckland',
  'Pacific/Honolulu',
];

export function isValidHhmm(value: string): boolean {
  return HH_MM_PATTERN.test(value.trim());
}

export function isValidIanaTimeZone(tz: string): boolean {
  if (!tz || !tz.trim()) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

export function safeNormalizeTimeZone(tz: string): string {
  const trimmed = tz.trim();
  return isValidIanaTimeZone(trimmed) ? trimmed : 'UTC';
}

export function getBrowserTimeZone(): string {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (resolved && isValidIanaTimeZone(resolved)) {
      return resolved;
    }
  } catch {
    // ignore
  }
  return 'UTC';
}

export function getSupportedIanaTimeZones(): string[] {
  const intlAny = Intl as unknown as {
    supportedValuesOf?: (key: string) => string[];
  };
  let zones: string[];
  try {
    const raw = intlAny.supportedValuesOf?.('timeZone');
    zones = Array.isArray(raw) && raw.length > 0 ? [...raw] : [...FALLBACK_IANA_TIMEZONES];
  } catch {
    zones = [...FALLBACK_IANA_TIMEZONES];
  }

  const browserTz = getBrowserTimeZone();
  const set = new Set<string>(zones);
  set.add('UTC');
  if (browserTz) set.add(browserTz);
  return Array.from(set);
}

export function getLocalDateParts(
  utcMs: number,
  timeZone: string
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const tz = safeNormalizeTimeZone(timeZone);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(new Date(utcMs));
  const lookup: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      lookup[p.type] = Number.parseInt(p.value, 10);
    }
  }
  return {
    year: lookup.year,
    month: lookup.month,
    day: lookup.day,
    hour: lookup.hour === 24 ? 0 : lookup.hour,
    minute: lookup.minute,
    second: lookup.second,
  };
}

export function formatLocalDateKey(utcMs: number, timeZone: string): string {
  const p = getLocalDateParts(utcMs, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * Converts a wall-clock local date + "HH:mm" in an IANA timezone to exact UTC epoch ms.
 * Uses two-pass offset adjustment so DST spring/fall transitions stay exact.
 */
export function zonedDateTimeToUtcMs(
  dateStr: string,
  hhmm: string,
  timeZone: string
): number {
  const [yStr, mStr, dStr] = dateStr.split('-');
  const [hStr, minStr] = hhmm.split(':');
  const year = Number.parseInt(yStr, 10);
  const month = Number.parseInt(mStr, 10);
  const day = Number.parseInt(dStr, 10);
  const hour = Number.parseInt(hStr, 10);
  const minute = Number.parseInt(minStr, 10);

  const tz = safeNormalizeTimeZone(timeZone);
  const targetWallMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);

  let utcGuess = targetWallMs;
  for (let i = 0; i < 2; i += 1) {
    const p = getLocalDateParts(utcGuess, tz);
    const observedWallMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    const delta = targetWallMs - observedWallMs;
    utcGuess += delta;
    if (delta === 0) break;
  }

  return utcGuess;
}

/**
 * Finds the next future UTC epoch timestamp for an "HH:mm" slot in the given IANA timezone.
 */
export function getNextUploadTimestamp(
  hhmm: string,
  timeZone: string,
  nowMs = Date.now()
): number | null {
  const trimmed = hhmm.trim();
  if (!isValidHhmm(trimmed)) return null;

  const tz = safeNormalizeTimeZone(timeZone);
  const todayKey = formatLocalDateKey(nowMs, tz);
  const todaySlotMs = zonedDateTimeToUtcMs(todayKey, trimmed, tz);
  if (todaySlotMs > nowMs) {
    return todaySlotMs;
  }

  const tomorrowKey = formatLocalDateKey(
    zonedDateTimeToUtcMs(todayKey, '12:00', tz) + 24 * 3600_000,
    tz
  );
  return zonedDateTimeToUtcMs(tomorrowKey, trimmed, tz);
}

/**
 * Formats the next occurrence of "HH:mm" in `timeZone` as:
 *   "Next: Sat 06 Dec, 09:00 (Africa/Kigali)"
 */
export function formatNextUploadLabel(
  hhmm: string,
  timeZone: string,
  nowMs = Date.now()
): string | null {
  const trimmed = hhmm.trim();
  const nextMs = getNextUploadTimestamp(trimmed, timeZone, nowMs);
  if (nextMs === null) return null;

  const tz = safeNormalizeTimeZone(timeZone);
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  });
  const parts = formatter.formatToParts(new Date(nextMs));
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  return `Next: ${weekday} ${day} ${month}, ${trimmed} (${tz})`;
}
