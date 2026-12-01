import { describe, expect, it } from "vitest";
import {
  CLASSIC_POMODORO,
  DEFAULT_SETTINGS,
  LATE_MS,
  type PomodoroRun,
  type PomodoroTask,
  activeTask,
  cleanTaskTitle,
  dayKey,
  dayOffset,
  dayRecord,
  dayStreak,
  extendRun,
  focusShare,
  formatClock,
  isDoubtfulDeadline,
  isUntouched,
  lastDays,
  logToCsv,
  newRun,
  nextClockTime,
  parseLog,
  parsePomodoroHash,
  parseRun,
  parseSettings,
  parseTasks,
  pauseRun,
  planSessions,
  planSummary,
  planToIcs,
  pomodoroHash,
  recordInterruption,
  recordSession,
  retimeRun,
  runRemainingMs,
  sessionLabels,
  setMinutes,
  setProgress,
  settleRun,
  skipRun,
  startRun,
  taskSessionsLeft,
} from "./pomodoro-timer.js";

const MIN = 60_000;
const T0 = new Date(2026, 10, 24, 9, 0, 0).getTime();
const C = CLASSIC_POMODORO;
const AUTO = { breaks: true, work: true };
const MANUAL = { breaks: false, work: false };
const started = () => startRun(newRun(C), T0);

describe("formatClock on a countdown", () => {
  it("counts a started second in full and shows 00:00 only at the end", () => {
    expect(formatClock(1499.8)).toBe("25:00");
    expect(formatClock(0.2)).toBe("00:01");
    expect(formatClock(0)).toBe("00:00");
    // 1500 s reached through floating point must not become 25:01
    expect(formatClock(1500.0000001)).toBe("25:00");
  });
});

describe("start, pause, resume", () => {
  it("keeps what is left across a pause of any length", () => {
    const paused = pauseRun(started(), T0 + 10 * MIN);
    expect(paused).toMatchObject({ running: false, remainingMs: 15 * MIN });
    const resumed = startRun(paused, T0 + 60 * MIN);
    expect(resumed.endsAt).toBe(T0 + 75 * MIN);
    expect(runRemainingMs(resumed, T0 + 70 * MIN)).toBe(5 * MIN);
  });

  it("starting twice or pausing twice changes nothing", () => {
    const run = started();
    expect(startRun(run, T0 + MIN)).toBe(run);
    const paused = pauseRun(run, T0 + MIN);
    expect(pauseRun(paused, T0 + 2 * MIN)).toBe(paused);
  });

  it("knows an untouched phase", () => {
    expect(isUntouched(newRun(C))).toBe(true);
    expect(isUntouched(started())).toBe(false);
    expect(isUntouched(pauseRun(started(), T0 + 1))).toBe(false);
  });
});

describe("settleRun", () => {
  it("does nothing before the end", () => {
    const run = started();
    expect(settleRun(run, T0 + 25 * MIN - 1, C, AUTO)).toEqual({
      run,
      finished: [],
      missed: false,
    });
  });

  it("counts the next phase from the moment the last one ended, not from when it was noticed", () => {
    const { run, finished, missed } = settleRun(started(), T0 + 25 * MIN + 40_000, C, AUTO);
    expect(missed).toBe(false);
    expect(finished).toEqual([{ phase: "work", endedAt: T0 + 25 * MIN, durationMs: 25 * MIN }]);
    expect(run).toMatchObject({ phase: "shortBreak", running: true, completed: 1 });
    expect(run.endsAt).toBe(T0 + 30 * MIN);
  });

  it("does not drift over a set noticed a minute late every time", () => {
    let run: PomodoroRun = started();
    for (let i = 0; i < 8; i++) run = settleRun(run, run.endsAt + 59_000, C, AUTO).run;
    // 4 sessions + 3 short breaks + long break = 130 minutes, then work again
    expect(run.phase).toBe("work");
    expect(run.endsAt).toBe(T0 + (130 + 25) * MIN);
  });

  it("walks through several short phases that ended within the allowed delay", () => {
    const tiny = { ...C, workMinutes: 1, shortBreakMinutes: 1 };
    const run = startRun(newRun(tiny), T0);
    const settled = settleRun(run, T0 + 2 * MIN + 10_000, tiny, AUTO);
    expect(settled.finished.map((f) => f.phase)).toEqual(["work", "shortBreak"]);
    expect(settled.run).toMatchObject({ phase: "work", running: true, endsAt: T0 + 3 * MIN });
  });

  it("waits after a sleep: no invented sessions, the next phase full and paused", () => {
    const settled = settleRun(started(), T0 + 5 * 60 * MIN, C, AUTO);
    expect(settled.missed).toBe(true);
    expect(settled.finished).toHaveLength(1);
    expect(settled.run).toMatchObject({
      phase: "shortBreak",
      running: false,
      remainingMs: 5 * MIN,
      completed: 1,
    });
  });

  it("the limit itself still counts as on time", () => {
    expect(settleRun(started(), T0 + 25 * MIN + LATE_MS, C, AUTO).missed).toBe(false);
    expect(settleRun(started(), T0 + 25 * MIN + LATE_MS + 1, C, AUTO).missed).toBe(true);
  });

  it("with automatic start off the next phase waits, work and breaks separately", () => {
    const end = T0 + 25 * MIN;
    expect(settleRun(started(), end, C, MANUAL).run).toMatchObject({
      phase: "shortBreak",
      running: false,
    });
    const onlyBreaks = settleRun(started(), end, C, { breaks: true, work: false });
    expect(onlyBreaks.run.running).toBe(true);
    const afterBreak = settleRun(onlyBreaks.run, end + 5 * MIN, C, { breaks: true, work: false });
    expect(afterBreak.run).toMatchObject({ phase: "work", running: false, remainingMs: 25 * MIN });
  });

  it("gives the long break after the fourth session", () => {
    const run = startRun({ ...newRun(C), completed: 3 }, T0);
    const next = settleRun(run, T0 + 25 * MIN, C, AUTO).run;
    expect(next).toMatchObject({ phase: "longBreak", completed: 4, durationMs: 15 * MIN });
    expect(setProgress(next, C)).toBe(4);
    expect(setProgress({ ...next, phase: "work" }, C)).toBe(0);
  });
});

describe("skipRun", () => {
  it("a cut session is void: not counted, followed by a short break", () => {
    const run = startRun({ ...newRun(C), completed: 3 }, T0);
    expect(skipRun(run, T0 + 20 * MIN, C)).toMatchObject({
      phase: "shortBreak",
      completed: 3,
      running: true,
      endsAt: T0 + 25 * MIN,
    });
  });

  it("a skipped break leads to work and stays paused when the timer was paused", () => {
    const brk: PomodoroRun = settleRun(started(), T0 + 25 * MIN, C, MANUAL).run;
    expect(skipRun(brk, T0 + 26 * MIN, C)).toMatchObject({
      phase: "work",
      running: false,
      completed: 1,
      remainingMs: 25 * MIN,
    });
  });
});

describe("extendRun", () => {
  it("adds to a running and to a paused phase", () => {
    expect(extendRun(started(), 5)).toMatchObject({
      endsAt: T0 + 30 * MIN,
      durationMs: 30 * MIN,
    });
    expect(extendRun(newRun(C), 5)).toMatchObject({ remainingMs: 30 * MIN, durationMs: 30 * MIN });
  });

  it("stops at 180 minutes and ignores nonsense", () => {
    const long = newRun({ ...C, workMinutes: 178 });
    expect(extendRun(long, 5).durationMs).toBe(180 * MIN);
    expect(extendRun(extendRun(long, 5), 5).durationMs).toBe(180 * MIN);
    const run = newRun(C);
    expect(extendRun(run, -3)).toBe(run);
    expect(extendRun(run, 0.9)).toBe(run);
  });
});

describe("retimeRun", () => {
  const fifty = { ...C, workMinutes: 50 };
  it("a fresh phase takes the new length, a running one keeps its own", () => {
    expect(retimeRun(newRun(C), C, fifty)).toMatchObject({
      remainingMs: 50 * MIN,
      durationMs: 50 * MIN,
    });
    const run = started();
    expect(retimeRun(run, C, fifty)).toBe(run);
  });

  it("a paused phase keeps what was spent", () => {
    const paused = pauseRun(started(), T0 + 10 * MIN);
    expect(retimeRun(paused, C, fifty).remainingMs).toBe(40 * MIN);
    expect(retimeRun(paused, C, { ...C, workMinutes: 10 }).remainingMs).toBe(10 * MIN);
    expect(retimeRun(paused, C, { ...C, workMinutes: 5 }).remainingMs).toBe(5 * MIN);
  });

  it("another phase's length does not touch this one", () => {
    const paused = pauseRun(started(), T0 + 10 * MIN);
    expect(retimeRun(paused, C, { ...C, shortBreakMinutes: 9 })).toBe(paused);
  });
});

describe("parseRun", () => {
  it("round-trips a running and a paused phase", () => {
    const run = started();
    expect(parseRun(JSON.stringify(run), T0 + MIN)).toEqual(run);
    const paused = pauseRun(run, T0 + MIN);
    expect(parseRun(JSON.stringify(paused), T0 + MIN)).toEqual(paused);
  });

  it("refuses junk, unknown phases and impossible times", () => {
    const run = started();
    for (const bad of [null, "", "{", "null", "[]", "5"]) expect(parseRun(bad, T0)).toBeNull();
    const broken: Record<string, unknown>[] = [
      { phase: "nap" },
      { completed: -1 },
      { completed: "2" },
      { durationMs: 0 },
      { durationMs: 1e12 },
      { endsAt: T0 + 26 * MIN },
      { endsAt: null },
      { running: false, remainingMs: 0 },
      { running: false, remainingMs: 26 * MIN },
    ];
    for (const patch of broken)
      expect(parseRun(JSON.stringify({ ...run, ...patch }), T0), JSON.stringify(patch)).toBeNull();
  });
});

describe("links", () => {
  it("reads two to four numbers", () => {
    expect(parsePomodoroHash("#50-10")).toEqual({
      workMinutes: 50,
      shortBreakMinutes: 10,
      longBreakMinutes: 30,
      sessionsUntilLongBreak: 4,
    });
    expect(parsePomodoroHash("#25/5/20/3")).toEqual({
      workMinutes: 25,
      shortBreakMinutes: 5,
      longBreakMinutes: 20,
      sessionsUntilLongBreak: 3,
    });
    expect(parsePomodoroHash("#25-5")?.longBreakMinutes).toBe(15);
    expect(parsePomodoroHash("#90-40")?.longBreakMinutes).toBe(40);
  });

  it("leaves other anchors alone", () => {
    for (const h of ["", "#", "#rules", "#how-long", "#25", "#0-5", "#25-0", "#200-5", "#25-5-x"])
      expect(parsePomodoroHash(h), h).toBeNull();
  });

  it("round-trips", () => {
    expect(pomodoroHash(C)).toBe("#25-5-15-4");
    expect(parsePomodoroHash(pomodoroHash(C))).toEqual(C);
  });
});

describe("planSessions", () => {
  it("four classic sessions: 115 minutes, three short breaks, no trailing break", () => {
    const blocks = planSessions({ startMs: T0, config: C, sessions: 4 });
    expect(blocks.map((b) => b.phase)).toEqual([
      "work",
      "shortBreak",
      "work",
      "shortBreak",
      "work",
      "shortBreak",
      "work",
    ]);
    expect(planSummary(blocks)).toEqual({
      sessions: 4,
      focusMs: 100 * MIN,
      breakMs: 15 * MIN,
      endMs: T0 + 115 * MIN,
    });
    expect(blocks.filter((b) => b.session).map((b) => b.session)).toEqual([1, 2, 3, 4]);
  });

  it("the fifth session comes after the long break", () => {
    const blocks = planSessions({ startMs: T0, config: C, sessions: 5 });
    expect(blocks.at(-2)).toMatchObject({ phase: "longBreak", startMs: T0 + 115 * MIN });
    expect(planSummary(blocks).endMs).toBe(T0 + 155 * MIN);
  });

  it("up to a deadline: a session that would run over is not started", () => {
    const until = (m: number) =>
      planSummary(planSessions({ startMs: T0, config: C, untilMs: T0 + m * MIN }), T0);
    expect(until(24)).toEqual({ sessions: 0, focusMs: 0, breakMs: 0, endMs: T0 });
    expect(until(25).sessions).toBe(1);
    expect(until(54).sessions).toBe(1);
    expect(until(55).sessions).toBe(2);
    expect(until(480)).toMatchObject({ sessions: 15, focusMs: 375 * MIN });
  });

  it("goes on from where the timer stands", () => {
    const blocks = planSessions({
      startMs: T0,
      config: C,
      sessions: 2,
      from: { phase: "work", completed: 3, remainingMs: 7 * MIN },
    });
    expect(blocks.map((b) => [b.phase, (b.endMs - b.startMs) / MIN])).toEqual([
      ["work", 7],
      ["longBreak", 15],
      ["work", 25],
    ]);
    const inBreak = planSessions({
      startMs: T0,
      config: C,
      sessions: 1,
      from: { phase: "shortBreak", completed: 1, remainingMs: 2 * MIN },
    });
    expect(planSummary(inBreak).endMs).toBe(T0 + 27 * MIN);
  });

  it("is bounded and refuses nonsense", () => {
    expect(
      planSessions({ startMs: T0, config: C, sessions: 1e9 }).filter((b) => b.session),
    ).toHaveLength(60);
    expect(planSessions({ startMs: T0, config: C, sessions: 0 })).toEqual([]);
    expect(planSessions({ startMs: T0, config: C, sessions: Number.NaN })).toEqual([]);
    expect(planSessions({ startMs: T0, config: C, untilMs: Number.NaN })).toEqual([]);
  });

  it("set arithmetic", () => {
    expect(setMinutes(C)).toBe(130);
    expect(focusShare(C)).toBeCloseTo(100 / 130, 10);
  });
});

describe("nextClockTime", () => {
  it("is today when still ahead, tomorrow otherwise", () => {
    expect(nextClockTime("17:30", T0)).toBe(new Date(2026, 10, 24, 17, 30).getTime());
    expect(nextClockTime("08:59", T0)).toBe(new Date(2026, 10, 25, 8, 59).getTime());
    expect(nextClockTime("9:00", T0)).toBe(new Date(2026, 10, 25, 9, 0).getTime());
  });
  it("refuses what is not a time", () => {
    for (const t of ["", "noon", "24:00", "12:60", "12"])
      expect(nextClockTime(t, T0), t).toBeNull();
  });
});

describe("dayOffset", () => {
  const at = (...d: [number, number, number, number, number]) => new Date(...d).getTime();

  it("counts calendar days, not 24-hour stretches", () => {
    expect(dayOffset(at(2026, 10, 24, 23, 59), at(2026, 10, 24, 0, 0))).toBe(0);
    expect(dayOffset(at(2026, 10, 25, 0, 0), at(2026, 10, 24, 23, 59))).toBe(1);
    expect(dayOffset(at(2026, 10, 26, 6, 35), at(2026, 10, 24, 22, 20))).toBe(2);
    expect(dayOffset(at(2027, 0, 1, 0, 10), at(2026, 11, 31, 23, 50))).toBe(1);
  });

  it("is one day across every night of the year, 23 and 25 hours long included", () => {
    for (let d = 1; d <= 365; d++)
      expect(dayOffset(at(2026, 0, d + 1, 5, 20), at(2026, 0, d, 5, 20)), `day ${d}`).toBe(1);
  });
});

describe("isDoubtfulDeadline", () => {
  const now = new Date(2026, 10, 25, 6, 20).getTime();
  const doubtful = (text: string, from = now) =>
    isDoubtfulDeadline(nextClockTime(text, from) ?? Number.NaN, from);

  it("asks about a time that has passed today", () => {
    expect(doubtful("05:20")).toBe(true);
    expect(doubtful("06:20")).toBe(true);
  });

  it("does not ask about a time still ahead today, however late", () => {
    expect(doubtful("06:21")).toBe(false);
    expect(doubtful("23:59")).toBe(false);
  });

  it("does not ask about a night shift of up to 12 hours", () => {
    const evening = new Date(2026, 10, 25, 20, 0).getTime();
    expect(doubtful("02:00", evening)).toBe(false);
    expect(doubtful("08:00", evening)).toBe(false);
    expect(doubtful("08:01", evening)).toBe(true);
  });
});

describe("planToIcs", () => {
  const start = Date.UTC(2026, 10, 24, 8, 0, 0);
  const blocks = planSessions({ startMs: start, config: C, sessions: 2 });
  const ics = planToIcs(blocks, ["Report; part 1, draft\\v2"], start);

  it("has one UTC event per session and no breaks", () => {
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain("DTSTART:20261124T080000Z\r\nDTEND:20261124T082500Z");
    expect(ics).toContain("DTSTART:20261124T083000Z\r\nDTEND:20261124T085500Z");
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("escapes text and falls back to a name", () => {
    expect(ics).toContain("SUMMARY:Report\\; part 1\\, draft\\\\v2");
    expect(ics).toContain("SUMMARY:Pomodoro");
  });

  it("folds at 75 octets without splitting a character", () => {
    const title = "Дипломная работа ".repeat(12).trim();
    const long = planToIcs(blocks, [title], start);
    for (const line of long.split("\r\n"))
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(long.replace(/\r\n /g, "")).toContain(`SUMMARY:${title}`);
  });
});

describe("settings", () => {
  it("falls back field by field and clamps", () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings("not json")).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings("[]")).toEqual(DEFAULT_SETTINGS);
    const s = parseSettings(
      JSON.stringify({
        config: { workMinutes: 999, shortBreakMinutes: "7" },
        auto: { breaks: false, work: "no" },
        sound: "gong",
        volume: 250,
        ticking: true,
      }),
    );
    expect(s.config).toEqual({ ...C, workMinutes: 180 });
    expect(s.auto).toEqual({ breaks: false, work: true });
    expect(s).toMatchObject({ sound: "beep", volume: 100, ticking: true, notify: false });
  });
  it("round-trips", () => {
    const s = { ...DEFAULT_SETTINGS, sound: "ring" as const, volume: 0, notify: true };
    expect(parseSettings(JSON.stringify(s))).toEqual(s);
  });
});

describe("tasks", () => {
  const task = (id: string, estimate: number, done = 0, closed = false): PomodoroTask => ({
    id,
    title: `Task ${id}`,
    estimate,
    done,
    closed,
  });

  it("reads back only sound records, once per id", () => {
    const list = parseTasks(
      JSON.stringify([
        task("a", 2),
        { id: "a", title: "twin" },
        { id: "b", title: "  " },
        { title: "no id" },
        null,
        { id: "c", title: " x  y ", estimate: 99, done: -4 },
      ]),
    );
    expect(list).toEqual([
      task("a", 2),
      { id: "c", title: "x y", estimate: 12, done: 0, closed: false },
    ]);
    expect(parseTasks("{}")).toEqual([]);
    expect(parseTasks("oops")).toEqual([]);
  });

  it("cuts a title by characters, not by code units", () => {
    expect(cleanTaskTitle("🍅".repeat(200))).toBe("🍅".repeat(120));
  });

  it("the chosen open task is active, else the first open one", () => {
    const list = [task("a", 1, 0, true), task("b", 2), task("c", 1)];
    expect(activeTask(list, "c")?.id).toBe("c");
    expect(activeTask(list, "a")?.id).toBe("b");
    expect(activeTask([task("a", 1, 0, true)], null)).toBeNull();
  });

  it("labels the coming sessions, the active task first, what is done left out", () => {
    const list = [task("a", 2, 1), task("b", 2), task("c", 3, 0, true), task("d", 1, 5)];
    expect(sessionLabels(list, "b")).toEqual(["Task b", "Task b", "Task a"]);
    expect(list.map(taskSessionsLeft)).toEqual([1, 2, 0, 0]);
    expect(sessionLabels([], null)).toEqual([]);
  });
});

describe("daily log", () => {
  it("adds a session to the local day it ended on, once", () => {
    const end = new Date(2026, 10, 24, 23, 59).getTime();
    const log = recordSession({}, end, 25 * MIN);
    expect(log).toEqual({
      "2026-11-24": { sessions: 1, minutes: 25, interruptions: 0, last: end },
    });
    expect(recordSession(log, end, 25 * MIN)).toBe(log);
    const next = recordSession(log, end + 2 * MIN, 25 * MIN);
    expect(Object.keys(next)).toEqual(["2026-11-24", "2026-11-25"]);
  });

  it("counts interruptions and never goes below zero", () => {
    const log = recordInterruption(recordInterruption({}, T0), T0);
    expect(dayRecord(log, T0).interruptions).toBe(2);
    expect(dayRecord(recordInterruption({}, T0, -1), T0).interruptions).toBe(0);
  });

  it("lists the last days across a month border, oldest first", () => {
    const days = lastDays({}, new Date(2026, 2, 2, 0, 30).getTime(), 3).map((d) => d.day);
    expect(days).toEqual(["2026-02-28", "2026-03-01", "2026-03-02"]);
  });

  it("streak: today may still be empty, a gap ends it", () => {
    const at = (d: number) => new Date(2026, 10, d, 12).getTime();
    let log = {};
    for (const d of [20, 22, 23]) log = recordSession(log, at(d), 25 * MIN);
    expect(dayStreak(log, at(24))).toBe(2);
    expect(dayStreak(log, at(25))).toBe(0);
    expect(dayStreak(recordSession(log, at(24), MIN), at(24))).toBe(3);
    expect(dayStreak({}, at(24))).toBe(0);
  });

  it("keeps the newest 400 days and drops junk", () => {
    const raw: Record<string, unknown> = { junk: {}, "2026-13": 1, "2026-11-24": null };
    for (let i = 0; i < 450; i++)
      raw[dayKey(new Date(2025, 0, 1 + i, 12).getTime())] = { sessions: 1, minutes: 25 };
    const log = parseLog(JSON.stringify(raw));
    expect(Object.keys(log).length).toBeLessThanOrEqual(400);
    expect(log["2025-01-01"]).toBeUndefined();
    expect(log.junk).toBeUndefined();
    expect(parseLog("[1]")).toEqual({});
  });

  it("exports CSV in date order", () => {
    const log = recordSession(
      recordSession({}, new Date(2026, 10, 24, 12).getTime(), 50 * MIN),
      new Date(2026, 10, 2, 12).getTime(),
      25 * MIN,
    );
    expect(logToCsv(log, ["Date", "Sessions", "Minutes", "Interruptions"], ";")).toBe(
      "Date;Sessions;Minutes;Interruptions\r\n2026-11-02;1;25;0\r\n2026-11-24;1;50;0",
    );
  });
});
