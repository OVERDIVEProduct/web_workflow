import assert from "node:assert/strict";
import test from "node:test";
import { nextScheduleAt, validateSchedule } from "../../../packages/shared/src/triggerSchedule.js";

const zone = "Asia/Taipei";
const daily = { frequency: "daily", timeZone: zone, time: "08:30" };
function check(config, after, expected) {
  const result = nextScheduleAt(config, Date.parse(after));
  assert.equal(new Date(result).toISOString(), new Date(expected).toISOString());
  assert.ok(result > Date.parse(after));
}

test("elapsed minutes and hours preserve the anchor's seconds and ignore irrelevant calendar fields", () => {
  check({ frequency: "minutes", interval: 5, timeZone: zone, time: "ignored" }, "2026-12-31T23:57:22.157Z", "2027-01-01T00:02:22.157Z");
  check({ frequency: "hours", interval: 1, timeZone: "America/New_York" }, "2026-03-08T01:59:00-05:00", "2026-03-08T03:59:00-04:00");
});

test("local calendar schedules are strictly in the future, including midnight and week boundaries", () => {
  check({ ...daily, interval: 0, weekday: 17 }, "2026-12-30T00:29:59.999Z", "2026-12-30T00:30:00Z");
  check(daily, "2026-12-31T00:30:00Z", "2027-01-01T00:30:00Z");
  check({ ...daily, time: "00:00", timeZone: "Asia/Kathmandu" }, "2026-01-01T18:14:00Z", "2026-01-01T18:15:00Z");
  const sunday = { ...daily, frequency: "weekly", weekday: 0 };
  check(sunday, "2026-01-03T23:55:00Z", "2026-01-04T00:30:00Z");
  check(sunday, "2026-01-04T00:30:00Z", "2026-01-11T00:30:00Z");
});

test("monthly schedules skip nonexistent dates and accept leap days", () => {
  const month = { ...daily, frequency: "monthly", dayOfMonth: 31 };
  check(month, "2026-01-31T00:30:00Z", "2026-03-31T00:30:00Z");
  check({ ...month, dayOfMonth: 29 }, "2028-02-01T00:00:00Z", "2028-02-29T00:30:00Z");
  check({ ...month, dayOfMonth: 1 }, "2026-12-22T00:30:00Z", "2027-01-01T00:30:00Z");
});

test("DST skips missing wall times and runs only once at the first repeated time", () => {
  const eastern = { ...daily, timeZone: "America/New_York", time: "02:30" };
  check(eastern, "2026-03-07T07:30:00Z", "2026-03-09T06:30:00Z");
  const repeated = { ...eastern, time: "01:30" };
  check(repeated, "2026-11-01T04:30:00Z", "2026-11-01T05:30:00Z");
  check(repeated, "2026-11-01T05:30:00Z", "2026-11-02T06:30:00Z");
  check(repeated, "2026-11-01T06:10:00Z", "2026-11-02T06:30:00Z");
});

test("calendar schedules also handle half-hour clock changes and skipped dates", () => {
  const island = { ...daily, timeZone: "Australia/Lord_Howe", time: "02:15" };
  check(island, "2026-10-03T00:00:00Z", "2026-10-04T15:15:00Z");
  const repeated = { ...island, time: "01:45" };
  check(repeated, "2026-04-04T12:00:00Z", "2026-04-04T14:45:00Z");
  check(repeated, "2026-04-04T14:45:00Z", "2026-04-05T15:15:00Z");
  check({ ...daily, timeZone: "Pacific/Apia" }, "2011-12-29T18:30:00Z", "2011-12-30T18:30:00Z");
});

test("invalid fields, time zones and anchors are rejected instead of using local defaults", () => {
  for (const patch of [
    { frequency: "cron" }, { frequency: "minutes" }, { frequency: "hours", interval: 1.2 },
    { frequency: "minutes", interval: -1 }, { frequency: "hours", interval: "3" },
    { frequency: "hours", interval: Number.MAX_SAFE_INTEGER },
    { time: "7:30" }, { time: "24:00" }, { time: "09:60" }, { time: undefined },
    { timeZone: undefined }, { timeZone: "Fake/Zone" }, { timeZone: "+08:00" },
    { frequency: "weekly", weekday: 7 }, { frequency: "weekly", weekday: -1 },
    { frequency: "monthly", dayOfMonth: 0 }, { frequency: "monthly", dayOfMonth: 32 },
  ]) assert.throws(() => validateSchedule({ ...daily, ...patch }), RangeError);
  assert.throws(() => nextScheduleAt(daily, NaN), RangeError);
  assert.throws(() => nextScheduleAt({ ...daily, frequency: "hours", interval: Number.MAX_SAFE_INTEGER }, 0), RangeError);
});
