/**
 * Sleep-cycle arithmetic. A night of sleep is not one block but a repeating
 * architecture — light, deep, REM — that runs roughly 90 minutes per lap. Waking at
 * the seam between two laps feels easier than being pulled out of deep sleep, so the
 * calculator lands every suggestion on a whole number of cycles and adds a buffer for
 * the time it takes to actually fall asleep.
 */

/**
 * `bedtime`: "I must wake at X, when do I go to bed?"
 * `wakeup`: "I go to bed at X, when should I wake?"
 * `nap`: "I lie down for a nap at X, when should the alarm ring?" — a 10- or
 * 20-minute nap that stays in light sleep, or one full cycle.
 */
export type SleepMode = "bedtime" | "wakeup" | "nap";

/** Nap lengths offered besides one full cycle: short enough to stay in light sleep. */
export const NAP_MINUTES = [10, 20] as const;

/** Accepted ranges; values outside are pulled in and the result says so. */
export const SLEEP_LIMITS = {
  cycleMinutes: { min: 60, max: 120 },
  fallAsleepMinutes: { min: 0, max: 180 },
} as const;

/** Sleep a night should contain, in minutes. */
export interface SleepRange {
  min: number;
  max: number;
}

/**
 * Recommended sleep per 24 hours, in hours: National Sleep Foundation expert panel
 * (Hirshkowitz et al., Sleep Health 2015, doi 10.1016/j.sleh.2015.10.004).
 * `cycles`: the group sleeps in one night block, so cycle arithmetic applies; for younger
 * children the hours include daytime naps and only the totals are meaningful.
 */
export const AGE_NORMS = [
  { id: "newborn", min: 14, max: 17, cycles: false },
  { id: "infant", min: 12, max: 15, cycles: false },
  { id: "toddler", min: 11, max: 14, cycles: false },
  { id: "preschool", min: 10, max: 13, cycles: false },
  { id: "school", min: 9, max: 11, cycles: true },
  { id: "teen", min: 8, max: 10, cycles: true },
  { id: "adult", min: 7, max: 9, cycles: true },
  { id: "older", min: 7, max: 8, cycles: true },
] as const;

export type AgeId = (typeof AGE_NORMS)[number]["id"];

/** Recommended night for an age group in minutes; unknown ids get the adult range. */
export function sleepRangeForAge(id: string): SleepRange {
  const found = AGE_NORMS.find((n) => n.id === id && n.cycles);
  const { min, max } = found ?? { min: 7, max: 9 };
  return { min: min * 60, max: max * 60 };
}

export interface SleepOption {
  /** Whole sleep cycles this option gives you. */
  cycles: number;
  /** Time actually asleep, in minutes (cycles × cycle length). */
  sleepMinutes: number;
  /** Time in bed, in minutes (sleep + the fall-asleep buffer). */
  inBedMinutes: number;
  /** Suggested clock time as minutes past midnight, always 0–1439. */
  timeMinutes: number;
  /** Same time as a 24-hour "HH:MM" string. */
  time: string;
  /** 0 = same calendar day as the anchor, -1 = day before, 1 = day after. */
  dayOffset: number;
  /** The sleep is inside the recommended range (adults: 7–9 h); for naps, 20 min. */
  recommended: boolean;
  /** Nap mode: a short nap that ends before the first full cycle (cycles is 0). */
  shortNap?: boolean;
}

export interface SleepInput {
  /**
   * `bedtime` answers "I must wake at X, when do I go to bed?".
   * `wakeup` answers "I go to bed at X, when should I wake?".
   */
  mode: SleepMode;
  /** Anchor time as "HH:MM" (24-hour) — the wake-up time or the bedtime. */
  time: string;
  /** Length of one cycle in minutes. Defaults to 90, clamped to 60–120 (see `cycleClamped`). */
  cycleMinutes?: number;
  /** Minutes to fall asleep. Defaults to 15, clamped to 0–180. */
  fallAsleepMinutes?: number;
  /** Recommended sleep in minutes. Defaults to the adult 7–9 h. */
  range?: SleepRange;
  /** Fewest cycles to list, clamped to 1–9. Defaults to three fewer than the most. */
  minCycles?: number;
  /**
   * Most cycles to list, clamped to minCycles–9. Defaults to 6, or more when the
   * recommended range needs it (short cycles, children).
   */
  maxCycles?: number;
}

export interface SleepResult {
  valid: boolean;
  mode: SleepMode;
  /** Anchor time as minutes past midnight. */
  anchorMinutes: number;
  /** Anchor time as "HH:MM". */
  anchor: string;
  cycleMinutes: number;
  fallAsleepMinutes: number;
  /** The cycle length asked for was outside 60–120 and `cycleMinutes` is the clamped value. */
  cycleClamped: boolean;
  /** The fall-asleep time asked for was outside 0–180 and was clamped. */
  fallAsleepClamped: boolean;
  /** Chronological order: earliest bedtime first, or earliest wake-up first. */
  options: SleepOption[];
}

const MINUTES_PER_DAY = 1440;
const DEFAULT_CYCLE = 90;
const DEFAULT_FALL_ASLEEP = 15;
const DEFAULT_MAX_CYCLES = 6;
const CYCLES_CAP = 9;
const LISTED_OPTIONS = 4;
const ADULT_RANGE: SleepRange = { min: 420, max: 540 };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const wrapDay = (raw: number) => ((raw % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;

/** Parse "HH:MM" (or "H:MM", or "HH:MM:SS") into minutes past midnight, or null. */
export function parseClock(value: string): number | null {
  const match = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** Render minutes past midnight as a 24-hour "HH:MM" string. */
export function formatClock(totalMinutes: number): string {
  const wrapped = wrapDay(Math.round(totalMinutes));
  const hours = Math.floor(wrapped / 60);
  const minutes = wrapped % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** Render a duration in minutes as "7 h 30 min" style parts the caller can label. */
export function splitDuration(totalMinutes: number): { hours: number; minutes: number } {
  const total = Math.max(0, Math.round(totalMinutes));
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

/** Clock fields of a raw minute count, which may be negative or past midnight. */
const at = (raw: number) => ({
  timeMinutes: wrapDay(raw),
  time: formatClock(raw),
  dayOffset: Math.floor(raw / MINUTES_PER_DAY),
});

const inRange = (minutes: number, range: SleepRange) =>
  minutes >= range.min && minutes <= range.max;

/** Rounds and clamps; non-finite input falls back to the default. */
function bounded(value: number | undefined, fallback: number, min: number, max: number) {
  const asked = Number.isFinite(value) ? Math.round(value as number) : fallback;
  const used = clamp(asked, min, max);
  return { used, clamped: used !== asked };
}

/** Cycle length and fall-asleep buffer as used in the calculation. */
function settings(input: { cycleMinutes?: number; fallAsleepMinutes?: number }) {
  const { cycleMinutes: cycleLimits, fallAsleepMinutes: fallLimits } = SLEEP_LIMITS;
  const cycle = bounded(input.cycleMinutes, DEFAULT_CYCLE, cycleLimits.min, cycleLimits.max);
  const fall = bounded(
    input.fallAsleepMinutes,
    DEFAULT_FALL_ASLEEP,
    fallLimits.min,
    fallLimits.max,
  );
  return {
    cycleMinutes: cycle.used,
    fallAsleepMinutes: fall.used,
    cycleClamped: cycle.clamped,
    fallAsleepClamped: fall.clamped,
  };
}

export function calculateSleep(input: SleepInput): SleepResult {
  const used = settings(input);
  const { cycleMinutes, fallAsleepMinutes } = used;
  const range = input.range ?? ADULT_RANGE;
  const top = clamp(Math.floor(range.max / cycleMinutes), DEFAULT_MAX_CYCLES, CYCLES_CAP);
  const minCycles = clamp(Math.round(input.minCycles ?? top - LISTED_OPTIONS + 1), 1, CYCLES_CAP);
  const maxCycles = clamp(Math.round(input.maxCycles ?? top), minCycles, CYCLES_CAP);

  const base = { mode: input.mode, ...used };

  const anchorMinutes = parseClock(input.time);
  if (anchorMinutes === null) {
    return { ...base, valid: false, anchorMinutes: 0, anchor: "", options: [] };
  }

  if (input.mode === "nap") {
    // A short nap ends before deep sleep; a full cycle ends at its seam.
    const naps: SleepOption[] = [...NAP_MINUTES, cycleMinutes].map((sleepMinutes) => {
      const inBedMinutes = sleepMinutes + fallAsleepMinutes;
      const full = sleepMinutes === cycleMinutes;
      return {
        cycles: full ? 1 : 0,
        sleepMinutes,
        inBedMinutes,
        ...at(anchorMinutes + inBedMinutes),
        recommended: sleepMinutes === 20,
        shortNap: !full,
      };
    });
    return {
      ...base,
      valid: true,
      anchorMinutes,
      anchor: formatClock(anchorMinutes),
      options: naps,
    };
  }

  const options: SleepOption[] = [];
  for (let cycles = minCycles; cycles <= maxCycles; cycles++) {
    const sleepMinutes = cycles * cycleMinutes;
    const inBedMinutes = sleepMinutes + fallAsleepMinutes;
    // Going to bed means stepping back in time; waking up means stepping forward.
    const offset = input.mode === "bedtime" ? -inBedMinutes : inBedMinutes;
    options.push({
      cycles,
      sleepMinutes,
      inBedMinutes,
      ...at(anchorMinutes + offset),
      recommended: inRange(sleepMinutes, range),
    });
  }

  // Chronological: for bedtimes, more sleep means an earlier hour, so reverse.
  if (input.mode === "bedtime") options.reverse();

  return { ...base, valid: true, anchorMinutes, anchor: formatClock(anchorMinutes), options };
}

/** Bounds of the "exactly this much sleep" answer, in minutes. */
export const EXACT_LIMITS = { min: 60, max: 960 } as const;

export interface ExactInput {
  mode: "bedtime" | "wakeup";
  /** Wake-up time (`bedtime` mode) or bedtime (`wakeup` mode), "HH:MM". */
  time: string;
  /** Wanted sleep in minutes, within `EXACT_LIMITS`. */
  sleepMinutes: number;
  cycleMinutes?: number;
  fallAsleepMinutes?: number;
}

export interface ExactResult {
  time: string;
  timeMinutes: number;
  dayOffset: number;
  sleepMinutes: number;
  /** Whole cycles inside that sleep, and the minutes left over in the next one. */
  fullCycles: number;
  restMinutes: number;
}

/** "I want exactly 8 hours": the bedtime or alarm for a sleep length, cycle-aligned or not. */
export function sleepExactly(input: ExactInput): ExactResult | null {
  const anchor = parseClock(input.time);
  const sleepMinutes = Math.round(input.sleepMinutes);
  if (anchor === null || !Number.isFinite(sleepMinutes)) return null;
  if (sleepMinutes < EXACT_LIMITS.min || sleepMinutes > EXACT_LIMITS.max) return null;
  const { cycleMinutes, fallAsleepMinutes } = settings(input);
  const inBed = sleepMinutes + fallAsleepMinutes;
  return {
    ...at(anchor + (input.mode === "bedtime" ? -inBed : inBed)),
    sleepMinutes,
    fullCycles: Math.floor(sleepMinutes / cycleMinutes),
    restMinutes: sleepMinutes % cycleMinutes,
  };
}

/** An alarm this close to the end of a cycle counts as "at the seam". */
export const SEAM_TOLERANCE_MINUTES = 10;

export interface CheckInput {
  /** When you get into bed and when the alarm rings, "HH:MM". */
  bed: string;
  wake: string;
  cycleMinutes?: number;
  fallAsleepMinutes?: number;
  range?: SleepRange;
}

export interface CheckResult {
  valid: boolean;
  /** Why not: a malformed time, the same time twice, or no sleep left after falling asleep. */
  reason?: "time" | "same" | "noSleep";
  bedMinutes: number;
  wakeMinutes: number;
  inBedMinutes: number;
  sleepMinutes: number;
  cycleMinutes: number;
  fallAsleepMinutes: number;
  cycleClamped: boolean;
  fullCycles: number;
  /** Minutes into the unfinished cycle when the alarm rings (0 = exactly at a seam). */
  restMinutes: number;
  /** Minutes to the nearest end of a cycle, and whether that counts as hitting it. */
  seamDistance: number;
  atSeam: boolean;
  /** Sleep against the recommended range, and the minutes it is short or over. */
  verdict: "below" | "within" | "above";
  gapMinutes: number;
  /** Alarms at the seam before and after; `before` is null when no cycle is finished. */
  before: SleepOption | null;
  after: SleepOption | null;
}

/** "I go to bed at X and get up at Y": how much sleep that is and where the alarm falls. */
export function checkNight(input: CheckInput): CheckResult {
  const { cycleMinutes, fallAsleepMinutes, cycleClamped } = settings(input);
  const range = input.range ?? ADULT_RANGE;
  const bed = parseClock(input.bed);
  const wake = parseClock(input.wake);
  const empty: CheckResult = {
    valid: false,
    bedMinutes: bed ?? 0,
    wakeMinutes: wake ?? 0,
    inBedMinutes: 0,
    sleepMinutes: 0,
    cycleMinutes,
    fallAsleepMinutes,
    cycleClamped,
    fullCycles: 0,
    restMinutes: 0,
    seamDistance: 0,
    atSeam: false,
    verdict: "below",
    gapMinutes: 0,
    before: null,
    after: null,
  };
  if (bed === null || wake === null) return { ...empty, reason: "time" };
  if (bed === wake) return { ...empty, reason: "same" };
  const inBedMinutes = wrapDay(wake - bed);
  const sleepMinutes = inBedMinutes - fallAsleepMinutes;
  if (sleepMinutes <= 0) return { ...empty, inBedMinutes, reason: "noSleep" };

  const fullCycles = Math.floor(sleepMinutes / cycleMinutes);
  const restMinutes = sleepMinutes % cycleMinutes;
  // Before the first seam there is only the one ahead.
  const seamDistance =
    fullCycles === 0
      ? cycleMinutes - restMinutes
      : Math.min(restMinutes, cycleMinutes - restMinutes);
  const seam = (cycles: number): SleepOption => {
    const sleep = cycles * cycleMinutes;
    const inBed = sleep + fallAsleepMinutes;
    return {
      cycles,
      sleepMinutes: sleep,
      inBedMinutes: inBed,
      ...at(bed + inBed),
      recommended: inRange(sleep, range),
    };
  };
  return {
    ...empty,
    valid: true,
    inBedMinutes,
    sleepMinutes,
    fullCycles,
    restMinutes,
    seamDistance,
    atSeam: seamDistance <= SEAM_TOLERANCE_MINUTES,
    verdict: sleepMinutes < range.min ? "below" : sleepMinutes > range.max ? "above" : "within",
    gapMinutes: Math.max(0, range.min - sleepMinutes, sleepMinutes - range.max),
    before: fullCycles > 0 ? seam(fullCycles) : null,
    after: seam(fullCycles + 1),
  };
}

/** Minute range, or `null` when the stage is practically absent from that cycle. */
export type PhaseRange = readonly [number, number] | null;

/**
 * Typical minutes of deep (N3) and REM sleep in each 90-minute cycle of the night. The first
 * cycle (deep 20–40, REM 1–5) and the direction of the change are from the Institute of
 * Medicine chapter "Sleep Physiology" (NCBI Bookshelf NBK19956); cycles 2–6 are our estimate,
 * chosen so that five cycles add up to its adult totals (13–23 % deep, 20–25 % REM).
 */
export const DEEP_BY_CYCLE: PhaseRange[] = [[20, 40], [20, 35], [10, 20], [5, 10], [0, 5], null];
export const REM_BY_CYCLE: PhaseRange[] = [
  [1, 5],
  [10, 20],
  [20, 25],
  [25, 30],
  [30, 35],
  [30, 40],
];

export interface NightRow {
  /** 1-based number of the cycle. */
  cycle: number;
  /** Clock times, "HH:MM", and the same as minutes past midnight. */
  start: string;
  startMinutes: number;
  end: string;
  endMinutes: number;
  /** The alarm rings before this cycle ends. */
  partial: boolean;
  minutes: number;
  /** Typical deep and REM minutes, scaled to the cycle length; null for "practically none". */
  deep: PhaseRange;
  rem: PhaseRange;
}

export interface NightInput {
  /** Bedtime, minutes past midnight. */
  bedMinutes: number;
  sleepMinutes: number;
  cycleMinutes?: number;
  fallAsleepMinutes?: number;
}

const scaled = (range: PhaseRange, factor: number): PhaseRange =>
  range && [Math.round(range[0] * factor), Math.round(range[1] * factor)];

/** The night cycle by cycle, on the clock. */
export function nightTimeline(input: NightInput): NightRow[] {
  const { cycleMinutes, fallAsleepMinutes } = settings(input);
  const asleep = input.bedMinutes + fallAsleepMinutes;
  const total = Math.min(Math.round(input.sleepMinutes), MINUTES_PER_DAY);
  const factor = cycleMinutes / DEFAULT_CYCLE;
  const rows: NightRow[] = [];
  for (let done = 0; done < total; done += cycleMinutes) {
    const minutes = Math.min(cycleMinutes, total - done);
    const i = Math.min(rows.length, DEEP_BY_CYCLE.length - 1);
    rows.push({
      cycle: rows.length + 1,
      start: formatClock(asleep + done),
      startMinutes: wrapDay(asleep + done),
      end: formatClock(asleep + done + minutes),
      endMinutes: wrapDay(asleep + done + minutes),
      partial: minutes < cycleMinutes,
      minutes,
      deep: scaled(DEEP_BY_CYCLE[i], factor),
      rem: scaled(REM_BY_CYCLE[i], factor),
    });
  }
  return rows;
}
