/**
 * Pomodoro timer state machine: phase lengths, the move from work to a short or long break
 * after a set number of sessions, and a run that is settled from the system clock, so a
 * throttled tab or a sleeping laptop neither drifts nor invents sessions.
 */

export type PomodoroPhase = "work" | "shortBreak" | "longBreak";

export interface PomodoroConfig {
  workMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  /** Number of work sessions completed before a long break is inserted */
  sessionsUntilLongBreak: number;
}

export interface PomodoroTransition {
  phase: PomodoroPhase;
  /** Total work sessions completed so far, including the one that just ended */
  completedSessions: number;
}

export const POMODORO_LIMITS = {
  minMinutes: 1,
  maxMinutes: 180,
  minSessions: 2,
  maxSessions: 12,
} as const;

/** 25 minutes of work, 5 of rest, 15 after the fourth session. */
export const CLASSIC_POMODORO: PomodoroConfig = {
  workMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  sessionsUntilLongBreak: 4,
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/** Clamp a raw config (e.g. from user inputs) to sane ranges. */
export function normalizeConfig(config: PomodoroConfig): PomodoroConfig {
  const { minMinutes, maxMinutes, minSessions, maxSessions } = POMODORO_LIMITS;
  return {
    workMinutes: clamp(config.workMinutes, minMinutes, maxMinutes),
    shortBreakMinutes: clamp(config.shortBreakMinutes, minMinutes, maxMinutes),
    longBreakMinutes: clamp(config.longBreakMinutes, minMinutes, maxMinutes),
    sessionsUntilLongBreak: clamp(config.sessionsUntilLongBreak, minSessions, maxSessions),
  };
}

/** Duration of a given phase, in whole seconds. */
export function phaseDurationSeconds(phase: PomodoroPhase, config: PomodoroConfig): number {
  const normalized = normalizeConfig(config);
  const minutes =
    phase === "work"
      ? normalized.workMinutes
      : phase === "shortBreak"
        ? normalized.shortBreakMinutes
        : normalized.longBreakMinutes;
  return minutes * 60;
}

function phaseMs(phase: PomodoroPhase, config: PomodoroConfig): number {
  return phaseDurationSeconds(phase, config) * 1000;
}

/**
 * Given the phase that just finished and how many work sessions were completed
 * before it, return the next phase and the updated session count. A finished
 * work phase increments the count and is followed by a long break every
 * `sessionsUntilLongBreak` sessions, otherwise a short break. A finished break
 * always returns to work.
 */
export function advancePhase(
  finishedPhase: PomodoroPhase,
  completedSessions: number,
  config: PomodoroConfig,
): PomodoroTransition {
  const normalized = normalizeConfig(config);
  const safeCompleted =
    Number.isFinite(completedSessions) && completedSessions > 0 ? Math.floor(completedSessions) : 0;

  if (finishedPhase !== "work") {
    return { phase: "work", completedSessions: safeCompleted };
  }

  const nextCompleted = safeCompleted + 1;
  const isLongBreakDue = nextCompleted % normalized.sessionsUntilLongBreak === 0;
  return { phase: isLongBreakDue ? "longBreak" : "shortBreak", completedSessions: nextCompleted };
}

/**
 * Format a non-negative second count as an mm:ss clock string. A started second counts in
 * full, as on a kitchen timer: 25:00 shows for the whole first second and 00:00 only at the end.
 */
export function formatClock(totalSeconds: number): string {
  const safe =
    Number.isFinite(totalSeconds) && totalSeconds > 0
      ? Math.ceil(Math.round(totalSeconds * 1000) / 1000)
      : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

// ---------------------------------------------------------------- a run

export interface PomodoroRun {
  phase: PomodoroPhase;
  /** Work sessions completed since the last reset. */
  completed: number;
  running: boolean;
  /** Epoch ms at which a running phase ends; 0 while it is paused. */
  endsAt: number;
  /** What is left of a paused phase, ms; 0 while it runs. */
  remainingMs: number;
  /** Full length of the phase, ms, extensions included. */
  durationMs: number;
}

export interface AutoStart {
  /** Start a break by itself when a work session ends. */
  breaks: boolean;
  /** Start the next work session by itself when a break ends. */
  work: boolean;
}

export interface FinishedPhase {
  phase: PomodoroPhase;
  /** Epoch ms at which it ended by the clock, not when the page noticed. */
  endedAt: number;
  durationMs: number;
}

export interface SettledRun {
  run: PomodoroRun;
  finished: FinishedPhase[];
  /**
   * The page learned of the end too late (sleeping device, frozen tab): the next phase
   * waits for a click instead of pretending that it started on time.
   */
  missed: boolean;
}

/**
 * How late the page may notice the end of a phase and still start the next one on schedule.
 * Chrome wakes the timers of a tab hidden for over five minutes once a minute, so 90 s covers
 * a throttled tab and nothing longer.
 */
export const LATE_MS = 90_000;

function pausedPhase(phase: PomodoroPhase, completed: number, config: PomodoroConfig): PomodoroRun {
  const durationMs = phaseMs(phase, config);
  return { phase, completed, running: false, endsAt: 0, remainingMs: durationMs, durationMs };
}

/** A fresh run: the first work session, not started. */
export function newRun(config: PomodoroConfig): PomodoroRun {
  return pausedPhase("work", 0, config);
}

export function runRemainingMs(run: PomodoroRun, now: number): number {
  return Math.max(0, run.running ? run.endsAt - now : run.remainingMs);
}

/** True while the current phase has not been started. */
export function isUntouched(run: PomodoroRun): boolean {
  return !run.running && run.remainingMs >= run.durationMs;
}

export function startRun(run: PomodoroRun, now: number): PomodoroRun {
  if (run.running) return run;
  const left = run.remainingMs > 0 ? run.remainingMs : run.durationMs;
  return { ...run, running: true, endsAt: now + left, remainingMs: 0 };
}

export function pauseRun(run: PomodoroRun, now: number): PomodoroRun {
  if (!run.running) return run;
  return { ...run, running: false, endsAt: 0, remainingMs: runRemainingMs(run, now) };
}

/**
 * Ends every phase whose time has come. A next phase that starts by itself is counted from
 * the moment the previous one ended, so a tab that wakes once a minute does not drift; when
 * the page comes back later than LATE_MS the next phase is left paused at its full length.
 */
export function settleRun(
  run: PomodoroRun,
  now: number,
  config: PomodoroConfig,
  auto: AutoStart,
): SettledRun {
  const finished: FinishedPhase[] = [];
  let current = run;
  let missed = false;
  while (current.running && current.endsAt <= now) {
    const endedAt = current.endsAt;
    finished.push({ phase: current.phase, endedAt, durationMs: current.durationMs });
    const next = advancePhase(current.phase, current.completed, config);
    const waiting = pausedPhase(next.phase, next.completedSessions, config);
    const starts = next.phase === "work" ? auto.work : auto.breaks;
    const late = now - endedAt > LATE_MS;
    if (late) missed = true;
    current = starts && !late ? startRun(waiting, endedAt) : waiting;
  }
  return { run: current, finished, missed };
}

/**
 * Leaves the current phase early. A work session cut short is void, as in the technique: it is
 * not counted, so it leads to a short break and does not bring the long one closer.
 */
export function skipRun(run: PomodoroRun, now: number, config: PomodoroConfig): PomodoroRun {
  const next = pausedPhase(
    run.phase === "work" ? "shortBreak" : "work",
    run.completed,
    normalizeConfig(config),
  );
  return run.running ? startRun(next, now) : next;
}

/** Adds minutes to the current phase, up to the longest phase the timer allows. */
export function extendRun(run: PomodoroRun, minutes: number): PomodoroRun {
  const room = POMODORO_LIMITS.maxMinutes * 60_000 - run.durationMs;
  const add = Math.min(Math.max(0, room), Math.max(0, Math.floor(minutes)) * 60_000);
  if (add === 0) return run;
  return {
    ...run,
    durationMs: run.durationMs + add,
    endsAt: run.running ? run.endsAt + add : 0,
    remainingMs: run.running ? 0 : run.remainingMs + add,
  };
}

/**
 * The lengths were changed. A running phase keeps its own length; a paused one takes the new
 * length minus what has already been spent, or starts over when that is not enough.
 */
export function retimeRun(
  run: PomodoroRun,
  before: PomodoroConfig,
  after: PomodoroConfig,
): PomodoroRun {
  if (run.running) return run;
  const oldMs = phaseMs(run.phase, before);
  const newMs = phaseMs(run.phase, after);
  if (oldMs === newMs) return run;
  const spent = run.durationMs - run.remainingMs;
  return { ...run, durationMs: newMs, remainingMs: spent < newMs ? newMs - spent : newMs };
}

/** How many sessions of the current set are done: 0..n, n during the long break. */
export function setProgress(run: PomodoroRun, config: PomodoroConfig): number {
  const every = normalizeConfig(config).sessionsUntilLongBreak;
  return run.phase === "longBreak" ? every : run.completed % every;
}

const PHASES: readonly PomodoroPhase[] = ["work", "shortBreak", "longBreak"];

/** A run saved as JSON; null for anything that is not one. */
export function parseRun(text: string | null | undefined, now: number): PomodoroRun | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Partial<PomodoroRun>;
  const max = POMODORO_LIMITS.maxMinutes * 60_000;
  const inRange = (n: unknown, lo: number, hi: number): n is number =>
    typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi;
  if (!PHASES.includes(r.phase as PomodoroPhase)) return null;
  if (!inRange(r.completed, 0, 10_000) || !inRange(r.durationMs, 1000, max)) return null;
  const base = {
    phase: r.phase as PomodoroPhase,
    completed: Math.floor(r.completed),
    durationMs: r.durationMs,
  };
  if (r.running === true) {
    // An end further away than the phase is long means the clock was set back meanwhile.
    if (!inRange(r.endsAt, 1, now + r.durationMs)) return null;
    return { ...base, running: true, endsAt: r.endsAt, remainingMs: 0 };
  }
  if (!inRange(r.remainingMs, 1, r.durationMs)) return null;
  return { ...base, running: false, endsAt: 0, remainingMs: r.remainingMs };
}

// ---------------------------------------------------------------- links

/**
 * Lengths in a link: "#50-10" (work, break), "#50-10-20" (long break), "#50-10-20-3"
 * (sessions per set); "/" works as a separator too. Without a long break it is three times the
 * short one, at most 30 minutes and never shorter than the short break itself.
 */
export function parsePomodoroHash(hash: string): PomodoroConfig | null {
  const m = /^#?(\d{1,3})[-/](\d{1,3})(?:[-/](\d{1,3})(?:[-/](\d{1,2}))?)?$/.exec(hash.trim());
  if (!m) return null;
  const work = Number(m[1]);
  const short = Number(m[2]);
  const { minMinutes, maxMinutes } = POMODORO_LIMITS;
  if (work < minMinutes || work > maxMinutes || short < minMinutes || short > maxMinutes)
    return null;
  const long = m[3] === undefined ? Math.max(short, Math.min(30, short * 3)) : Number(m[3]);
  return normalizeConfig({
    workMinutes: work,
    shortBreakMinutes: short,
    longBreakMinutes: long,
    sessionsUntilLongBreak:
      m[4] === undefined ? CLASSIC_POMODORO.sessionsUntilLongBreak : Number(m[4]),
  });
}

export function pomodoroHash(config: PomodoroConfig): string {
  const c = normalizeConfig(config);
  return `#${c.workMinutes}-${c.shortBreakMinutes}-${c.longBreakMinutes}-${c.sessionsUntilLongBreak}`;
}
