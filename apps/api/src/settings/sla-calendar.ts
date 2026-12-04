import type { BusinessCalendar, BusinessClosure, SlaPolicy, Weekday } from "./settings.types.js";

export interface PausedPeriod {
  startedAt: Date;
  endedAt: Date | null;
}

export type SlaState = "on_track" | "at_risk" | "breached";

const weekdayKeys: Weekday[] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const formatters = new Map<string, Intl.DateTimeFormat>();
const minuteMilliseconds = 60_000;
const dayMilliseconds = 86_400_000;

export function businessMinutesBetween(
  startedAt: Date,
  endedAt: Date,
  calendar: BusinessCalendar,
  pausedPeriods: PausedPeriod[] = [],
  maximumMinutes = Number.POSITIVE_INFINITY,
): number {
  const start = startedAt.getTime();
  const end = endedAt.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  const pauses = pausedPeriods
    .map((period) => ({ start: period.startedAt.getTime(), end: period.endedAt?.getTime() ?? end }))
    .filter((period) => Number.isFinite(period.start) && Number.isFinite(period.end) && period.end > start && period.start < end)
    .sort((left, right) => left.start - right.start);

  if (calendar.mode === "continuous") {
    const elapsed = subtractPauses(start, end, pauses) / minuteMilliseconds;
    return Math.min(elapsed, maximumMinutes);
  }

  const localStart = localParts(new Date(start), calendar.timeZone);
  const localEnd = localParts(new Date(end), calendar.timeZone);
  let day = Date.UTC(localStart.year, localStart.month - 1, localStart.day);
  const lastDay = Date.UTC(localEnd.year, localEnd.month - 1, localEnd.day);
  let accumulated = 0;
  let pauseIndex = 0;

  while (day <= lastDay) {
    const date = new Date(day);
    const weekday = weekdayKeys[date.getUTCDay()]!;
    const hours = calendar.weeklyHours[weekday];
    const dateKey = date.toISOString().slice(0, 10);
    if (hours.enabled && !isClosedDate(calendar.closures, dateKey)) {
      const open = timeAsMinutes(hours.opensAt);
      const close = timeAsMinutes(hours.closesAt);
      const windowStart = localTimeToUtc(date, open, calendar.timeZone);
      const windowEnd = localTimeToUtc(date, close, calendar.timeZone);
      const overlapStart = Math.max(start, windowStart);
      const overlapEnd = Math.min(end, windowEnd);
      if (overlapEnd > overlapStart) {
        while (pauseIndex < pauses.length && pauses[pauseIndex]!.end <= overlapStart) pauseIndex += 1;
        let cursor = overlapStart;
        let index = pauseIndex;
        while (index < pauses.length && pauses[index]!.start < overlapEnd) {
          const pause = pauses[index]!;
          const clippedStart = Math.max(cursor, pause.start);
          const clippedEnd = Math.min(overlapEnd, pause.end);
          if (clippedStart > cursor) accumulated += (clippedStart - cursor) / minuteMilliseconds;
          cursor = Math.max(cursor, clippedEnd);
          if (accumulated >= maximumMinutes) return maximumMinutes;
          index += 1;
        }
        if (overlapEnd > cursor) accumulated += (overlapEnd - cursor) / minuteMilliseconds;
        if (accumulated >= maximumMinutes) return maximumMinutes;
      }
    }
    day += dayMilliseconds;
  }

  return accumulated;
}

export function slaState(
  startedAt: Date,
  now: Date,
  targetMinutes: number,
  warningMinutes: number,
  calendar: BusinessCalendar,
  pausedPeriods: PausedPeriod[] = [],
): SlaState {
  const elapsed = businessMinutesBetween(startedAt, now, calendar, pausedPeriods, targetMinutes);
  if (elapsed >= targetMinutes) return "breached";
  if (targetMinutes - elapsed <= warningMinutes) return "at_risk";
  return "on_track";
}

export function slaStateForTicket(
  createdAt: Date,
  firstResponseAt: Date | null,
  now: Date,
  policy: SlaPolicy,
  calendar: BusinessCalendar,
  pausedPeriods: PausedPeriod[] = [],
): { response: SlaState | null; resolution: SlaState | null } {
  if (!policy.enabled) return { response: null, resolution: null };
  const pauses = policy.pauseWhileWaiting ? pausedPeriods : [];
  return {
    response: firstResponseAt ? null : slaState(createdAt, now, policy.responseMinutes, policy.warningMinutes, calendar, pauses),
    resolution: slaState(createdAt, now, policy.resolutionMinutes, policy.warningMinutes, calendar, pauses),
  };
}

function localParts(value: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number } {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(value);
  const get = (key: string) => Number(parts.find((part) => part.type === key)?.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute") };
}

function localTimeToUtc(day: Date, minuteOfDay: number, timeZone: string): number {
  const year = day.getUTCFullYear();
  const month = day.getUTCMonth() + 1;
  const date = day.getUTCDate();
  const hour = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay % 60;
  const wanted = Date.UTC(year, month - 1, date, hour, minute);
  const offsets = new Set<number>();
  for (const hours of [-24, -6, 0, 6, 24]) offsets.add(timeZoneOffset(new Date(wanted + hours * 3_600_000), timeZone));
  const candidates = [...offsets].map((offset) => wanted - offset);
  const exact = candidates
    .filter((candidate) => {
      const part = localParts(new Date(candidate), timeZone);
      return part.year === year && part.month === month && part.day === date && part.hour === hour && part.minute === minute;
    })
    .sort((left, right) => left - right);
  if (exact.length) return exact[0]!;

  // A configured time can fall inside a spring-forward gap. Move it to the first valid local time after the gap.
  const afterGap = candidates
    .map((candidate) => ({ candidate, part: localParts(new Date(candidate), timeZone) }))
    .filter(({ part }) => part.year === year && part.month === month && part.day === date && (part.hour * 60 + part.minute) > minuteOfDay)
    .sort((left, right) => (left.part.hour * 60 + left.part.minute) - (right.part.hour * 60 + right.part.minute) || left.candidate - right.candidate);
  if (afterGap.length) return afterGap[0]!.candidate;
  return Math.min(...candidates);
}

function timeZoneOffset(value: Date, timeZone: string): number {
  const local = localParts(value, timeZone);
  const localAsUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  return localAsUtc - Math.floor(value.getTime() / minuteMilliseconds) * minuteMilliseconds;
}

function subtractPauses(start: number, end: number, pauses: Array<{ start: number; end: number }>): number {
  let cursor = start;
  let elapsed = 0;
  for (const pause of pauses) {
    const clippedStart = Math.max(cursor, pause.start);
    const clippedEnd = Math.min(end, pause.end);
    if (clippedStart > cursor) elapsed += clippedStart - cursor;
    cursor = Math.max(cursor, clippedEnd);
    if (cursor >= end) break;
  }
  if (cursor < end) elapsed += end - cursor;
  return elapsed;
}

function isClosedDate(closures: BusinessClosure[], date: string): boolean {
  const monthDay = date.slice(5);
  return closures.some((closure) => closure.repeatsAnnually ? closure.date.slice(5) === monthDay : closure.date === date);
}

function timeAsMinutes(value: string): number {
  const [hour, minute] = value.split(":").map(Number);
  return hour! * 60 + minute!;
}
