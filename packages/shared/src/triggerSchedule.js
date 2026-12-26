const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const intervalMs = (frequency, interval) => interval * (frequency === "minutes" ? MINUTE : 60 * MINUTE);

function scheduleFormatter(config) {
  const { frequency, interval, time, timeZone, weekday, dayOfMonth } = config ?? {};
  if (frequency === "minutes" || frequency === "hours") {
    if (!Number.isSafeInteger(interval) || interval < 1 ||
        !Number.isFinite(new Date(intervalMs(frequency, interval)).getTime()))
      throw RangeError("Invalid schedule interval");
  } else {
    if (!["daily", "weekly", "monthly"].includes(frequency)) throw RangeError("Invalid schedule frequency");
    if (typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw RangeError("Invalid schedule time");
    if (frequency === "weekly" && (!Number.isInteger(weekday) || weekday < 0 || weekday > 6))
      throw RangeError("Invalid schedule weekday");
    if (frequency === "monthly" && (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31))
      throw RangeError("Invalid schedule day of month");
  }
  // Explicit named zones only. Never fall back to the host's local time zone.
  if (typeof timeZone !== "string" || !/^[A-Za-z]/.test(timeZone)) throw RangeError("Invalid schedule time zone");
  return new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  });
}

export function validateSchedule(config) {
  scheduleFormatter(config);
}

// Encode the local calendar fields as UTC so all calendar arithmetic is host-independent.
function wallClock(formatter, ms) {
  const parts = {};
  for (const { type, value } of formatter.formatToParts(ms)) {
    if (type !== "literal") parts[type] = Number(value);
  }
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

function firstInstant(formatter, wallMs) {
  // Check both sides of a possible offset transition. Skip nonexistent local
  // times and fire only once (the earlier occurrence) when clocks turn back.
  let first = Infinity;
  for (const probe of [wallMs - DAY, wallMs + DAY]) {
    const offset = wallClock(formatter, probe) - probe;
    const candidate = wallMs - offset;
    if (candidate < first && wallClock(formatter, candidate) === wallMs) first = candidate;
  }
  return first;
}

export function nextScheduleAt(config, afterMs) {
  if (!Number.isSafeInteger(afterMs) || !Number.isFinite(new Date(afterMs).getTime()))
    throw RangeError("Invalid schedule start");
  const formatter = scheduleFormatter(config);
  const { frequency, interval, time, weekday, dayOfMonth } = config;
  // Durations are elapsed time, including across changes in local UTC offset.
  if (frequency === "minutes" || frequency === "hours") {
    const next = afterMs + intervalMs(frequency, interval);
    if (!Number.isFinite(new Date(next).getTime())) throw RangeError("Schedule exceeds date range");
    return next;
  }

  const local = new Date(wallClock(formatter, afterMs));
  const [hour, minute] = time.split(":").map(Number);
  local.setUTCHours(hour, minute, 0, 0);
  if (frequency === "weekly") local.setUTCDate(local.getUTCDate() + (weekday - local.getUTCDay() + 7) % 7);
  if (frequency === "monthly") local.setUTCDate(1);
  // Jump by whole calendar periods, never scan minute by minute.
  for (let period = 0; period < 12; period++) {
    const wall = new Date(local);
    if (frequency === "monthly") {
      local.setUTCMonth(local.getUTCMonth() + 1);
      wall.setUTCDate(dayOfMonth);
      if (wall.getUTCDate() !== dayOfMonth) continue;
    } else {
      local.setUTCDate(local.getUTCDate() + (frequency === "weekly" ? 7 : 1));
    }
    const instant = firstInstant(formatter, wall.getTime());
    if (Number.isFinite(instant) && instant > afterMs) return instant;
  }
  throw RangeError("No valid schedule occurrence");
}
