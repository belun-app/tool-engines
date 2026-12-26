/**
 * Running pace calculator: solves for pace, time or distance from the other two, in
 * kilometres or miles, with split times (even or negative split), finish times for the
 * standard road races at the same pace, and Riegel's race-time estimate.
 */

export type PaceUnit = "km" | "mi";
export type PaceSolveFor = "pace" | "time" | "distance";
/** Which input is missing or out of range when the result is not valid. */
export type PaceError = "distance" | "time" | "pace" | "split";

export interface PaceSplit {
  /** Distance from the start, in the input unit. */
  distance: number;
  cumulativeSeconds: number;
  /** The halfway point of the run (added as its own row when it is not a whole unit). */
  halfway: boolean;
}

export interface PaceInput {
  solveFor: PaceSolveFor;
  unit: PaceUnit;
  distance: number;
  timeSeconds: number;
  /** Average pace, seconds per input unit. */
  paceSeconds: number;
  /** How much faster the second half is run than the first, in percent of pace. Default 0. */
  negativeSplitPercent?: number;
}

export interface PaceResult {
  valid: boolean;
  /** Set when `valid` is false. */
  error: PaceError | null;
  distance: number;
  distanceKm: number;
  distanceMi: number;
  totalSeconds: number;
  /** Average pace in the input unit (what the pace fields hold). */
  paceSeconds: number;
  paceSecondsPerKm: number;
  paceSecondsPerMi: number;
  speedKmh: number;
  speedMph: number;
  /** Pace of each half, seconds per input unit (equal for an even split). */
  firstHalfPaceSeconds: number;
  secondHalfPaceSeconds: number;
  splits: PaceSplit[];
}

export const KM_PER_MILE = 1.609344;
/** Largest negative split the calculator accepts, in percent. */
export const MAX_NEGATIVE_SPLIT_PERCENT = 20;
/** Riegel's fatigue exponent (Riegel, "Athletic Records and Human Endurance", 1981). */
export const RIEGEL_EXPONENT = 1.06;
const MAX_SPLIT_ROWS = 30;

export interface Race {
  id: "5k" | "10k" | "10mi" | "half" | "marathon";
  km: number;
}

/** Road-race distances; the half and the marathon as measured by World Athletics. */
export const RACES: readonly Race[] = [
  { id: "5k", km: 5 },
  { id: "10k", km: 10 },
  { id: "10mi", km: 10 * KM_PER_MILE },
  { id: "half", km: 21.0975 },
  { id: "marathon", km: 42.195 },
];

function emptyResult(error: PaceError): PaceResult {
  return {
    valid: false,
    error,
    distance: 0,
    distanceKm: 0,
    distanceMi: 0,
    totalSeconds: 0,
    paceSeconds: 0,
    paceSecondsPerKm: 0,
    paceSecondsPerMi: 0,
    speedKmh: 0,
    speedMph: 0,
    firstHalfPaceSeconds: 0,
    secondHalfPaceSeconds: 0,
    splits: [],
  };
}

const positive = (n: number) => Number.isFinite(n) && n > 0;

/** Converts a distance between kilometres and miles. */
export function convertDistance(value: number, from: PaceUnit, to: PaceUnit): number {
  if (from === to) return value;
  return from === "km" ? value / KM_PER_MILE : value * KM_PER_MILE;
}

/** Converts a pace (seconds per unit) between min/km and min/mile. */
export function convertPace(secondsPerUnit: number, from: PaceUnit, to: PaceUnit): number {
  if (from === to) return secondsPerUnit;
  return from === "km" ? secondsPerUnit * KM_PER_MILE : secondsPerUnit / KM_PER_MILE;
}

/**
 * Total seconds from clock fields. NaN when a field is not a number or is negative, so
 * "1 h −10 min" is reported instead of being read as 50 minutes.
 */
export function timeFromParts(hours: number, minutes: number, seconds: number): number {
  const parts = [hours, minutes, seconds];
  if (parts.some((p) => !Number.isFinite(p) || p < 0)) return Number.NaN;
  return hours * 3600 + minutes * 60 + seconds;
}

/** Pace seconds from min and sec fields; NaN for a negative or non-numeric field. */
export function paceFromParts(minutes: number, seconds: number): number {
  return timeFromParts(0, minutes, seconds);
}

/**
 * Time at `at` units from the start when the first half is run at `p1` and the second at
 * `p2` seconds per unit.
 */
function timeAt(at: number, half: number, p1: number, p2: number): number {
  return at <= half ? at * p1 : half * p1 + (at - half) * p2;
}

function buildSplits(distance: number, half: number, p1: number, p2: number): PaceSplit[] {
  const whole = Math.floor(distance);
  const step = whole > MAX_SPLIT_ROWS ? Math.ceil(whole / MAX_SPLIT_ROWS) : 1;
  const marks: number[] = [];
  for (let d = step; d <= whole; d += step) marks.push(d);
  if (marks.length === 0 || marks[marks.length - 1] < distance) marks.push(distance);
  // The halfway mark gets its own row unless a whole-unit row already sits on it.
  const halfOnMark = marks.some((d) => Math.abs(d - half) < 1e-9);
  if (!halfOnMark && distance >= 2) {
    const at = marks.findIndex((d) => d > half);
    marks.splice(at, 0, half);
  }
  return marks.map((d) => ({
    distance: d,
    cumulativeSeconds: timeAt(d, half, p1, p2),
    halfway: Math.abs(d - half) < 1e-9,
  }));
}

export function calculatePace(input: PaceInput): PaceResult {
  const { solveFor, unit } = input;
  let { distance, timeSeconds, paceSeconds } = input;
  const split = input.negativeSplitPercent ?? 0;

  if (!Number.isFinite(split) || split < 0 || split > MAX_NEGATIVE_SPLIT_PERCENT) {
    return emptyResult("split");
  }
  if (solveFor === "pace") {
    if (!positive(distance)) return emptyResult("distance");
    if (!positive(timeSeconds)) return emptyResult("time");
    paceSeconds = timeSeconds / distance;
  } else if (solveFor === "time") {
    if (!positive(distance)) return emptyResult("distance");
    if (!positive(paceSeconds)) return emptyResult("pace");
    timeSeconds = paceSeconds * distance;
  } else {
    if (!positive(timeSeconds)) return emptyResult("time");
    if (!positive(paceSeconds)) return emptyResult("pace");
    distance = timeSeconds / paceSeconds;
  }

  const distanceKm = convertDistance(distance, unit, "km");
  const distanceMi = convertDistance(distance, unit, "mi");
  // Same total time, halves at p1 and p2 = p1 × (1 − k): p1 = 2T / (d × (2 − k)).
  const k = split / 100;
  const half = distance / 2;
  const p1 = (2 * timeSeconds) / (distance * (2 - k));
  const p2 = p1 * (1 - k);

  return {
    valid: true,
    error: null,
    distance,
    distanceKm,
    distanceMi,
    totalSeconds: timeSeconds,
    paceSeconds,
    paceSecondsPerKm: timeSeconds / distanceKm,
    paceSecondsPerMi: timeSeconds / distanceMi,
    speedKmh: distanceKm / (timeSeconds / 3600),
    speedMph: distanceMi / (timeSeconds / 3600),
    firstHalfPaceSeconds: p1,
    secondHalfPaceSeconds: p2,
    splits: buildSplits(distance, half, p1, p2),
  };
}

/**
 * Riegel's estimate of the time for `targetKm` from a run of `knownKm` in `knownSeconds`:
 * T2 = T1 × (D2 / D1)^1.06. NaN for non-positive input.
 */
export function riegelTime(
  knownSeconds: number,
  knownKm: number,
  targetKm: number,
  exponent = RIEGEL_EXPONENT,
): number {
  if (!positive(knownSeconds) || !positive(knownKm) || !positive(targetKm)) return Number.NaN;
  return knownSeconds * (targetKm / knownKm) ** exponent;
}

export interface RaceTime {
  race: Race;
  /** Finish time at the same average pace. */
  samePaceSeconds: number;
  /** Riegel's estimate from the entered run. */
  riegelSeconds: number;
}

/** Finish times for the standard races from a run of `distanceKm` in `totalSeconds`. */
export function raceTimes(totalSeconds: number, distanceKm: number): RaceTime[] {
  if (!positive(totalSeconds) || !positive(distanceKm)) return [];
  const perKm = totalSeconds / distanceKm;
  return RACES.map((race) => ({
    race,
    samePaceSeconds: perKm * race.km,
    riegelSeconds: riegelTime(totalSeconds, distanceKm, race.km),
  }));
}

/** Splits whole seconds into clock fields: 3725 -> { hours: 1, minutes: 2, seconds: 5 }. */
export function clockParts(totalSeconds: number): {
  hours: number;
  minutes: number;
  seconds: number;
} {
  const total = Math.round(totalSeconds);
  return {
    hours: Math.floor(total / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

export function formatTime(totalSeconds: number): string {
  const { hours, minutes, seconds } = clockParts(totalSeconds);
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${minutes}:${ss}`;
}

export function formatPace(secondsPerUnit: number): string {
  const total = Math.round(secondsPerUnit);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Treadmill speed (km/h or mph) to pace in seconds per km or mile. NaN for speed ≤ 0. */
export function paceFromSpeed(speedPerHour: number): number {
  return positive(speedPerHour) ? 3600 / speedPerHour : Number.NaN;
}
