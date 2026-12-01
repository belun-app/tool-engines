import { describe, expect, it } from "vitest";
import {
  type MicCheckInput,
  type MicFrame,
  bandSpectrum,
  checkMicrophone,
  classifyBandwidth,
  classifyNoise,
  classifySnr,
  compareChannels,
  dbToShare,
  distanceGainDb,
  findCutoff,
  findHum,
  isFeedback,
  micFrame,
  toneLeak,
  tonePower,
} from "./_mic-check.js";
import {
  LEVEL_BANDS,
  MIC_LIMITS,
  analyzeAudioLevel,
  classifyAudioLevel,
  percentToDb,
} from "./microphone-test.js";

const RATE = 48_000;
const LONG = 32_768;

/** Deterministic noise in -1..1 (mulberry32), so a failure is reproducible. */
function noiseSource(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4_294_967_296) * 2 - 1;
  };
}

function signal(n: number, fn: (t: number, i: number) => number): Float32Array {
  return Float32Array.from({ length: n }, (_, i) => fn(i / RATE, i));
}

const sine = (freq: number, amp: number, n = LONG) =>
  signal(n, (t) => amp * Math.sin(2 * Math.PI * freq * t));

function noise(amp: number, seed = 1, n = LONG): Float32Array {
  const next = noiseSource(seed);
  return signal(n, () => amp * next());
}

const add = (...parts: Float32Array[]): Float32Array =>
  Float32Array.from(parts[0], (_, i) => parts.reduce((sum, p) => sum + p[i], 0));

/** Tones every 125 Hz up to `topHz`: a voice-like comb that ends at a wall. */
function comb(topHz: number, amp = 0.01): Float32Array {
  const freqs: number[] = [];
  for (let f = 125; f < topHz; f += 125) freqs.push(f);
  const next = noiseSource(7);
  const phases = freqs.map(() => next() * Math.PI);
  return signal(8192, (t) =>
    freqs.reduce((sum, f, k) => sum + amp * Math.sin(2 * Math.PI * f * t + phases[k]), 0),
  );
}

const frame = (db: number, over: Partial<MicFrame> = {}): MicFrame => ({
  db,
  peak: 10 ** (db / 20),
  clipped: false,
  zero: false,
  ...over,
});
const many = (n: number, f: MicFrame): MicFrame[] => Array(n).fill(f);
const zeroFrame = frame(-100, { zero: true, peak: 0 });
const run = (over: Partial<MicCheckInput>) =>
  checkMicrophone({
    quiet: many(70, frame(-65)),
    speech: [...many(70, frame(-64)), ...many(70, frame(-22))],
    sampleRate: RATE,
    ...over,
  });

describe("micFrame", () => {
  it("measures a sine: RMS is A/sqrt(2), peak is A", () => {
    const f = micFrame(sine(440, 0.1, 4800));
    // 20*log10(0.0707) = -23.01
    expect(f.db).toBeCloseTo(-23.01, 1);
    expect(f.peak).toBeCloseTo(0.1, 3);
    expect(f.clipped).toBe(false);
    expect(f.zero).toBe(false);
  });

  it("tells exact zeros (a mute) from a very quiet signal", () => {
    expect(micFrame(new Float32Array(512)).zero).toBe(true);
    expect(micFrame(new Float32Array(512).fill(1e-7)).zero).toBe(false);
    expect(micFrame([])).toEqual({ db: -100, peak: 0, clipped: false, zero: true });
  });

  it("clamps overs, skips non-finite samples and flags clipping", () => {
    const f = micFrame([1.4, Number.NaN, -1.4]);
    expect(f.peak).toBe(1);
    expect(f.db).toBeLessThanOrEqual(0);
    expect(f.clipped).toBe(true);
  });
});

describe("tonePower", () => {
  it("gives A²/2 at the tone and almost nothing beside it", () => {
    const s = sine(1000, 0.5, 8192);
    expect(tonePower(s, 1000, RATE)).toBeCloseTo(0.125, 2);
    expect(tonePower(s, 1200, RATE)).toBeLessThan(1e-6);
  });

  it("returns 0 for impossible requests", () => {
    expect(tonePower([], 1000, RATE)).toBe(0);
    expect(tonePower([1], 1000, RATE)).toBe(0);
    expect(tonePower(sine(100, 1, 256), 0, RATE)).toBe(0);
    expect(tonePower(sine(100, 1, 256), RATE / 2, RATE)).toBe(0);
  });
});

describe("findHum", () => {
  const hum = (hz: number, amp: number) =>
    add(sine(hz, amp), sine(hz * 2, amp / 2), noise(1e-4, 3));

  it("finds 50 Hz and 60 Hz hum and does not mix them up", () => {
    const fifty = findHum([hum(50, 0.01)], RATE);
    expect(fifty?.hz).toBe(50);
    // power 0.01²/2 + 0.005²/2 = 6.25e-5 -> -42.0 dBFS
    expect(fifty?.db).toBeCloseTo(-42, 0);
    expect(findHum([hum(60, 0.01)], RATE)?.hz).toBe(60);
  });

  it("ignores plain noise, a single tone and hum too faint to hear", () => {
    expect(findHum([noise(0.01)], RATE)).toBeNull();
    expect(findHum([add(sine(50, 0.01), noise(1e-4))], RATE)).toBeNull();
    expect(findHum([hum(50, 1e-4)], RATE)).toBeNull();
    expect(findHum([new Float32Array(LONG)], RATE)).toBeNull();
  });

  it("needs a window of half a second", () => {
    expect(findHum([hum(50, 0.01).slice(0, 8192)], RATE)).toBeNull();
    expect(findHum([], RATE)).toBeNull();
  });
});

describe("findCutoff", () => {
  it("finds the wall of telephone and Bluetooth call audio", () => {
    const narrow = findCutoff([comb(4000)], RATE) ?? 0;
    expect(narrow).toBeGreaterThanOrEqual(3750);
    expect(narrow).toBeLessThanOrEqual(4250);
    const wide = findCutoff([comb(8000)], RATE) ?? 0;
    expect(wide).toBeGreaterThanOrEqual(7750);
    expect(wide).toBeLessThanOrEqual(8250);
  });

  it("sees no wall when the sound, or the room noise, reaches the top", () => {
    expect(findCutoff([noise(0.1)], RATE)).toBeNull();
    expect(findCutoff([add(comb(8000), noise(0.001, 5, 8192))], RATE)).toBeNull();
  });

  it("does not call a natural fall-off a wall", () => {
    // 6 dB per 500 Hz: the sound fades under the floor without any wall.
    const faded = signal(8192, (t) => {
      let sum = 0;
      for (let f = 125; f < 12_000; f += 125)
        sum += 0.05 * 10 ** (-((f / 500) * 6) / 20) * Math.sin(2 * Math.PI * f * t + f);
      return sum;
    });
    expect(findCutoff([faded], RATE)).toBeNull();
  });

  it("does not take a whistle or a tone for a codec", () => {
    expect(findCutoff([sine(440, 0.2, 8192)], RATE)).toBeNull();
    expect(findCutoff([sine(2500, 0.2, 8192)], RATE)).toBeNull();
  });

  it("returns null for silence and for nothing", () => {
    expect(findCutoff([new Float32Array(8192)], RATE)).toBeNull();
    expect(findCutoff([], RATE)).toBeNull();
    expect(findCutoff([new Float32Array(100).fill(0.5)], RATE)).toBeNull();
  });

  it("bands are relative to the loudest one", () => {
    const bands = bandSpectrum([sine(1100, 0.2, 8192)], RATE);
    expect(Math.max(...bands)).toBe(0);
    expect(bands.indexOf(0)).toBe(4); // 1000–1250 Hz
    expect(bands).toHaveLength(96);
  });
});

describe("bands", () => {
  it("classifies noise and SNR at their borders", () => {
    expect([-61, -60, -50.1, -50, -40.1, -40].map(classifyNoise)).toEqual([
      "silent",
      "low",
      "low",
      "audible",
      "audible",
      "loud",
    ]);
    expect([9.9, 10, 19.9, 20, 29.9, 30].map(classifySnr)).toEqual([
      "drowned",
      "noisy",
      "noisy",
      "usable",
      "usable",
      "clean",
    ]);
  });

  it("maps a cut-off to what it means for a voice", () => {
    expect(classifyBandwidth(4000)).toBe("narrow");
    expect(classifyBandwidth(8000)).toBe("wide");
    expect(classifyBandwidth(16_000)).toBe("full");
  });

  it("meter borders in dBFS are the limits of the check", () => {
    const min = (id: string) => LEVEL_BANDS.find((b) => b.id === id)?.min ?? -1;
    expect(percentToDb(min("quiet"))).toBe(MIC_LIMITS.tooQuiet);
    expect(percentToDb(min("good"))).toBe(MIC_LIMITS.quiet);
    expect(percentToDb(min("loud"))).toBe(MIC_LIMITS.loud);
    // and the classifier agrees either side of a printed border
    const at = (db: number) =>
      classifyAudioLevel(analyzeAudioLevel(new Float32Array(64).fill(10 ** (db / 20))));
    for (const band of LEVEL_BANDS.slice(1)) {
      const db = percentToDb(band.min);
      expect(at(db + 0.5)).toBe(band.id);
      expect(at(db - 0.8)).not.toBe(band.id);
    }
  });
});

describe("compareChannels", () => {
  const a = sine(440, 0.1, 2048);
  const b = sine(300, 0.1, 2048);
  const silent = new Float32Array(2048);
  it("tells stereo, a copy, and a dead side apart", () => {
    expect(compareChannels(a, b)).toBe("stereo");
    expect(compareChannels(a, Float32Array.from(a))).toBe("identical");
    expect(compareChannels(a, silent)).toBe("left");
    expect(compareChannels(silent, a)).toBe("right");
    expect(compareChannels(silent, silent)).toBe("silent");
  });
});

describe("checkMicrophone", () => {
  it("passes a clean voice", () => {
    expect(run({})).toEqual({
      status: "ok",
      issues: [],
      noiseDb: -65,
      speechDb: -22,
      peakDb: -22,
      snr: 43,
      clippedShare: 0,
      hum: null,
      cutoffHz: null,
    });
  });

  it("calls exact zeros a mute, and an empty check too", () => {
    expect(run({ quiet: many(5, zeroFrame), speech: many(5, zeroFrame) })).toMatchObject({
      status: "fail",
      issues: ["muted"],
      noiseDb: null,
      speechDb: null,
    });
    expect(run({ quiet: [], speech: [] }).issues).toEqual(["muted"]);
  });

  it("a live mic with nobody speaking is 'no speech', not a mute", () => {
    const r = run({ speech: many(140, frame(-64)) });
    expect(r.status).toBe("fail");
    expect(r.issues).toEqual(["noSpeech"]);
    expect(r.noiseDb).toBe(-65);
    // one click in 140 frames is under 5 %
    expect(run({ speech: [...many(139, frame(-64)), frame(-20)] }).issues).toEqual(["noSpeech"]);
  });

  it("grades the speech level at the meter's borders", () => {
    const at = (db: number) => run({ speech: many(50, frame(db)) }).issues;
    expect(at(-46)).toContain("tooQuiet");
    expect(at(-44)).toContain("quiet");
    expect(at(-32)).toEqual([]);
    expect(at(-10)).toEqual([]);
    expect(at(-8)).toEqual(["loud"]);
  });

  it("reports clipping instead of 'loud' above 1 % of the spoken frames", () => {
    const clip = frame(-8, { clipped: true, peak: 1 });
    expect(run({ speech: [...many(98, frame(-8)), ...many(2, clip)] }).issues).toEqual([
      "clipping",
    ]);
    const rare = [...many(199, frame(-20)), frame(-20, { clipped: true })];
    expect(run({ speech: rare }).issues).toEqual([]);
  });

  it("warns under 20 dB between voice and noise", () => {
    const r = run({ quiet: many(70, frame(-41)), speech: many(70, frame(-22)) });
    expect(r.snr).toBe(19);
    expect(r.issues).toEqual(["noisy"]);
    expect(run({ quiet: many(70, frame(-42)), speech: many(70, frame(-22)) }).issues).toEqual([]);
  });

  it("a gate that outputs zeros is a note, not a fault, and leaves no SNR", () => {
    const r = run({ quiet: many(70, zeroFrame), speech: many(70, frame(-22)) });
    expect(r).toMatchObject({ status: "ok", issues: ["gate"], noiseDb: null, snr: null });
  });

  it("one sound in the quiet part does not raise the noise floor, talking is noted", () => {
    expect(run({ quiet: [...many(66, frame(-65)), ...many(4, frame(-20))] })).toMatchObject({
      noiseDb: -65,
      issues: [],
    });
    expect(run({ quiet: [...many(40, frame(-65)), ...many(30, frame(-20))] })).toMatchObject({
      status: "ok",
      issues: ["talked"],
    });
  });

  it("takes call-mode bandwidth from the spectrum or from the device rate", () => {
    const heard = run({ speechPcm: [comb(8000)] });
    expect(heard.issues).toEqual(["wide"]);
    expect(heard.status).toBe("warn");
    expect(heard.cutoffHz).toBeLessThanOrEqual(8250);
    expect(run({ deviceRate: 8000 })).toMatchObject({ issues: ["narrow"], cutoffHz: 4000 });
    expect(run({ deviceRate: 16_000 })).toMatchObject({ issues: ["wide"], cutoffHz: 8000 });
    expect(run({ deviceRate: 48_000 })).toMatchObject({ issues: [], cutoffHz: null });
  });

  it("reports hum and a dead channel", () => {
    const quietPcm = [add(sine(50, 0.01), sine(100, 0.01), noise(1e-4))];
    const r = run({ quietPcm, channels: "left" });
    expect(r.issues).toEqual(["leftOnly", "hum"]);
    expect(r.hum?.hz).toBe(50);
    expect(run({ channels: "right" }).issues).toEqual(["rightOnly"]);
    expect(run({ channels: "identical" }).issues).toEqual([]);
  });
});

describe("toneLeak", () => {
  it("hears the speakers only when the tone rises", () => {
    const quiet = noise(0.001, 2, 8192);
    const loud = add(noise(0.001, 4, 8192), sine(1000, 0.05, 8192));
    expect(toneLeak(quiet, loud, 1000, RATE).heard).toBe(true);
    expect(toneLeak(quiet, loud, 1000, RATE).rise).toBeGreaterThan(40);
    expect(toneLeak(quiet, noise(0.001, 9, 8192), 1000, RATE).heard).toBe(false);
    // The tone was there before: nothing new.
    expect(toneLeak(loud, loud, 1000, RATE)).toEqual({ heard: false, rise: 0 });
    const zero = new Float32Array(8192);
    expect(toneLeak(zero, zero, 1000, RATE)).toEqual({ heard: false, rise: 0 });
  });
});

describe("isFeedback", () => {
  it("needs half a second without a break", () => {
    expect(isFeedback(Array(10).fill(-3), 50)).toBe(true);
    expect(isFeedback(Array(9).fill(-3), 50)).toBe(false);
    expect(isFeedback([...Array(9).fill(-3), -20], 50)).toBe(false);
    expect(isFeedback([-20, ...Array(10).fill(-3)], 50)).toBe(true);
  });
});

describe("distances and shares", () => {
  it("half the distance is +6 dB", () => {
    expect(distanceGainDb(50, 25)).toBe(6);
    expect(distanceGainDb(50, 5)).toBe(20);
    expect(distanceGainDb(50, 100)).toBe(-6);
    expect(distanceGainDb(50, 50)).toBe(0);
    expect(distanceGainDb(0, 10)).toBe(0);
  });
  it("-20 dBFS is a tenth of full scale", () => {
    expect(dbToShare(-20)).toBeCloseTo(0.1, 6);
    expect(dbToShare(0)).toBe(1);
  });
});
