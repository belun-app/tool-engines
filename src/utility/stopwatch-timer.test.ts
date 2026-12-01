import { describe, expect, it } from "vitest";
import {
  alarmIsDue,
  alarmNeedsReschedule,
  clampSignal,
  computeLaps,
  countdownFromFields,
  formatCountdown,
  formatDuration,
  formatMark,
  handTimedMark,
  handTimingErrorPercent,
  lapPace,
  lapSummary,
  lapsToTable,
  normalizeSignal,
  parseSavedStopwatch,
  parseSavedTimer,
  parseTimerHash,
  signalMarks,
  splitSeconds,
} from "./stopwatch-timer.js";

describe("formatDuration", () => {
  it("uses the given decimal separator before centiseconds", () => {
    expect(formatDuration(1_518, true, ",").display).toBe("00:01,51");
    expect(formatDuration(1_518).display).toBe("00:01.51");
    expect(formatDuration(1_518, false, ",").display).toBe("00:01");
  });

  it("formats zero as 00:00.00", () => {
    expect(formatDuration(0)).toEqual({
      hours: 0,
      minutes: 0,
      seconds: 0,
      centiseconds: 0,
      display: "00:00.00",
    });
  });

  it("formats sub-hour durations as mm:ss.cc", () => {
    // 83 456 ms = 1 min 23 s 456 ms -> 45 centiseconds (floored)
    const r = formatDuration(83_456);
    expect(r.minutes).toBe(1);
    expect(r.seconds).toBe(23);
    expect(r.centiseconds).toBe(45);
    expect(r.display).toBe("01:23.45");
  });

  it("adds an unpadded hours segment from one hour up", () => {
    // 1 h 2 min 3 s 450 ms = 3 723 450 ms
    expect(formatDuration(3_723_450).display).toBe("1:02:03.45");
    // 100 h
    expect(formatDuration(360_000_000).display).toBe("100:00:00.00");
  });

  it("floors, never rounds up, at boundaries", () => {
    expect(formatDuration(59_999).display).toBe("00:59.99");
    expect(formatDuration(3_599_999).display).toBe("59:59.99");
    expect(formatDuration(3_600_000).display).toBe("1:00:00.00");
    expect(formatDuration(9).display).toBe("00:00.00");
  });

  it("omits centiseconds when asked", () => {
    expect(formatDuration(83_456, false).display).toBe("01:23");
    expect(formatDuration(3_723_450, false).display).toBe("1:02:03");
  });

  it("treats negative, NaN and Infinity as zero", () => {
    for (const v of [-1000, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(formatDuration(v).display).toBe("00:00.00");
    }
  });

  it("handles fractional milliseconds", () => {
    expect(formatDuration(1234.9).display).toBe("00:01.23");
  });
});

describe("formatCountdown", () => {
  it("rounds whole seconds up so the last second reads 00:01, not 00:00", () => {
    expect(formatCountdown(60_000).display).toBe("01:00");
    expect(formatCountdown(59_900).display).toBe("01:00");
    expect(formatCountdown(900).display).toBe("00:01");
    expect(formatCountdown(1).display).toBe("00:01");
    expect(formatCountdown(0).display).toBe("00:00");
  });

  it("treats negative and non-finite values as zero", () => {
    expect(formatCountdown(-5).display).toBe("00:00");
    expect(formatCountdown(Number.NaN).display).toBe("00:00");
  });
});

describe("countdownFromFields", () => {
  const seconds = (h: number, m: number, s: number) => countdownFromFields(h, m, s).seconds;

  it("caps hours at 99, the largest the display shows", () => {
    expect(countdownFromFields(100, 0, 0)).toEqual({ seconds: 356_400, capped: true });
    expect(countdownFromFields(1000, 5, 0)).toEqual({ seconds: 356_700, capped: true });
    expect(countdownFromFields(99, 59, 59)).toEqual({ seconds: 359_999, capped: false });
  });

  it("caps the sum at 99:59:59 (minutes alone reached 1666 hours before)", () => {
    expect(countdownFromFields(99, 60, 0)).toEqual({ seconds: 359_999, capped: true });
    expect(countdownFromFields(0, 99_999, 0)).toEqual({ seconds: 359_999, capped: true });
    expect(countdownFromFields(0, 0, 1e300)).toEqual({ seconds: 359_999, capped: true });
  });

  it("sums h/m/s", () => {
    expect(countdownFromFields(1, 30, 15)).toEqual({ seconds: 5415, capped: false });
    expect(countdownFromFields(0, 0, 0)).toEqual({ seconds: 0, capped: false });
  });

  it("allows minutes/seconds above 59 (normalised by the sum)", () => {
    expect(seconds(0, 90, 90)).toBe(90 * 60 + 90);
  });

  it("carries a fraction down instead of dropping it", () => {
    expect(seconds(1.5, 0, 0)).toBe(5400);
    expect(seconds(0, 2.5, 0)).toBe(150);
    // 99.5 h is under the limit; 0.1 h and 1.1 h are not exact in binary.
    expect(seconds(99.5, 0, 0)).toBe(358_200);
    expect(seconds(0.1, 0, 0)).toBe(360);
    expect(seconds(1.1, 0, 0)).toBe(3960);
    expect(seconds(0, 0, 0.4)).toBe(0);
    expect(seconds(0, 0, 0.5)).toBe(1);
  });

  it("counts negative and non-finite parts as 0", () => {
    expect(seconds(-1, 5, 0)).toBe(300);
    expect(seconds(Number.NaN, Number.POSITIVE_INFINITY, 10)).toBe(10);
  });

  it("comes back unchanged after the fields are written back", () => {
    for (const raw of [0, 1, 59, 60, 3599, 3600, 5400, 86_399, 359_999]) {
      const { h, m, s } = splitSeconds(raw);
      expect(countdownFromFields(h, m, s)).toEqual({ seconds: raw, capped: false });
    }
  });
});

describe("computeLaps", () => {
  it("returns no laps for an empty list", () => {
    expect(computeLaps([])).toEqual({ laps: [], fastestIndex: -1, slowestIndex: -1 });
  });

  it("does not mark fastest/slowest with a single lap", () => {
    const r = computeLaps([5000]);
    expect(r.laps).toEqual([{ index: 1, duration: 5000, total: 5000 }]);
    expect(r.fastestIndex).toBe(-1);
    expect(r.slowestIndex).toBe(-1);
  });

  it("derives per-lap splits from cumulative times", () => {
    // splits: 10 000, 8 000, 12 000, 9 000
    const r = computeLaps([10_000, 18_000, 30_000, 39_000]);
    expect(r.laps.map((l) => l.duration)).toEqual([10_000, 8_000, 12_000, 9_000]);
    expect(r.laps.map((l) => l.index)).toEqual([1, 2, 3, 4]);
    expect(r.laps[3].total).toBe(39_000);
    expect(r.fastestIndex).toBe(1);
    expect(r.slowestIndex).toBe(2);
  });

  it("marks nothing when every lap is equal", () => {
    const r = computeLaps([1000, 2000, 3000]);
    expect(r.fastestIndex).toBe(-1);
    expect(r.slowestIndex).toBe(-1);
  });

  it("keeps the first lap on partial ties", () => {
    // durations 1000, 1000, 3000: the first of the two fastest wins
    const r = computeLaps([1000, 2000, 5000]);
    expect(r.fastestIndex).toBe(0);
    expect(r.slowestIndex).toBe(2);
  });

  it("drops negative and non-finite entries", () => {
    const r = computeLaps([1000, -5, Number.NaN, 3000, Number.POSITIVE_INFINITY]);
    expect(r.laps.map((l) => l.duration)).toEqual([1000, 2000]);
  });
});

describe("alarm clock sync", () => {
  it("keeps the queued beeps while the audio clock agrees with the countdown", () => {
    expect(alarmNeedsReschedule(30_000, 30_000)).toBe(false);
    expect(alarmNeedsReschedule(30_200, 30_000)).toBe(false);
    expect(alarmNeedsReschedule(29_800, 30_000)).toBe(false);
  });

  it("re-queues after the audio clock stalled (sleep, lock, audio taken by a call)", () => {
    // 20 s of sleep: the screen shows 10 s left, the audio clock still thinks 30 s.
    expect(alarmNeedsReschedule(30_000, 10_000)).toBe(true);
    expect(alarmNeedsReschedule(1_000, 600)).toBe(true);
    expect(alarmNeedsReschedule(Number.NaN, 5_000)).toBe(true);
  });

  it("treats a countdown already past zero as zero left", () => {
    expect(alarmNeedsReschedule(0, -40)).toBe(false);
    expect(alarmNeedsReschedule(5_000, -40)).toBe(true);
  });

  it("at 00:00: due beeps play on, beeps still far ahead must sound now instead", () => {
    expect(alarmIsDue(0)).toBe(true);
    expect(alarmIsDue(120)).toBe(true);
    expect(alarmIsDue(-300)).toBe(true);
    expect(alarmIsDue(20_000)).toBe(false);
    expect(alarmIsDue(Number.NaN)).toBe(false);
  });
});

describe("lapSummary", () => {
  it("counts laps, the mean and the spread", () => {
    // splits 10, 5, 20 s: mean 35/3 s, spread 15 s
    const s = lapSummary(computeLaps([10_000, 15_000, 35_000]).laps);
    expect(s?.count).toBe(3);
    expect(s?.averageMs).toBeCloseTo(11_666.667, 2);
    expect(s?.spreadMs).toBe(15_000);
  });

  it("is null without laps and has no spread with one", () => {
    expect(lapSummary([])).toBeNull();
    expect(lapSummary(computeLaps([4_200]).laps)).toEqual({
      count: 1,
      averageMs: 4_200,
      spreadMs: 0,
    });
  });
});

describe("lapPace", () => {
  it("turns a 400 m lap into pace and speed", () => {
    // 96 s per 400 m = 240 s per km = 15 km/h
    const p = lapPace(96_000, 400);
    expect(p).toEqual({ secondsPerKm: 240, kmh: 15, display: "4:00" });
  });

  it("rounds to the second with a carry into minutes and hours", () => {
    expect(lapPace(299_600, 1000)?.display).toBe("5:00");
    expect(lapPace(3_599_600, 1000)?.display).toBe("1:00:00");
    expect(lapPace(61_000, 1000)?.display).toBe("1:01");
  });

  it("is null for an empty distance, an empty lap and junk", () => {
    for (const [ms, m] of [
      [1000, 0],
      [1000, -400],
      [0, 400],
      [Number.NaN, 400],
      [1000, Number.POSITIVE_INFINITY],
    ])
      expect(lapPace(ms, m)).toBeNull();
  });
});

describe("lapsToTable", () => {
  const headers = ["Lap", "Split", "Total", "Split, s", "Pace", "km/h"];
  const { laps } = computeLaps([96_000, 186_129]);

  it("puts the oldest lap first and leaves pace out without a lap length", () => {
    expect(lapsToTable(laps, { headers, delimiter: "\t", decimalSeparator: "." })).toBe(
      "Lap\tSplit\tTotal\tSplit, s\r\n1\t01:36.00\t01:36.00\t96.00\r\n2\t01:30.12\t03:06.12\t90.12",
    );
  });

  it("writes a Russian CSV: semicolons, decimal commas, pace and speed", () => {
    const csv = lapsToTable(laps, {
      headers,
      delimiter: ";",
      decimalSeparator: ",",
      metres: 400,
    }).split("\r\n");
    expect(csv[0]).toBe("Lap;Split;Total;Split, s;Pace;km/h");
    expect(csv[1]).toBe("1;01:36,00;01:36,00;96,00;4:00;15,0");
    // 90.129 s / 0.4 km = 225.3 s/km -> 3:45, 15.98 km/h
    expect(csv[2]).toBe("2;01:30,12;03:06,12;90,12;3:45;16,0");
  });

  it("quotes cells that contain the delimiter", () => {
    const csv = lapsToTable(laps, { headers, delimiter: ",", decimalSeparator: "." });
    expect(csv.split("\r\n")[0]).toBe('Lap,Split,Total,"Split, s"');
  });

  it("is only the header without laps", () => {
    expect(lapsToTable([], { headers, delimiter: "\t", decimalSeparator: "." })).toBe(
      "Lap\tSplit\tTotal\tSplit, s",
    );
  });
});

describe("repeating signal", () => {
  it("accepts 5 s to 1 h, everything else is off", () => {
    expect([5, 30, 3600, 30.9].map(normalizeSignal)).toEqual([5, 30, 3600, 30]);
    expect([4, 4.9, 3601, 0, -30, Number.NaN].map(normalizeSignal)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("corrects a typed interval to one that works", () => {
    expect([4, 5, 7.9, 45, 3600, 3601, -1].map(clampSignal)).toEqual([5, 5, 7, 45, 3600, 3600, 5]);
    expect(clampSignal(Number.NaN)).toBe(0);
    for (const v of [0, 4.99, 7.9, 1e9]) expect(normalizeSignal(clampSignal(v))).toBeGreaterThan(0);
  });

  it("lists the marks after `from` and up to `to`, never 00:00", () => {
    expect(signalMarks(0, 90_000, 30_000)).toEqual([30_000, 60_000, 90_000]);
    expect(signalMarks(0, 29_999, 30_000)).toEqual([]);
    // The mark at 30 s has sounded already; consecutive windows never repeat one.
    expect(signalMarks(30_000, 90_000, 30_000)).toEqual([60_000, 90_000]);
    expect(signalMarks(29_999, 30_000, 30_000)).toEqual([30_000]);
  });

  it("returns nothing for a zero interval or junk", () => {
    expect(signalMarks(0, 1000, 0)).toEqual([]);
    expect(signalMarks(Number.NaN, 1000, 10)).toEqual([]);
    expect(signalMarks(0, Number.POSITIVE_INFINITY, 10)).toEqual([]);
  });
});

describe("parseSavedStopwatch", () => {
  const now = 1_800_000_000_000;
  const ok = {
    startedAt: now - 60_000,
    elapsed: 5_000,
    laps: [10_000, 40_000],
    savedAt: now - 30_000,
    signalS: 30,
    metres: 400,
  };
  const read = (v: unknown, maxAge?: number) => parseSavedStopwatch(JSON.stringify(v), now, maxAge);

  it("reads back a running and a paused measurement", () => {
    expect(read(ok)).toEqual(ok);
    const paused = { ...ok, startedAt: null, elapsed: 50_000 };
    expect(read(paused)).toEqual(paused);
  });

  it("ignores missing, damaged and foreign data", () => {
    for (const raw of [null, undefined, "", "{", "null", "5", '"x"', "[]"])
      expect(parseSavedStopwatch(raw, now)).toBeNull();
    expect(read({ ...ok, elapsed: "5000" })).toBeNull();
    expect(read({ ...ok, elapsed: -1 })).toBeNull();
    expect(read({ ...ok, startedAt: "now" })).toBeNull();
    expect(read({ ...ok, savedAt: undefined })).toBeNull();
    expect(read({ ...ok, laps: "10" })).toBeNull();
    expect(read({ ...ok, laps: [10_000, null] })).toBeNull();
  });

  it("ignores laps that go back or lie past the measured time", () => {
    expect(read({ ...ok, laps: [40_000, 10_000] })).toBeNull();
    expect(read({ ...ok, laps: [65_001] })).toBeNull();
    expect(read({ ...ok, laps: [65_000] })).not.toBeNull();
    expect(read({ ...ok, startedAt: null, elapsed: 40_000, laps: [40_001] })).toBeNull();
  });

  it("ignores an untouched 00:00 and a clock that was set back", () => {
    expect(read({ ...ok, startedAt: null, elapsed: 0, laps: [] })).toBeNull();
    expect(read({ ...ok, startedAt: now + 1, laps: [] })).toBeNull();
    expect(read({ ...ok, savedAt: now + 1 })).toBeNull();
  });

  it("drops a measurement older than a day", () => {
    const day = 24 * 3_600_000;
    expect(read({ ...ok, savedAt: now - day })).not.toBeNull();
    expect(read({ ...ok, savedAt: now - day - 1 })).toBeNull();
    expect(read(ok, 10_000)).toBeNull();
  });

  it("resets settings it cannot use instead of dropping the time", () => {
    expect(read({ ...ok, signalS: 2, metres: -5 })).toEqual({ ...ok, signalS: 0, metres: 0 });
    expect(read({ ...ok, signalS: "x", metres: null })).toEqual({ ...ok, signalS: 0, metres: 0 });
  });
});

describe("parseSavedTimer", () => {
  const now = 1_800_000_000_000;
  const read = (v: unknown) => parseSavedTimer(JSON.stringify(v), now);

  it("reads a running, a paused and a just finished countdown", () => {
    const running = { endsAt: now + 60_000, remaining: 0, durationS: 300 };
    expect(read(running)).toEqual(running);
    const paused = { endsAt: null, remaining: 12_345, durationS: 300 };
    expect(read(paused)).toEqual(paused);
    const finished = { endsAt: now - 3_600_000, remaining: 0, durationS: 300 };
    expect(read(finished)).toEqual(finished);
  });

  it("ignores one that ended over an hour ago or has more left than it was set for", () => {
    expect(read({ endsAt: now - 3_600_001, remaining: 0, durationS: 300 })).toBeNull();
    expect(read({ endsAt: now + 300_000, remaining: 0, durationS: 300 })).not.toBeNull();
    expect(read({ endsAt: now + 300_001, remaining: 0, durationS: 300 })).toBeNull();
    expect(read({ endsAt: null, remaining: 300_001, durationS: 300 })).toBeNull();
  });

  it("ignores junk", () => {
    expect(parseSavedTimer(null, now)).toBeNull();
    expect(parseSavedTimer("oops", now)).toBeNull();
    expect(read({ endsAt: null, remaining: 0, durationS: 300 })).toBeNull();
    expect(read({ endsAt: "x", remaining: 0, durationS: 300 })).toBeNull();
    expect(read({ endsAt: now, remaining: 0, durationS: 0 })).toBeNull();
    expect(read({ endsAt: now, durationS: 300 })).toBeNull();
  });
});

describe("parseTimerHash", () => {
  it("reads plain seconds and h/m/s forms", () => {
    expect(parseTimerHash("#timer")).toEqual({ seconds: null });
    expect(parseTimerHash("#timer=300")).toEqual({ seconds: 300 });
    expect(parseTimerHash("#timer=5m")).toEqual({ seconds: 300 });
    expect(parseTimerHash("#Timer=1H30M")).toEqual({ seconds: 5400 });
    expect(parseTimerHash("timer=1m30s")).toEqual({ seconds: 90 });
    expect(parseTimerHash("#timer=90s")).toEqual({ seconds: 90 });
    expect(parseTimerHash("#timer=99h59m59s")).toEqual({ seconds: 359_999 });
  });

  it("is null for a hash that is not about the timer", () => {
    for (const h of ["", "#", "#tochnost", "#timers", "#timers=5", "#x-timer=5"])
      expect(parseTimerHash(h), h).toBeNull();
  });

  it("cuts a time longer than 99:59:59 to it and says so", () => {
    for (const h of ["360000", "99h60m", "999h", "9999999s", "9".repeat(400), "99h59m60s"])
      expect(parseTimerHash(`#timer=${h}`), h).toEqual({ seconds: 359_999, problem: "max" });
  });

  it("names a zero or unreadable time instead of ignoring the link", () => {
    for (const h of [
      "#timer=",
      "#timer=abc",
      "#timer=1.5h",
      "#timer=0",
      "#timer=0m",
      "#timer=-5",
      "#timer=5x",
      "#timer=m",
      "#timer=30m1h",
      "#timer=5m ",
    ])
      expect(parseTimerHash(h), h).toEqual({ seconds: null, problem: "time" });
  });
});

describe("splitSeconds", () => {
  it("splits into hours, minutes and seconds", () => {
    expect(splitSeconds(359_999)).toEqual({ h: 99, m: 59, s: 59 });
    expect(splitSeconds(90.9)).toEqual({ h: 0, m: 1, s: 30 });
    expect(splitSeconds(-1)).toEqual({ h: 0, m: 0, s: 0 });
  });
});

describe("hand timing", () => {
  it("shows which share 0.3 s is (NIST SP 960-12, Table 7)", () => {
    expect(handTimingErrorPercent(10_000)).toBeCloseTo(3, 10);
    expect(handTimingErrorPercent(60_000)).toBeCloseTo(0.5, 10);
    expect(handTimingErrorPercent(600_000)).toBeCloseTo(0.05, 10);
    expect(handTimingErrorPercent(3_600_000)).toBeCloseTo(0.00833, 5);
    expect(handTimingErrorPercent(0)).toBeNaN();
  });

  it("rounds a stadium result up to a tenth, an exact tenth stays (rule 19.10.1)", () => {
    expect(handTimedMark(10_110, "stadium")).toBe(10_200);
    expect(handTimedMark(10_200, "stadium")).toBe(10_200);
    expect(handTimedMark(59_930, "stadium")).toBe(60_000);
  });

  it("rounds a road result up to a second, an exact second stays (rule 19.10.2)", () => {
    // 2:09:44.3 -> 2:09:45
    expect(handTimedMark(7_784_300, "road")).toBe(7_785_000);
    expect(handTimedMark(7_785_000, "road")).toBe(7_785_000);
  });

  it("gives 0 for nothing measured", () => {
    expect(handTimedMark(0, "stadium")).toBe(0);
    expect(handTimedMark(Number.NaN, "road")).toBe(0);
  });

  it("writes marks the way a results sheet does", () => {
    expect(formatMark(10_200, "stadium", ",")).toBe("10,2");
    expect(formatMark(60_000, "stadium")).toBe("1:00.0");
    expect(formatMark(119_900, "stadium", ",")).toBe("1:59,9");
    expect(formatMark(7_785_000, "road")).toBe("2:09:45");
    expect(formatMark(45_000, "road")).toBe("0:45");
  });
});
