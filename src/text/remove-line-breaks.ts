/**
 * Removes hard line breaks from text: all of them, or only inside paragraphs (a blank line ends
 * a paragraph). Lines are trimmed and joined with a chosen separator. A word split by a hyphen
 * at a line end is put back together, and list items can stay on their own lines.
 *
 * Every Unicode line break counts: LF, CR, CRLF, vertical tab, form feed, NEL (U+0085), line
 * separator (U+2028) and paragraph separator (U+2029).
 */

export type RemoveLineBreaksMode = "all" | "paragraphs";

export interface RemoveLineBreaksOptions {
  mode: RemoveLineBreaksMode;
  /** What replaces a removed line break. */
  separator: string;
  /** Join "docu-\nment" into "document" (on by default). */
  rejoinHyphens: boolean;
  /** In paragraph mode, a line that starts with a list marker starts a new line in the output. */
  keepLists: boolean;
  /** Turn runs of spaces and tabs inside a line into one space. */
  collapseSpaces: boolean;
}

export interface RemoveLineBreaksResult {
  output: string;
  /** Lines in the input; one line break at the very end does not start a new line. */
  inputLines: number;
  /** Line breaks in the input minus line breaks left in the output. */
  breaksRemoved: number;
  outputCharacters: number;
  /** Words split by a hyphen at a line end that were joined without the hyphen. */
  hyphensRejoined: number;
  /** Hyphens at a line end that were kept, the two parts joined with no space (Rolls-Royce). */
  hyphensKept: number;
  /** Paragraphs in the output (paragraph mode; 1 in "all" mode when there is text). */
  paragraphs: number;
  /** List items kept on their own lines (paragraph mode with keepLists). */
  listItems: number;
}

export const DEFAULT_OPTIONS: RemoveLineBreaksOptions = {
  mode: "paragraphs",
  separator: " ",
  rejoinHyphens: true,
  keepLists: true,
  collapseSpaces: false,
};

/** Every character sequence treated as one line break. */
const LINE_BREAK = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/g;

/** Hyphen characters that can end a line inside a word: hyphen-minus, hyphen, soft hyphen. */
const SOFT_HYPHEN = "\u00ad";
const HYPHENS = new Set(["-", "\u2010", SOFT_HYPHEN]);
const MAX_WORD = 64;

/**
 * List markers at the start of a line: a bullet or a dash followed by a space, "1." / "1)" /
 * "(1)" with one to three digits, or a single letter with a closing parenthesis ("a)", "б)").
 * "A. Smith" and "2019. Then" are not list markers.
 */
const LIST_MARKER =
  /^(?:[-*+–—]\s|[•·▪◦‣●○■□✓✔]\s?|\(?\d{1,3}[.)]\s|\(\d{1,3}\)\s|\(?[a-zа-яё]\)\s)/iu;

/** Bullets, dashes and numbers that start a list item, for the page that documents them. */
export const LIST_MARKER_EXAMPLES = ["-", "*", "•", "–", "—", "1.", "1)", "(1)", "a)", "б)"];

/**
 * Russian particles written with a hyphen: "кто-нибудь", "что-либо", "где-то".
 * When one of these meets the hyphen at a line end, the hyphen is part of the word.
 */
const RU_HYPHEN_PARTICLES = new Set(["либо", "нибудь"]);
/** Pronouns and adverbs that take "-то"; "мес-\nто" is a split "место", "где-\nто" is not. */
const RU_TO_HOSTS = new Set([
  "кто",
  "кого",
  "кому",
  "кем",
  "ком",
  "что",
  "чего",
  "чему",
  "чем",
  "чём",
  "где",
  "куда",
  "откуда",
  "когда",
  "как",
  "какой",
  "какая",
  "какое",
  "какие",
  "какого",
  "какому",
  "каким",
  "каком",
  "какую",
  "каких",
  "чей",
  "чья",
  "чьё",
  "чьи",
  "почему",
  "зачем",
  "отчего",
  "сколько",
  "так",
]);

/** Prefixes that keep their hyphen whatever follows: "северо-запад", "юго-восток". */
const KEEP_AFTER = new Set(["кое", "кой", "северо", "юго"]);
/** Whole pairs written with a hyphen: "из-за", "во-первых", "всё-таки". */
const KEEP_PAIRS = new Set([
  "из-за",
  "из-под",
  "во-первых",
  "во-вторых",
  "в-третьих",
  "в-четвёртых",
  "всё-таки",
  "все-таки",
  "так-таки",
  "ну-ка",
]);
/** "по-новому", "по-моему": adverbs in -ому/-ему; "по-тому" is a split "потому". */
const PO_ADVERBS = new Set([
  "моему",
  "твоему",
  "своему",
  "нашему",
  "вашему",
  "другому",
  "новому",
  "старому",
  "прежнему",
  "хорошему",
  "разному",
  "иному",
  "всякому",
  "настоящему",
  "простому",
  "честному",
  "русски",
]);
/** "по-русски", "по-немецки", "по-дружески", "по-волчьи"; "по-иски" and "по-лоски" are not. */
const PO_ADVERB_ENDING = /(?:[бвгджзклмнпрстфхцчшщ]ски|цки|ески|ьи)$/u;
/** English "self-evident", "well-known": kept unless the rest is a suffix ("selfish"). */
const EN_KEEP_AFTER = new Set(["self", "well"]);
const EN_SUFFIXES = new Set(["ish", "ishly", "ishness", "less", "lessly", "ness"]);

const LETTER = /[\p{L}\p{M}]/u;
const UPPER = /^\p{Lu}/u;
const DIGIT = /^\p{Nd}/u;
const WORD_BEFORE_HYPHEN = /([\p{L}\p{M}\p{Nd}]+)([-\u2010\u00ad])$/u;
const WORD_AT_START = /^[\p{L}\p{M}\p{Nd}]+/u;
// Matches every word, hyphenated or not, so each run of letters is read once (linear time).
const WORD_OR_COMPOUND = /[\p{L}\p{M}]+(?:[-\u2010][\p{L}\p{M}]+)*/gu;

/** Splits text on every kind of line break. */
export function splitLines(text: string): string[] {
  return text.replace(LINE_BREAK, "\n").split("\n");
}

/** Number of lines; one break at the very end does not start a new line. */
export function countLines(text: string): number {
  if (text === "") return 0;
  const lines = splitLines(text);
  return lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
}

export function removeLineBreaks(
  text: string,
  options: Partial<RemoveLineBreaksOptions> = {},
): RemoveLineBreaksResult {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const normalized = text.replace(LINE_BREAK, "\n");

  if (!normalized.trim()) {
    return {
      output: "",
      inputLines: 0,
      breaksRemoved: 0,
      outputCharacters: 0,
      hyphensRejoined: 0,
      hyphensKept: 0,
      paragraphs: 0,
      listItems: 0,
    };
  }

  const known = opts.rejoinHyphens ? hyphenatedWords(normalized) : new Set<string>();
  const stats = { rejoined: 0, kept: 0, listItems: 0 };

  // Paragraphs first in both modes, so a hyphen never joins words across a blank line.
  const paragraphs: string[][] = [];
  let current: string[] = [];
  for (const raw of normalized.split("\n")) {
    const line = opts.collapseSpaces ? raw.replace(/[ \t]+/g, " ").trim() : raw.trim();
    if (line === "") {
      if (current.length) paragraphs.push(current);
      current = [];
    } else {
      current.push(line);
    }
  }
  if (current.length) paragraphs.push(current);

  let output: string;
  if (opts.mode === "paragraphs") {
    output = paragraphs
      .map((lines) => {
        const items = opts.keepLists ? splitListItems(lines) : [lines];
        if (opts.keepLists) {
          stats.listItems += items.filter((item) => LIST_MARKER.test(item[0])).length;
        }
        return items.map((item) => joinLines(item, opts, known, stats)).join("\n");
      })
      .join("\n\n");
  } else {
    output = paragraphs.map((lines) => joinLines(lines, opts, known, stats)).join(opts.separator);
  }

  return {
    output,
    inputLines: countLines(normalized),
    breaksRemoved: countNewlines(normalized) - countNewlines(output),
    outputCharacters: output.length,
    hyphensRejoined: stats.rejoined,
    hyphensKept: stats.kept,
    paragraphs: opts.mode === "paragraphs" ? paragraphs.length : 1,
    listItems: stats.listItems,
  };
}

/** Starts a new item at every line that begins with a list marker. */
function splitListItems(lines: string[]): string[][] {
  const items: string[][] = [];
  for (const line of lines) {
    if (items.length === 0 || LIST_MARKER.test(line)) items.push([line]);
    else items[items.length - 1].push(line);
  }
  return items;
}

function joinLines(
  lines: string[],
  opts: RemoveLineBreaksOptions,
  known: Set<string>,
  stats: { rejoined: number; kept: number },
): string {
  // Pieces, not one growing string: slicing a long concatenation copies it every time.
  const pieces = [lines[0]];
  for (let i = 1; i < lines.length; i++) {
    const next = lines[i];
    // The joined text ends exactly as the previous line does, so only that line is looked at.
    const join = opts.rejoinHyphens ? hyphenJoin(lines[i - 1], next, known) : "none";
    if (join === "drop") {
      const last = pieces.length - 1;
      pieces[last] = pieces[last].slice(0, -1);
      stats.rejoined += 1;
    } else if (join === "keep") {
      stats.kept += 1;
    } else {
      pieces.push(opts.separator);
    }
    pieces.push(next);
  }
  return pieces.join("");
}

/**
 * How a line ending in a hyphen joins the next line:
 * - "drop": a word split in two ("docu-" + "ment" → "document"); a soft hyphen is always dropped;
 * - "keep": a hyphenated word or range ("Rolls-" + "Royce", "2019-" + "2020", "кто-" + "нибудь",
 *   or a word written with the hyphen elsewhere in the same text);
 * - "none": no hyphen at the end of a word, join with the separator.
 */
function hyphenJoin(prev: string, next: string, known: Set<string>): "drop" | "keep" | "none" {
  if (!HYPHENS.has(prev[prev.length - 1])) return "none";
  // Words longer than this are not words; the bound keeps a huge one-word line linear.
  const before = WORD_BEFORE_HYPHEN.exec(prev.slice(-MAX_WORD));
  const after = WORD_AT_START.exec(next.slice(0, MAX_WORD));
  if (!before || !after) return "none";
  const left = before[1];
  const hyphen = before[2];
  const right = after[0];
  const lastChar = left[left.length - 1];
  if (hyphen === SOFT_HYPHEN) return LETTER.test(right[0]) ? "drop" : "none";
  // A number on either side is a range or a compound: "2019-2020", "10-year", "COVID-19".
  if (DIGIT.test(right) || !LETTER.test(lastChar)) return "keep";
  if (UPPER.test(right)) return "keep";
  const l = left.toLowerCase();
  const r = right.toLowerCase();
  if (known.has(`${l}-${r}`) || KEEP_PAIRS.has(`${l}-${r}`)) return "keep";
  if (RU_HYPHEN_PARTICLES.has(r) || KEEP_AFTER.has(l)) return "keep";
  if (r === "то" && RU_TO_HOSTS.has(l)) return "keep";
  if (l === "по" && (PO_ADVERBS.has(r) || PO_ADVERB_ENDING.test(r))) return "keep";
  if (EN_KEEP_AFTER.has(l) && !EN_SUFFIXES.has(r)) return "keep";
  return "drop";
}

/** Every pair of words written with a hyphen inside one line ("self-evident"), lower case. */
function hyphenatedWords(text: string): Set<string> {
  const set = new Set<string>();
  for (const m of text.matchAll(WORD_OR_COMPOUND)) {
    if (!/[-\u2010]/.test(m[0])) continue;
    const parts = m[0].toLowerCase().split(/[-\u2010]/);
    for (let i = 1; i < parts.length; i++) set.add(`${parts[i - 1]}-${parts[i]}`);
  }
  return set;
}

function countNewlines(text: string): number {
  let count = 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) count += 1;
  return count;
}
