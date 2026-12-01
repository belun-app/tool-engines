/**
 * Stopwatch and timer arithmetic: time formatting, lap splits, pace and export, the repeating
 * signal, saved state, links to a countdown, hand-timing rules, and countdown
 * alarm timing.
 */

export interface FormattedTime {
  hours: number;
  minutes: number;
  seconds: number;
  centiseconds: number;
  /** Human-readable clock string, e.g. "01:23.45" or "1:02:03.45" */
  display: string;
}

export interface LapSplit {
  /** 1-based lap number */
  index: number;
  /** Time since the previous lap, in milliseconds */
  duration: number;
  /** Cumulative elapsed time at this lap, in milliseconds */
  total: number;
}

export interface LapStats {
  laps: LapSplit[];
  /** Position in laps[] of the fastest lap, or -1 when there are fewer than two laps */
  fastestIndex: number;
  /** Position in laps[] of the slowest lap, or -1 when there are fewer than two laps */
  slowestIndex: number;
}

function pad(value: number, width = 2): string {
  return String(Math.floor(value)).padStart(width, "0");
}

/**
 * Turn a millisecond duration into clock parts and a display string.
 * The hours segment is dropped when the duration is under an hour.
 * Centiseconds (hundredths) are included by default — handy for stopwatch precision.
 * `decimalSeparator` is "," on Russian pages ("00:01,51").
 */
export function formatDuration(
  ms: number,
  showCentiseconds = true,
  decimalSeparator = ".",
): FormattedTime {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0;
  const totalSeconds = Math.floor(safe / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const centiseconds = Math.floor((safe % 1000) / 10);

  let display =
    hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
  if (showCentiseconds) display += `${decimalSeparator}${pad(centiseconds)}`;

  return { hours, minutes, seconds, centiseconds, display };
}

export const MAX_HOURS = 99;
/** The longest countdown, 99:59:59, in seconds. */
const MAX_TIMER_S = MAX_HOURS * 3600 + 59 * 60 + 59;

/**
 * A countdown shows whole seconds rounded UP: a fresh 1:00 timer reads 01:00, the
 * last second before the alarm reads 00:01, and 00:00 appears together with it.
 */
export function formatCountdown(remainingMs: number): FormattedTime {
  const safe = Number.isFinite(remainingMs) && remainingMs > 0 ? remainingMs : 0;
  return formatDuration(Math.ceil(safe / 1000) * 1000, false);
}

export interface Countdown {
  /** Whole seconds, at most 99:59:59. */
  seconds: number;
  /** True when more than that was asked for. */
  capped: boolean;
}

/**
 * The countdown that the hours / minutes / seconds fields ask for. A fraction carries down
 * (1.5 h is 1:30:00), minutes and seconds above 59 carry up, negative and non-finite parts
 * count as 0, and the sum is rounded to a whole second.
 */
export function countdownFromFields(hours: number, minutes: number, seconds: number): Countdown {
  const part = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);
  const h = part(hours);
  const over = h >= MAX_HOURS + 1;
  // The hours field goes up to 99 (the display has room for two digits).
  const total = Math.round((over ? MAX_HOURS : h) * 3600 + part(minutes) * 60 + part(seconds));
  return { seconds: Math.min(total, MAX_TIMER_S), capped: over || total > MAX_TIMER_S };
}

/**
 * Given the cumulative elapsed times recorded at each lap press, return the
 * per-lap durations plus which lap was fastest and slowest. Fastest/slowest
 * are only marked once there are at least two laps to compare.
 */
export function computeLaps(cumulative: number[]): LapStats {
  const valid = cumulative.filter((t) => Number.isFinite(t) && t >= 0);
  const laps: LapSplit[] = [];
  let prev = 0;
  for (let i = 0; i < valid.length; i++) {
    const total = valid[i];
    laps.push({ index: i + 1, duration: total - prev, total });
    prev = total;
  }

  let fastestIndex = -1;
  let slowestIndex = -1;
  if (laps.length >= 2) {
    fastestIndex = 0;
    slowestIndex = 0;
    for (let i = 1; i < laps.length; i++) {
      if (laps[i].duration < laps[fastestIndex].duration) fastestIndex = i;
      if (laps[i].duration > laps[slowestIndex].duration) slowestIndex = i;
    }
    // All laps equal: nothing is fastest or slowest.
    if (laps[fastestIndex].duration === laps[slowestIndex].duration) {
      fastestIndex = -1;
      slowestIndex = -1;
    }
  }

  return { laps, fastestIndex, slowestIndex };
}

/**
 * How far (ms) the alarm queued on the audio clock may disagree with the countdown on
 * the system clock. The audio clock stops while a phone sleeps or another app takes
 * the audio, the system clock does not; past this gap the beeps are re-queued.
 */
export const ALARM_TOLERANCE_MS = 250;

/**
 * Whether the beeps queued on the audio clock (due in `audioRemainingMs`) drifted from
 * the countdown on the screen (`wallRemainingMs` left) and must be queued again.
 */
export function alarmNeedsReschedule(
  audioRemainingMs: number,
  wallRemainingMs: number,
  toleranceMs = ALARM_TOLERANCE_MS,
): boolean {
  if (!Number.isFinite(audioRemainingMs) || !Number.isFinite(wallRemainingMs)) return true;
  return Math.abs(audioRemainingMs - Math.max(0, wallRemainingMs)) > toleranceMs;
}

/**
 * The countdown just reached 00:00: true when the queued beeps are sounding now (due
 * within the tolerance or already started), false when they are still far ahead on a
 * stalled audio clock and have to be replaced by beeps right away.
 */
export function alarmIsDue(audioRemainingMs: number, toleranceMs = ALARM_TOLERANCE_MS): boolean {
  return Number.isFinite(audioRemainingMs) && audioRemainingMs <= toleranceMs;
}

// ---------------------------------------------------------------- lap statistics

export interface LapSummary {
  count: number;
  /** Mean lap, ms (the recorded total divided by the number of laps). */
  averageMs: number;
  /** Slowest minus fastest, ms. */
  spreadMs: number;
}

/** Count, mean and spread of the recorded laps; null when there are none. */
export function lapSummary(laps: readonly LapSplit[]): LapSummary | null {
  if (laps.length === 0) return null;
  let sum = 0;
  let fastest = Number.POSITIVE_INFINITY;
  let slowest = 0;
  for (const { duration } of laps) {
    sum += duration;
    fastest = Math.min(fastest, duration);
    slowest = Math.max(slowest, duration);
  }
  return { count: laps.length, averageMs: sum / laps.length, spreadMs: slowest - fastest };
}

export interface LapPace {
  /** Seconds per kilometre, not rounded. */
  secondsPerKm: number;
  kmh: number;
  /** "4:05": minutes and seconds per kilometre, rounded to the nearest second. */
  display: string;
}

/** Pace and speed of a lap of `metres` run in `durationMs`; null when either is not positive. */
export function lapPace(durationMs: number, metres: number): LapPace | null {
  if (!Number.isFinite(durationMs) || !Number.isFinite(metres)) return null;
  if (durationMs <= 0 || metres <= 0) return null;
  const secondsPerKm = durationMs / metres;
  const rounded = Math.round(secondsPerKm);
  const h = Math.floor(rounded / 3600);
  const m = Math.floor((rounded % 3600) / 60);
  const s = pad(rounded % 60);
  return {
    secondsPerKm,
    kmh: 3600 / secondsPerKm,
    display: h > 0 ? `${h}:${pad(m)}:${s}` : `${m}:${s}`,
  };
}

export interface LapTableOptions {
  /** Column names: lap, split, total, split in seconds, pace per km, km/h. */
  headers: readonly string[];
  /** Cell separator: "\t" for the clipboard, ";" or "," for a CSV file. */
  delimiter: string;
  decimalSeparator: "." | ",";
  /** Lap length in metres; the pace and speed columns appear only when it is > 0. */
  metres?: number;
}

/** The laps as a table for a spreadsheet, oldest lap first. Lines end with CRLF. */
export function lapsToTable(laps: readonly LapSplit[], options: LapTableOptions): string {
  const { headers, delimiter, decimalSeparator: sep, metres = 0 } = options;
  const withPace = metres > 0;
  const cell = (value: string) =>
    value.includes(delimiter) || value.includes('"') ? `"${value.replaceAll('"', '""')}"` : value;
  const rows: string[][] = [headers.slice(0, withPace ? 6 : 4)];
  for (const lap of laps) {
    const row = [
      String(lap.index),
      formatDuration(lap.duration, true, sep).display,
      formatDuration(lap.total, true, sep).display,
      // Floored to hundredths like the clock, so both columns agree.
      (Math.floor(lap.duration / 10) / 100)
        .toFixed(2)
        .replace(".", sep),
    ];
    if (withPace) {
      const pace = lapPace(lap.duration, metres);
      row.push(pace ? pace.display : "", pace ? pace.kmh.toFixed(1).replace(".", sep) : "");
    }
    rows.push(row);
  }
  return rows.map((r) => r.map(cell).join(delimiter)).join("\r\n");
}

// ---------------------------------------------------------------- interval signal

/** The repeating signal is accepted from 5 s to 1 h. */
export const MIN_SIGNAL_S = 5;
export const MAX_SIGNAL_S = 3600;

/** Seconds between signals, or 0 ("off") for anything outside 5 s to 1 h. */
export function normalizeSignal(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0;
  const whole = Math.floor(seconds);
  return whole >= MIN_SIGNAL_S && whole <= MAX_SIGNAL_S ? whole : 0;
}

/**
 * Elapsed times (ms) of the signals due after `fromMs` and not later than `toMs`, for a
 * stopwatch that beeps every `everyMs`. A mark exactly at `fromMs` has already sounded.
 */
export function signalMarks(fromMs: number, toMs: number, everyMs: number): number[] {
  if (![fromMs, toMs, everyMs].every(Number.isFinite) || everyMs <= 0) return [];
  const marks: number[] = [];
  for (let k = Math.max(0, Math.floor(fromMs / everyMs)) + 1; k * everyMs <= toMs; k++) {
    marks.push(k * everyMs);
  }
  return marks;
}

/** The nearest interval the signal accepts; 0 when nothing was typed. */
export function clampSignal(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0;
  return Math.min(MAX_SIGNAL_S, Math.max(MIN_SIGNAL_S, Math.floor(seconds)));
}

// ---------------------------------------------------------------- saved state

export interface SavedStopwatch {
  /** System-clock time of the last Start; null when the stopwatch was paused. */
  startedAt: number | null;
  /** Time counted before the last Start, ms. */
  elapsed: number;
  /** Cumulative time of every lap, ms. */
  laps: number[];
  savedAt: number;
  /** Repeating signal, seconds; 0 = off. */
  signalS: number;
  /** Lap length, metres; 0 = not set. */
  metres: number;
}

/** A measurement older than this is not offered any more. */
export const SAVED_MAX_AGE_MS = 24 * 3_600_000;

function parseRecord(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/**
 * Reads a measurement saved in the browser. Null when there is nothing to bring back:
 * no data, damaged data, an untouched 00:00, or a record older than `maxAgeMs`.
 */
export function parseSavedStopwatch(
  raw: string | null | undefined,
  now: number,
  maxAgeMs = SAVED_MAX_AGE_MS,
): SavedStopwatch | null {
  const v = parseRecord(raw);
  if (!v) return null;
  const { startedAt, elapsed, laps, savedAt, signalS, metres } = v;
  if (!isTime(elapsed) || !isTime(savedAt)) return null;
  if (startedAt !== null && !isTime(startedAt)) return null;
  // The clock was set back since then: the time would come out negative.
  if (savedAt > now || (startedAt !== null && startedAt > now)) return null;
  if (now - savedAt > maxAgeMs) return null;
  if (startedAt === null && elapsed === 0) return null;
  if (!Array.isArray(laps) || !laps.every(isTime)) return null;
  const total = elapsed + (startedAt === null ? 0 : now - startedAt);
  let prev = 0;
  for (const lap of laps) {
    if (lap < prev || lap > total) return null;
    prev = lap;
  }
  return {
    startedAt,
    elapsed,
    laps,
    savedAt,
    signalS: isTime(signalS) ? normalizeSignal(signalS) : 0,
    metres: isTime(metres) ? metres : 0,
  };
}

export interface SavedTimer {
  /** System-clock time of 00:00; null when the countdown was paused. */
  endsAt: number | null;
  /** Time left at the pause, ms (0 while running). */
  remaining: number;
  /** Duration in the fields, seconds. */
  durationS: number;
}

/** A countdown that ran out longer ago than this is not shown as "time's up" any more. */
export const SAVED_TIMER_GRACE_MS = 3_600_000;

/** Reads a countdown saved in the browser; null when there is nothing to bring back. */
export function parseSavedTimer(raw: string | null | undefined, now: number): SavedTimer | null {
  const v = parseRecord(raw);
  if (!v) return null;
  const { endsAt, remaining, durationS } = v;
  if (!isTime(remaining) || !isTime(durationS) || durationS <= 0) return null;
  // More time left than the timer was set for: damaged data or a changed clock.
  const limit = durationS * 1000;
  if (endsAt === null)
    return remaining > 0 && remaining <= limit ? { endsAt, remaining, durationS } : null;
  if (!isTime(endsAt) || now - endsAt > SAVED_TIMER_GRACE_MS || endsAt - now > limit) return null;
  return { endsAt, remaining, durationS };
}

// ---------------------------------------------------------------- link to a countdown

export interface TimerLink {
  /** Time to set; null leaves the timer as it is. */
  seconds: number | null;
  /** "time": zero or unreadable; "max": longer than 99:59:59, cut to it. */
  problem?: "time" | "max";
}

/**
 * Reads "#timer", "#timer=300", "#timer=5m", "#timer=1h30m" or "#timer=1m30s". The result is
 * null only for a hash that is not about the timer: a bad time still opens the Timer tab, with
 * the `problem` to show there.
 */
export function parseTimerHash(hash: string): TimerLink | null {
  const h = hash.replace(/^#/, "").toLowerCase();
  if (h === "timer") return { seconds: null };
  if (!h.startsWith("timer=")) return null;
  const m = /^(?:(\d+)|(?=\d)(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?)$/.exec(h.slice(6));
  const seconds = !m
    ? 0
    : m[1]
      ? Number(m[1])
      : Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
  if (seconds === 0) return { seconds: null, problem: "time" };
  return seconds > MAX_TIMER_S ? { seconds: MAX_TIMER_S, problem: "max" } : { seconds };
}

/** Hours, minutes and seconds for the timer fields. */
export function splitSeconds(total: number): { h: number; m: number; s: number } {
  const t = Math.max(0, Math.floor(total));
  return { h: Math.floor(t / 3600), m: Math.floor((t % 3600) / 60), s: t % 60 };
}

// ---------------------------------------------------------------- hand timing

/**
 * Variation of a hand-timed result used in the examples of the NIST guide SP 960-12
 * (2009), section 5.B.2, Table 7.
 */
export const HAND_TIMING_ERROR_MS = 300;

/** Which share of the measured time, in percent, the hand-timing error makes up. */
export function handTimingErrorPercent(durationMs: number, errorMs = HAND_TIMING_ERROR_MS): number {
  return durationMs > 0 ? (errorMs / durationMs) * 100 : Number.NaN;
}

export type Venue = "stadium" | "road";

/**
 * A hand-timed result the way it goes into the results sheet of an athletics competition:
 * rounded up to 0.1 s in a stadium, to a whole second when the race is run partly or wholly
 * outside it. An exact tenth (second) stays as it is. Rule 19.10 of the Russian athletics
 * rules (Ministry of Sport order No. 153, 9 March 2023).
 */
export function handTimedMark(ms: number, venue: Venue): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  const step = venue === "stadium" ? 100 : 1000;
  return Math.ceil(ms / step) * step;
}

/** A results-sheet mark as it is written: "10.2", "1:59.9", "2:09:45". */
export function formatMark(ms: number, venue: Venue, decimalSeparator = "."): string {
  const { hours, minutes, seconds, centiseconds } = formatDuration(ms);
  let out = String(seconds);
  if (hours > 0) out = `${hours}:${pad(minutes)}:${pad(seconds)}`;
  else if (minutes > 0 || venue === "road") out = `${minutes}:${pad(seconds)}`;
  return venue === "stadium" ? `${out}${decimalSeparator}${Math.floor(centiseconds / 10)}` : out;
}
