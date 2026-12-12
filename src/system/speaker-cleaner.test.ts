import { describe, expect, it } from "vitest";
import {
  BURST_CYCLE,
  BURST_ON,
  DEFAULT_DURATION,
  DEFAULT_MODE,
  DEFAULT_RANGE,
  DURATIONS,
  PULSE_DEFAULT,
  PULSE_GAIN,
  PULSE_MAX,
  PULSE_MIN,
  PULSE_PRESETS,
  PULSE_STEP,
  STEREO_GAIN,
  STEREO_HZ,
  SWEEPS,
  burstSchedule,
  channelAt,
  clampPulseHz,
  formatClock,
  levelDb,
  pulseSummary,
  readoutHz,
  runProgress,
  runSeconds,
  stereoSequence,
  stereoTotal,
  sweepHzAt,
  sweepLegs,
  sweepSummary,
  toDuration,
  toMode,
  toRange,
} from "./speaker-cleaner.js";

describe("constants (same numbers as the Android tool)", () => {
  it("pulse limits, presets, timing and levels", () => {
    expect([PULSE_MIN, PULSE_MAX, PULSE_STEP, PULSE_DEFAULT]).toEqual([100, 500, 5, 165]);
    expect([...PULSE_PRESETS]).toEqual([120, 165, 200, 300]);
    expect([BURST_ON, BURST_CYCLE]).toEqual([1.6, 2]);
    expect([...DURATIONS]).toEqual([30, 60, 120]);
    expect(PULSE_GAIN).toBe(0.5);
    expect(STEREO_GAIN).toBe(0.35);
    expect(STEREO_HZ).toBe(600);
  });

  it("every preset is a valid, already-snapped pulse frequency", () => {
    for (const f of PULSE_PRESETS) expect(clampPulseHz(f)).toBe(f);
    expect(clampPulseHz(PULSE_DEFAULT)).toBe(PULSE_DEFAULT);
  });

  it("sweep ranges", () => {
    expect(SWEEPS.low).toMatchObject({ from: 100, to: 400, half: 4, gain: 0.35 });
    expect(SWEEPS.wide).toMatchObject({ from: 100, to: 1000, half: 5, gain: 0.35 });
    expect(SWEEPS.full).toMatchObject({ from: 100, to: 10_000, half: 10, gain: 0.25 });
  });
});

describe("toMode / toRange / toDuration", () => {
  it("passes valid ids through", () => {
    expect(toMode("sweep")).toBe("sweep");
    expect(toMode("stereo")).toBe("stereo");
    expect(toRange("full")).toBe("full");
    expect(toRange("low")).toBe("low");
    expect(toDuration(60)).toBe(60);
    expect(toDuration(120)).toBe(120);
  });

  it("gives the default for anything else, never throws", () => {
    for (const bad of [undefined, null, "", "PULSE", "dust", 1, {}, [], Number.NaN]) {
      expect(toMode(bad)).toBe(DEFAULT_MODE);
      expect(toRange(bad)).toBe(DEFAULT_RANGE);
    }
    expect(DEFAULT_MODE).toBe("pulse");
    expect(DEFAULT_RANGE).toBe("wide");
    for (const bad of [
      undefined,
      null,
      "60",
      45,
      0,
      -30,
      30.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(toDuration(bad)).toBe(DEFAULT_DURATION);
    }
    expect(DEFAULT_DURATION).toBe(30);
  });
});

describe("clampPulseHz", () => {
  it.each([
    [99, 100],
    [100, 100],
    [102, 100],
    [102.5, 105],
    [162, 160],
    [163, 165],
    [500, 500],
    [501, 500],
    [503, 500],
    [10_000, 500],
    [0, 100],
    [-50, 100],
  ])("%s Hz → %s Hz", (input, expected) => {
    expect(clampPulseHz(input)).toBe(expected);
  });

  it("NaN, infinities and non-numbers give the default", () => {
    expect(clampPulseHz(Number.NaN)).toBe(165);
    expect(clampPulseHz(Number.POSITIVE_INFINITY)).toBe(165);
    expect(clampPulseHz(Number.NEGATIVE_INFINITY)).toBe(165);
    expect(clampPulseHz("200" as unknown as number)).toBe(165);
  });

  it("always lands on the 5 Hz grid inside the limits", () => {
    for (let f = 50; f <= 600; f += 0.7) {
      const c = clampPulseHz(f);
      expect(c % PULSE_STEP).toBe(0);
      expect(c).toBeGreaterThanOrEqual(PULSE_MIN);
      expect(c).toBeLessThanOrEqual(PULSE_MAX);
    }
  });
});

describe("burstSchedule", () => {
  it.each([
    [30, 15, { start: 28, end: 29.6 }],
    [60, 30, { start: 58, end: 59.6 }],
    [120, 60, { start: 118, end: 119.6 }],
  ])("%s s → %s bursts, last %o", (duration, count, last) => {
    const b = burstSchedule(duration);
    expect(b).toHaveLength(count);
    expect(b[0]).toEqual({ start: 0, end: 1.6 });
    expect(b.at(-1)).toEqual(last);
  });

  it("bursts are 1.6 s long, 2 s apart, and never pass the end of the run", () => {
    for (const d of DURATIONS) {
      const b = burstSchedule(d);
      b.forEach((s, i) => {
        expect(s.start).toBe(i * 2);
        expect(s.end).toBeCloseTo(Math.min(s.start + 1.6, d), 9);
        expect(s.end).toBeLessThanOrEqual(d);
        if (i > 0) expect(s.start - b[i - 1].end).toBeCloseTo(0.4, 9);
      });
    }
  });

  it("no floating-point dust in the burst ends", () => {
    for (const s of burstSchedule(120)) {
      expect(Math.round(s.end * 10) / 10).toBe(s.end);
    }
  });

  it("an unsupported duration falls back to 30 s", () => {
    expect(burstSchedule(45)).toHaveLength(15);
    expect(burstSchedule(Number.NaN)).toHaveLength(15);
    expect(burstSchedule(-1)).toHaveLength(15);
  });
});

describe("pulseSummary", () => {
  it("165 Hz, 30 s → 15 bursts, 24 s of sound, 6.06 ms, 264 cycles", () => {
    const s = pulseSummary(165, 30);
    expect(s.bursts).toBe(15);
    expect(s.soundSeconds).toBe(24);
    expect(s.periodMs).toBeCloseTo(6.0606, 4);
    expect(s.cyclesPerBurst).toBe(264);
  });

  it("scales with duration and frequency", () => {
    expect(pulseSummary(120, 60)).toMatchObject({
      bursts: 30,
      soundSeconds: 48,
      cyclesPerBurst: 192,
    });
    expect(pulseSummary(300, 120)).toMatchObject({
      bursts: 60,
      soundSeconds: 96,
      cyclesPerBurst: 480,
    });
    expect(pulseSummary(200, 30).periodMs).toBe(5);
  });

  it("clamps the frequency first", () => {
    expect(pulseSummary(1000, 30).periodMs).toBe(2); // 500 Hz
    expect(pulseSummary(Number.NaN, 30).cyclesPerBurst).toBe(264); // 165 Hz
  });
});

describe("sweepHzAt", () => {
  it("wide: 100 → 316 → 1000 → 316 → 100 Hz", () => {
    expect(sweepHzAt("wide", 0)).toBeCloseTo(100, 6);
    expect(sweepHzAt("wide", 2.5)).toBeCloseTo(316.228, 2);
    expect(sweepHzAt("wide", 5)).toBeCloseTo(1000, 6);
    expect(sweepHzAt("wide", 7.5)).toBeCloseTo(316.228, 2);
    expect(sweepHzAt("wide", 10)).toBeCloseTo(100, 6);
  });

  it("low: 100 → 200 → 400 → 200 Hz", () => {
    expect(sweepHzAt("low", 0)).toBeCloseTo(100, 6);
    expect(sweepHzAt("low", 2)).toBeCloseTo(200, 6);
    expect(sweepHzAt("low", 4)).toBeCloseTo(400, 6);
    expect(sweepHzAt("low", 6)).toBeCloseTo(200, 6);
  });

  it("full: 100 → 1 k → 10 k → 1 k Hz", () => {
    expect(sweepHzAt("full", 0)).toBeCloseTo(100, 6);
    expect(sweepHzAt("full", 5)).toBeCloseTo(1000, 4);
    expect(sweepHzAt("full", 10)).toBeCloseTo(10_000, 4);
    expect(sweepHzAt("full", 15)).toBeCloseTo(1000, 4);
  });

  it("equal time per octave: one octave up every half / octaves seconds", () => {
    const { secondsPerOctave } = sweepSummary("wide", 30);
    expect(sweepHzAt("wide", secondsPerOctave)).toBeCloseTo(200, 6);
    expect(sweepHzAt("wide", 2 * secondsPerOctave)).toBeCloseTo(400, 6);
  });

  it("stays inside the range for the whole run", () => {
    for (const id of ["low", "wide", "full"] as const) {
      for (let t = 0; t <= 120; t += 0.13) {
        const f = sweepHzAt(id, t);
        expect(f).toBeGreaterThanOrEqual(SWEEPS[id].from - 1e-6);
        expect(f).toBeLessThanOrEqual(SWEEPS[id].to + 1e-6);
      }
    }
  });

  it("negative, NaN time and an unknown range do not throw", () => {
    expect(sweepHzAt("wide", -3)).toBeCloseTo(100, 6);
    expect(sweepHzAt("wide", Number.NaN)).toBeCloseTo(100, 6);
    expect(sweepHzAt("bogus" as "wide", 5)).toBeCloseTo(1000, 6);
  });
});

describe("sweepLegs", () => {
  it("wide, 30 s: alternating 1 kHz / 100 Hz every 5 s", () => {
    expect(sweepLegs("wide", 30)).toEqual([
      { at: 0, hz: 100 },
      { at: 5, hz: 1000 },
      { at: 10, hz: 100 },
      { at: 15, hz: 1000 },
      { at: 20, hz: 100 },
      { at: 25, hz: 1000 },
      { at: 30, hz: 100 },
    ]);
  });

  it("the last target reaches the end of the run or past it", () => {
    for (const id of ["low", "wide", "full"] as const)
      for (const d of DURATIONS) {
        const legs = sweepLegs(id, d);
        expect(legs[0]).toEqual({ at: 0, hz: SWEEPS[id].from });
        expect(legs.at(-1)?.at).toBeGreaterThanOrEqual(d);
        expect(legs.at(-2)?.at).toBeLessThan(d);
      }
    expect(sweepLegs("low", 30).at(-1)).toEqual({ at: 32, hz: 100 });
  });

  it("legs agree with sweepHzAt", () => {
    for (const leg of sweepLegs("full", 60))
      expect(sweepHzAt("full", leg.at)).toBeCloseTo(leg.hz, 3);
  });

  it("invalid inputs give the defaults", () => {
    expect(sweepLegs("x" as "wide", 7)).toEqual(sweepLegs("wide", 30));
  });
});

describe("sweepSummary and levelDb", () => {
  it("wide, 30 s → 3.32 octaves, 1.51 s per octave, 6 passes", () => {
    const s = sweepSummary("wide", 30);
    expect(s.octaves).toBeCloseTo(3.32, 2);
    expect(s.secondsPerOctave).toBeCloseTo(1.51, 2);
    expect(s.passes).toBe(6);
  });

  it("low and full", () => {
    expect(sweepSummary("low", 30)).toEqual({ octaves: 2, secondsPerOctave: 2, passes: 7 });
    const full = sweepSummary("full", 120);
    expect(full.octaves).toBeCloseTo(6.644, 3);
    expect(full.passes).toBe(12);
  });

  it("levels relative to the pulse", () => {
    expect(levelDb(PULSE_GAIN)).toBe(0);
    expect(levelDb(0.35)).toBeCloseTo(-3.1, 1);
    expect(levelDb(0.25)).toBeCloseTo(-6.02, 2);
  });
});

describe("readoutHz", () => {
  it.each([
    [100, 100],
    [163, 160],
    [165, 170],
    [316.2, 320],
    [994, 990],
    [995, 1000],
    [999.9, 1000],
    [1000, 1000],
    [1049, 1000],
    [1050, 1100],
    [9_960, 10_000],
  ])("%s → %s", (input, expected) => {
    expect(readoutHz(input)).toBe(expected);
  });

  it("zero, negative and non-finite give 0", () => {
    expect(readoutHz(0)).toBe(0);
    expect(readoutHz(-5)).toBe(0);
    expect(readoutHz(Number.NaN)).toBe(0);
    expect(readoutHz(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("left / right check", () => {
  it("L R L R, 1 s tones 0.4 s apart, 5.2 s in all", () => {
    expect(stereoSequence()).toEqual([
      { channel: "left", start: 0, end: 1 },
      { channel: "right", start: 1.4, end: 2.4 },
      { channel: "left", start: 2.8, end: 3.8 },
      { channel: "right", start: 4.2, end: 5.2 },
    ]);
    expect(stereoTotal()).toBe(5.2);
    expect(runSeconds("stereo", 120)).toBe(5.2);
  });

  it("channelAt: inside tones, in gaps and outside", () => {
    expect(channelAt(0)).toBe("left");
    expect(channelAt(0.999)).toBe("left");
    expect(channelAt(1)).toBeNull(); // the end of a tone is exclusive
    expect(channelAt(1.2)).toBeNull(); // gap
    expect(channelAt(1.4)).toBe("right");
    expect(channelAt(3)).toBe("left");
    expect(channelAt(4)).toBeNull();
    expect(channelAt(5)).toBe("right");
    expect(channelAt(5.2)).toBeNull();
    expect(channelAt(-0.1)).toBeNull();
    expect(channelAt(Number.NaN)).toBeNull();
    expect(channelAt(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("runSeconds", () => {
  it("cleaning modes use the duration, invalid input gives defaults", () => {
    expect(runSeconds("pulse", 60)).toBe(60);
    expect(runSeconds("sweep", 120)).toBe(120);
    expect(runSeconds("sweep", 7)).toBe(30);
    expect(runSeconds("nope" as "pulse", 999)).toBe(30);
  });
});

describe("runProgress", () => {
  it("clamps below 0 and above the total", () => {
    expect(runProgress(-1, 30)).toEqual({ fraction: 0, remainingSeconds: 30, done: false });
    expect(runProgress(31, 30)).toEqual({ fraction: 1, remainingSeconds: 0, done: true });
    expect(runProgress(30, 30)).toEqual({ fraction: 1, remainingSeconds: 0, done: true });
  });

  it("mid-run: fraction and whole seconds left rounded up", () => {
    expect(runProgress(15, 30)).toEqual({ fraction: 0.5, remainingSeconds: 15, done: false });
    expect(runProgress(29.01, 30).remainingSeconds).toBe(1);
    expect(runProgress(29.01, 30).done).toBe(false);
    expect(runProgress(1.5, 5.2).remainingSeconds).toBe(4);
    // 0.4 × 3 style float dust must not add a second
    // (3 × 0.4 = 1.2000000000000002, so 5.2 − it is 3.9999999999999996 → still 4)
    expect(runProgress(3 * 0.4, 5.2).remainingSeconds).toBe(4);
    expect(runProgress(4, 5)).toEqual({ fraction: 0.8, remainingSeconds: 1, done: false });
  });

  it("zero, negative or NaN total is done at once", () => {
    expect(runProgress(0, 0)).toEqual({ fraction: 1, remainingSeconds: 0, done: true });
    expect(runProgress(5, -10).done).toBe(true);
    expect(runProgress(5, Number.NaN).done).toBe(true);
  });

  it("NaN elapsed counts as the start", () => {
    expect(runProgress(Number.NaN, 60)).toEqual({ fraction: 0, remainingSeconds: 60, done: false });
  });

  it("left / right check counts down from 6 at its very start (ceil of 5.2)", () => {
    // documents the engine; the idle display floors to 0:05 instead
    expect(runProgress(0, stereoTotal()).remainingSeconds).toBe(6);
    expect(runProgress(0.2, stereoTotal()).remainingSeconds).toBe(5);
  });
});

describe("formatClock", () => {
  it.each([
    [0, "0:00"],
    [5, "0:05"],
    [5.2, "0:06"],
    [30, "0:30"],
    [59.1, "1:00"],
    [60, "1:00"],
    [120, "2:00"],
    [-5, "0:00"],
    [Number.NaN, "0:00"],
  ])("%s → %s", (input, expected) => {
    expect(formatClock(input)).toBe(expected);
  });
});
