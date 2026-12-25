import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { builderCustomLabel, builderOptions, describeCron } from "./cron-expression-generator.js";

// Next runs are computed and formatted in local time; "now" is built with the local
// Date constructor in winter months (no DST transitions) so the assertions hold in any TZ.
const NOW = new Date(2024, 0, 1, 10, 30, 15); // Monday 1 Jan 2024, 10:30:15 local
const XMAS = new Date(2026, 11, 24, 22, 30); // Thursday 24 Dec 2026, 22:30 local, as in the review

describe("describeCron — descriptions (EN)", () => {
  it.each([
    ["* * * * *", "Every minute."],
    ["*/15 * * * *", "Every 15 minutes."],
    ["0 9 * * 1-5", "At 09:00, on Monday through Friday."],
    ["30 8,17 * * *", "Every day at 08:30 and 17:30."],
    ["0 */2 * * *", "At minute 0 of every 2nd hour."],
    ["5 */3 * * *", "At minute 5 of every 3rd hour."],
    ["15 * * * *", "At minute 15 of every hour."],
    ["* 9 * * *", "Every minute from 09:00 to 09:59."],
    ["* 3 * * *", "Every minute from 03:00 to 03:59."],
    ["*/5 9-17 * * *", "Every 5 minutes from 09:00 to 17:59."],
    ["* */3 * * *", "Every minute of every 3rd hour."],
    ["0 0 1 * *", "At 00:00, on day 1 of the month."],
    ["0 0 1,15 * *", "At 00:00, on days 1 and 15 of the month."],
    ["0 0 */2 * *", "At 00:00, on days 1, 3, 5 … 31 of the month."],
    ["0 12 1 1 *", "At 12:00, on day 1 of the month, in January."],
    ["0 0 * 6-8 *", "At 00:00, in June through August."],
    ["0 0 * */3 *", "At 00:00, in January, April, July and October."],
    ["0 0 13 * 5", "At 00:00, on day 13 of the month or on Friday."],
    ["0 0 * * 0,6", "At 00:00, on Saturday and Sunday."],
    // 7 is an alias for Sunday
    ["0 0 * * 7", "At 00:00, on Sunday."],
    ["0 0 * JAN,MAR mon", "At 00:00, on Monday, in January and March."],
    ["0 0 * * */2", "At 00:00, on Sunday, Tuesday, Thursday and Saturday."],
    ["0-30 3 * * *", "Every minute from 03:00 to 03:30."],
  ])("%s -> %s", (expr, description) => {
    const r = describeCron(expr, "en", NOW);
    expect(r.valid).toBe(true);
    expect(r.error).toBe("");
    expect(r.description).toBe(description);
  });

  it("falls back to a per-hour phrase when there are more than 12 times", () => {
    expect(describeCron("0,30 0-6 * * *", "en", NOW).description).toBe(
      "At minutes 0 and 30 of every hour from 00:00 to 06:59.",
    );
  });

  it("expands macros and collapses whitespace", () => {
    expect(describeCron("@daily", "en", NOW).expression).toBe("0 0 * * *");
    expect(describeCron("@WEEKLY", "en", NOW).description).toBe("At 00:00, on Sunday.");
    expect(describeCron("@yearly", "en", NOW).expression).toBe("0 0 1 1 *");
    expect(describeCron("  0   9 *  * 1 ", "en", NOW).expression).toBe("0 9 * * 1");
    const reboot = describeCron("@reboot", "en", NOW);
    expect(reboot.valid).toBe(true);
    expect(reboot.nextRuns).toEqual([]);
  });

  it("exposes the five raw fields", () => {
    expect(describeCron("1 2 3 4 5", "en", NOW).fields).toEqual({
      minute: "1",
      hour: "2",
      dayOfMonth: "3",
      month: "4",
      dayOfWeek: "5",
    });
  });
});

describe("describeCron — steps that do not divide the field", () => {
  it("*/45 lists minutes 0 and 45 and warns about the 15-minute gap", () => {
    const r = describeCron("*/45 * * * *", "en", XMAS);
    expect(r.description).toBe("At minutes 0 and 45 of every hour.");
    expect(r.notes[0]).toBe(
      '"*/45" in the minute field means minutes 0 and 45: the count restarts every hour, so from 45 to 0 the gap is 15 minutes, not 45.',
    );
    expect(r.nextRuns.slice(0, 3)).toEqual([
      "Thu, 24 Dec 2026, 22:45",
      "Thu, 24 Dec 2026, 23:00",
      "Thu, 24 Dec 2026, 23:45",
    ]);
  });

  it("0 */5 lists the five hours and warns about the 4-hour gap", () => {
    const r = describeCron("0 */5 * * *", "en", XMAS);
    expect(r.description).toBe("Every day at 00:00, 05:00, 10:00, 15:00 and 20:00.");
    expect(r.notes[0]).toMatch(/hours 0, 5, 10, 15 and 20: .*the gap is 4 hours, not 5\.$/);
  });

  it("month and weekday steps name the real values", () => {
    expect(describeCron("0 0 * */5 *", "en", XMAS).notes[0]).toMatch(
      /January, June and November: .*from November to January the gap is 2 months, not 5\.$/,
    );
    expect(describeCron("0 0 * * */2", "en", XMAS).notes[0]).toMatch(
      /from Saturday to Sunday the gap is 1 day, not 2\.$/,
    );
  });

  it("steps that divide the field get no warning", () => {
    for (const e of ["*/15 * * * *", "0 */6 * * *", "0 0 * */3 *", "*/1 * * * *"]) {
      expect(describeCron(e, "en", XMAS).notes).toEqual([]);
    }
  });

  it("rejects a step larger than the field (*/61, */32)", () => {
    const m = describeCron("*/61 * * * *", "en", XMAS);
    expect(m.valid).toBe(false);
    expect(m.error).toBe(
      'The step /61 in "*/61" is larger than the minute range 0-59, so it would match only 0. Use a step from 1 to 59.',
    );
    expect(describeCron("0 0 */32 * *", "en", XMAS).valid).toBe(false);
    expect(describeCron("0 0 * * */7", "en", XMAS).valid).toBe(false);
    expect(describeCron("*/59 * * * *", "en", XMAS).valid).toBe(true);
  });

  it("rejects N/step, which cron implementations read three different ways", () => {
    // cronie refuses "5/15", Vixie/Debian cron runs it only at 5, FreeBSD cron reads 5-59/15.
    const r = describeCron("5/15 * * * *", "en", XMAS);
    expect(r.valid).toBe(false);
    expect(r.nextRuns).toEqual([]);
    expect(r.error).toBe(
      '"5/15" in the minute field is not standard crontab: cronie (Fedora, RHEL, Arch) refuses the line, Debian and Ubuntu cron run it only at 5, FreeBSD cron and many libraries read it as 5-59/15. Write 5-59/15 for the steps, or 5 for the single value.',
    );
    expect(describeCron("0/35 * * * *", "en", XMAS).valid).toBe(false);
    expect(describeCron("0 9/2 * * *", "en", XMAS).error).toMatch(/as 9-23\/2\. Write 9-23\/2 /);
    expect(describeCron("0 0 * * 1,mon/2", "en", XMAS).valid).toBe(false);
    expect(describeCron("5/15 * * * *", "ru", XMAS).error).toBe(
      "«5/15» в поле минут — не стандартный crontab: cronie (Fedora, RHEL, Arch) не примет строку, cron в Debian и Ubuntu запустит задачу только в 5, cron во FreeBSD и многие библиотеки прочитают это как 5-59/15. Напишите 5-59/15 для шага или 5 для одного значения.",
    );
    // The range forms stay valid.
    expect(describeCron("5-59/15 * * * *", "en", XMAS).description).toBe(
      "At minutes 5, 20, 35 and 50 of every hour.",
    );
    expect(describeCron("0-59/35 * * * *", "en", XMAS).description).toBe(
      "At minutes 0 and 35 of every hour.",
    );
  });
});

describe("describeCron — next runs", () => {
  it("lists the next five weekday 09:00 runs", () => {
    expect(describeCron("0 9 * * 1-5", "en", NOW).nextRuns).toEqual([
      "Tue, 2 Jan 2024, 09:00",
      "Wed, 3 Jan 2024, 09:00",
      "Thu, 4 Jan 2024, 09:00",
      "Fri, 5 Jan 2024, 09:00",
      "Mon, 8 Jan 2024, 09:00",
    ]);
  });

  it("starts from the next whole minute", () => {
    expect(describeCron("* * * * *", "en", NOW).nextRuns.slice(0, 2)).toEqual([
      "Mon, 1 Jan 2024, 10:31",
      "Mon, 1 Jan 2024, 10:32",
    ]);
  });

  it("uses OR semantics when both day fields are restricted and neither starts with *", () => {
    // day 13 OR Friday, starting Mon 1 Jan 2024: Fri 5, Fri 12, Sat 13, Fri 19, Fri 26
    expect(describeCron("0 0 13 * 5", "en", NOW).nextRuns).toEqual([
      "Fri, 5 Jan 2024, 00:00",
      "Fri, 12 Jan 2024, 00:00",
      "Sat, 13 Jan 2024, 00:00",
      "Fri, 19 Jan 2024, 00:00",
      "Fri, 26 Jan 2024, 00:00",
    ]);
    expect(describeCron("0 0 13 * 5", "en", NOW).notes).toEqual([]);
  });

  it("finds 29 February in a leap year", () => {
    expect(describeCron("0 0 29 2 *", "en", NOW).nextRuns[0]).toBe("Thu, 29 Feb 2024, 00:00");
  });
});

describe("describeCron — the day fields when one starts with *", () => {
  it("0 0 */2 * 1 runs only on odd days that are Mondays", () => {
    const r = describeCron("0 0 */2 * 1", "en", XMAS);
    expect(r.nextRuns).toEqual([
      "Mon, 11 Jan 2027, 00:00",
      "Mon, 25 Jan 2027, 00:00",
      "Mon, 1 Feb 2027, 00:00",
      "Mon, 15 Feb 2027, 00:00",
      "Mon, 1 Mar 2027, 00:00",
    ]);
    expect(r.description).toBe(
      "At 00:00, on days 1, 3, 5 … 31 of the month, if that day is a Monday.",
    );
    expect(r.notes).toContain(
      "The day-of-month field starts with *, so cron runs only on days that match both fields. Cron reads the two day fields with OR only when neither starts with *.",
    );
  });

  it("the dropdown combination Every 2 days + Weekends gives AND too", () => {
    const r = describeCron("0 9 */2 * 0,6", "en", XMAS);
    expect(r.nextRuns.slice(0, 3)).toEqual([
      "Sun, 27 Dec 2026, 09:00",
      "Sun, 3 Jan 2027, 09:00",
      "Sat, 9 Jan 2027, 09:00",
    ]);
    expect(r.description).toMatch(/if that day is Saturday or Sunday\.$/);
  });

  it("a weekday field that starts with * also switches to AND", () => {
    // days 1-7 that are Sun/Tue/Thu/Sat; from Thu 24 Dec 2026: Sat 2, Sun 3, Tue 5, Thu 7 Jan
    const r = describeCron("0 0 1-7 * */2", "en", XMAS);
    expect(r.nextRuns.slice(0, 4)).toEqual([
      "Sat, 2 Jan 2027, 00:00",
      "Sun, 3 Jan 2027, 00:00",
      "Tue, 5 Jan 2027, 00:00",
      "Thu, 7 Jan 2027, 00:00",
    ]);
    expect(r.notes.at(-1)).toMatch(/^The weekday field starts with \*/);
  });

  it("OR with a field that covers every day matches every day", () => {
    const r = describeCron("0 0 1-31 * 1", "en", XMAS);
    expect(r.description).toBe("Every day at 00:00.");
    expect(r.nextRuns[0]).toBe("Fri, 25 Dec 2026, 00:00");
  });

  it("Russian: the same rule and sentence", () => {
    const r = describeCron("0 0 */2 * 1", "ru", XMAS);
    expect(r.nextRuns[0]).toBe("пн, 11 янв 2027, 00:00");
    expect(r.description).toBe(
      "В 00:00, 1-го, 3-го, 5-го … 31-го числа месяца, если это понедельник.",
    );
  });
});

describe("describeCron — errors", () => {
  it("returns an invalid result without error for blank input", () => {
    expect(describeCron("   ", "en", NOW)).toMatchObject({ valid: false, error: "" });
  });

  it("requires exactly five fields", () => {
    expect(describeCron("* * * *", "en", NOW).error).toBe(
      "A cron expression needs exactly 5 fields: minute hour day month weekday.",
    );
    expect(describeCron("0 0 * * * * * *", "en", NOW).valid).toBe(false);
  });

  it.each([
    ["60 * * * *", "60", "minute"],
    ["* 24 * * *", "24", "hour"],
    ["* * 0 * *", "0", "day-of-month"],
    ["* * * 13 *", "13", "month"],
    ["* * * * 8", "8", "weekday"],
    ["*/0 * * * *", "*/0", "minute"],
    ["5-1 * * * *", "5-1", "minute"],
    ["a * * * *", "a", "minute"],
  ])("rejects %s", (expr, token, field) => {
    const r = describeCron(expr, "en", NOW);
    expect(r.valid).toBe(false);
    expect(r.error).toContain(`Invalid value "${token}" in the ${field} field.`);
  });

  // Regression: these used to be accepted and described.
  it.each([
    ["*/5abc * * * *", "*/5abc"],
    ["*/5.5 * * * *", "*/5.5"],
    ["1/2/3 * * * *", "1/2/3"],
    ["1-2-3 * * * *", "1-2-3"],
    ["0 0 * * mondayxyz", "mondayxyz"],
    ["0 0 * * monday", "monday"],
    ["0 0 * january *", "january"],
    ["*-5 * * * *", "*-5"],
    ["abc * * * *", "abc"],
    ["0 0 * * 1,,2", ""],
  ])("rejects the malformed field in %s", (expr, token) => {
    const r = describeCron(expr, "en", NOW);
    expect(r.valid).toBe(false);
    expect(r.error).toContain(`Invalid value "${token}"`);
  });

  it("rejects empty items in a comma list", () => {
    expect(describeCron("1,,2 * * * *", "en", NOW).valid).toBe(false);
  });
});

describe("describeCron — other dialects and dates that never occur", () => {
  it.each([
    "0 0 ? * MON",
    "0 0 12 * * ?",
    "0 15 10 ? * 6L 2027",
    "0 0 L * *",
    "0 0 15W * *",
    "0 0 * * MON#2",
    "0 0 * * 5L",
    "0 0 LW * *",
  ])("names the Quartz / Spring / AWS dialect for %s", (expr) => {
    const r = describeCron(expr, "en", NOW);
    expect(r.valid).toBe(false);
    expect(r.error).toMatch(/^This looks like a Quartz, Spring or AWS EventBridge expression/);
    expect(describeCron(expr, "ru", NOW).error).toMatch(/^Похоже на выражение Quartz/);
  });

  it("month and weekday names with L or W are still names", () => {
    expect(describeCron("0 0 * jul wed", "en", NOW).valid).toBe(true);
  });

  it("says when a date never occurs, and does not hang", () => {
    const r = describeCron("0 0 30 2 *", "en", NOW);
    expect(r.valid).toBe(true);
    expect(r.nextRuns).toEqual([]);
    expect(r.notes).toEqual([
      "This schedule never runs: none of the chosen days of the month exists in the chosen months.",
    ]);
    expect(describeCron("0 0 31 4,6,9,11 *", "ru", NOW).notes).toEqual([
      "Это расписание никогда не сработает: выбранных чисел нет в выбранных месяцах.",
    ]);
  });
});

// Node strips TypeScript types from 22.6 on; on older runtimes the child cannot load the engine.
const [major, minor] = process.versions.node.split(".").map(Number);
const stripsTypes = major > 22 || (major === 22 && minor >= 6);

describe.runIf(stripsTypes)("describeCron — daylight saving time", () => {
  // Node reads TZ only at start-up, so the engine runs in a child process in New York time.
  const engineUrl = pathToFileURL(
    fileURLToPath(new URL("./cron-expression-generator.ts", import.meta.url)),
  ).href;
  function inNewYork(expr: string, lang: string, now: [number, number, number, number]) {
    const script = `import(${JSON.stringify(engineUrl)}).then((m) => {
      const r = m.describeCron(${JSON.stringify(expr)}, ${JSON.stringify(lang)}, new Date(${now.join(",")}));
      process.stdout.write(JSON.stringify({ off: new Date(2027, 0, 1).getTimezoneOffset(), r }));
    });`;
    const out = execFileSync(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
      { env: { ...process.env, TZ: "America/New_York" }, encoding: "utf8" },
    );
    return JSON.parse(out) as { off: number; r: ReturnType<typeof describeCron> };
  }

  it("lists a fixed time skipped by the clock change and explains it", () => {
    const { off, r } = inNewYork("30 2 14 3 *", "en", [2026, 11, 24, 12]);
    expect(off).toBe(300); // the child really runs in New York time
    expect(r.nextRuns.slice(0, 2)).toEqual([
      "Sun, 14 Mar 2027, 02:30 — skipped by the clock change",
      "Tue, 14 Mar 2028, 02:30",
    ]);
    expect(r.runs[0].skipped).toBe(true);
    expect(r.runs[1].skipped).toBe(false);
    expect(r.notes).toEqual([
      "02:30 does not exist on 14 March 2027 in your time zone: the clocks go forward. cronie runs a job set for the skipped time right after the change; other cron versions and schedulers may skip it.",
    ]);
  });

  it("drops wildcard runs inside the skipped hour, as cron does", () => {
    const { r } = inNewYork("*/30 * * * *", "ru", [2027, 2, 14, 1]);
    expect(r.nextRuns).toEqual([
      "вс, 14 мар 2027, 01:30",
      "вс, 14 мар 2027, 03:00",
      "вс, 14 мар 2027, 03:30",
      "вс, 14 мар 2027, 04:00",
      "вс, 14 мар 2027, 04:30",
    ]);
    expect(r.notes).toEqual([]);
  });

  it("lists a wildcard job twice in the hour repeated when the clocks go back", () => {
    // 7 Nov 2027, New York: 01:00-01:59 EDT, then 01:00-01:59 EST again. Vixie cron and cronie
    // run jobs whose minute or hour field starts with * in both; fixed-time jobs once.
    const { r } = inNewYork("*/30 1 * 11 0", "en", [2027, 10, 1, 12]);
    expect(r.nextRuns.slice(0, 5)).toEqual([
      "Sun, 7 Nov 2027, 01:00",
      "Sun, 7 Nov 2027, 01:30",
      "Sun, 7 Nov 2027, 01:00 — again, after the clocks go back",
      "Sun, 7 Nov 2027, 01:30 — again, after the clocks go back",
      "Sun, 14 Nov 2027, 01:00",
    ]);
    expect(r.runs.map((x) => x.repeated)).toEqual([false, false, true, true, false]);
    expect(r.notes).toEqual([
      "On 7 November 2027 the clocks go back and the hour from 01:00 happens twice: cron runs this job in both, because its minute or hour field starts with *.",
    ]);
    const fixed = inNewYork("30 1 * 11 0", "en", [2027, 10, 1, 12]).r;
    expect(fixed.nextRuns.slice(0, 2)).toEqual([
      "Sun, 7 Nov 2027, 01:30",
      "Sun, 14 Nov 2027, 01:30",
    ]);
    expect(fixed.notes).toEqual([]);
  });
});

describe("describeCron — wording of rarer schedules", () => {
  it.each([
    ["0 */12 * * *", "en", "Every day at 00:00 and 12:00."],
    ["0 */8 * * *", "en", "Every day at 00:00, 08:00 and 16:00."],
    ["0 */6 * * *", "ru", "Каждый день в 00:00, 06:00, 12:00 и 18:00."],
    ["0 3 * * *", "en", "Every day at 03:00."],
    ["0 3 * * *", "ru", "Каждый день в 03:00."],
    ["0 3 * * 1", "en", "At 03:00, on Monday."],
    ["*/10 0,12 * * *", "en", "Every 10 minutes from 00:00 to 00:59 and from 12:00 to 12:59."],
    ["*/10 0,12 * * *", "ru", "Каждые 10 минут с 00:00 до 00:59 и с 12:00 до 12:59."],
    ["0-30 1,3 * * *", "en", "Every minute from 01:00 to 01:30 and from 03:00 to 03:30."],
    ["0-30 1,3 * * *", "ru", "Каждую минуту с 01:00 до 01:30 и с 03:00 до 03:30."],
    ["0 0 * * 5-7", "en", "At 00:00, on Friday through Sunday."],
    ["0 0 * * 5-7", "ru", "В 00:00, с пятницы по воскресенье."],
    [
      "0 0 */2 * 1-5",
      "ru",
      "В 00:00, 1-го, 3-го, 5-го … 31-го числа месяца, если это день с понедельника по пятницу.",
    ],
  ])("%s (%s) -> %s", (expr, lang, description) => {
    expect(describeCron(expr, lang as "en" | "ru", XMAS).description).toBe(description);
  });
});

describe("describeCron — Russian", () => {
  it("describes schedules with correct plural forms", () => {
    expect(describeCron("*/5 * * * *", "ru", NOW).description).toBe("Каждые 5 минут.");
    expect(describeCron("*/2 * * * *", "ru", NOW).description).toBe("Каждые 2 минуты.");
    expect(describeCron("*/20 * * * *", "ru", NOW).description).toBe("Каждые 20 минут.");
    expect(describeCron("0 9 * * 1-5", "ru", NOW).description).toBe(
      "В 09:00, с понедельника по пятницу.",
    );
    expect(describeCron("0 0 1 * *", "ru", NOW).description).toBe("В 00:00, 1-го числа месяца.");
    expect(describeCron("0 0 * 6-8 *", "ru", NOW).description).toBe("В 00:00, с июня по август.");
    expect(describeCron("0 0 * * 6", "ru", NOW).description).toBe("В 00:00, по субботам.");
  });

  // Regression: these sentences were ungrammatical.
  it.each([
    ["0 */5 * * *", "Каждый день в 00:00, 05:00, 10:00, 15:00 и 20:00."],
    ["5 */2 * * *", "В 05 минут каждого 2-го часа."],
    ["* 3 * * *", "Каждую минуту с 03:00 до 03:59."],
    ["0 0 * * */2", "В 00:00, по воскресеньям, вторникам, четвергам и субботам."],
    ["*/45 * * * *", "В 00 и 45 минут каждого часа."],
    ["15 * * * *", "В 15 минут каждого часа."],
    ["*/15 9-17 * * *", "Каждые 15 минут с 09:00 до 17:59."],
    ["*/10 */2 * * *", "Каждые 10 минут каждого 2-го часа."],
    ["0,30 0-6 * * *", "В 00 и 30 минут каждого часа с 00:00 до 06:59."],
  ])("%s -> %s", (expr, description) => {
    expect(describeCron(expr, "ru", NOW).description).toBe(description);
  });

  it("explains uneven steps in Russian", () => {
    expect(describeCron("*/45 * * * *", "ru", NOW).notes).toEqual([
      "«*/45» в поле минут — это минуты 00 и 45: счёт начинается заново каждый час, поэтому от 45 до 00 проходит 15 минут, а не 45.",
    ]);
    expect(describeCron("0 0 * */5 *", "ru", NOW).notes[0]).toMatch(
      /от ноября до января проходит 2 месяца, а не 5\.$/,
    );
  });

  it("formats next runs and errors in Russian", () => {
    const r = describeCron("0 9 * * 1-5", "ru", NOW);
    expect(r.nextRuns[0]).toBe("вт, 2 янв 2024, 09:00");
    expect(describeCron("* *", "ru", NOW).error).toMatch(/ровно 5 полей/);
    expect(describeCron("99 * * * *", "ru", NOW).error).toBe(
      "Недопустимое значение «99» в поле минут. Допустимо: 0–59, *, списки (1,5), диапазоны (1-5) и шаги (*/5).",
    );
  });
});

describe("builderOptions", () => {
  it("offers every single value of every field, valid in cron", () => {
    for (const lang of ["en", "ru"] as const) {
      const [minutes, hours, days, months, weekdays] = builderOptions(lang).map((f) =>
        f.map((o) => o.value),
      );
      for (let m = 0; m < 60; m++) expect(minutes).toContain(String(m));
      for (let h = 0; h < 24; h++) expect(hours).toContain(String(h));
      for (let d = 1; d <= 31; d++) expect(days).toContain(String(d));
      for (let m = 1; m <= 12; m++) expect(months).toContain(String(m));
      for (let d = 0; d <= 6; d++) expect(weekdays).toContain(String(d));
      for (const field of builderOptions(lang)) {
        const values = field.map((o) => o.value);
        expect(new Set(values).size).toBe(values.length);
      }
    }
  });

  it("every option builds a valid expression in its field", () => {
    builderOptions("en").forEach((field, i) => {
      for (const o of field) {
        const tokens = ["0", "0", "*", "*", "*"];
        tokens[i] = o.value;
        expect(describeCron(tokens.join(" "), "en", NOW).valid, o.value).toBe(true);
      }
    });
  });

  it("the page's own table entry 0 3 * * * can be built", () => {
    const [minutes, hours] = builderOptions("en");
    expect(minutes.some((o) => o.value === "0")).toBe(true);
    expect(hours.some((o) => o.value === "3")).toBe(true);
  });

  it("labels a typed value", () => {
    expect(builderCustomLabel("en", "1,15")).toBe("1,15 (typed)");
    expect(builderCustomLabel("ru", "1,15")).toBe("1,15 (введено)");
  });
});
