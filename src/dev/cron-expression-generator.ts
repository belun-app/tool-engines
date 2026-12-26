export type CronLang = "en" | "ru";

export interface CronRun {
  /** The run time in local time, as text. */
  text: string;
  /**
   * True when this wall-clock time does not exist on that day because the clocks go forward
   * (daylight saving time). Only fixed-time jobs are listed this way: cronie runs them right
   * after the change; runs of minute or hour wildcards inside the gap do not happen at all.
   */
  skipped: boolean;
  /**
   * True for the second run in the hour that repeats when the clocks go back. Vixie cron and
   * cronie run only jobs whose minute or hour field starts with * in the repeated hour.
   */
  repeated: boolean;
}

export interface CronResult {
  /** True when the expression parsed without errors. */
  valid: boolean;
  /** Localized error message, empty when valid. */
  error: string;
  /** Normalized expression (whitespace collapsed, macros expanded to 5 fields). */
  expression: string;
  /** Plain-language description of the schedule, in the requested language. */
  description: string;
  /** The upcoming run times (five unless `count` asks otherwise). Empty for @reboot. */
  nextRuns: string[];
  /** The same runs with the daylight-saving flag. */
  runs: CronRun[];
  /**
   * Warnings about the schedule: steps that do not divide the field, the AND rule of the day
   * fields, a date that never occurs, a run time skipped by the clock change.
   */
  notes: string[];
  /**
   * For a Quartz, Spring or AWS EventBridge expression: the crontab lines that run at the same
   * times (two when the weekday numbers read differently in Quartz and Spring). Empty otherwise.
   */
  conversions: CronConversion[];
  /** The IANA time zone the runs are computed in, empty for the browser's own zone. */
  timeZone: string;
  /** The five raw fields, useful for a breakdown view. */
  fields: {
    minute: string;
    hour: string;
    dayOfMonth: string;
    month: string;
    dayOfWeek: string;
  };
}

type Kind = "minute" | "hour" | "dom" | "month" | "dow";

interface FieldSpec {
  kind: Kind;
  min: number;
  max: number;
  /** The largest value a user means (Sunday may be written 7, but the week is 0-6). */
  top: number;
}

const SPECS: FieldSpec[] = [
  { kind: "minute", min: 0, max: 59, top: 59 },
  { kind: "hour", min: 0, max: 23, top: 23 },
  { kind: "dom", min: 1, max: 31, top: 31 },
  { kind: "month", min: 1, max: 12, top: 12 },
  { kind: "dow", min: 0, max: 7, top: 6 },
];

interface FieldParse {
  raw: string;
  /** Matching values, sorted; Sunday is always 0. */
  values: number[];
  /** The field starts with "*": Vixie cron's DOM_STAR / DOW_STAR (and MIN_STAR / HR_STAR). */
  star: boolean;
  /** The values cover the whole field. */
  full: boolean;
  /** The field is exactly "*\/N". */
  starStep: number | null;
}

type FieldError =
  | { type: "token"; part: string; spec: FieldSpec }
  | { type: "step"; part: string; step: number; first: number; spec: FieldSpec }
  | { type: "valueStep"; part: string; value: string; step: string; spec: FieldSpec }
  | { type: "dialect" };

const MONTH_ABBR = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
const DOW_ABBR = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

const MACROS: Record<string, string> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
};

/** How far ahead runs are searched: 29 years covers every weekday / leap-year combination. */
const SEARCH_DAYS = 29 * 366;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/**
 * One list item: "*", a value, or a range, each with an optional "/step". A value is digits or,
 * in the month and weekday fields, a three-letter English name. Anything else ("5abc", "5.5",
 * "1/2/3", "1-2-3", "monday") is rejected, as crontab rejects it.
 */
const ITEM = /^(?:(\*)|([0-9]+|[a-z]{3})(?:-([0-9]+|[a-z]{3}))?)(?:\/([0-9]+))?$/i;

/** Symbols of the Quartz / Spring / AWS EventBridge dialects, which classic cron lacks. */
const DIALECT = /[?#]|^L|[0-9]L|[0-9]W|^LW$/i;

function parseValue(token: string, kind: Kind): number | null {
  if (/^[0-9]+$/.test(token)) return Number.parseInt(token, 10);
  const lower = token.toLowerCase();
  if (kind === "month") {
    const i = MONTH_ABBR.indexOf(lower);
    if (i >= 0) return i + 1;
  }
  if (kind === "dow") {
    const i = DOW_ABBR.indexOf(lower);
    if (i >= 0) return i;
  }
  return null;
}

function parseField(token: string, spec: FieldSpec): FieldParse | FieldError {
  const set = new Set<number>();
  for (const part of token.split(",")) {
    const m = part.match(ITEM);
    if (!m) {
      return DIALECT.test(part) ? { type: "dialect" } : { type: "token", part, spec };
    }
    let from: number;
    let to: number;
    if (m[1]) {
      from = spec.min;
      to = spec.max;
    } else {
      const a = parseValue(m[2], spec.kind);
      const b = m[3] === undefined ? a : parseValue(m[3], spec.kind);
      if (a === null || b === null) return { type: "token", part, spec };
      // A single value with a step ("5/15") is not portable: cronie's get_range refuses it (the
      // line is a syntax error), Vixie and Debian cron set only the value and skip the rest of
      // the field, FreeBSD cron and many libraries read it as "5-59/15". Ask for the range form.
      if (m[3] === undefined && m[4] !== undefined) {
        return { type: "valueStep", part, value: m[2], step: m[4], spec };
      }
      from = a;
      to = b;
    }
    if (from < spec.min || to > spec.max || from > to) return { type: "token", part, spec };

    const step = m[4] === undefined ? 1 : Number.parseInt(m[4], 10);
    if (!(step >= 1)) return { type: "token", part, spec };
    // A step wider than the field matches only its first value: almost always a typo for a
    // longer period ("*/61" does not mean "every 61 minutes").
    if (step > spec.top - spec.min) return { type: "step", part, step, first: from, spec };

    for (let v = from; v <= to; v += step) set.add(spec.kind === "dow" && v === 7 ? 0 : v);
  }
  const values = [...set].sort((a, b) => a - b);
  const starMatch = token.match(/^\*\/([0-9]+)$/);
  return {
    raw: token,
    values,
    star: token.startsWith("*"),
    full: values.length === spec.top - spec.min + 1,
    starStep: starMatch ? Number.parseInt(starMatch[1], 10) : null,
  };
}

function isError(f: FieldParse | FieldError): f is FieldError {
  return "type" in f;
}

// ---------------------------------------------------------------------------
// Helpers shared by the locales
// ---------------------------------------------------------------------------

function isContiguous(values: number[]): boolean {
  if (values.length < 3) return false;
  for (let i = 1; i < values.length; i++) {
    if (values[i] - values[i - 1] !== 1) return false;
  }
  return true;
}

/** Evenly spaced with a gap above 1 and long enough to shorten to "a, b, c … z". */
function isLongProgression(values: number[]): boolean {
  if (values.length < 7) return false;
  const d = values[1] - values[0];
  if (d < 2) return false;
  for (let i = 2; i < values.length; i++) {
    if (values[i] - values[i - 1] !== d) return false;
  }
  return true;
}

/** Consecutive runs of sorted values: [0, 1, 2, 12] -> [[0, 2], [12, 12]]. */
function groups(values: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const v of values) {
    const g = out[out.length - 1];
    if (g && v === g[1] + 1) g[1] = v;
    else out.push([v, v]);
  }
  return out;
}

/**
 * Weekdays in the order a sentence should name them: cron order (Sunday first) unless the set
 * only becomes a run when the week starts on Monday ("5-7" is Friday through Sunday, "0,6" is
 * Saturday and Sunday).
 */
function weekOrder(v: number[]): number[] {
  const mondayFirst = v.map((d) => (d + 6) % 7).sort((a, b) => a - b);
  if (groups(v).length > 1 && groups(mondayFirst).length === 1) {
    return mondayFirst.map((d) => (d + 1) % 7);
  }
  return v;
}

/** A weekday list in weekOrder() that forms one run of three or more days. */
function isWeekRun(v: number[]): boolean {
  return v.length >= 3 && groups(v.map((d) => (v[0] === 0 ? d : (d + 6) % 7))).length === 1;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function timeOfDay(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`;
}

function pluralRu(n: number, forms: [string, string, string]): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return forms[1];
  return forms[2];
}

function enOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const suffix = ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${n % 10 > 3 ? "th" : suffix}`;
}

/** A step of the star form that divides its field evenly ("*\/15" minutes, "*\/6" hours). */
function evenStep(f: FieldParse, size: number): number | null {
  return f.starStep && size % f.starStep === 0 ? f.starStep : null;
}

interface WallTime {
  year: number;
  month: number; // 0-11
  day: number;
  weekday: number; // 0 = Sunday
  hour: number;
  minute: number;
}

// ---------------------------------------------------------------------------
// Locale definitions
// ---------------------------------------------------------------------------

interface Locale {
  joinList(items: string[], last?: string): string;
  /** "a, b, c … z" for a long even progression, the whole list otherwise. */
  list(values: number[], fmt: (v: number) => string, last?: string): string;
  timeClause(m: FieldParse, h: FieldParse): string;
  domPhrase(values: number[]): string;
  dowPhrase(values: number[]): string;
  domOrDow(dom: string, dow: string): string;
  domAndDow(dom: string, dowValues: number[]): string;
  monthClause(values: number[]): string;
  assemble(clauses: string[]): string;
  formatRun(t: WallTime): string;
  skippedSuffix: string;
  repeatedSuffix: string;
  /** "Every day at 03:00" for a time list with no day or month restriction. */
  daily(time: string): string;
  reboot: string;
  errFieldCount: string;
  errDialect: string;
  dialectHead(dialect: CronDialect): string;
  dialectSeconds(second: string): string;
  dialectConvert(two: boolean): string;
  dialectBlock(block: DialectBlock): string;
  errToken(part: string, spec: FieldSpec): string;
  errStep(part: string, step: number, first: number, spec: FieldSpec): string;
  errValueStep(part: string, value: string, step: string, spec: FieldSpec): string;
  noteUneven(raw: string, kind: Kind, values: number[], gap: number, step: number): string;
  noteDomStep(raw: string, values: number[], step: number): string;
  noteAnd(starField: "dom" | "dow"): string;
  noteNever: string;
  /** zone: the IANA name the runs are computed in, null for the browser's own zone. */
  noteSkipped(t: WallTime, zone: string | null): string;
  noteRepeated(t: WallTime): string;
}

const EN_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const EN_DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EN_DOW_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const EN_MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const EN_FIELD = {
  minute: "minute",
  hour: "hour",
  dom: "day-of-month",
  month: "month",
  dow: "weekday",
};
const EN_ALLOWED = {
  minute: "0-59",
  hour: "0-23",
  dom: "1-31",
  month: "1-12 or JAN-DEC",
  dow: "0-7 or SUN-SAT (0 and 7 are Sunday)",
};

/** "from 09:00 to 17:59" / "during hours 0, 5 and 20" for the hours a phrase covers. */
function enHourSpan(h: FieldParse): string {
  const g = groups(h.values);
  if (g.length <= 3) {
    return EN.joinList(g.map(([a, b]) => `from ${timeOfDay(a, 0)} to ${timeOfDay(b, 59)}`));
  }
  return `during hours ${EN.list(h.values, String)}`;
}

function enMinutes(values: number[]): string {
  if (values.length === 1) return `minute ${values[0]}`;
  if (isContiguous(values)) return `minutes ${values[0]} through ${values[values.length - 1]}`;
  return `minutes ${EN.list(values, String)}`;
}

const EN: Locale = {
  joinList(items, last = "and") {
    if (items.length === 0) return "";
    if (items.length === 1) return items[0];
    if (items.length === 2) return `${items[0]} ${last} ${items[1]}`;
    return `${items.slice(0, -1).join(", ")} ${last} ${items[items.length - 1]}`;
  },
  list(values, fmt, last) {
    if (isLongProgression(values)) {
      return `${values.slice(0, 3).map(fmt).join(", ")} … ${fmt(values[values.length - 1])}`;
    }
    return EN.joinList(values.map(fmt), last);
  },
  timeClause(m, h) {
    const mEven = evenStep(m, 60);
    const hEven = evenStep(h, 24);
    if (m.full && h.full) return "every minute";
    if (m.full) {
      if (hEven) return `every minute of every ${enOrdinal(hEven)} hour`;
      return `every minute ${enHourSpan(h)}`;
    }
    if (mEven) {
      if (h.full) return `every ${mEven} minutes`;
      if (hEven) return `every ${mEven} minutes of every ${enOrdinal(hEven)} hour`;
      return `every ${mEven} minutes ${enHourSpan(h)}`;
    }
    if (h.full) return `at ${enMinutes(m.values)} of every hour`;
    const times: string[] = [];
    for (const hh of h.values) for (const mm of m.values) times.push(timeOfDay(hh, mm));
    if (times.length <= (hEven ? 6 : 12)) return `at ${EN.joinList(times)}`;
    if (hEven) return `at ${enMinutes(m.values)} of every ${enOrdinal(hEven)} hour`;
    const v = m.values;
    if (isContiguous(v) && h.values.length <= 3) {
      const spans = h.values.map(
        (hh) => `from ${timeOfDay(hh, v[0])} to ${timeOfDay(hh, v[v.length - 1])}`,
      );
      return `every minute ${EN.joinList(spans)}`;
    }
    if (h.values.length === 1) return `at ${enMinutes(v)} of the ${timeOfDay(h.values[0], 0)} hour`;
    return `at ${enMinutes(v)} of every hour ${enHourSpan(h).replace(/^during /, "in ")}`;
  },
  domPhrase(v) {
    if (v.length === 1) return `on day ${v[0]} of the month`;
    if (isContiguous(v)) return `on days ${v[0]} through ${v[v.length - 1]} of the month`;
    return `on days ${EN.list(v, String)} of the month`;
  },
  dowPhrase(days) {
    const v = weekOrder(days);
    if (v.length === 1) return `on ${EN_DOW[v[0]]}`;
    if (isWeekRun(v)) return `on ${EN_DOW[v[0]]} through ${EN_DOW[v[v.length - 1]]}`;
    return `on ${EN.joinList(v.map((d) => EN_DOW[d]))}`;
  },
  domOrDow: (dom, dow) => `${dom} or ${dow}`,
  domAndDow(dom, dowValues) {
    const v = weekOrder(dowValues);
    let days: string;
    if (v.length === 1) days = `a ${EN_DOW[v[0]]}`;
    else if (isWeekRun(v)) days = `${EN_DOW[v[0]]} through ${EN_DOW[v[v.length - 1]]}`;
    else
      days = EN.joinList(
        v.map((d) => EN_DOW[d]),
        "or",
      );
    return `${dom}, if that day is ${days}`;
  },
  monthClause(v) {
    if (v.length === 1) return `in ${EN_MONTHS[v[0] - 1]}`;
    if (isContiguous(v))
      return `in ${EN_MONTHS[v[0] - 1]} through ${EN_MONTHS[v[v.length - 1] - 1]}`;
    return `in ${EN.joinList(v.map((m) => EN_MONTHS[m - 1]))}`;
  },
  assemble(clauses) {
    const text = clauses.filter(Boolean).join(", ");
    if (!text) return "";
    return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
  },
  formatRun(t) {
    return `${EN_DOW_SHORT[t.weekday]}, ${t.day} ${EN_MONTH_SHORT[t.month]} ${t.year}, ${timeOfDay(t.hour, t.minute)}`;
  },
  skippedSuffix: " — skipped by the clock change",
  repeatedSuffix: " — again, after the clocks go back",
  daily: (time) => `every day ${time}`,
  reboot: "Runs once at system startup (reboot).",
  errFieldCount: "A cron expression needs exactly 5 fields: minute hour day month weekday.",
  errDialect:
    "This looks like a Quartz, Spring or AWS EventBridge expression: they have 6 or 7 fields (seconds, a year) and use ? L W #. Classic crontab has 5 fields (minute hour day month weekday) and writes * where those write ?.",
  dialectHead: (dialect) =>
    ({
      aws: "This is an AWS EventBridge expression: minute hour day month weekday year, with ? in one of the day fields and Sunday counted as 1.",
      quartz:
        "This is a Quartz expression: seconds first, a year last, ? where crontab writes *, and Sunday counted as 1.",
      "quartz-spring":
        "This is a Quartz or Spring expression: a seconds field first, and ? where crontab writes *.",
      spring:
        "This is a Spring expression: a seconds field first, and weekdays counted from Sunday as 0, as in crontab.",
      unknown: EN.errDialect,
    })[dialect],
  dialectSeconds: (second) => `Crontab starts jobs at second 0, not ${second}.`,
  dialectConvert: (two) =>
    two
      ? "Quartz counts Sunday as 1 and Spring as 0, so the weekday numbers give two crontab lines:"
      : "The same schedule in crontab:",
  dialectBlock: (block) =>
    block.type === "seconds"
      ? `Crontab starts a job at most once a minute, so the seconds field "${block.value}" has no crontab line.`
      : block.type === "year"
        ? `Crontab has no year field, so a schedule limited to "${block.value}" has no crontab line.`
        : block.type === "special"
          ? "Crontab has no L, W or # (last day, nearest weekday, nth weekday of the month), so this schedule has no 5-field line."
          : block.type === "weekday"
            ? "Write * for ?, and check the weekday numbers: Quartz and AWS count Sunday as 1, crontab counts it as 0."
            : block.type === "question"
              ? `${block.scheduler} needs ? in exactly one of the two day fields (day of month, weekday), so it refuses this expression.`
              : block.type === "both-days"
                ? "Both day fields are set: Spring runs only on days that match both, crontab runs on days that match either, so no crontab line has the same days."
                : "Converted to crontab, its fields do not make a valid line.",
  errToken: (part, spec) =>
    `Invalid value "${part}" in the ${EN_FIELD[spec.kind]} field. Allowed: ${EN_ALLOWED[spec.kind]}, *, lists (1,5), ranges (1-5) and steps (*/5).`,
  errStep: (part, step, first, spec) =>
    `The step /${step} in "${part}" is larger than the ${EN_FIELD[spec.kind]} range ${spec.min}-${spec.top}, so it would match only ${first}. Use a step from 1 to ${spec.top - spec.min}.`,
  errValueStep: (part, value, step, spec) =>
    `"${part}" in the ${EN_FIELD[spec.kind]} field is not standard crontab: cronie (Fedora, RHEL, Arch) refuses the line, Debian and Ubuntu cron run it only at ${value}, FreeBSD cron and many libraries read it as ${value}-${spec.max}/${step}. Write ${value}-${spec.max}/${step} for the steps, or ${value} for the single value.`,
  noteUneven(raw, kind, values, gap, step) {
    const restart = { minute: "hour", hour: "day", month: "year", dow: "week", dom: "month" }[kind];
    const unit = { minute: "minute", hour: "hour", month: "month", dow: "day", dom: "day" }[kind];
    const name = (v: number) =>
      kind === "month" ? EN_MONTHS[v - 1] : kind === "dow" ? EN_DOW[v] : String(v);
    const last = values[values.length - 1];
    const what = kind === "minute" ? "minutes " : kind === "hour" ? "hours " : "";
    return `"${raw}" in the ${EN_FIELD[kind]} field means ${what}${EN.list(values, name)}: the count restarts every ${restart}, so from ${name(last)} to ${name(values[0])} the gap is ${gap} ${unit}${gap === 1 ? "" : "s"}, not ${step}.`;
  },
  noteDomStep: (raw, values, step) =>
    `"${raw}" in the day-of-month field means days ${EN.list(values, String)}: the count restarts on the 1st of every month, so the gap across a month end is not always ${step} days.`,
  noteAnd: (starField) =>
    `The ${starField === "dom" ? "day-of-month" : "weekday"} field starts with *, so cron runs only on days that match both fields. Cron reads the two day fields with OR only when neither starts with *.`,
  noteNever:
    "This schedule never runs: none of the chosen days of the month exists in the chosen months.",
  noteSkipped: (t, zone) =>
    `${timeOfDay(t.hour, t.minute)} does not exist on ${t.day} ${EN_MONTHS[t.month]} ${t.year} in ${zone ?? "your time zone"}: the clocks go forward. cronie runs a job set for the skipped time right after the change; other cron versions and schedulers may skip it.`,
  noteRepeated: (t) =>
    `On ${t.day} ${EN_MONTHS[t.month]} ${t.year} the clocks go back and the hour from ${timeOfDay(t.hour, 0)} happens twice: cron runs this job in both, because its minute or hour field starts with *.`,
};

const RU_MONTHS_PREP = [
  "январе",
  "феврале",
  "марте",
  "апреле",
  "мае",
  "июне",
  "июле",
  "августе",
  "сентябре",
  "октябре",
  "ноябре",
  "декабре",
];
const RU_MONTHS_GEN = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];
const RU_MONTHS_NOM = [
  "январь",
  "февраль",
  "март",
  "апрель",
  "май",
  "июнь",
  "июль",
  "август",
  "сентябрь",
  "октябрь",
  "ноябрь",
  "декабрь",
];
const RU_MONTH_SHORT = [
  "янв",
  "фев",
  "мар",
  "апр",
  "мая",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
];
// index 0 = Sunday
const RU_DOW_DATIVE = [
  "воскресеньям",
  "понедельникам",
  "вторникам",
  "средам",
  "четвергам",
  "пятницам",
  "субботам",
];
const RU_DOW_GEN = [
  "воскресенья",
  "понедельника",
  "вторника",
  "среды",
  "четверга",
  "пятницы",
  "субботы",
];
const RU_DOW_ACC = [
  "воскресенье",
  "понедельник",
  "вторник",
  "среду",
  "четверг",
  "пятницу",
  "субботу",
];
const RU_DOW_NOM = [
  "воскресенье",
  "понедельник",
  "вторник",
  "среда",
  "четверг",
  "пятница",
  "суббота",
];
const RU_DOW_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const RU_FIELD_GEN = {
  minute: "минут",
  hour: "часов",
  dom: "дня месяца",
  month: "месяца",
  dow: "дня недели",
};
const RU_ALLOWED = {
  minute: "0–59",
  hour: "0–23",
  dom: "1–31",
  month: "1–12 или JAN–DEC",
  dow: "0–7 или SUN–SAT (0 и 7 — воскресенье)",
};

const ruMinuteWord = (n: number) => pluralRu(n, ["минуту", "минуты", "минут"]);

/** "с 09:00 до 17:59" / "в часы 0, 5 и 20". */
function ruHourSpan(h: FieldParse): string {
  const g = groups(h.values);
  if (g.length <= 3) {
    return RU.joinList(g.map(([a, b]) => `с ${timeOfDay(a, 0)} до ${timeOfDay(b, 59)}`));
  }
  return `в часы ${RU.list(h.values, String)}`;
}

/** "в 00 и 30 минут" / "с 00 по 30 минуту". */
function ruMinutes(values: number[]): string {
  const last = values[values.length - 1];
  if (isContiguous(values)) return `с ${pad2(values[0])} по ${pad2(last)} минуту`;
  return `в ${RU.list(values, pad2)} ${ruMinuteWord(last)}`;
}

const RU: Locale = {
  joinList(items, last = "и") {
    if (items.length === 0) return "";
    if (items.length === 1) return items[0];
    if (items.length === 2) return `${items[0]} ${last} ${items[1]}`;
    return `${items.slice(0, -1).join(", ")} ${last} ${items[items.length - 1]}`;
  },
  list(values, fmt, last) {
    if (isLongProgression(values)) {
      return `${values.slice(0, 3).map(fmt).join(", ")} … ${fmt(values[values.length - 1])}`;
    }
    return RU.joinList(values.map(fmt), last);
  },
  timeClause(m, h) {
    const mEven = evenStep(m, 60);
    const hEven = evenStep(h, 24);
    const minutesWord = (n: number) => pluralRu(n, ["минуту", "минуты", "минут"]);
    if (m.full && h.full) return "каждую минуту";
    if (m.full) {
      if (hEven) return `каждую минуту каждого ${hEven}-го часа`;
      return `каждую минуту ${ruHourSpan(h)}`;
    }
    if (mEven) {
      const every = `каждые ${mEven} ${minutesWord(mEven)}`;
      if (h.full) return every;
      if (hEven) return `${every} каждого ${hEven}-го часа`;
      return `${every} ${ruHourSpan(h)}`;
    }
    if (h.full) return `${ruMinutes(m.values)} каждого часа`;
    const times: string[] = [];
    for (const hh of h.values) for (const mm of m.values) times.push(timeOfDay(hh, mm));
    if (times.length <= (hEven ? 6 : 12)) return `в ${RU.joinList(times)}`;
    if (hEven) return `${ruMinutes(m.values)} каждого ${hEven}-го часа`;
    const v = m.values;
    if (isContiguous(v) && h.values.length <= 3) {
      const spans = h.values.map(
        (hh) => `с ${timeOfDay(hh, v[0])} до ${timeOfDay(hh, v[v.length - 1])}`,
      );
      return `каждую минуту ${RU.joinList(spans)}`;
    }
    if (h.values.length === 1) return `${ruMinutes(v)} ${ruHourSpan(h)}`;
    return `${ruMinutes(v)} каждого часа ${ruHourSpan(h)}`;
  },
  domPhrase(v) {
    if (v.length === 1) return `${v[0]}-го числа месяца`;
    if (isContiguous(v)) return `с ${v[0]} по ${v[v.length - 1]} число месяца`;
    return `${RU.list(v, (d) => `${d}-го`)} числа месяца`;
  },
  dowPhrase(days) {
    const v = weekOrder(days);
    if (v.length === 1) return `по ${RU_DOW_DATIVE[v[0]]}`;
    if (isWeekRun(v)) return `с ${RU_DOW_GEN[v[0]]} по ${RU_DOW_ACC[v[v.length - 1]]}`;
    return `по ${RU.joinList(v.map((d) => RU_DOW_DATIVE[d]))}`;
  },
  domOrDow: (dom, dow) => `${dom} или ${dow}`,
  domAndDow(dom, dowValues) {
    const v = weekOrder(dowValues);
    let days: string;
    if (v.length === 1) days = RU_DOW_NOM[v[0]];
    else if (isWeekRun(v)) days = `день с ${RU_DOW_GEN[v[0]]} по ${RU_DOW_ACC[v[v.length - 1]]}`;
    else
      days = RU.joinList(
        v.map((d) => RU_DOW_NOM[d]),
        "или",
      );
    return `${dom}, если это ${days}`;
  },
  monthClause(v) {
    if (v.length === 1) return `в ${RU_MONTHS_PREP[v[0] - 1]}`;
    if (isContiguous(v))
      return `с ${RU_MONTHS_GEN[v[0] - 1]} по ${RU_MONTHS_NOM[v[v.length - 1] - 1]}`;
    return `в ${RU.joinList(v.map((m) => RU_MONTHS_PREP[m - 1]))}`;
  },
  assemble(clauses) {
    const text = clauses.filter(Boolean).join(", ");
    if (!text) return "";
    return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
  },
  formatRun(t) {
    return `${RU_DOW_SHORT[t.weekday]}, ${t.day} ${RU_MONTH_SHORT[t.month]} ${t.year}, ${timeOfDay(t.hour, t.minute)}`;
  },
  skippedSuffix: " — этого времени нет из-за перевода часов",
  repeatedSuffix: " — ещё раз, после перевода часов назад",
  daily: (time) => `каждый день ${time}`,
  reboot: "Запускается один раз при старте системы (reboot).",
  errFieldCount:
    "Cron-выражение должно содержать ровно 5 полей: минута час день месяц день_недели.",
  errDialect:
    "Похоже на выражение Quartz, Spring или AWS EventBridge: в них 6 или 7 полей (секунды, год) и символы ? L W #. В классическом crontab 5 полей (минута час день месяц день_недели), а вместо ? пишут *.",
  dialectHead: (dialect) =>
    ({
      aws: "Это выражение AWS EventBridge: минута час день месяц день_недели год, ? в одном из полей дней, воскресенье — день 1.",
      quartz:
        "Это выражение Quartz: сначала секунды, в конце год, ? там, где в crontab пишут *, воскресенье — день 1.",
      "quartz-spring":
        "Это выражение Quartz или Spring: первое поле — секунды, а ? стоит там, где в crontab пишут *.",
      spring:
        "Это выражение Spring: первое поле — секунды, дни недели считаются с воскресенья = 0, как в crontab.",
      unknown: RU.errDialect,
    })[dialect],
  dialectSeconds: (second) =>
    `Crontab запускает задачи в начале минуты, а не на ${second}-й секунде.`,
  dialectConvert: (two) =>
    two
      ? "Quartz считает воскресенье днём 1, а Spring — днём 0, поэтому номера дней недели дают две строки crontab:"
      : "То же расписание в crontab:",
  dialectBlock: (block) =>
    block.type === "seconds"
      ? `Crontab запускает задачу не чаще раза в минуту, поэтому у поля секунд «${block.value}» нет аналога в crontab.`
      : block.type === "year"
        ? `В crontab нет поля года, поэтому для расписания с годом «${block.value}» строки crontab нет.`
        : block.type === "special"
          ? "В crontab нет символов L, W и # (последний день месяца, ближайший будний день, n-й день недели месяца), поэтому строки из пяти полей для этого расписания нет."
          : block.type === "weekday"
            ? "Замените ? на * и проверьте номера дней недели: в Quartz и AWS воскресенье — день 1, в crontab — день 0."
            : block.type === "question"
              ? `${block.scheduler} требует ? ровно в одном из двух полей дней (число месяца, день недели), поэтому не примет это выражение.`
              : block.type === "both-days"
                ? "Заданы оба поля дней: Spring запускает задачу только в дни, которые подходят под оба поля, а crontab — в дни, которые подходят хотя бы под одно, поэтому строки crontab с теми же днями нет."
                : "После перевода в crontab поля не дают допустимой строки.",
  errToken: (part, spec) =>
    `Недопустимое значение «${part}» в поле ${RU_FIELD_GEN[spec.kind]}. Допустимо: ${RU_ALLOWED[spec.kind]}, *, списки (1,5), диапазоны (1-5) и шаги (*/5).`,
  errStep: (part, step, first, spec) =>
    `Шаг /${step} в «${part}» больше диапазона поля ${RU_FIELD_GEN[spec.kind]} (${spec.min}–${spec.top}), поэтому совпадёт только ${first}. Укажите шаг от 1 до ${spec.top - spec.min}.`,
  errValueStep: (part, value, step, spec) =>
    `«${part}» в поле ${RU_FIELD_GEN[spec.kind]} — не стандартный crontab: cronie (Fedora, RHEL, Arch) не примет строку, cron в Debian и Ubuntu запустит задачу только в ${value}, cron во FreeBSD и многие библиотеки прочитают это как ${value}-${spec.max}/${step}. Напишите ${value}-${spec.max}/${step} для шага или ${value} для одного значения.`,
  noteUneven(raw, kind, values, gap, step) {
    const name = (v: number) =>
      kind === "month" ? RU_MONTHS_NOM[v - 1] : kind === "dow" ? RU_DOW_NOM[v] : pad2(v);
    const gen = (v: number) =>
      kind === "month" ? RU_MONTHS_GEN[v - 1] : kind === "dow" ? RU_DOW_GEN[v] : pad2(v);
    const what = kind === "minute" ? "минуты " : kind === "hour" ? "часы " : "";
    const restart = {
      minute: "каждый час",
      hour: "каждые сутки",
      month: "каждый год",
      dow: "каждую неделю",
      dom: "каждый месяц",
    }[kind];
    const forms: Record<Kind, [string, string, string]> = {
      minute: ["минута", "минуты", "минут"],
      hour: ["час", "часа", "часов"],
      month: ["месяц", "месяца", "месяцев"],
      dow: ["день", "дня", "дней"],
      dom: ["день", "дня", "дней"],
    };
    const last = values[values.length - 1];
    return `«${raw}» в поле ${RU_FIELD_GEN[kind]} — это ${what}${RU.list(values, name)}: счёт начинается заново ${restart}, поэтому от ${gen(last)} до ${gen(values[0])} проходит ${gap} ${pluralRu(gap, forms[kind])}, а не ${step}.`;
  },
  noteDomStep: (raw, values, step) =>
    `«${raw}» в поле дня месяца — это числа ${RU.list(values, String)}: счёт начинается заново с 1-го числа каждого месяца, поэтому на стыке месяцев промежуток бывает не ${step} ${pluralRu(step, ["день", "дня", "дней"])}.`,
  noteAnd: (starField) =>
    `Поле ${starField === "dom" ? "дня месяца" : "дня недели"} начинается с *, поэтому cron срабатывает только в дни, подходящие под оба поля. По правилу ИЛИ cron читает поля дней, только когда ни одно из них не начинается с *.`,
  noteNever: "Это расписание никогда не сработает: выбранных чисел нет в выбранных месяцах.",
  noteSkipped: (t, zone) =>
    `Времени ${timeOfDay(t.hour, t.minute)} ${t.day} ${RU_MONTHS_GEN[t.month]} ${t.year} ${zone ? `в часовом поясе ${zone}` : "в вашем часовом поясе"} нет: часы переводят вперёд. cronie запускает задачу на пропущенное время сразу после перевода, другие версии cron и планировщики могут её пропустить.`,
  noteRepeated: (t) =>
    `${t.day} ${RU_MONTHS_GEN[t.month]} ${t.year} часы переводят назад и час с ${timeOfDay(t.hour, 0)} повторяется: cron запустит задачу в оба раза, потому что поле минут или часов начинается с *.`,
};

// ---------------------------------------------------------------------------
// Description builders
// ---------------------------------------------------------------------------

/** Vixie cron and cronie: the day fields are ORed only when neither starts with "*". */
function usesOr(dom: FieldParse, dow: FieldParse): boolean {
  return !dom.star && !dow.star;
}

function dayClause(dom: FieldParse, dow: FieldParse, loc: Locale): string {
  if (usesOr(dom, dow)) {
    // OR with a full field matches every day.
    if (dom.full || dow.full) return "";
    return loc.domOrDow(loc.domPhrase(dom.values), loc.dowPhrase(dow.values));
  }
  if (dom.full && dow.full) return "";
  if (dom.full) return loc.dowPhrase(dow.values);
  if (dow.full) return loc.domPhrase(dom.values);
  return loc.domAndDow(loc.domPhrase(dom.values), dow.values);
}

function scheduleNotes(fields: FieldParse[], loc: Locale): string[] {
  const [minute, hour, dom, month, dow] = fields;
  const notes: string[] = [];
  const uneven: [FieldParse, Kind, number, number][] = [
    [minute, "minute", 0, 60],
    [hour, "hour", 0, 24],
    [month, "month", 1, 12],
    [dow, "dow", 0, 7],
  ];
  for (const [f, kind, min, size] of uneven) {
    if (!f.starStep || f.starStep === 1 || size % f.starStep === 0) continue;
    const last = f.values[f.values.length - 1];
    const gap = size - (last - min);
    notes.push(loc.noteUneven(f.raw, kind, f.values, gap, f.starStep));
  }
  if (dom.starStep && dom.starStep > 1) {
    notes.push(loc.noteDomStep(dom.raw, dom.values, dom.starStep));
  }
  if (!usesOr(dom, dow) && !dom.full && !dow.full) {
    notes.push(loc.noteAnd(dom.star ? "dom" : "dow"));
  }
  return notes;
}

// ---------------------------------------------------------------------------
// Next-run computation
// ---------------------------------------------------------------------------

interface FoundRun {
  wall: WallTime;
  skipped: boolean;
  repeated: boolean;
}

/** A time zone as a function: minutes east of UTC at an instant. */
type OffsetFn = (ms: number) => number;

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

const localOffset: OffsetFn = (ms) => -new Date(ms).getTimezoneOffset();

/**
 * The offset function of an IANA time zone ("UTC", "Europe/Moscow"), or null when the
 * runtime does not know the name.
 */
function zoneOffset(timeZone: string): OffsetFn | null {
  if (/^(utc|etc\/utc|gmt|etc\/gmt)$/i.test(timeZone)) return () => 0;
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    return null;
  }
  return (ms) => {
    const p: Record<string, number> = {};
    for (const part of fmt.formatToParts(new Date(ms))) {
      if (part.type !== "literal") p[part.type] = Number(part.value);
    }
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
    return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / MINUTE_MS);
  };
}

/** Whether a name is a time zone this runtime can compute runs in. */
export function isKnownTimeZone(timeZone: string): boolean {
  return zoneOffset(timeZone) !== null;
}

/**
 * The first minute at which the zone's offset differs from the offset at `lo` (an instant
 * before the clock change; `hi` is one after it).
 */
function clockChange(lo: number, hi: number, offset: OffsetFn): number {
  const start = offset(lo);
  let a = lo;
  let b = hi;
  while (b - a > MINUTE_MS) {
    const mid = a + Math.floor((b - a) / (2 * MINUTE_MS)) * MINUTE_MS;
    if (offset(mid) === start) a = mid;
    else b = mid;
  }
  return b;
}

function computeNextRuns(
  fields: FieldParse[],
  now: Date,
  count: number,
  offset: OffsetFn,
): FoundRun[] {
  const [minute, hour, dom, month, dow] = fields;
  const monthSet = new Set(month.values);
  const domSet = new Set(dom.values);
  const dowSet = new Set(dow.values);
  const or = usesOr(dom, dow);
  // cronie: jobs with a fixed minute and hour that fall into the hour skipped by the clock
  // change run right after it; minute or hour wildcards inside the gap simply do not run.
  const fixedTime = !minute.star && !hour.star;

  const startMs = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
  // The calendar date of the first minute in the zone; days are then counted in UTC arithmetic,
  // which has no clock changes.
  const first = new Date(startMs + offset(startMs) * MINUTE_MS);
  const y0 = first.getUTCFullYear();
  const m0 = first.getUTCMonth();
  const d0 = first.getUTCDate();

  const runs: FoundRun[] = [];
  for (let i = 0; i < SEARCH_DAYS && runs.length < count; i++) {
    const dayUtc = Date.UTC(y0, m0, d0 + i);
    const day = new Date(dayUtc);
    if (!monthSet.has(day.getUTCMonth() + 1)) continue;
    const domMatch = domSet.has(day.getUTCDate());
    const dowMatch = dowSet.has(day.getUTCDay());
    if (or ? !(domMatch || dowMatch) : !(domMatch && dowMatch)) continue;

    const year = day.getUTCFullYear();
    const mon = day.getUTCMonth();
    const date = day.getUTCDate();
    const weekday = day.getUTCDay();
    // The offsets a day before and a day after: equal on a day without a clock change, so every
    // wall time maps to one instant. Otherwise each wall time is checked against both.
    const before = offset(dayUtc - DAY_MS);
    const after = offset(dayUtc + 2 * DAY_MS);
    const found: { ms: number; run: FoundRun }[] = [];
    let jump: number | null = null;
    for (const h of hour.values) {
      for (const mi of minute.values) {
        const wallMs = dayUtc + (h * 60 + mi) * MINUTE_MS;
        const wall = { year, month: mon, day: date, weekday, hour: h, minute: mi };
        if (before === after) {
          found.push({
            ms: wallMs - before * MINUTE_MS,
            run: { wall, skipped: false, repeated: false },
          });
          continue;
        }
        // The instants at which the zone's clock shows this wall time: none in the hour skipped
        // when the clocks go forward, two in the hour repeated when they go back.
        const instants = [...new Set([before, after])]
          .map((o) => wallMs - o * MINUTE_MS)
          .filter((ms) => ms + offset(ms) * MINUTE_MS === wallMs)
          .sort((a, b) => a - b);
        if (instants.length === 0) {
          if (!fixedTime) continue;
          // Listed at the moment the clocks jump, as cronie runs it right after the change.
          jump ??= clockChange(wallMs - after * MINUTE_MS, wallMs - before * MINUTE_MS, offset);
          found.push({ ms: jump, run: { wall, skipped: true, repeated: false } });
          continue;
        }
        found.push({ ms: instants[0], run: { wall, skipped: false, repeated: false } });
        if (instants.length > 1 && !fixedTime) {
          found.push({ ms: instants[1], run: { wall, skipped: false, repeated: true } });
        }
      }
    }
    // Skipped times share the moment of the jump: they come first there, in wall-clock order.
    const wallOrder = (r: FoundRun) => r.wall.hour * 60 + r.wall.minute;
    found.sort(
      (a, b) =>
        a.ms - b.ms ||
        Number(b.run.skipped) - Number(a.run.skipped) ||
        wallOrder(a.run) - wallOrder(b.run),
    );
    for (const f of found) {
      if (f.ms < startMs) continue;
      runs.push(f.run);
      if (runs.length >= count) return runs;
    }
  }
  return runs;
}

// ---------------------------------------------------------------------------
// Quartz, Spring and AWS EventBridge expressions
// ---------------------------------------------------------------------------

/**
 * Which scheduler an expression with a seconds or a year field is written for. "quartz-spring":
 * six fields that Quartz and Spring read the same way (no weekday numbers).
 */
export type CronDialect = "quartz" | "spring" | "quartz-spring" | "aws" | "unknown";

export interface CronConversion {
  /** Whose reading of the weekday numbers this line follows. */
  reading: "quartz" | "spring" | "aws" | "any";
  /** The same schedule as a 5-field crontab line. */
  expression: string;
}

type DialectBlock =
  | { type: "seconds"; value: string }
  | { type: "year"; value: string }
  | { type: "special" }
  | { type: "weekday" }
  /** Quartz and AWS EventBridge need ? in exactly one of the two day fields. */
  | { type: "question"; scheduler: "Quartz" | "AWS EventBridge" }
  /** Both day fields set: Spring needs both to match, crontab runs on either. */
  | { type: "both-days" }
  | { type: "invalid" };

interface DialectAnalysis {
  dialect: CronDialect;
  conversions: CronConversion[];
  /** Why there is no crontab line, when there is none. */
  block: DialectBlock | null;
  /** A single non-zero second ("15"): crontab starts at second 0 instead. */
  seconds: string | null;
}

const FIELD_MAX = [59, 23, 31, 12];

/** Month and weekday names, which contain L and W ("jul", "wed") but are not those symbols. */
const NAMES = new RegExp(`\\b(?:${[...MONTH_ABBR, ...DOW_ABBR].join("|")})\\b`, "gi");

/** "?" means "no value" in these dialects; "N/S" means "from N every S" (crontab: N-max/S). */
function convertField(token: string, index: number): string {
  if (token === "?") return "*";
  return token
    .split(",")
    .map((item) => {
      const m = item.match(/^([0-9]+)\/([0-9]+)$/);
      if (!m) return item;
      const min = SPECS[index].min;
      return Number(m[1]) === min ? `*/${m[2]}` : `${m[1]}-${FIELD_MAX[index]}/${m[2]}`;
    })
    .join(",");
}

/**
 * The weekday field in crontab numbers (Sunday 0). Quartz and AWS count Sunday as 1, so their
 * numbers move down by one; Spring counts like crontab. Null when a value is out of range.
 */
function convertWeekday(token: string, shift: number): string | null {
  if (token === "?" || token === "*") return "*";
  const items: string[] = [];
  for (const item of token.split(",")) {
    // Spring numbers the full week 1-7 from Monday, so its */S starts on Monday; Quartz and
    // AWS number it 1-7 from Sunday, which is crontab's */S.
    const all = item.match(/^[*?]\/([0-9]+)$/);
    if (all) {
      items.push(shift ? `*/${all[1]}` : `1-7/${all[1]}`);
      continue;
    }
    const m = item.match(/^([0-9]+)(?:-([0-9]+))?(?:\/([0-9]+))?$/);
    if (!m) {
      items.push(item);
      continue;
    }
    const lo = shift ? 1 : 0;
    const a = Number(m[1]);
    const b = m[2] === undefined ? null : Number(m[2]);
    if (a < lo || a > 7 || (b !== null && (b < lo || b > 7))) return null;
    let out = String(a - shift);
    if (b !== null) out += `-${b - shift}`;
    else if (m[3] !== undefined) out += shift ? "-6" : "-7";
    if (m[3] !== undefined) out += `/${m[3]}`;
    items.push(out);
  }
  return items.join(",");
}

function isValidCrontab(fields: string[]): boolean {
  return fields.length === 5 && fields.every((t, i) => !isError(parseField(t, SPECS[i])));
}

/** Quartz and AWS EventBridge accept an expression only with ? in exactly one day field. */
function hasOneQuestion(dom: string, dow: string): boolean {
  return (dom === "?") !== (dow === "?");
}

/**
 * Reads an expression of the Quartz / Spring (seconds first, 6 or 7 fields) or the AWS
 * EventBridge dialect (a year last, "cron(...)" around it) and finds the crontab line that runs
 * at the same times, if there is one.
 */
function analyseDialect(text: string): DialectAnalysis {
  const wrapped = text.match(/^cron\((.*)\)$/i);
  const tokens = (wrapped ? wrapped[1] : text).trim().split(/\s+/);
  const n = tokens.length;
  const result: DialectAnalysis = {
    dialect: "unknown",
    conversions: [],
    block: null,
    seconds: null,
  };

  let core: string[];
  let year: string | undefined;
  let readings: { reading: CronConversion["reading"]; shift: number }[];
  const aws =
    n === 6 &&
    (wrapped !== null || ((tokens[2] === "?" || tokens[4] === "?") && tokens[3] !== "?"));
  if (aws) {
    result.dialect = "aws";
    core = tokens.slice(0, 5);
    year = tokens[5];
    readings = [{ reading: "aws", shift: 1 }];
    if (!hasOneQuestion(core[2], core[4])) {
      result.block = { type: "question", scheduler: "AWS EventBridge" };
      return result;
    }
  } else if (n === 6 || n === 7) {
    const second = tokens[0];
    core = tokens.slice(1, 6);
    year = tokens[6];
    // Without ? in exactly one day field Quartz refuses the line; six fields are then Spring.
    const quartz = hasOneQuestion(core[2], core[4]);
    if (!/^[0-9]+$/.test(second) || Number(second) > 59) {
      result.dialect = n === 7 ? "quartz" : quartz ? "quartz-spring" : "spring";
      result.block = { type: "seconds", value: second };
      return result;
    }
    if (second !== "0") result.seconds = second;
    const numeric = /[0-9]/.test(core[4]);
    if (n === 7) {
      result.dialect = "quartz";
      readings = [{ reading: "quartz", shift: 1 }];
      if (!quartz) {
        result.block = { type: "question", scheduler: "Quartz" };
        return result;
      }
    } else if (!quartz) {
      result.dialect = "spring";
      readings = [{ reading: "spring", shift: 0 }];
    } else if (!numeric) {
      result.dialect = "quartz-spring";
      readings = [{ reading: "any", shift: 0 }];
    } else if (/(^|[^0-9])0([^0-9]|$)/.test(core[4])) {
      // Quartz has no weekday 0, so a 0 means Spring.
      result.dialect = "spring";
      readings = [{ reading: "spring", shift: 0 }];
    } else {
      result.dialect = "quartz-spring";
      readings = [
        { reading: "quartz", shift: 1 },
        { reading: "spring", shift: 0 },
      ];
    }
  } else {
    core = tokens;
    readings = [{ reading: "any", shift: 0 }];
    // Five fields with ? or L W #: the dialect cannot be told from them.
    if (n !== 5) return result;
    if (/[0-9]/.test(core[4]) && !/^[*?]$/.test(core[4])) {
      result.block = { type: "weekday" };
      return result;
    }
  }

  if (year !== undefined && year !== "*" && year !== "?") {
    result.block = { type: "year", value: year };
    return result;
  }
  if (core.some((t) => /[LW#]/i.test(t.replace(NAMES, "")))) {
    result.block = { type: "special" };
    return result;
  }
  let bothDays = false;
  for (const { reading, shift } of readings) {
    const dow = convertWeekday(core[4], shift);
    if (dow === null) continue;
    const fields = [...core.slice(0, 4).map(convertField), dow];
    if (!isValidCrontab(fields)) continue;
    // Spring runs on days that match both day fields; crontab, when neither starts with *, on
    // days that match either.
    if (!fields[2].startsWith("*") && !fields[4].startsWith("*")) {
      bothDays = true;
      continue;
    }
    const expression = fields.join(" ");
    if (!result.conversions.some((c) => c.expression === expression)) {
      result.conversions.push({ reading, expression });
    }
  }
  if (result.conversions.length === 0) {
    result.block = bothDays ? { type: "both-days" } : { type: "invalid" };
  }
  return result;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

const EMPTY_FIELDS = { minute: "", hour: "", dayOfMonth: "", month: "", dayOfWeek: "" };

function invalid(
  error: string,
  expression: string,
  fields = { ...EMPTY_FIELDS },
  conversions: CronConversion[] = [],
): CronResult {
  return {
    valid: false,
    error,
    expression,
    description: "",
    nextRuns: [],
    runs: [],
    notes: [],
    conversions,
    timeZone: "",
    fields,
  };
}

/** The error for an expression of another dialect, and its crontab lines if it has any. */
function dialectError(text: string, loc: Locale, fields = { ...EMPTY_FIELDS }): CronResult {
  const a = analyseDialect(text);
  const parts = [loc.dialectHead(a.dialect)];
  if (a.block) parts.push(loc.dialectBlock(a.block));
  else if (a.conversions.length > 0) {
    if (a.seconds) parts.push(loc.dialectSeconds(a.seconds));
    parts.push(loc.dialectConvert(a.conversions.length > 1));
  }
  return invalid(parts.join(" "), text, fields, a.conversions);
}

export interface CronOptions {
  /**
   * IANA time zone for the run times ("UTC", "Europe/Moscow"). Empty or missing: the zone of
   * the device. An unknown name falls back to the device zone and is reported as "" in
   * `timeZone`.
   */
  timeZone?: string;
  /** How many upcoming runs to list, 1-50; 0 or a value that is not a number gives 5. */
  count?: number;
}

/**
 * Parse a 5-field cron expression (or a @macro), returning a localized
 * plain-language description and the next upcoming run times in local time.
 * Matching follows Vixie cron and cronie, including the day-field rule: day of month and day
 * of week are ORed only when neither field starts with "*".
 * Empty input returns an invalid result without an error message.
 */
export function describeCron(
  expression: string,
  lang: CronLang = "en",
  now: Date = new Date(),
  options: CronOptions = {},
): CronResult {
  const loc = lang === "ru" ? RU : EN;
  const trimmed = expression.trim().replace(/\s+/g, " ");
  const zoneFn = options.timeZone ? zoneOffset(options.timeZone) : null;
  const timeZone = zoneFn && options.timeZone ? options.timeZone : "";
  const count = Math.min(50, Math.max(1, Math.floor(options.count ?? 5) || 5));

  if (!trimmed) return invalid("", "");
  if (/^cron\(.*\)$/i.test(trimmed)) return dialectError(trimmed, loc);

  if (trimmed.toLowerCase() === "@reboot") {
    return {
      valid: true,
      error: "",
      expression: "@reboot",
      description: loc.reboot,
      nextRuns: [],
      runs: [],
      notes: [],
      conversions: [],
      timeZone,
      fields: { ...EMPTY_FIELDS },
    };
  }

  const normalized = MACROS[trimmed.toLowerCase()] ?? trimmed;
  const tokens = normalized.split(" ");
  if (tokens.length === 6 || tokens.length === 7) return dialectError(normalized, loc);
  if (tokens.length !== 5) return invalid(loc.errFieldCount, normalized);

  const fields = {
    minute: tokens[0],
    hour: tokens[1],
    dayOfMonth: tokens[2],
    month: tokens[3],
    dayOfWeek: tokens[4],
  };

  const parsed = tokens.map((t, i) => parseField(t, SPECS[i]));
  const errors = parsed.filter(isError);
  if (errors.some((e) => e.type === "dialect")) return dialectError(normalized, loc, fields);
  const err = errors[0];
  if (err?.type === "token") return invalid(loc.errToken(err.part, err.spec), normalized, fields);
  if (err?.type === "step") {
    return invalid(loc.errStep(err.part, err.step, err.first, err.spec), normalized, fields);
  }
  if (err?.type === "valueStep") {
    const msg = loc.errValueStep(err.part, err.value, err.step, err.spec);
    return invalid(msg, normalized, fields);
  }

  const f = parsed as FieldParse[];
  const [minute, hour, dom, month, dow] = f;
  const time = loc.timeClause(minute, hour);
  const days = dayClause(dom, dow, loc);
  // "At 03:00." reads as a one-off; a time list with no day or month limit runs every day.
  const daily = !days && month.full && /^(at|в) [0-9]{2}:[0-9]{2}/.test(time);
  const description = loc.assemble([
    daily ? loc.daily(time) : time,
    days,
    month.full ? "" : loc.monthClause(month.values),
  ]);

  const notes = scheduleNotes(f, loc);
  const found = computeNextRuns(f, now, count, zoneFn ?? localOffset);
  if (found.length === 0) notes.push(loc.noteNever);
  const firstSkipped = found.find((r) => r.skipped);
  if (firstSkipped) notes.push(loc.noteSkipped(firstSkipped.wall, timeZone || null));
  const firstRepeated = found.find((r) => r.repeated);
  if (firstRepeated) notes.push(loc.noteRepeated(firstRepeated.wall));

  const runs = found.map((r) => ({
    text:
      loc.formatRun(r.wall) +
      (r.skipped ? loc.skippedSuffix : r.repeated ? loc.repeatedSuffix : ""),
    skipped: r.skipped,
    repeated: r.repeated,
  }));

  return {
    valid: true,
    error: "",
    expression: normalized,
    description,
    nextRuns: runs.map((r) => r.text),
    runs,
    notes,
    conversions: [],
    timeZone,
    fields,
  };
}

// ---------------------------------------------------------------------------
// Builder options
// ---------------------------------------------------------------------------

export interface BuilderOption {
  value: string;
  label: string;
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/**
 * The choices of the five dropdowns, in field order: the common steps, ranges and lists first,
 * then every single value of the field. A typed value that is not among them is shown by the
 * page as an extra option (see builderCustomLabel).
 */
export function builderOptions(lang: CronLang): BuilderOption[][] {
  const ru = lang === "ru";
  const o = (value: string, label: string): BuilderOption => ({ value, label });
  const minutes = ru
    ? [
        o("*", "Каждую минуту"),
        ...[2, 5, 10, 15, 20, 30].map((n) => o(`*/${n}`, `Каждые ${n} ${ruMinuteWord(n)}`)),
        o("0,30", "В :00 и :30"),
      ]
    : [
        o("*", "Every minute"),
        ...[2, 5, 10, 15, 20, 30].map((n) => o(`*/${n}`, `Every ${n} minutes`)),
        o("0,30", "At :00 and :30"),
      ];
  const hours = ru
    ? [
        o("*", "Каждый час"),
        ...[2, 3, 4, 6, 8, 12].map((n) =>
          o(`*/${n}`, `Каждые ${n} ${pluralRu(n, ["час", "часа", "часов"])}`),
        ),
        o("9-17", "С 09 до 17"),
      ]
    : [
        o("*", "Every hour"),
        ...[2, 3, 4, 6, 8, 12].map((n) => o(`*/${n}`, `Every ${n} hours`)),
        o("9-17", "09 to 17"),
      ];
  const days = ru
    ? [
        o("*", "Каждый день"),
        o("*/2", "Нечётные (1, 3, 5…)"),
        o("1,15", "1-го и 15-го"),
        o("1-7", "С 1 по 7"),
      ]
    : [
        o("*", "Every day"),
        o("*/2", "Odd days (1, 3, 5…)"),
        o("1,15", "1st and 15th"),
        o("1-7", "1st to 7th"),
      ];
  const months = ru
    ? [o("*", "Каждый месяц"), o("*/3", "Раз в квартал"), o("*/6", "Раз в полгода")]
    : [o("*", "Every month"), o("*/3", "Every quarter"), o("*/6", "Every 6 months")];
  const weekdays = ru
    ? [o("*", "Любой день"), o("1-5", "Пн–пт"), o("0,6", "Сб и вс")]
    : [o("*", "Any day"), o("1-5", "Mon–Fri"), o("0,6", "Sat and Sun")];
  const monthNames = ru ? RU_MONTHS_NOM : EN_MONTHS;
  const dowNames = ru ? RU_DOW_NOM : EN_DOW;
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return [
    [...minutes, ...range(0, 59).map((m) => o(String(m), `:${pad2(m)}`))],
    [...hours, ...range(0, 23).map((h) => o(String(h), pad2(h)))],
    [...days, ...range(1, 31).map((d) => o(String(d), String(d)))],
    [...months, ...range(1, 12).map((m) => o(String(m), cap(monthNames[m - 1])))],
    [...weekdays, ...[1, 2, 3, 4, 5, 6, 0].map((d) => o(String(d), cap(dowNames[d])))],
  ];
}

/** The label of the extra option that shows a typed field value in its dropdown. */
export function builderCustomLabel(lang: CronLang, token: string): string {
  return lang === "ru" ? `${token} (введено)` : `${token} (typed)`;
}
