/**
 * Counting rules shared by the word counter and the character counter, so the two
 * tools print the same totals for the same text. One pass over the code points:
 * a 1 MB text is tallied in a few milliseconds, so both counters can recount on
 * every keystroke.
 *
 * - `tallyCharacters` counts Unicode code points (what X/Twitter and most platform
 *   limits count): 👋 is one, 👋🏽 is two (hand + skin tone). The character counter
 *   prints that figure; {@link countVisibleCharacters} gives what a reader sees.
 * - Whitespace is whatever `\s` matches with the `u` flag, NBSP and thin spaces included.
 * - Punctuation is everything that is neither a letter, a decimal digit, whitespace nor
 *   a combining mark (the stress in "моло́ко" belongs to its letter).
 */

import { segmentGraphemes } from "../_graphemes.js";
import {
  ABBR_BEFORE,
  ABBR_CAPITAL,
  ABBR_MAX,
  ABBR_MAYBE,
  ABBR_NUMBER_SIGN,
  ABBR_TITLE,
  AFTER_TIME,
  SENTENCE_OPENERS,
} from "./_abbreviations.js";

export interface CharacterTally {
  /** Unicode code points. */
  characters: number;
  charactersNoSpaces: number;
  letters: number;
  /** Letters in the Cyrillic script. */
  cyrillic: number;
  /** Letters in the Latin script. */
  latin: number;
  digits: number;
  spaces: number;
  /** Everything that is neither letter, digit, whitespace nor combining mark. */
  punctuation: number;
}

const SPACE = 0;
const DIGIT = 1;
const LATIN = 2;
const CYRILLIC = 3;
const LETTER = 4;
const OTHER = 5;
/** A combining mark (\p{M}): part of the character before it, never punctuation. */
const MARK = 6;
type Kind = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const kindCache = new Map<number, Kind>();

/** Classifies a non-ASCII code point with the same Unicode classes the counters always used. */
function classifySlow(cp: number): Kind {
  const cached = kindCache.get(cp);
  if (cached !== undefined) return cached;
  const ch = String.fromCodePoint(cp);
  let kind: Kind;
  if (/\p{L}/u.test(ch)) {
    kind = /\p{Script=Cyrillic}/u.test(ch)
      ? CYRILLIC
      : /\p{Script=Latin}/u.test(ch)
        ? LATIN
        : LETTER;
  } else if (/\p{Nd}/u.test(ch)) kind = DIGIT;
  else if (/\s/u.test(ch)) kind = SPACE;
  else if (/\p{M}/u.test(ch)) kind = MARK;
  else kind = OTHER;
  kindCache.set(cp, kind);
  return kind;
}

export function tallyCharacters(text: string): CharacterTally {
  let characters = 0;
  let cyrillic = 0;
  let latin = 0;
  let otherLetters = 0;
  let digits = 0;
  let spaces = 0;
  let punctuation = 0;

  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < text.length) {
      const lo = text.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = (cp - 0xd800) * 0x400 + (lo - 0xdc00) + 0x10000;
        i++;
      }
    }
    characters++;
    let kind: Kind;
    if (cp < 0x80) {
      if (cp === 32 || (cp >= 9 && cp <= 13)) kind = SPACE;
      else if (cp >= 48 && cp <= 57) kind = DIGIT;
      else if ((cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122)) kind = LATIN;
      else kind = OTHER;
    } else if ((cp >= 0x410 && cp <= 0x44f) || cp === 0x401 || cp === 0x451) {
      kind = CYRILLIC;
    } else {
      kind = classifySlow(cp);
    }
    switch (kind) {
      case SPACE:
        spaces++;
        break;
      case DIGIT:
        digits++;
        break;
      case LATIN:
        latin++;
        break;
      case CYRILLIC:
        cyrillic++;
        break;
      case LETTER:
        otherLetters++;
        break;
      case MARK:
        break;
      default:
        punctuation++;
    }
  }

  return {
    characters,
    charactersNoSpaces: characters - spaces,
    letters: latin + cyrillic + otherLetters,
    cyrillic,
    latin,
    digits,
    spaces,
    punctuation,
  };
}

export interface VisibleCharacters {
  /** Grapheme clusters: 👋🏽, a ZWJ family, a flag and "é" as e + U+0301 are one each. */
  characters: number;
  /** Clusters that are not whitespace (CR LF is one cluster). */
  charactersNoSpaces: number;
}

/**
 * A UTF-16 unit that is always a cluster of its own next to another simple unit:
 * Latin up to U+02FF and Cyrillic outside its combining marks (U+0483–U+0489). Only
 * the next unit can join it (a combining accent after "e"), and that one is not simple.
 */
function isSimple(c: number): boolean {
  return c < 0x300 || (c >= 0x400 && c <= 0x52f && (c < 0x483 || c > 0x489));
}

/** Whitespace in the simple range: tab to CR, space, NEL and NBSP. */
function isSimpleSpace(c: number): boolean {
  return c === 32 || (c >= 9 && c <= 13) || c === 0x85 || c === 0xa0;
}

/**
 * Characters as a reader counts them: one per grapheme cluster. Runs of simple
 * Latin/Cyrillic text are counted unit by unit; only the stretches around anything
 * else (emoji, combining marks, other scripts) go through the grapheme segmenter, so
 * a 1 MB text still counts on every keystroke.
 */
export function countVisibleCharacters(text: string): VisibleCharacters {
  if (!text) return { characters: 0, charactersNoSpaces: 0 };
  let characters = 0;
  let spaces = 0;
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (isSimple(c)) {
      characters++;
      if (isSimpleSpace(c)) spaces++;
      // CR LF is one cluster.
      i += c === 13 && text.charCodeAt(i + 1) === 10 ? 2 : 1;
      continue;
    }
    // A run of non-simple units, segmented together with the simple unit before it
    // (already counted), which a combining mark or modifier may attach to.
    let j = i + 1;
    while (j < n && !isSimple(text.charCodeAt(j))) j++;
    const from = i > 0 ? i - 1 : 0;
    const clusters = segmentGraphemes(text.slice(from, j));
    if (from < i) {
      // The first cluster holds the already-counted unit.
      const first = clusters.shift() ?? "";
      if (isSimpleSpace(text.charCodeAt(from)) && !/^\s+$/u.test(first)) spaces--;
    }
    for (const g of clusters) {
      characters++;
      if (/^\s+$/u.test(g)) spaces++;
    }
    i = j;
  }
  return { characters, charactersNoSpaces: characters - spaces };
}

/** Scripts written without spaces between words. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;

/** Whether most letters of a text belong to a script that puts no spaces between words. */
export function isUnspacedText(text: string, tally: CharacterTally): boolean {
  const half = tally.letters / 2;
  if (tally.letters - tally.latin - tally.cyrillic <= half) return false;
  let letters = 0;
  for (const m of text.matchAll(UNSPACED)) {
    if (/\p{L}/u.test(m[0])) letters++;
    if (letters > half) return true;
  }
  return false;
}

/** Words are runs of non-whitespace: "state-of-the-art" is one, "1 200" is two. */
export function splitWords(text: string): string[] {
  const out: string[] = [];
  let from = -1;
  for (let i = 0; i < text.length; i++) {
    if (!isSpaceCode(text.charCodeAt(i))) {
      if (from < 0) from = i;
    } else if (from >= 0) {
      out.push(text.slice(from, i));
      from = -1;
    }
  }
  if (from >= 0) out.push(text.slice(from));
  return out;
}

/** A sentence as a range of the text, without the mark that ends it. */
export interface SentenceRange {
  start: number;
  /** End of the sentence text, before its final mark. */
  end: number;
}

/** А–я, Ё and ё. */
const isBasicCyrillic = (c: number) => (c >= 0x410 && c <= 0x44f) || c === 0x401 || c === 0x451;
/** ASCII and basic Cyrillic letters. */
const isLetterCode = (c: number) =>
  (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || isBasicCyrillic(c);
/** The same and ASCII digits. */
const isWordCode = (c: number) => (c >= 48 && c <= 57) || isLetterCode(c);
/** What `\s` matches, by code. */
const isSpaceCode = (c: number) =>
  c <= 32
    ? c === 32 || (c >= 9 && c <= 13)
    : c === 0xa0 || (c >= 0x1680 && /\s/.test(String.fromCharCode(c)));

const WORD_POINT = /^[\p{L}\p{Nd}]/u;

/**
 * A word without the marks at both ends ("(don't)," → "don't"). Marks inside are walked once,
 * so a token like "a", 50,000 hyphens and "b" costs nothing special.
 */
export function trimMarks(word: string): string {
  let from = 0;
  let to = word.length;
  while (from < to && !WORD_POINT.test(String.fromCodePoint(word.codePointAt(from) ?? 0))) {
    from += (word.codePointAt(from) ?? 0) > 0xffff ? 2 : 1;
  }
  while (to > from) {
    const low = word.charCodeAt(to - 1);
    const pair = low >= 0xdc00 && low <= 0xdfff && to - 2 >= from;
    if (WORD_POINT.test(word.slice(pair ? to - 2 : to - 1, to))) break;
    to -= pair ? 2 : 1;
  }
  return word.slice(from, to);
}

/** Full-width, Arabic and Indic marks need no space after them and end a sentence anyway. */
const TERMINATORS = /[.!?…。！？؟۔।]+/g;
const CLOSERS = /[»”’"')\]」』）]*/y;
const SCRIPT_MARK = /[。！？؟۔।]/;
const BLANK_LINE = /\n[^\S\n]*\n/;
/** What a price or a quantity starts with ("approx. $5"). */
const SIGN = /[$€£¥₽№#~≈±%&]/;
const isLetter = (ch: string) =>
  isLetterCode(ch.charCodeAt(0)) || (ch > "\x7f" && /\p{L}/u.test(ch));
const isLower = (ch: string) => ch !== "" && ch === ch.toLowerCase() && ch !== ch.toUpperCase();
const isUpper = (ch: string) => ch !== "" && ch !== ch.toLowerCase() && ch === ch.toUpperCase();
const isDigit = (ch: string) => ch >= "0" && ch <= "9";

/** The letters right before position i, at most 8 of them. */
function wordBefore(text: string, i: number): string {
  let from = i;
  while (from > 0 && i - from < 8 && isLetter(text[from - 1])) from--;
  return text.slice(from, i);
}

/** Letters with dots between them right before position i ("U.S", "p.m", "Ph.D"), or "". */
function dottedBefore(text: string, i: number): string {
  let from = i;
  while (from > 0 && i - from < 16 && (text[from - 1] === "." || isLetter(text[from - 1]))) from--;
  const token = text.slice(from, i);
  return /^\p{L}{1,3}(?:\.\p{L}{1,3})+$/u.test(token) ? token : "";
}

/** The lower-cased word that starts at position i, at most 12 letters of it. */
function wordAt(text: string, i: number): string {
  let to = i;
  while (to < text.length && to - i < 12 && isLetter(text[to])) to++;
  return text.slice(i, to).toLowerCase();
}

/** Where an abbreviation's sentence would go on: past a dash, quotes and brackets. */
function pastMarks(text: string, i: number): number {
  let at = i;
  while (at < text.length && (/[«„“"'([—–-]/.test(text[at]) || isSpaceCode(text.charCodeAt(at)))) {
    at++;
  }
  return at;
}

const isCapitalCode = (c: number) =>
  (c >= 65 && c <= 90) || (c >= 0x410 && c <= 0x42f) || c === 0x401;

/** Whether a word longer than any known abbreviation ends at position i. */
function isLongWordBefore(text: string, i: number): boolean {
  if (i <= ABBR_MAX) return false;
  for (let k = 1; k <= ABBR_MAX + 1; k++) if (!isLetterCode(text.charCodeAt(i - k))) return false;
  return true;
}

/** Digits right before position i that open a line: the number of a list item. */
function isListNumber(text: string, i: number): boolean {
  let from = i;
  while (from > 0 && isDigit(text[from - 1])) from--;
  if (from === i || i - from > 3) return false;
  while (from > 0 && (text[from - 1] === " " || text[from - 1] === "\t")) from--;
  return from === 0 || text[from - 1] === "\n" || text[from - 1] === "\r";
}

/**
 * Whether the dot at position `from` after a word (or a dotted group of letters) ends a
 * sentence; `next` is past the spaces.
 */
function endsAfterWord(text: string, from: number, to: number, next: number, word: string) {
  // A blank line ends what an abbreviation stands at the end of.
  if (BLANK_LINE.test(text.slice(to, Math.min(next, to + 200)))) return true;
  const at = pastMarks(text, next);
  const first = text[at] ?? "";
  const goesOn = isLower(first) || isDigit(first) || SIGN.test(first);
  const opens = () => SENTENCE_OPENERS.has(wordAt(text, at));
  const lower = word.toLowerCase();

  const dotted =
    word.length <= 3 && text[from - word.length - 1] === "." && dottedBefore(text, from);
  if (dotted) {
    if (/^(?:e\.g|i\.e)$/i.test(dotted)) return false;
    if (goesOn) return false;
    if (/^[ap]\.m$/i.test(dotted)) return !AFTER_TIME.has(wordAt(text, at));
    // "the U.S. Army", "J.R.R. Tolkien" against "in the U.S. He came back"
    if (isUpper(word)) return isUpper(first) ? opens() : true;
    return true;
  }
  if (word.length === 1) {
    // An initial ("А. С. Пушкин"); the pronoun I is not one.
    if (isUpper(word)) return word === "I" || !(isUpper(first) || isLower(first));
    // "Roe v. Wade"
    if (word === "v") return false;
    // «г. Москва» against «в 2020 г. Потом…»: a year has a number before it.
    if (lower === "г" && !/[\dIVXLC]\s*$/.test(text.slice(Math.max(0, from - 6), from - 1))) {
      return false;
    }
    return !goesOn;
  }
  if (ABBR_BEFORE.has(lower)) return false;
  if (word === "Ph" && next === to) return first !== "D";
  if (ABBR_MAYBE.has(lower)) return !goesOn;
  const digit = isDigit(first) || first === "#" || first === "№";
  if (digit && ABBR_NUMBER_SIGN.has(lower)) return false;
  if (isUpper(word[0])) {
    if (ABBR_TITLE.has(lower)) return !(goesOn || (isUpper(first) && !opens()));
    if (ABBR_CAPITAL.has(lower)) return !goesOn;
  }
  return true;
}

/** Whether the run of marks text[from, to) ends a sentence; `after` is past closing quotes. */
function endsSentence(text: string, from: number, to: number, after: number): boolean {
  let next = after;
  if (
    to === from + 1 &&
    after === to &&
    text.charCodeAt(from) === 46 &&
    isSpaceCode(text.charCodeAt(to)) &&
    isCapitalCode(text.charCodeAt(to + 1)) &&
    isLongWordBefore(text, from)
  ) {
    return true;
  }
  while (next < text.length && isSpaceCode(text.charCodeAt(next))) next++;
  if (next >= text.length) return true;
  const ch = text[next];
  if (SCRIPT_MARK.test(text[from])) {
    // 「何？」と言った: the sentence goes on after the quoted speech.
    return after === to || next > after || !isLetter(ch);
  }
  // "3.5", "belun.app", "page?id=1": a mark inside a word. "пришёл.Она" is a lost space.
  if (next === after) {
    if (isDigit(ch) || isLower(ch)) return false;
    // "U.S.-based", "Ph.D.-level"
    if (ch === "-" && after === to && isLetter(text[next + 1] ?? "")) return false;
    if (!isLetter(ch)) return /[«„“"(—–-]/.test(ch);
  }
  // What the next sentence would open with, past an opening quote or bracket.
  let opening = next;
  while (opening < text.length && /[«„“"'([]/.test(text[opening])) opening++;
  const first = text[opening] ?? "";

  const run = text.slice(from, to);
  const mark = run[0];
  if (mark === "…" || run.startsWith("..")) return !isLower(first);

  if (mark === "!" || mark === "?") {
    // «Куда?» — спросил он. / "Why?" she asked.
    const dash = /^[—–-]\s*(\S)/.exec(text.slice(next, next + 6));
    if (dash) return !isLower(dash[1]);
    return !(after > to && isLower(first));
  }

  const word = wordBefore(text, from);
  if (word === "") return !isListNumber(text, from);
  return endsAfterWord(text, from, to, next, word);
}

/**
 * Sentences end at `.`, `!`, `?` and the ellipsis character `…`; a run of them is one
 * boundary. Not a boundary: a dot inside a number, a version or an address ("3.5 kg",
 * "belun.app"), after the number of a list item, after an initial ("А. С. Пушкин") or a
 * common Russian or English abbreviation ("т. д.", "ул.", "Dr."), an ellipsis followed by a
 * lower-case letter, and the mark of quoted speech the author's words continue («Куда?» —
 * спросил он). An abbreviation followed by a capital letter ("и т. д. Потом…") ends one, and
 * after "U.S." or a title the word that follows decides: "the U.S. Army" goes on, "in the U.S.
 * He came" does not.
 */
export function findSentences(text: string): SentenceRange[] {
  const out: SentenceRange[] = [];
  let start = 0;
  let hasText = false;
  const push = (end: number) => {
    if (!hasText) return;
    let from = start;
    while (from < end && isSpaceCode(text.charCodeAt(from))) from++;
    let to = end;
    while (to > from && isSpaceCode(text.charCodeAt(to - 1))) to--;
    if (to > from) out.push({ start: from, end: to });
  };
  // A piece without a letter or a digit is not a sentence.
  const look = (from: number, to: number) => {
    for (let i = from; i < to && !hasText; i++) {
      const c = text.charCodeAt(i);
      hasText =
        isWordCode(c) ||
        (c > 0x7f && !isBasicCyrillic(c) && /[\p{L}\p{Nd}]/u.test(text.slice(i, i + 2)));
    }
  };
  TERMINATORS.lastIndex = 0;
  let looked = 0;
  for (let m = TERMINATORS.exec(text); m; m = TERMINATORS.exec(text)) {
    const to = m.index + m[0].length;
    look(looked, m.index);
    looked = to;
    let after = to;
    if (after < text.length && !isSpaceCode(text.charCodeAt(after))) {
      CLOSERS.lastIndex = to;
      after = to + (CLOSERS.exec(text)?.[0].length ?? 0);
    }
    if (!endsSentence(text, m.index, to, after)) continue;
    push(m.index);
    start = after;
    looked = after;
    hasText = false;
    TERMINATORS.lastIndex = after;
  }
  look(looked, text.length);
  push(text.length);
  return out;
}

/** The sentences of a text, without their final marks (see {@link findSentences}). */
export function splitSentences(text: string): string[] {
  return findSentences(text).map((s) => text.slice(s.start, s.end));
}

/** How many words {@link splitWords} would find in text[start, end), without making them. */
export function countWordsIn(text: string, start = 0, end = text.length): number {
  let words = 0;
  let inside = false;
  for (let i = start; i < end; i++) {
    const c = text.charCodeAt(i);
    const space = isSpaceCode(c);
    if (!space && !inside) words++;
    inside = !space;
  }
  return words;
}

/** Paragraphs are blocks separated by a blank line. */
export function countParagraphs(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\n\s*\n/).filter((p) => p.trim().length > 0).length;
}

/** Lines that have something on them; blank lines do not count. */
export function countLines(text: string): number {
  if (!text) return 0;
  return text.split(/\r\n|\r|\n/).filter((l) => l.trim().length > 0).length;
}
