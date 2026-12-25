/**
 * Click speed test scoring: clicks per second over a run and the speed tier it falls into.
 */

/** Durations offered by the test, in seconds. */
export const CLICK_TEST_DURATIONS = [1, 5, 10, 15, 30, 60, 100] as const;

/** The duration selected when the page opens (the "Kohi" 10-second test). */
export const DEFAULT_CLICK_TEST_DURATION = 10;

/**
 * Gaps between two counted clicks shorter than this are flagged. No finger presses a
 * button twice in 30 ms: such a gap is a worn mouse switch registering one press twice,
 * or two fingers on one button (butterfly clicking).
 */
export const DOUBLE_CLICK_GAP_MS = 30;

export type ClickTestDuration = (typeof CLICK_TEST_DURATIONS)[number];

/** Coarse speed tier, derived from clicks per second alone. */
export type ClickSpeedRank = "slow" | "average" | "fast" | "very-fast" | "insane";

export interface ClickSpeedResult {
  clicks: number;
  durationSeconds: number;
  /** Clicks per second, rounded to two decimals. */
  cps: number;
  /** Clicks per minute, rounded to a whole number. */
  clicksPerMinute: number;
  rank: ClickSpeedRank;
}

export interface ClickRhythmStats {
  /** Highest number of clicks landing inside any one-second window. */
  peakCps: number;
  /** Mean gap between consecutive clicks, in milliseconds. */
  averageIntervalMs: number;
  fastestIntervalMs: number;
  slowestIntervalMs: number;
  /**
   * How even the rhythm was, 0–100. Derived from the standard deviation of the
   * intervals relative to their mean: a metronome scores 100, wild bursts score low.
   */
  consistency: number;
}

const EMPTY_RESULT: ClickSpeedResult = {
  clicks: 0,
  durationSeconds: 0,
  cps: 0,
  clicksPerMinute: 0,
  rank: "slow",
};

const EMPTY_RHYTHM: ClickRhythmStats = {
  peakCps: 0,
  averageIntervalMs: 0,
  fastestIntervalMs: 0,
  slowestIntervalMs: 0,
  consistency: 0,
};

export interface ClickSpeedBand {
  rank: ClickSpeedRank;
  /** Lowest CPS of the band, inclusive. */
  min: number;
  /** First CPS of the next band (exclusive), or null for the top band. */
  max: number | null;
}

/** Speed tiers in ascending order; the page prints this table. */
export const CLICK_SPEED_BANDS: readonly ClickSpeedBand[] = [
  { rank: "slow", min: 0, max: 4 },
  { rank: "average", min: 4, max: 6.5 },
  { rank: "fast", min: 6.5, max: 8 },
  { rank: "very-fast", min: 8, max: 10 },
  { rank: "insane", min: 10, max: null },
];

/** Map a clicks-per-second figure onto a speed tier. */
export function rankClickSpeed(cps: number): ClickSpeedRank {
  if (!Number.isFinite(cps) || cps <= 0) return "slow";
  for (let i = CLICK_SPEED_BANDS.length - 1; i >= 0; i--) {
    if (cps >= CLICK_SPEED_BANDS[i].min) return CLICK_SPEED_BANDS[i].rank;
  }
  return "slow";
}

/**
 * Whether a click `elapsedMs` after the first one still belongs to a run of
 * `durationSeconds`. The first click starts the clock at 0; the run covers [0, duration).
 */
export function isInsideRun(elapsedMs: number, durationSeconds: number): boolean {
  return Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < durationSeconds * 1000;
}

/**
 * Clicks a perfectly steady clicker at `pace` clicks per second gets counted in a run,
 * with the first click starting the clock (clicks at 0, 1/pace, 2/pace, … before the end).
 */
export function steadyRunClicks(pace: number, durationSeconds: number): number {
  if (!Number.isFinite(pace) || pace <= 0) return 0;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return 0;
  // Rounded first so 6.5 × 10 = 65 is not read as 65.000000001 and ceiled to 66.
  return Math.ceil(Math.round(pace * durationSeconds * 1e6) / 1e6);
}

/**
 * Clicks counted in each whole second of a run, from the timestamps (ms) and the moment
 * the run started. Stamps outside the run are ignored. Returns `durationSeconds` buckets.
 */
export function clicksPerSecondSeries(
  timestamps: number[],
  startMs: number,
  durationSeconds: number,
): number[] {
  const seconds = Number.isFinite(durationSeconds) ? Math.max(0, Math.floor(durationSeconds)) : 0;
  const buckets = new Array<number>(seconds).fill(0);
  if (seconds === 0 || !Number.isFinite(startMs)) return buckets;
  for (const t of timestamps ?? []) {
    const elapsed = t - startMs;
    if (!isInsideRun(elapsed, seconds)) continue;
    buckets[Math.floor(elapsed / 1000)] += 1;
  }
  return buckets;
}

/** Number of gaps between consecutive clicks shorter than `gapMs`. */
export function countDoubleClicks(timestamps: number[], gapMs = DOUBLE_CLICK_GAP_MS): number {
  const stamps = (timestamps ?? []).filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  let count = 0;
  for (let i = 1; i < stamps.length; i++) {
    if (stamps[i] - stamps[i - 1] < gapMs) count++;
  }
  return count;
}

/**
 * Score one finished run. A zero or negative duration, or a click count that is not
 * a finite non-negative number, yields zeroes rather than an error.
 */
export function computeClickSpeed(clicks: number, durationSeconds: number): ClickSpeedResult {
  if (!Number.isFinite(clicks) || !Number.isFinite(durationSeconds)) return { ...EMPTY_RESULT };
  if (clicks < 0 || durationSeconds <= 0) return { ...EMPTY_RESULT };

  const total = Math.floor(clicks);
  const cps = Math.round((total / durationSeconds) * 100) / 100;

  return {
    clicks: total,
    durationSeconds,
    cps,
    clicksPerMinute: Math.round((total / durationSeconds) * 60),
    rank: rankClickSpeed(cps),
  };
}

/**
 * Rhythm breakdown from the raw click timestamps (milliseconds, ascending).
 * Fewer than two timestamps leaves nothing to measure, so zeroes come back.
 */
export function computeClickRhythm(timestamps: number[], windowMs = 1000): ClickRhythmStats {
  const stamps = (timestamps ?? []).filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  if (stamps.length < 2) return { ...EMPTY_RHYTHM };

  const intervals: number[] = [];
  for (let i = 1; i < stamps.length; i++) {
    intervals.push(stamps[i] - stamps[i - 1]);
  }

  const sum = intervals.reduce((acc, v) => acc + v, 0);
  const mean = sum / intervals.length;
  const variance = intervals.reduce((acc, v) => acc + (v - mean) ** 2, 0) / intervals.length;
  const deviation = Math.sqrt(variance);
  const consistency = mean > 0 ? Math.max(0, Math.min(100, 100 - (deviation / mean) * 100)) : 0;

  return {
    peakCps: peakClicksInWindow(stamps, windowMs),
    averageIntervalMs: Math.round(mean),
    fastestIntervalMs: Math.round(Math.min(...intervals)),
    slowestIntervalMs: Math.round(Math.max(...intervals)),
    consistency: Math.round(consistency),
  };
}

/**
 * Largest number of clicks that fall inside any sliding window of `windowMs`.
 * Timestamps must already be sorted ascending.
 */
export function peakClicksInWindow(timestamps: number[], windowMs = 1000): number {
  if (!timestamps || timestamps.length === 0 || windowMs <= 0) return 0;
  let best = 0;
  let start = 0;
  for (let end = 0; end < timestamps.length; end++) {
    while (timestamps[end] - timestamps[start] >= windowMs) start++;
    best = Math.max(best, end - start + 1);
  }
  return best;
}

/** True when `cps` beats the stored personal best (no best yet also counts). */
export function isPersonalBest(cps: number, previousBest: number | null): boolean {
  if (!Number.isFinite(cps) || cps <= 0) return false;
  if (previousBest === null || !Number.isFinite(previousBest)) return true;
  return cps > previousBest;
}

/** Fixed two-decimal display string, e.g. 7 -> "7.00". */
export function formatCps(cps: number): string {
  if (!Number.isFinite(cps) || cps <= 0) return "0.00";
  return cps.toFixed(2);
}

/**
 * Average CPS of the first and the second half of a per-second series, to show whether
 * the clicker slowed down. With an odd number of seconds the middle one is left out.
 * Fewer than two seconds give null.
 */
export function halvesCps(series: number[]): { first: number; second: number } | null {
  const half = Math.floor((series?.length ?? 0) / 2);
  if (half < 1) return null;
  const avg = (part: number[]) =>
    Math.round((part.reduce((a, b) => a + b, 0) / part.length) * 100) / 100;
  return { first: avg(series.slice(0, half)), second: avg(series.slice(-half)) };
}
