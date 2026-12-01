/**
 * Pomodoro timetables: which session and which break falls at what time, for a number of
 * sessions or up to a deadline, plus the calendar file of such a timetable.
 */
import type { PomodoroConfig, PomodoroPhase } from "./_pomodoro-core.js";
import { advancePhase, normalizeConfig, phaseDurationSeconds } from "./_pomodoro-core.js";

export interface PlanBlock {
  phase: PomodoroPhase;
  startMs: number;
  endMs: number;
  /** 1-based number of the work session within the plan; 0 for a break. */
  session: number;
}

export interface PlanStart {
  /** Phase to start in; a fresh work session by default. */
  phase: PomodoroPhase;
  /** Work sessions already completed (decides when the long break comes). */
  completed: number;
  /** What is left of that phase, ms. */
  remainingMs: number;
}

export interface PlanRequest {
  startMs: number;
  config: PomodoroConfig;
  /** Work sessions to finish. */
  sessions?: number;
  /** Only sessions that end by this moment. */
  untilMs?: number;
  from?: PlanStart;
}

export interface PlanSummary {
  sessions: number;
  focusMs: number;
  breakMs: number;
  /** End of the last work session; the start when nothing fits. */
  endMs: number;
}

/** A plan never runs longer than this many sessions. */
export const PLAN_MAX_SESSIONS = 60;

/**
 * Blocks from `startMs` on, ending with a work session: a break that leads to nothing is left
 * out. With `untilMs` a session that would end later is not started.
 */
export function planSessions(request: PlanRequest): PlanBlock[] {
  const config = normalizeConfig(request.config);
  const wanted = Math.min(
    PLAN_MAX_SESSIONS,
    request.sessions === undefined ? PLAN_MAX_SESSIONS : Math.floor(request.sessions),
  );
  const until = request.untilMs ?? Number.POSITIVE_INFINITY;
  if (!(wanted > 0) || Number.isNaN(until) || !Number.isFinite(request.startMs)) return [];

  const blocks: PlanBlock[] = [];
  let phase: PomodoroPhase = request.from?.phase ?? "work";
  let completed = request.from?.completed ?? 0;
  let length = request.from?.remainingMs ?? phaseDurationSeconds(phase, config) * 1000;
  let at = request.startMs;
  let sessions = 0;
  while (sessions < wanted) {
    const end = at + length;
    if (phase === "work") {
      if (end > until) break;
      sessions++;
    }
    blocks.push({ phase, startMs: at, endMs: end, session: phase === "work" ? sessions : 0 });
    const next = advancePhase(phase, completed, config);
    phase = next.phase;
    completed = next.completedSessions;
    length = phaseDurationSeconds(phase, config) * 1000;
    at = end;
  }
  while (blocks.length && blocks[blocks.length - 1].phase !== "work") blocks.pop();
  return blocks;
}

export function planSummary(blocks: readonly PlanBlock[], startMs = 0): PlanSummary {
  let sessions = 0;
  let focusMs = 0;
  let breakMs = 0;
  for (const b of blocks) {
    const ms = b.endMs - b.startMs;
    if (b.phase === "work") {
      sessions++;
      focusMs += ms;
    } else breakMs += ms;
  }
  return { sessions, focusMs, breakMs, endMs: blocks.at(-1)?.endMs ?? startMs };
}

/** Share of focus in a full set, long break included: 100 of 130 minutes for 25/5/15. */
export function focusShare(config: PomodoroConfig): number {
  const c = normalizeConfig(config);
  const n = c.sessionsUntilLongBreak;
  const focus = n * c.workMinutes;
  return focus / (focus + (n - 1) * c.shortBreakMinutes + c.longBreakMinutes);
}

/** Minutes of a full set: n sessions, the short breaks between them and the long break. */
export function setMinutes(config: PomodoroConfig): number {
  const c = normalizeConfig(config);
  const n = c.sessionsUntilLongBreak;
  return n * c.workMinutes + (n - 1) * c.shortBreakMinutes + c.longBreakMinutes;
}

/**
 * The moment a clock time ("17:30") comes next after `now`, in local time; null when the text
 * is not a time of day.
 */
export function nextClockTime(text: string, now: number): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(text.trim());
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours > 23 || minutes > 59) return null;
  const at = new Date(now);
  at.setHours(hours, minutes, 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
}

/** Calendar days from `now` to `ms` in local time: 0 the same date, 1 tomorrow. */
export function dayOffset(ms: number, now: number): number {
  const day = (t: number) => {
    const d = new Date(t);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  };
  return Math.round((day(ms) - day(now)) / 86_400_000);
}

/** A clock time that has passed today and is further than this ahead is asked about. */
export const PLAN_ASK_AFTER_MS = 12 * 3_600_000;

/**
 * Whether a deadline looks like a slip: the clock time has passed today, so it means tomorrow,
 * more than half a day away. An evening plan past midnight does not.
 */
export function isDoubtfulDeadline(untilMs: number, now: number): boolean {
  return dayOffset(untilMs, now) > 0 && untilMs - now > PLAN_ASK_AFTER_MS;
}

// ---------------------------------------------------------------- calendar file

function icsTime(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
}

function icsText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/([;,])/g, "\\$1")
    .replace(/\r?\n/g, "\\n");
}

/** RFC 5545: a line is at most 75 octets, continued on the next one after a space. */
function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const out: string[] = [];
  let current = "";
  let size = 0;
  for (const ch of line) {
    const bytes = encoder.encode(ch).length;
    if (size + bytes > 75) {
      out.push(current);
      current = " ";
      size = 1;
    }
    current += ch;
    size += bytes;
  }
  out.push(current);
  return out.join("\r\n");
}

/**
 * iCalendar file with one event per work session; `labels[i]` names session i + 1. Breaks are
 * the gaps between events, so a calendar stays readable.
 */
export function planToIcs(
  blocks: readonly PlanBlock[],
  labels: readonly string[],
  now: number,
): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//belun.app//Pomodoro Timer//EN"];
  for (const b of blocks) {
    if (b.phase !== "work") continue;
    lines.push(
      "BEGIN:VEVENT",
      `UID:pomodoro-${b.startMs}-${b.session}@belun.app`,
      `DTSTAMP:${icsTime(now)}`,
      `DTSTART:${icsTime(b.startMs)}`,
      `DTEND:${icsTime(b.endMs)}`,
      `SUMMARY:${icsText(labels[b.session - 1] ?? "Pomodoro")}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}
