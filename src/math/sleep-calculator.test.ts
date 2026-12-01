import { describe, expect, it } from "vitest";
import {
  AGE_NORMS,
  DEEP_BY_CYCLE,
  REM_BY_CYCLE,
  calculateSleep,
  checkNight,
  formatClock,
  nightTimeline,
  parseClock,
  sleepExactly,
  sleepRangeForAge,
  splitDuration,
} from "./sleep-calculator.js";

describe("parseClock", () => {
  it("parses HH:MM, H:MM and HH:MM:SS", () => {
    expect(parseClock("07:30")).toBe(450);
    expect(parseClock("7:05")).toBe(425);
    expect(parseClock(" 23:59:30 ")).toBe(1439);
    expect(parseClock("00:00")).toBe(0);
  });

  it("rejects out-of-range and malformed times", () => {
    for (const v of ["24:00", "12:60", "", "7", "7:5", "abc", "07-30", "-1:00"]) {
      expect(parseClock(v)).toBeNull();
    }
  });
});

describe("formatClock", () => {
  it("wraps around the day in both directions", () => {
    expect(formatClock(0)).toBe("00:00");
    expect(formatClock(1440)).toBe("00:00");
    expect(formatClock(1500)).toBe("01:00");
    expect(formatClock(-15)).toBe("23:45");
    expect(formatClock(90.4)).toBe("01:30");
  });
});

describe("splitDuration", () => {
  it("splits minutes into hours and minutes, never negative", () => {
    expect(splitDuration(465)).toEqual({ hours: 7, minutes: 45 });
    expect(splitDuration(-30)).toEqual({ hours: 0, minutes: 0 });
  });
});

describe("calculateSleep", () => {
  it("bedtime mode: wake at 07:00 with 90-minute cycles and 15-minute buffer", () => {
    // 6 cycles: 540 + 15 = 555 min before 07:00 -> 21:45 previous day
    // 5 cycles: 450 + 15 = 465 -> 23:15 previous day
    // 4 cycles: 375 -> 00:45 same day ; 3 cycles: 285 -> 02:15
    const r = calculateSleep({ mode: "bedtime", time: "07:00" });
    expect(r.valid).toBe(true);
    expect(r.anchor).toBe("07:00");
    expect(r.options.map((o) => o.time)).toEqual(["21:45", "23:15", "00:45", "02:15"]);
    expect(r.options.map((o) => o.dayOffset)).toEqual([-1, -1, 0, 0]);
    expect(r.options.map((o) => o.cycles)).toEqual([6, 5, 4, 3]);
    expect(r.options.map((o) => o.recommended)).toEqual([true, true, false, false]);
    expect(r.options[0].sleepMinutes).toBe(540);
    expect(r.options[0].inBedMinutes).toBe(555);
    expect(r.options[0].timeMinutes).toBe(21 * 60 + 45);
  });

  it("wakeup mode: in bed at 23:00", () => {
    // 3 cycles: 23:00 + 285 = 03:45 (+1) ... 6 cycles: + 555 = 08:15 (+1)
    const r = calculateSleep({ mode: "wakeup", time: "23:00" });
    expect(r.options.map((o) => o.time)).toEqual(["03:45", "05:15", "06:45", "08:15"]);
    expect(r.options.every((o) => o.dayOffset === 1)).toBe(true);
  });

  it("wakeup mode on the same day", () => {
    const r = calculateSleep({ mode: "wakeup", time: "00:30", fallAsleepMinutes: 0 });
    expect(r.options[0].time).toBe("05:00"); // 0:30 + 270
    expect(r.options[0].dayOffset).toBe(0);
  });

  it("clamps cycle length, buffer and cycle counts", () => {
    const r = calculateSleep({
      mode: "wakeup",
      time: "22:00",
      cycleMinutes: 10,
      fallAsleepMinutes: 500,
      minCycles: 0,
      maxCycles: 50,
    });
    expect(r.cycleMinutes).toBe(60);
    expect(r.fallAsleepMinutes).toBe(180); // the buffer may be up to 3 h
    expect(r.options.map((o) => o.cycles)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const big = calculateSleep({ mode: "wakeup", time: "22:00", cycleMinutes: 999 });
    expect(big.cycleMinutes).toBe(120);
  });

  it("raises maxCycles to minCycles when they are crossed", () => {
    const r = calculateSleep({ mode: "wakeup", time: "22:00", minCycles: 5, maxCycles: 2 });
    expect(r.options.map((o) => o.cycles)).toEqual([5]);
  });

  it("returns the invalid result for a bad anchor time", () => {
    const r = calculateSleep({ mode: "bedtime", time: "25:00" });
    expect(r.valid).toBe(false);
    expect(r.options).toEqual([]);
    expect(r.anchor).toBe("");
    expect(calculateSleep({ mode: "bedtime", time: "" }).valid).toBe(false);
  });
});

describe("naps and input limits", () => {
  it("nap mode: 10 and 20 minutes and one full cycle after the fall-asleep buffer", () => {
    const r = calculateSleep({ mode: "nap", time: "13:00", fallAsleepMinutes: 5 });
    expect(r.valid).toBe(true);
    expect(r.options.map((o) => o.time)).toEqual(["13:15", "13:25", "14:35"]);
    expect(r.options.map((o) => o.cycles)).toEqual([0, 0, 1]);
    expect(r.options.map((o) => o.shortNap)).toEqual([true, true, false]);
    expect(r.options.map((o) => o.recommended)).toEqual([false, true, false]);
  });

  it("nap mode crosses midnight like the other modes", () => {
    const r = calculateSleep({
      mode: "nap",
      time: "23:50",
      cycleMinutes: 90,
      fallAsleepMinutes: 15,
    });
    expect(r.options[2]).toMatchObject({ time: "01:35", dayOffset: 1 });
  });

  it("flags a cycle length outside 60–120 instead of hiding the change", () => {
    const r = calculateSleep({ mode: "bedtime", time: "07:00", cycleMinutes: 20 });
    expect(r.cycleMinutes).toBe(60);
    expect(r.cycleClamped).toBe(true);
    expect(calculateSleep({ mode: "bedtime", time: "07:00", cycleMinutes: 100 }).cycleClamped).toBe(
      false,
    );
  });

  it("accepts a fall-asleep buffer up to 180 minutes", () => {
    const r = calculateSleep({ mode: "bedtime", time: "07:00", fallAsleepMinutes: 120 });
    expect(r.fallAsleepMinutes).toBe(120);
    expect(r.fallAsleepClamped).toBe(false);
    expect(r.options.find((o) => o.cycles === 6)?.inBedMinutes).toBe(540 + 120);
    expect(
      calculateSleep({ mode: "bedtime", time: "07:00", fallAsleepMinutes: 300 }),
    ).toMatchObject({ fallAsleepMinutes: 180, fallAsleepClamped: true });
  });

  it("falls back to the defaults for NaN instead of printing NaN:NaN", () => {
    const r = calculateSleep({ mode: "bedtime", time: "07:00", cycleMinutes: Number.NaN });
    expect(r.cycleMinutes).toBe(90);
    expect(r.options[0].time).toMatch(/^\d\d:\d\d$/);
  });
});

describe("recommended range and the list of options", () => {
  it("marks options by sleep length, not by cycle count", () => {
    // 100-minute cycles: 5 = 8 h 20 (inside 7–9 h), 6 = 10 h (outside)
    const r = calculateSleep({ mode: "bedtime", time: "07:00", cycleMinutes: 100 });
    expect(r.options.map((o) => [o.cycles, o.recommended])).toEqual([
      [6, false],
      [5, true],
      [4, false],
      [3, false],
    ]);
  });

  it("lists enough cycles to reach the range when they are short", () => {
    // 60-minute cycles: 7, 8 and 9 hours are 7, 8 and 9 cycles
    const r = calculateSleep({ mode: "wakeup", time: "22:00", cycleMinutes: 60 });
    expect(r.options.map((o) => [o.cycles, o.recommended])).toEqual([
      [6, false],
      [7, true],
      [8, true],
      [9, true],
    ]);
  });

  it("school children get a 7-cycle option, adults do not", () => {
    const school = calculateSleep({
      mode: "bedtime",
      time: "07:00",
      range: sleepRangeForAge("school"),
    });
    // 7 × 90 + 15 = 645 min before 07:00 -> 20:15
    expect(school.options[0]).toMatchObject({ cycles: 7, time: "20:15", recommended: true });
    expect(school.options.map((o) => o.recommended)).toEqual([true, true, false, false]);
    const teen = calculateSleep({
      mode: "bedtime",
      time: "07:00",
      range: sleepRangeForAge("teen"),
    });
    expect(teen.options.map((o) => [o.cycles, o.recommended])).toEqual([
      [6, true],
      [5, false],
      [4, false],
      [3, false],
    ]);
  });

  it("65+: 7–8 h, and no whole number of 100-minute cycles fits", () => {
    const range = sleepRangeForAge("older");
    expect(range).toEqual({ min: 420, max: 480 });
    const r = calculateSleep({ mode: "bedtime", time: "07:00", cycleMinutes: 100, range });
    expect(r.options.some((o) => o.recommended)).toBe(false);
  });

  it("falls back to the adult range for unknown ids and for the ages with naps", () => {
    expect(sleepRangeForAge("nope")).toEqual({ min: 420, max: 540 });
    expect(sleepRangeForAge("infant")).toEqual({ min: 420, max: 540 });
    // the published table, hours per day
    expect(AGE_NORMS.map((n) => `${n.min}-${n.max}`)).toEqual([
      "14-17",
      "12-15",
      "11-14",
      "10-13",
      "9-11",
      "8-10",
      "7-9",
      "7-8",
    ]);
  });
});

describe("sleepExactly", () => {
  it("8 h before 07:00 is a 22:45 bedtime: five cycles and 30 minutes", () => {
    expect(sleepExactly({ mode: "bedtime", time: "07:00", sleepMinutes: 480 })).toEqual({
      time: "22:45",
      timeMinutes: 22 * 60 + 45,
      dayOffset: -1,
      sleepMinutes: 480,
      fullCycles: 5,
      restMinutes: 30,
    });
  });

  it("adds forward from a bedtime and respects the settings", () => {
    const r = sleepExactly({
      mode: "wakeup",
      time: "23:40",
      sleepMinutes: 450,
      cycleMinutes: 100,
      fallAsleepMinutes: 30,
    });
    // 23:40 + 0:30 + 7:30 = 07:40 next day; 450 = 4 × 100 + 50
    expect(r).toMatchObject({ time: "07:40", dayOffset: 1, fullCycles: 4, restMinutes: 50 });
  });

  it("rejects bad times and lengths outside 1–16 h", () => {
    expect(sleepExactly({ mode: "bedtime", time: "", sleepMinutes: 480 })).toBeNull();
    expect(sleepExactly({ mode: "bedtime", time: "07:00", sleepMinutes: Number.NaN })).toBeNull();
    expect(sleepExactly({ mode: "bedtime", time: "07:00", sleepMinutes: 59 })).toBeNull();
    expect(sleepExactly({ mode: "bedtime", time: "07:00", sleepMinutes: 961 })).toBeNull();
    expect(sleepExactly({ mode: "bedtime", time: "07:00", sleepMinutes: 60 })?.time).toBe("05:45");
    expect(sleepExactly({ mode: "bedtime", time: "07:00", sleepMinutes: 960 })?.time).toBe("14:45");
  });
});

describe("checkNight", () => {
  it("23:00 to 07:00: 7 h 45 of sleep, 15 minutes past the fifth seam", () => {
    const r = checkNight({ bed: "23:00", wake: "07:00" });
    expect(r).toMatchObject({
      valid: true,
      inBedMinutes: 480,
      sleepMinutes: 465,
      fullCycles: 5,
      restMinutes: 15,
      seamDistance: 15,
      atSeam: false,
      verdict: "within",
      gapMinutes: 0,
    });
    expect(r.before).toMatchObject({ time: "06:45", cycles: 5, recommended: true, dayOffset: 1 });
    expect(r.after).toMatchObject({ time: "08:15", cycles: 6, recommended: true });
  });

  it("calls an alarm within ten minutes of a seam a hit, on both sides", () => {
    expect(checkNight({ bed: "23:00", wake: "06:45" })).toMatchObject({
      seamDistance: 0,
      atSeam: true,
    });
    expect(checkNight({ bed: "23:00", wake: "06:55" })).toMatchObject({
      seamDistance: 10,
      atSeam: true,
    });
    expect(checkNight({ bed: "23:00", wake: "06:56" }).atSeam).toBe(false);
    // 8:05 is 10 minutes before the sixth seam
    expect(checkNight({ bed: "23:00", wake: "08:05" })).toMatchObject({
      seamDistance: 10,
      atSeam: true,
    });
  });

  it("compares with the range: 5 h 45 is 1 h 15 short, 10 h 45 is 1 h 45 over", () => {
    expect(checkNight({ bed: "01:00", wake: "07:00" })).toMatchObject({
      sleepMinutes: 345,
      verdict: "below",
      gapMinutes: 75,
    });
    expect(checkNight({ bed: "22:00", wake: "09:00" })).toMatchObject({
      sleepMinutes: 645,
      verdict: "above",
      gapMinutes: 105,
    });
    expect(
      checkNight({ bed: "22:00", wake: "09:00", range: sleepRangeForAge("school") }).verdict,
    ).toBe("within");
    // the ends of the range count as inside
    expect(checkNight({ bed: "23:45", wake: "07:00" }).verdict).toBe("within");
    expect(checkNight({ bed: "21:45", wake: "07:00" }).verdict).toBe("within");
  });

  it("less than a cycle has no seam behind it", () => {
    const r = checkNight({ bed: "23:00", wake: "23:45" });
    expect(r).toMatchObject({ sleepMinutes: 30, fullCycles: 0, seamDistance: 60, before: null });
    expect(r.after?.time).toBe("00:45");
  });

  it("explains why there is nothing to show", () => {
    expect(checkNight({ bed: "", wake: "07:00" })).toMatchObject({ valid: false, reason: "time" });
    expect(checkNight({ bed: "07:00", wake: "07:00" }).reason).toBe("same");
    expect(checkNight({ bed: "23:00", wake: "23:15" }).reason).toBe("noSleep");
    expect(checkNight({ bed: "23:00", wake: "23:16" }).valid).toBe(true);
  });
});

describe("nightTimeline", () => {
  it("puts the cycles on the clock, across midnight", () => {
    const rows = nightTimeline({ bedMinutes: 23 * 60, sleepMinutes: 450 });
    expect(rows.map((r) => `${r.start}-${r.end}`)).toEqual([
      "23:15-00:45",
      "00:45-02:15",
      "02:15-03:45",
      "03:45-05:15",
      "05:15-06:45",
    ]);
    expect(rows.every((r) => !r.partial)).toBe(true);
    expect(rows[0]).toMatchObject({ deep: [20, 40], rem: [1, 5] });
  });

  it("marks the cycle the alarm cuts short", () => {
    const rows = nightTimeline({ bedMinutes: 23 * 60, sleepMinutes: 465 });
    expect(rows).toHaveLength(6);
    expect(rows[5]).toMatchObject({ partial: true, minutes: 15, start: "06:45", end: "07:00" });
  });

  it("scales the phases with the cycle and reuses the last cycle after the sixth", () => {
    const rows = nightTimeline({ bedMinutes: 0, sleepMinutes: 420, cycleMinutes: 60 });
    expect(rows).toHaveLength(7);
    expect(rows[0].deep).toEqual([13, 27]);
    expect(rows[6].rem).toEqual([20, 27]);
    expect(rows[6].deep).toBeNull();
  });

  it("has no rows without sleep", () => {
    expect(nightTimeline({ bedMinutes: 0, sleepMinutes: 0 })).toEqual([]);
  });

  it("five typical cycles add up to the published shares of the night", () => {
    const sum = (rows: typeof DEEP_BY_CYCLE, i: 0 | 1) =>
      rows.slice(0, 5).reduce((s, r) => s + (r?.[i] ?? 0), 0) / 450;
    // deep 13–23 %, REM 20–25 % (NBK19956), to about one percent
    expect(sum(DEEP_BY_CYCLE, 0)).toBeGreaterThan(0.115);
    expect(sum(DEEP_BY_CYCLE, 1)).toBeLessThan(0.25);
    expect(sum(REM_BY_CYCLE, 0)).toBeGreaterThan(0.185);
    expect(sum(REM_BY_CYCLE, 1)).toBeLessThan(0.265);
  });
});
