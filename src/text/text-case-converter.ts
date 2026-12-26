/**
 * Changes the case of text.
 *
 * - Text styles keep every character and line break and change only letters: UPPER CASE,
 *   lower case, Sentence case, Title Case (APA rules: minor words of up to three letters stay
 *   small except first and last, acronyms stay as typed), Capitalize Each Word, aLtErNaTiNg
 *   and iNVERSE.
 * - Code styles turn every line into one name: camelCase, PascalCase, snake_case,
 *   CONSTANT_CASE and kebab-case. Any character that is not a letter or a digit separates
 *   words, an apostrophe inside a word is dropped, and existing camelCase is split with
 *   acronym runs kept together (parseHTTPResponse -> parse_http_response).
 */

export const CASE_TYPES = [
  "upper",
  "lower",
  "sentence",
  "title",
  "capitalized",
  "alternating",
  "inverse",
  "camel",
  "pascal",
  "snake",
  "constant",
  "kebab",
] as const;

export type CaseType = (typeof CASE_TYPES)[number];

/** Styles that build one identifier per line. */
export const IDENTIFIER_CASES: readonly CaseType[] = [
  "camel",
  "pascal",
  "snake",
  "constant",
  "kebab",
];

/**
 * Words Title Case keeps in lower case unless they open the title, end the line, follow a
 * colon, a dash or end punctuation: articles, conjunctions and prepositions of three letters or
 * fewer, as in the APA title-case rule ("vs" added as the short form of "versus").
 */
export const TITLE_MINOR_WORDS: readonly string[] = [
  "a",
  "an",
  "and",
  "as",
  "at",
  "but",
  "by",
  "for",
  "if",
  "in",
  "nor",
  "of",
  "off",
  "on",
  "or",
  "per",
  "so",
  "the",
  "to",
  "up",
  "via",
  "vs",
  "yet",
];

const MINOR = new Set(TITLE_MINOR_WORDS);

export interface TextCaseResult {
  output: string;
  /** Lines in the input; a line break at the very end does not start a new line. */
  lines: number;
  /** Code styles: names produced (non-empty output lines). 0 for text styles. */
  names: number;
  /** Code styles: 1-based numbers of non-blank input lines with no letter or digit (left empty). */
  emptyLines: number[];
  /** camelCase, PascalCase, snake_case, CONSTANT_CASE: 1-based lines whose name starts with a digit. */
  digitStart: number[];
}

const LINE_BREAK = /(\r\n|\n|\r)/;

/** Splits text into lines and the exact line breaks between them. */
function splitLines(text: string): { lines: string[]; breaks: string[] } {
  const parts = text.split(LINE_BREAK);
  const lines: string[] = [];
  const breaks: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 0) lines.push(parts[i]);
    else breaks.push(parts[i]);
  }
  return { lines, breaks };
}

function joinLines(lines: string[], breaks: string[]): string {
  let out = lines[0] ?? "";
  for (let i = 1; i < lines.length; i++) out += breaks[i - 1] + lines[i];
  return out;
}

function countLines(text: string): number {
  if (!text) return 0;
  const n = text.split(LINE_BREAK).length;
  const lines = (n + 1) / 2;
  return /(\r\n|\n|\r)$/.test(text) ? lines - 1 : lines;
}

/** First code point upper case, the rest as given. */
function upperFirst(word: string): string {
  const cp = word.codePointAt(0);
  if (cp === undefined) return word;
  const first = String.fromCodePoint(cp);
  return first.toUpperCase() + word.slice(first.length);
}

/** The word without its first code point. */
function afterFirst(word: string): string {
  const cp = word.codePointAt(0);
  return cp === undefined ? "" : word.slice(String.fromCodePoint(cp).length);
}

function capitalise(word: string): string {
  return upperFirst(word.toLowerCase());
}

const hasUpper = (s: string) => /\p{Lu}/u.test(s);
const hasLower = (s: string) => /\p{Ll}/u.test(s);

// A word for the text styles: letters, marks and digits, with apostrophes inside it.
const WORD = /[\p{L}\p{M}\p{N}]+(?:['’ʼ][\p{L}\p{M}\p{N}]+)*/gu;

/** Splits one line into the words of an identifier. */
export function identifierWords(line: string): string[] {
  return line
    .replace(/([\p{L}\p{N}])['’ʼ](?=[\p{L}\p{N}])/gu, "$1")
    .replace(/([\p{Ll}\p{N}]\p{M}*)(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(?=\p{Lu}\p{M}*\p{Ll})/gu, "$1 ")
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
}

function toIdentifier(words: string[], caseType: CaseType): string {
  switch (caseType) {
    case "camel":
      return words.map((w, i) => (i === 0 ? w.toLowerCase() : capitalise(w))).join("");
    case "pascal":
      return words.map(capitalise).join("");
    case "snake":
      return words.map((w) => w.toLowerCase()).join("_");
    case "constant":
      return words.map((w) => w.toUpperCase()).join("_");
    default:
      return words.map((w) => w.toLowerCase()).join("-");
  }
}

// Sentence starts: the start of a line (after spaces, opening quotes, brackets or a list
// bullet) and the first letter after . ! ? or … followed by a space. The line-start part
// never crosses a line break, so blank or bullet-only lines are each scanned once.
const SENTENCE_START =
  /(^(?:[^\S\r\n]|["'«„“‘([¡¿*•·–—-])*|[.!?…]["'’”»)\]]*\s+["'«„“‘([]*)(\p{L})/gmu;
// The English pronoun I on its own or before 'm 'll 've 'd 's, not in i.e.
const PRONOUN_I = /(?<![\p{L}\p{M}\p{N}_'’.])i(?![\p{L}\p{M}\p{N}_]|\.\p{L})/gu;

// The two-letter abbreviations with dots (e.g., i.e.) do not end a sentence.
const DOTTED_ABBR = /(?:^|[^\p{L}])\p{L}\.\p{L}$/u;

function toSentenceCase(text: string): string {
  return text
    .toLowerCase()
    .replace(
      SENTENCE_START,
      (match: string, before: string, letter: string, offset: number, all: string) =>
        before.startsWith(".") && DOTTED_ABBR.test(all.slice(Math.max(0, offset - 3), offset))
          ? match
          : before + letter.toUpperCase(),
    )
    .replace(PRONOUN_I, "I");
}

// What makes the next word open a new part of the title: a colon, a dash or end punctuation.
const TITLE_BREAK = /[:!?…—–]|\s-\s/;
// Latin abbreviations written with dots, kept in lower case inside a title.
const LATIN_ABBR = /^(?:e\.g|i\.e)\./iu;

/**
 * Whether the gap after `prev` starts a new part of the title. A dot does only when it ends a
 * real word: not after a one- or two-letter token (U.S., Dr.) or a minor word (vs.).
 */
function opensAfter(gap: string, prev: string): boolean {
  if (TITLE_BREAK.test(gap)) return true;
  if (!gap.includes(".")) return false;
  return !(/^\p{L}{1,2}$/u.test(prev) || MINOR.has(prev.toLowerCase()) || prev.includes("."));
}

function titleWord(word: string, opensPart: boolean, keepAsTyped: boolean, isLast: boolean) {
  if (keepAsTyped) return word;
  const lower = word.toLowerCase();
  if (!opensPart && !isLast && MINOR.has(lower)) return lower;
  // O'Neil, O'Brien: the letter after the apostrophe is the start of the name.
  const irish = /^([oO])(['’])(\p{L})(\p{L}+.*)$/u.exec(lower);
  if (irish && !/^[oO]['’](s|t|d|m|ll|re|ve)$/u.test(lower)) {
    return `O${irish[2]}${irish[3].toUpperCase()}${irish[4]}`;
  }
  return upperFirst(lower);
}

function titleLine(line: string): string {
  // A line typed all in capitals is read as lower case first; otherwise a word with a capital
  // after its first letter (NASA, iPhone, McDonald) is an acronym or a name and stays as typed.
  const allCaps = !hasLower(line);
  const src = allCaps ? line.toLowerCase() : line;
  const words = Array.from(src.matchAll(WORD));
  let out = "";
  let last = 0;
  let prev = "";
  for (let i = 0; i < words.length; i++) {
    const start = words[i].index ?? 0;
    if (start < last) continue; // the second letter of e.g. / i.e., already written
    const gap = src.slice(last, start);
    const opens = i === 0 || opensAfter(gap, prev);
    const abbr = LATIN_ABBR.exec(src.slice(start, start + 4));
    if (abbr) {
      const lower = abbr[0].toLowerCase();
      out += gap + (opens ? upperFirst(lower) : lower);
      last = start + 4;
      prev = lower;
      continue;
    }
    const word = words[i][0];
    // The first part of a compound (up-to-date) belongs to a major word.
    const startsCompound = !gap.endsWith("-") && /^-\p{L}/u.test(src.slice(start + word.length));
    const keep = !allCaps && hasUpper(afterFirst(word));
    out += gap + titleWord(word, opens || startsCompound, keep, i === words.length - 1);
    last = start + word.length;
    prev = word;
  }
  return out + src.slice(last);
}

function toTitleCase(text: string): string {
  const { lines, breaks } = splitLines(text);
  return joinLines(lines.map(titleLine), breaks);
}

function toCapitalizedWords(text: string): string {
  return text.replace(WORD, capitalise);
}

const isCased = (ch: string) => ch.toLowerCase() !== ch.toUpperCase();

function toAlternating(text: string): string {
  let upper = false;
  let out = "";
  for (const ch of text) {
    if (isCased(ch)) {
      out += upper ? ch.toUpperCase() : ch.toLowerCase();
      upper = !upper;
    } else out += ch;
  }
  return out;
}

function toInverse(text: string): string {
  let out = "";
  for (const ch of text) {
    if (!isCased(ch)) out += ch;
    else out += ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase();
  }
  return out;
}

function proseCase(text: string, caseType: CaseType): string {
  switch (caseType) {
    case "upper":
      return text.toUpperCase();
    case "lower":
      return text.toLowerCase();
    case "sentence":
      return toSentenceCase(text);
    case "title":
      return toTitleCase(text);
    case "capitalized":
      return toCapitalizedWords(text);
    case "alternating":
      return toAlternating(text);
    case "inverse":
      return toInverse(text);
    default:
      return text;
  }
}

export function convertCase(text: string, caseType: CaseType): TextCaseResult {
  const lines = countLines(text);
  const empty: TextCaseResult = { output: "", lines, names: 0, emptyLines: [], digitStart: [] };
  if (!text) return empty;

  if (!IDENTIFIER_CASES.includes(caseType)) {
    return { ...empty, output: proseCase(text, caseType) };
  }

  const { lines: src, breaks } = splitLines(text);
  const emptyLines: number[] = [];
  const digitStart: number[] = [];
  let names = 0;
  const out = src.map((line, i) => {
    const words = identifierWords(line);
    if (words.length === 0) {
      if (line.trim()) emptyLines.push(i + 1);
      return "";
    }
    names++;
    if (caseType !== "kebab" && /^\p{N}/u.test(words[0])) digitStart.push(i + 1);
    return toIdentifier(words, caseType);
  });
  return { output: joinLines(out, breaks), lines, names, emptyLines, digitStart };
}
