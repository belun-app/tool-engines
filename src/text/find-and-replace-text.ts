/**
 * Find and replace in text by plain string or regular expression, with case-sensitive,
 * whole-word, first-match-only and case-preserving options, and a list mode that replaces
 * many words in one pass (so "cat => dog" and "dog => cat" swap them instead of chaining).
 *
 * Regular expressions are compiled with the Unicode flag when the pattern allows it, so
 * \p{L}, astral characters and case folding work on any alphabet; a pattern that is only
 * valid without it (such as an escaped hyphen outside a class) still runs in legacy mode.
 */

export interface FindAndReplaceOptions {
  /** Treat the search string as a JavaScript regular expression. */
  useRegex?: boolean;
  caseSensitive?: boolean;
  /** Only match when the hit is not glued to surrounding letters or digits. */
  wholeWord?: boolean;
  /** Copy the capitalisation of each match onto its replacement. */
  preserveCase?: boolean;
  /** Replace only the first match (in list mode: the first match of each line); the rest are still counted. */
  firstOnly?: boolean;
}

/** Where a replacement landed in the output; start === end marks a deletion. */
export interface ReplaceMark {
  start: number;
  end: number;
}

export type RegexErrorCode =
  | ""
  | "unclosed-group"
  | "unmatched-paren"
  | "unclosed-class"
  | "bad-range"
  | "nothing-to-repeat"
  | "trailing-backslash"
  | "bad-quantifier"
  | "bad-brace"
  | "bad-group-name"
  | "duplicate-group-name"
  | "bad-escape"
  | "bad-group"
  | "other";

export interface FindAndReplaceResult {
  output: string;
  /** Matches found, including ones skipped because of firstOnly. */
  matchCount: number;
  /** Matches actually rewritten. */
  replacements: number;
  /** How many distinct lines contain at least one replacement. */
  linesAffected: number;
  valid: boolean;
  /** The reason a pattern was rejected, without the engine's "Invalid regular expression: /…/flags:" prefix. */
  error: string;
  /** A stable code for the reason, so the page can say it in the reader's language. */
  errorCode: RegexErrorCode;
  /** True when the match cap was hit and scanning stopped early. */
  limitReached: boolean;
  /** False when the pattern only compiled without the Unicode flag. */
  unicode: boolean;
  /** Positions of the first MAX_MARKS replacements in the output, for highlighting. */
  marks: ReplaceMark[];
}

export interface ReplacePair {
  find: string;
  replace: string;
  /** 1-based line of the list this pair came from. */
  line: number;
}

export type ListIssueCode = "no-separator" | "empty-find" | "duplicate" | "too-many";

export interface ListIssue {
  line: number;
  code: ListIssueCode;
  /** The line as typed (for "duplicate": the repeated search text). */
  text: string;
}

export interface ParsedList {
  pairs: ReplacePair[];
  issues: ListIssue[];
}

export interface ReplaceListResult extends FindAndReplaceResult {
  pairs: ReplacePair[];
  issues: ListIssue[];
  /** Matches per pair, in the order of `pairs`. */
  pairCounts: number[];
}

export const MAX_MATCHES = 100_000;
export const MAX_MARKS = 5_000;
export const MAX_PAIRS = 2_000;

/** Letters, digits and underscore in any script — not the ASCII-only \w. */
const WORD_CHAR = /[\p{L}\p{N}_]/u;
const WORD_CLASS = "[\\p{L}\\p{N}_]";
/** "Not between two word characters": true at both ends of a whole word. */
const EDGE = `(?!(?<=${WORD_CLASS})${WORD_CLASS})`;

function baseResult(text: string): FindAndReplaceResult {
  return {
    output: text,
    matchCount: 0,
    replacements: 0,
    linesAffected: 0,
    valid: true,
    error: "",
    errorCode: "",
    limitReached: false,
    unicode: true,
    marks: [],
  };
}

export function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Read \n, \t, \r and \\ in a replacement as a line break, a tab, a carriage return and one
 * backslash, and \1 to \9 (the Notepad++, sed and Word way) as $1 to $9. Any other
 * backslash is kept as typed.
 */
export function unescapeReplacement(template: string): string {
  if (!template.includes("\\")) return template;
  return template.replace(/\\([ntr\\1-9])/g, (_, c: string) => {
    if (c === "n") return "\n";
    if (c === "t") return "\t";
    if (c === "r") return "\r";
    if (c === "\\") return "\\";
    return `$${c}`;
  });
}

const ERROR_RULES: [RegExp, RegexErrorCode][] = [
  [/unterminated group|unterminated parenthetical|missing \)/i, "unclosed-group"],
  [/unmatched|unbalanced/i, "unmatched-paren"],
  [/(unterminated|missing terminating|unclosed).*(character class|\])/i, "unclosed-class"],
  [/range out of order|invalid range|bad range/i, "bad-range"],
  [/nothing to repeat/i, "nothing-to-repeat"],
  [/at end of pattern/i, "trailing-backslash"],
  [/numbers out of order|quantifier.*out of order/i, "bad-quantifier"],
  [/lone quantifier|incomplete quantifier|raw brace|brace/i, "bad-brace"],
  [/duplicate.*(name|group)/i, "duplicate-group-name"],
  [
    /(capture group name|group specifier name|group name|named (reference|capture))/i,
    "bad-group-name",
  ],
  [/escape|property name|\\[cuxpk]/i, "bad-escape"],
  [/invalid group|regexp group/i, "bad-group"],
];

/**
 * Turn a RegExp SyntaxError message from V8, SpiderMonkey or JavaScriptCore into a code and
 * the bare reason ("Invalid regular expression: /(a/gimu: Unterminated group" →
 * { code: "unclosed-group", reason: "Unterminated group" }).
 */
export function classifyRegexError(message: string): { code: RegexErrorCode; reason: string } {
  let reason = message.trim();
  // V8: "Invalid regular expression: /src/flags: Reason". The source may contain ": ".
  const v8 = /^Invalid regular expression: \/[\s\S]*\/[a-z]*: ([^:]+)$/.exec(reason);
  if (v8) reason = v8[1];
  else reason = reason.replace(/^(SyntaxError: )?(Invalid regular expression: )?/i, "");
  reason = reason.replace(/ in regular expression$/i, "").trim();
  for (const [test, code] of ERROR_RULES) {
    if (test.test(reason)) return { code, reason };
  }
  return { code: "other", reason };
}

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && WORD_CHAR.test(char);
}

/** Same rule as \b, but Unicode-aware, so Cyrillic and accented words bound correctly. */
function atWordBoundary(text: string, start: number, matched: string): boolean {
  if (!matched) return true;
  const end = start + matched.length;
  if (isWordChar(matched[0]) && isWordChar(text[start - 1])) return false;
  if (isWordChar(matched[matched.length - 1]) && isWordChar(text[end])) return false;
  return true;
}

/**
 * Mirror the capitalisation of the match onto the replacement:
 * ALL CAPS stays all caps, Capitalised stays capitalised, lower stays lower.
 */
function matchCase(matched: string, replacement: string): string {
  if (!matched || !replacement) return replacement;

  const upper = matched.toUpperCase();
  const lower = matched.toLowerCase();

  if (upper === lower) return replacement;
  if (matched === lower) return replacement.toLowerCase();
  if (matched === upper && matched.length > 1) return replacement.toUpperCase();
  if (matched[0] === upper[0] && matched.slice(1) === lower.slice(1)) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/** Expand $1, $<name>, $&, $`, $' and $$ the way String.prototype.replace does. */
function expandReplacement(template: string, match: RegExpExecArray, input: string): string {
  if (!template.includes("$")) return template;

  const groupCount = match.length - 1;

  return template.replace(
    /\$(\$|&|`|'|<([^>]*)>|\d{1,2})/g,
    (whole, token: string, name?: string) => {
      if (token === "$") return "$";
      if (token === "&") return match[0];
      if (token === "`") return input.slice(0, match.index);
      if (token === "'") return input.slice(match.index + match[0].length);
      if (name !== undefined) return match.groups?.[name] ?? "";

      const index = Number.parseInt(token, 10);
      if (index >= 1 && index <= groupCount) return match[index] ?? "";
      if (token.length === 2) {
        const single = Number.parseInt(token[0], 10);
        if (single >= 1 && single <= groupCount) return `${match[single] ?? ""}${token[1]}`;
      }
      return whole;
    },
  );
}

interface Compiled {
  regex: RegExp;
  unicode: boolean;
  /** Whole-word is already enforced inside the pattern by lookarounds. */
  edgesInPattern: boolean;
}

type CompileOutcome = { ok: true; compiled: Compiled } | { ok: false; message: string };

/**
 * Compile with the Unicode flag; fall back to legacy mode when the pattern is only valid
 * there. With whole word on, the word edges go into the pattern itself, so the engine can
 * try a shorter alternative or a later start when the longest hit is glued to a word.
 */
function compile(source: string, caseSensitive: boolean, wholeWord: boolean): CompileOutcome {
  const flags = `gm${caseSensitive ? "" : "i"}`;
  let unicodeError = "";
  try {
    const plain = new RegExp(source, `${flags}u`);
    if (wholeWord) {
      try {
        const regex = new RegExp(`${EDGE}(?:${source})${EDGE}`, `${flags}u`);
        return { ok: true, compiled: { regex, unicode: true, edgesInPattern: true } };
      } catch {
        // A browser without lookbehind: check the edges after each match instead.
      }
    }
    return { ok: true, compiled: { regex: plain, unicode: true, edgesInPattern: false } };
  } catch (error) {
    unicodeError = (error as Error).message;
  }
  try {
    const regex = new RegExp(source, flags);
    return { ok: true, compiled: { regex, unicode: false, edgesInPattern: false } };
  } catch (error) {
    return { ok: false, message: (error as Error).message || unicodeError };
  }
}

function invalid(text: string, message: string): FindAndReplaceResult {
  const { code, reason } = classifyRegexError(message);
  return { ...baseResult(text), valid: false, error: reason, errorCode: code };
}

interface ScanHooks {
  /** The replacement for this match, or null to leave it (firstOnly per pair). */
  replacement(match: RegExpExecArray): string | null;
}

function scan(
  text: string,
  compiled: Compiled,
  options: FindAndReplaceOptions,
  hooks: ScanHooks,
): FindAndReplaceResult {
  const { regex } = compiled;
  const checkEdges = options.wholeWord === true && !compiled.edgesInPattern;

  // Match indices only ever move forward, so line numbers can be counted in one pass.
  let scanPos = 0;
  let scanLine = 0;
  const lineAt = (index: number): number => {
    while (scanPos < index) {
      if (text.charCodeAt(scanPos) === 10) scanLine++;
      scanPos++;
    }
    return scanLine;
  };

  const affectedLines = new Set<number>();
  const parts: string[] = [];
  let outLength = 0;
  const marks: ReplaceMark[] = [];
  let lastEnd = 0;
  let matchCount = 0;
  let replacements = 0;
  let limitReached = false;

  regex.lastIndex = 0;
  let match = regex.exec(text);
  while (match !== null) {
    const matched = match[0];

    if (!checkEdges || atWordBoundary(text, match.index, matched)) {
      matchCount++;

      const raw = hooks.replacement(match);
      if (raw !== null) {
        const value = options.preserveCase ? matchCase(matched, raw) : raw;
        const before = text.slice(lastEnd, match.index);
        parts.push(before, value);
        outLength += before.length;
        if (marks.length < MAX_MARKS) {
          marks.push({ start: outLength, end: outLength + value.length });
        }
        outLength += value.length;
        lastEnd = match.index + matched.length;
        replacements++;
        affectedLines.add(lineAt(match.index));
      }

      if (matchCount >= MAX_MATCHES) {
        limitReached = true;
        break;
      }
    }

    // A zero-length match leaves lastIndex where it is, which would loop forever.
    // In Unicode mode step over a whole surrogate pair, never into its middle.
    if (matched.length === 0) {
      const at = regex.lastIndex;
      const code = text.charCodeAt(at);
      const pair =
        compiled.unicode &&
        code >= 0xd800 &&
        code <= 0xdbff &&
        (text.charCodeAt(at + 1) & 0xfc00) === 0xdc00;
      regex.lastIndex = at + (pair ? 2 : 1);
      if (regex.lastIndex > text.length) break;
    }

    match = regex.exec(text);
  }

  parts.push(text.slice(lastEnd));

  return {
    ...baseResult(""),
    output: parts.join(""),
    matchCount,
    replacements,
    linesAffected: affectedLines.size,
    limitReached,
    unicode: compiled.unicode,
    marks,
  };
}

export function findAndReplace(
  text: string,
  find: string,
  replace: string,
  options: FindAndReplaceOptions = {},
): FindAndReplaceResult {
  if (!text || !find) {
    // Still report a bad pattern while the text box is empty.
    if (find && options.useRegex) {
      const check = compile(find, true, false);
      if (!check.ok) return invalid(text ?? "", check.message);
    }
    return baseResult(text ?? "");
  }

  const source = options.useRegex ? find : escapeRegExp(find);
  const outcome = compile(source, options.caseSensitive === true, options.wholeWord === true);
  if (!outcome.ok) return invalid(text, outcome.message);

  const template = options.useRegex ? unescapeReplacement(replace) : replace;
  let done = 0;
  return scan(text, outcome.compiled, options, {
    replacement(match) {
      if (options.firstOnly && done > 0) return null;
      done++;
      return options.useRegex ? expandReplacement(template, match, text) : template;
    },
  });
}

/**
 * Parse a replacement list: one pair per line, the search text and its replacement
 * separated by a tab (two columns pasted from a spreadsheet), "=>" or "→". Spaces around
 * "=>" and "→" are trimmed; an empty right side deletes the word. Blank lines are skipped.
 */
export function parseReplaceList(source: string, caseSensitive = false): ParsedList {
  const pairs: ReplacePair[] = [];
  const issues: ListIssue[] = [];
  const seen = new Map<string, number>();
  const lines = source.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, "");
    if (line.trim() === "") continue;

    let find: string;
    let replace: string;
    const tab = line.indexOf("\t");
    if (tab >= 0) {
      find = line.slice(0, tab);
      replace = line.slice(tab + 1);
    } else {
      const sep = /\s*(=>|→)\s*/.exec(line);
      if (!sep) {
        issues.push({ line: i + 1, code: "no-separator", text: line });
        continue;
      }
      find = line.slice(0, sep.index).replace(/^\s+/, "");
      replace = line.slice(sep.index + sep[0].length).replace(/\s+$/, "");
    }

    if (find === "") {
      issues.push({ line: i + 1, code: "empty-find", text: line });
      continue;
    }
    const key = caseSensitive ? find : find.toLowerCase();
    if (seen.has(key)) {
      issues.push({ line: i + 1, code: "duplicate", text: find });
      continue;
    }
    if (pairs.length >= MAX_PAIRS) {
      issues.push({ line: i + 1, code: "too-many", text: find });
      break;
    }
    seen.set(key, pairs.length);
    pairs.push({ find, replace, line: i + 1 });
  }

  return { pairs, issues };
}

/**
 * Replace every pair of a list in one pass over the text. Where two search texts start at
 * the same place the longer one wins ("New York" before "New"), and text that was just
 * inserted is never searched again, so a list can swap two words.
 */
export function replaceList(
  text: string,
  list: string,
  options: FindAndReplaceOptions = {},
): ReplaceListResult {
  const { pairs, issues } = parseReplaceList(list, options.caseSensitive === true);
  const pairCounts = pairs.map(() => 0);
  const empty = (): ReplaceListResult => ({
    ...baseResult(text ?? ""),
    pairs,
    issues,
    pairCounts,
  });
  if (!text || pairs.length === 0) return empty();

  // Longest first, so an alternation tries "New York" before "New".
  const order = pairs.map((_, i) => i).sort((a, b) => pairs[b].find.length - pairs[a].find.length);
  const source = order.map((i) => `(${escapeRegExp(pairs[i].find)})`).join("|");
  const outcome = compile(source, options.caseSensitive === true, options.wholeWord === true);
  if (!outcome.ok) return { ...empty(), ...invalid(text, outcome.message) };

  const result = scan(text, outcome.compiled, options, {
    replacement(match) {
      let group = 1;
      while (group < match.length && match[group] === undefined) group++;
      const pairIndex = order[group - 1];
      if (pairIndex === undefined) return null;
      pairCounts[pairIndex]++;
      if (options.firstOnly && pairCounts[pairIndex] > 1) return null;
      return pairs[pairIndex].replace;
    },
  });
  return { ...result, pairs, issues, pairCounts };
}
