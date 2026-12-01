/**
 * What the Pomodoro timer keeps between visits: settings, the task list and a log with one
 * record per day. Everything read back is checked field by field, because storage can hold
 * an older version or somebody's edit.
 */
import type { AutoStart, PomodoroConfig } from "./_pomodoro-core.js";
import { CLASSIC_POMODORO, normalizeConfig } from "./_pomodoro-core.js";

function readObject(text: string | null | undefined): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const raw: unknown = JSON.parse(text);
    return typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function int(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

// ---------------------------------------------------------------- settings

export const POMODORO_SOUNDS = ["beep", "bell", "chime", "ring"] as const;
export type PomodoroSound = (typeof POMODORO_SOUNDS)[number];

export interface PomodoroSettings {
  config: PomodoroConfig;
  auto: AutoStart;
  sound: PomodoroSound;
  /** 0..100; 0 is silent. */
  volume: number;
  /** A kitchen-timer tick every second of a work session. */
  ticking: boolean;
  notify: boolean;
}

export const DEFAULT_SETTINGS: PomodoroSettings = {
  config: CLASSIC_POMODORO,
  auto: { breaks: true, work: true },
  sound: "beep",
  volume: 70,
  ticking: false,
  notify: false,
};

export function parseSettings(text: string | null | undefined): PomodoroSettings {
  const raw = readObject(text);
  if (!raw) return DEFAULT_SETTINGS;
  const d = DEFAULT_SETTINGS;
  const c = (raw.config ?? {}) as Record<string, unknown>;
  const a = (raw.auto ?? {}) as Record<string, unknown>;
  const num = (v: unknown, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? v : fallback;
  const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  return {
    config: normalizeConfig({
      workMinutes: num(c.workMinutes, d.config.workMinutes),
      shortBreakMinutes: num(c.shortBreakMinutes, d.config.shortBreakMinutes),
      longBreakMinutes: num(c.longBreakMinutes, d.config.longBreakMinutes),
      sessionsUntilLongBreak: num(c.sessionsUntilLongBreak, d.config.sessionsUntilLongBreak),
    }),
    auto: { breaks: bool(a.breaks, d.auto.breaks), work: bool(a.work, d.auto.work) },
    sound: POMODORO_SOUNDS.find((s) => s === raw.sound) ?? d.sound,
    volume: int(raw.volume, 0, 100, d.volume),
    ticking: bool(raw.ticking, d.ticking),
    notify: bool(raw.notify, d.notify),
  };
}

// ---------------------------------------------------------------- tasks

export interface PomodoroTask {
  id: string;
  title: string;
  /** Planned sessions. */
  estimate: number;
  /** Sessions finished on this task. */
  done: number;
  closed: boolean;
}

export const TASK_LIMITS = { tasks: 50, title: 120, estimate: 12 } as const;

/** "If it takes more than 5-7 Pomodoros, break it down" (Cirillo 2006, 2.3). */
export const SPLIT_ABOVE = 7;

export function cleanTaskTitle(text: string): string {
  return Array.from(text.replace(/\s+/g, " ").trim()).slice(0, TASK_LIMITS.title).join("");
}

export function parseTasks(text: string | null | undefined): PomodoroTask[] {
  if (!text) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const tasks: PomodoroTask[] = [];
  const seen = new Set<string>();
  for (const item of raw as unknown[]) {
    if (typeof item !== "object" || item === null) continue;
    const t = item as Record<string, unknown>;
    const title = typeof t.title === "string" ? cleanTaskTitle(t.title) : "";
    const id = typeof t.id === "string" ? t.id : "";
    if (!title || !id || seen.has(id)) continue;
    seen.add(id);
    tasks.push({
      id,
      title,
      estimate: int(t.estimate, 1, TASK_LIMITS.estimate, 1),
      done: int(t.done, 0, 999, 0),
      closed: t.closed === true,
    });
    if (tasks.length >= TASK_LIMITS.tasks) break;
  }
  return tasks;
}

/** Sessions still planned for a task; 0 once it is closed or the estimate is used up. */
export function taskSessionsLeft(task: PomodoroTask): number {
  return task.closed ? 0 : Math.max(0, task.estimate - task.done);
}

/** The open task a finished session is credited to: the chosen one, else the first open one. */
export function activeTask(
  tasks: readonly PomodoroTask[],
  chosenId: string | null,
): PomodoroTask | null {
  return tasks.find((t) => t.id === chosenId && !t.closed) ?? tasks.find((t) => !t.closed) ?? null;
}

/** Task titles in the order the sessions will be spent, the active task first. */
export function sessionLabels(
  tasks: readonly PomodoroTask[],
  chosenId: string | null = null,
): string[] {
  const first = activeTask(tasks, chosenId);
  const ordered = first ? [first, ...tasks.filter((t) => t !== first)] : [];
  return ordered.flatMap((t) => Array<string>(taskSessionsLeft(t)).fill(t.title));
}

// ---------------------------------------------------------------- daily log

export interface DayRecord {
  /** Work sessions finished that day. */
  sessions: number;
  /** Minutes of those sessions. */
  minutes: number;
  interruptions: number;
  /** Epoch ms of the last counted end, so a duplicated tab does not count it twice. */
  last: number;
}

export type PomodoroLog = Record<string, DayRecord>;

/** Days kept; older records are dropped. */
export const LOG_DAYS = 400;

/** Local calendar day of a moment, "2026-11-24". */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

function shiftDay(ms: number, days: number): number {
  const d = new Date(ms);
  // Noon survives a clock change, midnight does not.
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

const EMPTY_DAY: DayRecord = { sessions: 0, minutes: 0, interruptions: 0, last: 0 };

export function parseLog(text: string | null | undefined): PomodoroLog {
  const raw = readObject(text);
  const log: PomodoroLog = {};
  if (!raw) return log;
  const days = Object.keys(raw)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .sort()
    .slice(-LOG_DAYS);
  for (const day of days) {
    const r = raw[day];
    if (typeof r !== "object" || r === null) continue;
    const v = r as Record<string, unknown>;
    log[day] = {
      sessions: int(v.sessions, 0, 1440, 0),
      minutes: int(v.minutes, 0, 1440, 0),
      interruptions: int(v.interruptions, 0, 9999, 0),
      last: int(v.last, 0, Number.MAX_SAFE_INTEGER, 0),
    };
  }
  return log;
}

/** Adds a finished work session to the day it ended on; the same end is counted once. */
export function recordSession(log: PomodoroLog, endedAt: number, durationMs: number): PomodoroLog {
  const key = dayKey(endedAt);
  const day = log[key] ?? EMPTY_DAY;
  if (day.last === endedAt) return log;
  return {
    ...log,
    [key]: {
      ...day,
      sessions: day.sessions + 1,
      minutes: Math.min(1440, day.minutes + Math.round(durationMs / 60_000)),
      last: endedAt,
    },
  };
}

/** Adds `by` interruptions (negative takes a mistaken tap back) to the day. */
export function recordInterruption(log: PomodoroLog, at: number, by = 1): PomodoroLog {
  const key = dayKey(at);
  const day = log[key] ?? EMPTY_DAY;
  return { ...log, [key]: { ...day, interruptions: Math.max(0, day.interruptions + by) } };
}

export function dayRecord(log: PomodoroLog, at: number): DayRecord {
  return log[dayKey(at)] ?? EMPTY_DAY;
}

/** The last `count` days ending today, oldest first. */
export function lastDays(
  log: PomodoroLog,
  now: number,
  count: number,
): { day: string; record: DayRecord }[] {
  const out: { day: string; record: DayRecord }[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const at = shiftDay(now, -i);
    out.push({ day: dayKey(at), record: dayRecord(log, at) });
  }
  return out;
}

/** Days in a row with a finished session, up to today; today may still be empty. */
export function dayStreak(log: PomodoroLog, now: number): number {
  const has = (offset: number) => dayRecord(log, shiftDay(now, -offset)).sessions > 0;
  let offset = has(0) ? 0 : 1;
  let streak = 0;
  while (has(offset)) {
    streak++;
    offset++;
  }
  return streak;
}

/** CSV of the log, one line per day: date, sessions, minutes, interruptions. */
export function logToCsv(log: PomodoroLog, headers: readonly string[], delimiter = ","): string {
  const rows = Object.keys(log)
    .sort()
    .map((day) => [day, log[day].sessions, log[day].minutes, log[day].interruptions]);
  return [headers, ...rows].map((r) => r.join(delimiter)).join("\r\n");
}
