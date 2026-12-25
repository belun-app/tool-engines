/**
 * Runs a JavaScript regular expression against a text the way the browser does: lists the
 * matches with their positions and every capture group (numbered and named, with positions),
 * counts all matches, previews `text.replace()` with the same pattern, and points out the
 * usual surprises (`\w` and `\b` on non-Latin text, `\p{…}` without `u`, PCRE / Python
 * syntax that JavaScript does not have).
 *
 * Warning: this runs the pattern with the host's regex engine, synchronously. A
 * catastrophic-backtracking pattern such as `(a+)+$` against a long non-matching text can
 * block the thread for minutes, and nothing here can interrupt it. With untrusted patterns,
 * call this in a Web Worker (or a Node worker thread) and terminate the worker after a
 * timeout.
 */

/** Every flag a JavaScript RegExp knows, in the order `RegExp.prototype.flags` lists them. */
export const FLAG_LETTERS = "dgimsuvy";

/** Matches returned with their details (positions, groups); the count goes on further. */
export const MAX_DETAILED = 1000;

/** Matches counted before the count stops and is reported as "at least". */
export const MAX_COUNTED = 100_000;

export interface RegexCapture {
  /** 1 for $1, 2 for $2, … */
  number: number;
  /** The group's name for `(?<name>…)`, undefined for a plain `(…)`. */
  name?: string;
  /** What the group captured; undefined when the group took no part in the match. */
  value: string | undefined;
  /** Start and end (exclusive) in the text, in UTF-16 code units; undefined with `value`. */
  start?: number;
  end?: number;
}

export interface RegexMatch {
  value: string;
  index: number;
  length: number;
  /** Named groups only, as `match.groups` gives them (kept for compatibility). */
  groups: Record<string, string | undefined>;
  /** Every capturing group, numbered and named, in pattern order. */
  captures: RegexCapture[];
}

export type RegexErrorCode =
  | ""
  | "flag-unknown"
  | "flag-duplicate"
  | "flag-uv"
  | "flag-unsupported"
  | "syntax";

export type RegexHintCode =
  | "not-global"
  | "property-without-u"
  | "word-non-latin"
  | "cyrillic-yo"
  | "pcre-inline-flags"
  | "pcre-possessive"
  | "pcre-atomic"
  | "python-named-group"
  | "pcre-anchor";

export interface RegexHint {
  code: RegexHintCode;
  /** The piece of the pattern the hint is about, e.g. "\\w", "(?i)", "\\A". */
  token: string;
}

export interface RegexTestResult {
  valid: boolean;
  /** The engine's message for a syntax error, or an English sentence for a flag error. */
  error: string;
  errorCode: RegexErrorCode;
  /** The flag letter an error is about ("x" for an unknown flag). */
  errorFlag: string;
  /** The flags the pattern ran with: exactly the ones typed (nothing added or dropped). */
  flags: string;
  global: boolean;
  /** The first MAX_DETAILED matches. */
  matches: RegexMatch[];
  /** All matches, up to MAX_COUNTED. */
  matchCount: number;
  /** True when counting stopped at MAX_COUNTED (there may be more). */
  countCapped: boolean;
  /** Number of capturing groups in the pattern. */
  groupCount: number;
  /** Name of each group by number (index 0 is group 1); undefined for unnamed groups. */
  groupNames: (string | undefined)[];
  /** `text.replace(regex, replacement)` when a replacement was given. */
  replaced?: string;
  hints: RegexHint[];
}

export interface TestRegexOptions {
  /** When given, `replaced` holds `text.replace(regex, replacement)` with the same flags. */
  replacement?: string;
  maxDetailed?: number;
  maxCounted?: number;
}

export interface FlagCheck {
  ok: boolean;
  code: RegexErrorCode;
  flag: string;
}

/** Check a flags string the way the RegExp constructor does, naming the letter at fault. */
export function checkFlags(flags: string): FlagCheck {
  const seen = new Set<string>();
  for (const f of flags) {
    if (!FLAG_LETTERS.includes(f)) return { ok: false, code: "flag-unknown", flag: f };
    if (seen.has(f)) return { ok: false, code: "flag-duplicate", flag: f };
    seen.add(f);
  }
  if (seen.has("u") && seen.has("v")) return { ok: false, code: "flag-uv", flag: "v" };
  return { ok: true, code: "", flag: "" };
}

const FLAG_MESSAGES: Record<string, (f: string) => string> = {
  "flag-unknown": (f) =>
    `"${f}" is not a JavaScript flag. JavaScript has d, g, i, m, s, u, v and y.`,
  "flag-duplicate": (f) => `The flag "${f}" is given twice.`,
  "flag-uv": () => "The u and v flags cannot be used together: v is the newer form of u.",
  "flag-unsupported": (f) => `This browser does not support the "${f}" flag.`,
};

export interface PatternScan {
  /** Names by group number (index 0 is group 1); undefined for unnamed groups. */
  groupNames: (string | undefined)[];
  hints: RegexHint[];
  /** The pattern uses \w, \W, \b or \B. */
  wordToken: string;
  /** The pattern uses \p{…} or \P{…}. */
  propertyToken: string;
}

function pushHint(hints: RegexHint[], code: RegexHintCode, token: string): void {
  if (!hints.some((h) => h.code === code)) hints.push({ code, token });
}

/**
 * Walk the pattern once: capturing groups in order (with their names) and constructs that
 * mean something else, or nothing, in JavaScript. Escapes and character classes are skipped
 * the way the RegExp parser skips them (`v` allows nested classes).
 */
export function scanPattern(pattern: string, flags = ""): PatternScan {
  const groupNames: (string | undefined)[] = [];
  const hints: RegexHint[] = [];
  const nested = flags.includes("v");
  let wordToken = "";
  let propertyToken = "";
  let classDepth = 0;
  let afterQuantifier = false;

  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") {
      const n = pattern[i + 1] ?? "";
      if (
        (n === "w" || n === "W" || ((n === "b" || n === "B") && classDepth === 0)) &&
        !wordToken
      ) {
        wordToken = `\\${n}`;
      }
      if ((n === "p" || n === "P") && pattern[i + 2] === "{" && !propertyToken) {
        const close = pattern.indexOf("}", i + 3);
        propertyToken = close > 0 ? pattern.slice(i, close + 1) : `\\${n}{`;
      }
      if (classDepth === 0 && (n === "A" || n === "Z" || n === "z")) {
        pushHint(hints, "pcre-anchor", `\\${n}`);
      }
      i++;
      afterQuantifier = false;
      continue;
    }
    if (classDepth > 0) {
      if (c === "]") classDepth--;
      else if (c === "[" && nested) classDepth++;
      continue;
    }
    if (c === "[") {
      classDepth = 1;
      // A ] right after [ or [^ is a literal in PCRE but closes an empty class in JS; JS
      // reads it the JS way, and so do we.
      afterQuantifier = false;
      continue;
    }
    if (c === "(") {
      afterQuantifier = false;
      if (pattern[i + 1] !== "?") {
        groupNames.push(undefined);
        continue;
      }
      const rest = pattern.slice(i + 2, i + 40);
      if (rest[0] === "<" && rest[1] !== "=" && rest[1] !== "!") {
        const close = pattern.indexOf(">", i + 3);
        groupNames.push(close > 0 ? pattern.slice(i + 3, close) : undefined);
        continue;
      }
      if (rest[0] === "P" && (rest[1] === "<" || rest[1] === "=" || rest[1] === ">")) {
        pushHint(hints, "python-named-group", `(?P${rest[1]}`);
        continue;
      }
      if (rest[0] === ">") {
        pushHint(hints, "pcre-atomic", "(?>");
        continue;
      }
      const inline = /^[a-zA-Z^-]*[a-zA-Z^]\)/.exec(rest);
      if (inline) pushHint(hints, "pcre-inline-flags", `(?${inline[0]}`);
      continue;
    }
    if (c === "*" || c === "+" || c === "?") {
      if (afterQuantifier && c === "+")
        pushHint(hints, "pcre-possessive", pattern.slice(i - 1, i + 1));
      // A ? after a quantifier makes it lazy; nothing may follow that.
      afterQuantifier = !afterQuantifier;
      continue;
    }
    if (c === "{") {
      const q = /^\{\d+(?:,\d*)?\}/.exec(pattern.slice(i, i + 24));
      if (q) {
        i += q[0].length - 1;
        afterQuantifier = true;
        continue;
      }
    }
    afterQuantifier = false;
  }
  return { groupNames, hints, wordToken, propertyToken };
}

/** A letter outside ASCII: what \w and \b do not see. */
const NON_LATIN_LETTER = /(?!\p{ASCII})\p{L}/u;

function textHints(scan: PatternScan, pattern: string, flags: string, text: string): RegexHint[] {
  const hints = [...scan.hints];
  const unicode = flags.includes("u") || flags.includes("v");
  if (scan.propertyToken && !unicode) {
    hints.unshift({ code: "property-without-u", token: scan.propertyToken });
  }
  if (scan.wordToken && NON_LATIN_LETTER.test(text)) {
    hints.push({ code: "word-non-latin", token: scan.wordToken });
  }
  // [а-я] stops before ё, which sits outside the а…я block in Unicode.
  const range = /[а-яА-Я]-[а-яА-Я]/.exec(pattern);
  if (range && !/[ёЁ]/.test(pattern) && /[ёЁ]/.test(text)) {
    hints.push({ code: "cyrillic-yo", token: range[0] });
  }
  return hints;
}

function fail(code: RegexErrorCode, error: string, flags: string, flag = ""): RegexTestResult {
  return {
    valid: false,
    error,
    errorCode: code,
    errorFlag: flag,
    flags,
    global: flags.includes("g"),
    matches: [],
    matchCount: 0,
    countCapped: false,
    groupCount: 0,
    groupNames: [],
    hints: [],
  };
}

function capturesOf(match: RegExpExecArray, names: (string | undefined)[]): RegexCapture[] {
  const out: RegexCapture[] = [];
  const indices = (match as RegExpExecArray & { indices?: [number, number][] }).indices;
  for (let n = 1; n < match.length; n++) {
    const value = match[n];
    const cap: RegexCapture = { number: n, value };
    const name = names[n - 1];
    if (name !== undefined) cap.name = name;
    const span = indices?.[n];
    if (value !== undefined && span) {
      cap.start = span[0];
      cap.end = span[1];
    }
    out.push(cap);
  }
  return out;
}

/**
 * Run a user-supplied JavaScript regular expression over a text with exactly the flags
 * given: without `g` only the first match is found, as `regex.exec(text)` and
 * `text.match(regex)` find it. Up to MAX_DETAILED matches come back with positions and
 * groups; the count goes on to MAX_COUNTED.
 */
export function testRegex(
  pattern: string,
  flags: string,
  text: string,
  options: TestRegexOptions = {},
): RegexTestResult {
  if (typeof pattern !== "string" || typeof text !== "string") {
    return fail("syntax", "Pattern and text must be strings.", "");
  }
  const typed = String(flags ?? "");
  const check = checkFlags(typed);
  if (!check.ok) {
    return fail(check.code, FLAG_MESSAGES[check.code](check.flag), typed, check.flag);
  }
  if (!pattern) {
    return { ...fail("", "", typed), valid: true };
  }

  let regex: RegExp;
  try {
    regex = new RegExp(pattern, typed);
  } catch (e) {
    // An old browser without v or d rejects the flag itself, whatever the pattern.
    for (const f of typed) {
      try {
        new RegExp("", f);
      } catch {
        return fail("flag-unsupported", FLAG_MESSAGES["flag-unsupported"](f), typed, f);
      }
    }
    const result = fail("syntax", (e as Error).message, typed);
    result.hints = scanPattern(pattern, typed).hints;
    return result;
  }

  const scan = scanPattern(pattern, typed);
  // The parser in scanPattern is ours; the group count from the engine is the truth. An
  // empty alternative makes the pattern match "" so the array shows every group.
  let groupCount = scan.groupNames.length;
  try {
    const probe = new RegExp(`${pattern}|`, typed.replace("y", "")).exec("");
    if (probe) groupCount = probe.length - 1;
  } catch {
    // keep the scanned count
  }
  const groupNames =
    scan.groupNames.length === groupCount
      ? scan.groupNames
      : Array.from({ length: groupCount }, () => undefined);

  const maxDetailed = options.maxDetailed ?? MAX_DETAILED;
  const maxCounted = Math.max(options.maxCounted ?? MAX_COUNTED, maxDetailed);
  const global = regex.global;

  // The d flag only adds group positions; it never changes what matches.
  let runner = regex;
  if (!regex.hasIndices) {
    try {
      runner = new RegExp(pattern, `${typed}d`);
    } catch {
      runner = regex;
    }
  }
  const unicode = runner.unicode || (runner as RegExp & { unicodeSets?: boolean }).unicodeSets;

  const matches: RegexMatch[] = [];
  let matchCount = 0;
  let countCapped = false;
  runner.lastIndex = 0;
  while (true) {
    const match = runner.exec(text);
    if (match === null) break;
    matchCount++;
    if (matches.length < maxDetailed) {
      matches.push({
        value: match[0],
        index: match.index,
        length: match[0].length,
        groups: match.groups ? { ...match.groups } : {},
        captures: capturesOf(match, groupNames),
      });
    }
    if (!global) break;
    // After an empty match step past it the way String.prototype.matchAll does: one code
    // unit, or a whole surrogate pair in unicode mode (stepping into the middle of a pair
    // makes exec snap back to its start, which used to loop forever).
    if (match[0] === "") {
      const cp = text.codePointAt(runner.lastIndex);
      runner.lastIndex += unicode && cp !== undefined && cp > 0xffff ? 2 : 1;
    }
    if (matchCount >= maxCounted) {
      countCapped = runner.exec(text) !== null;
      break;
    }
  }

  const hints = textHints(scan, pattern, typed, text);
  if (!global && matchCount > 0) {
    const second = new RegExp(pattern, `${typed}g`);
    second.lastIndex = matches[0].index + Math.max(matches[0].length, 1);
    if (second.exec(text) !== null) hints.unshift({ code: "not-global", token: "g" });
  }

  const result: RegexTestResult = {
    valid: true,
    error: "",
    errorCode: "",
    errorFlag: "",
    flags: typed,
    global,
    matches,
    matchCount,
    countCapped,
    groupCount,
    groupNames,
    hints,
  };
  if (options.replacement !== undefined) {
    regex.lastIndex = 0;
    result.replaced = text.replace(regex, options.replacement);
  }
  return result;
}

/**
 * The pattern as a JavaScript literal, `/…/flags`, with `/` and line breaks escaped the
 * way `RegExp.prototype.source` escapes them. Empty string for an invalid pattern.
 */
export function toRegexLiteral(pattern: string, flags: string): string {
  try {
    return `/${new RegExp(pattern, flags).source}/${flags}`;
  } catch {
    return "";
  }
}

/**
 * Split a pasted literal such as `/\d+/gi` into pattern and flags; null when the text is
 * not a literal with valid flags.
 */
export function parseRegexLiteral(input: string): { pattern: string; flags: string } | null {
  const m = /^\/([\s\S]+)\/([a-z]*)$/.exec(input.trim());
  if (!m || !checkFlags(m[2]).ok) return null;
  try {
    new RegExp(m[1], m[2]);
  } catch {
    return null;
  }
  // Inside a literal \/ stands for /; in a RegExp source both work, so keep it as written.
  return { pattern: m[1], flags: m[2] };
}
