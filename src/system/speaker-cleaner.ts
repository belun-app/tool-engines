/**
 * Speaker cleaner maths. No audio, no DOM: the mount owns the AudioContext and asks this module
 * what to play and when. Ported from the Belun Android app's speaker cleaner (same timings,
 * frequencies and levels), so the two make the same sound.
 *
 * Three modes:
 * - pulse: one low sine in bursts (1.6 s on, 0.4 s off). A low tone moves the speaker membrane
 *   the furthest, and the change of pressure at each burst can help move drops in the grille;
 * - sweep: a sine that glides up and down a range at equal time per octave;
 * - stereo: a short tone left, right, left, right, to hear whether both channels play.
 */

export type Mode = "pulse" | "sweep" | "stereo";
export type RangeId = "low" | "wide" | "full";
export type Channel = "left" | "right";

export const MODES: readonly Mode[] = ["pulse", "sweep", "stereo"];
export const DEFAULT_MODE: Mode = "pulse";

/** Pulse frequency limits, in hertz. 165 Hz: low enough to move the membrane far, high enough
 * for a small phone speaker to play it. */
export const PULSE_MIN = 100;
export const PULSE_MAX = 500;
export const PULSE_STEP = 5;
export const PULSE_DEFAULT = 165;
export const PULSE_PRESETS = [120, 165, 200, 300] as const;

/** Burst timing of the pulse mode, in seconds: the tone, then a short pause. */
export const BURST_ON = 1.6;
export const BURST_CYCLE = 2;
/** How fast a running pulse follows a new frequency (time constant, s): a glide, not a jump. */
export const RETUNE_TC = 0.03;

/** Run lengths of the cleaning modes, in seconds. */
export const DURATIONS = [30, 60, 120] as const;
export type Duration = (typeof DURATIONS)[number];
export const DEFAULT_DURATION: Duration = 30;

export interface Sweep {
  id: RangeId;
  from: number;
  to: number;
  /** Seconds for one way, low to high or back. */
  half: number;
  /** Output level, 0–1. The full range is quieter: high tones sound louder at the same level. */
  gain: number;
}

export const SWEEPS: Record<RangeId, Sweep> = {
  low: { id: "low", from: 100, to: 400, half: 4, gain: 0.35 },
  wide: { id: "wide", from: 100, to: 1000, half: 5, gain: 0.35 },
  full: { id: "full", from: 100, to: 10_000, half: 10, gain: 0.25 },
};
export const RANGE_IDS: readonly RangeId[] = ["low", "wide", "full"];
export const DEFAULT_RANGE: RangeId = "wide";

/** Left / right check: four tones of 1 s, 0.4 s apart, left first. */
export const STEREO_HZ = 600;
export const STEREO_TONE = 1;
export const STEREO_GAP = 0.4;
export const STEREO_TONES = 4;

/** Output levels, 0–1: moderate, the device volume does the rest; a sine at full scale distorts. */
export const PULSE_GAIN = 0.5;
export const STEREO_GAIN = 0.35;

/** Fade in and out of each tone, in seconds, so it starts and ends without a click. */
export const RAMP = 0.02;

export interface Span {
  /** Seconds from the start of the run. */
  start: number;
  end: number;
}

export interface StereoStep extends Span {
  channel: Channel;
}

const finite = (n: number, fallback: number): number => (Number.isFinite(n) ? n : fallback);
/** Rounds away floating-point dust (0.4 × 3 = 1.2000000000000002). */
const tidy = (n: number): number => Math.round(n * 1e9) / 1e9;

export function toMode(id: unknown): Mode {
  return typeof id === "string" && (MODES as readonly string[]).includes(id)
    ? (id as Mode)
    : DEFAULT_MODE;
}

export function toRange(id: unknown): RangeId {
  return typeof id === "string" && (RANGE_IDS as readonly string[]).includes(id)
    ? (id as RangeId)
    : DEFAULT_RANGE;
}

/** A run length the tool offers; anything else gives the default. */
export function toDuration(seconds: unknown): Duration {
  return typeof seconds === "number" && (DURATIONS as readonly number[]).includes(seconds)
    ? (seconds as Duration)
    : DEFAULT_DURATION;
}

/** A pulse frequency snapped to the step and kept inside 100–500 Hz. Garbage gives the default. */
export function clampPulseHz(hz: number): number {
  if (typeof hz !== "number" || !Number.isFinite(hz)) return PULSE_DEFAULT;
  const snapped = Math.round(hz / PULSE_STEP) * PULSE_STEP;
  return Math.min(PULSE_MAX, Math.max(PULSE_MIN, snapped));
}

/** The pulse bursts of a run; the last one is cut at the end of the run. */
export function burstSchedule(duration: number): Span[] {
  const total = toDuration(duration);
  const out: Span[] = [];
  for (let s = 0; s < total; s += BURST_CYCLE) {
    out.push({ start: s, end: tidy(Math.min(s + BURST_ON, total)) });
  }
  return out;
}

export interface PulseSummary {
  bursts: number;
  /** Seconds of sound in the run. */
  soundSeconds: number;
  /** One cycle of the tone, in milliseconds. */
  periodMs: number;
  /** Membrane cycles in one full 1.6 s burst. */
  cyclesPerBurst: number;
}

export function pulseSummary(hz: number, duration: number): PulseSummary {
  const f = clampPulseHz(hz);
  const bursts = burstSchedule(duration);
  return {
    bursts: bursts.length,
    soundSeconds: tidy(bursts.reduce((sum, b) => sum + (b.end - b.start), 0)),
    periodMs: 1000 / f,
    cyclesPerBurst: Math.round(f * BURST_ON),
  };
}

/** The sweep's frequency `elapsed` seconds in: up on even legs, down on odd ones. */
export function sweepHzAt(range: RangeId, elapsed: number): number {
  const s = SWEEPS[toRange(range)];
  const t = Math.max(0, finite(elapsed, 0));
  const phase = t / s.half;
  const leg = Math.floor(phase);
  const frac = phase - leg;
  return s.from * (s.to / s.from) ** (leg % 2 === 0 ? frac : 1 - frac);
}

/**
 * Ramp targets of a sweep run, for exponential ramps: at `at` seconds the tone reaches `hz`.
 * The first entry is the start value; the last one reaches past the end of the run.
 */
export function sweepLegs(range: RangeId, duration: number): { at: number; hz: number }[] {
  const s = SWEEPS[toRange(range)];
  const total = toDuration(duration);
  const out = [{ at: 0, hz: s.from }];
  for (let leg = 1; (leg - 1) * s.half < total; leg++) {
    out.push({ at: leg * s.half, hz: leg % 2 === 1 ? s.to : s.from });
  }
  return out;
}

export interface SweepSummary {
  /** Octaves one way. */
  octaves: number;
  secondsPerOctave: number;
  /** Complete one-way passes in the run. */
  passes: number;
}

export function sweepSummary(range: RangeId, duration: number): SweepSummary {
  const s = SWEEPS[toRange(range)];
  const octaves = Math.log2(s.to / s.from);
  return {
    octaves,
    secondsPerOctave: s.half / octaves,
    passes: Math.floor(toDuration(duration) / s.half),
  };
}

/** Level of a range relative to the pulse, in dB (0 dB = the pulse level). */
export function levelDb(gain: number): number {
  return 20 * Math.log10(gain / PULSE_GAIN);
}

/** A frequency for a readout: to 10 Hz below 1 kHz, to 100 Hz above. */
export function readoutHz(hz: number): number {
  if (!Number.isFinite(hz) || hz <= 0) return 0;
  const step = hz < 1000 ? 10 : 100;
  return Math.round(hz / step) * step;
}

/** The four tones of the left / right check: left, right, left, right. */
export function stereoSequence(): StereoStep[] {
  const out: StereoStep[] = [];
  for (let i = 0; i < STEREO_TONES; i++) {
    const start = tidy(i * (STEREO_TONE + STEREO_GAP));
    out.push({ channel: i % 2 === 0 ? "left" : "right", start, end: tidy(start + STEREO_TONE) });
  }
  return out;
}

/** Length of the left / right check, in seconds (5.2). */
export function stereoTotal(): number {
  return tidy(STEREO_TONES * STEREO_TONE + (STEREO_TONES - 1) * STEREO_GAP);
}

/** The channel playing `elapsed` seconds into the left / right check; null in a gap or outside. */
export function channelAt(elapsed: number): Channel | null {
  if (!Number.isFinite(elapsed)) return null;
  for (const step of stereoSequence()) {
    if (elapsed >= step.start && elapsed < step.end) return step.channel;
  }
  return null;
}

/** How long a run lasts: the chosen duration for the cleaning modes, a fixed length for stereo. */
export function runSeconds(mode: Mode, duration: number): number {
  return toMode(mode) === "stereo" ? stereoTotal() : toDuration(duration);
}

export interface RunProgress {
  /** 0–1. */
  fraction: number;
  /** Whole seconds left, rounded up, so the display reaches 0:00 only at the end. */
  remainingSeconds: number;
  done: boolean;
}

export function runProgress(elapsed: number, total: number): RunProgress {
  const len = Math.max(0, finite(total, 0));
  const t = Math.min(len, Math.max(0, finite(elapsed, 0)));
  if (len === 0) return { fraction: 1, remainingSeconds: 0, done: true };
  return {
    fraction: t / len,
    remainingSeconds: Math.ceil(tidy(len - t)),
    done: t >= len,
  };
}

/** Seconds as m:ss. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(finite(seconds, 0)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
