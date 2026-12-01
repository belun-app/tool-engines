/**
 * What goes into a word cloud and how often: the words of a text, its repeated phrases, whole
 * lines (survey answers), or a ready list of words with numbers.
 */

import { graphemeLength, segmentGraphemes } from "../_graphemes.js";
import type { StemLookup } from "../text/_unique-words.js";
import { pluralMap, stemMap } from "./_word-cloud-forms.js";
import { parseWeightedList } from "./_word-cloud-list.js";
import { type StopChoice, type StopLanguage, stopFilter } from "./_word-cloud-stop-words.js";

export type CloudMode = "words" | "phrases" | "lines" | "list";
export type LetterCase = "smart" | "lower" | "upper" | "typed";

export interface CloudEntry {
  word: string;
  count: number;
  /** 0–1, where 1 is the most frequent entry. */
  weight: number;
  /** What the entry is counted under; stable while the text changes. */
  key: string;
  /** The spellings counted together, most frequent first, when there are several. */
  forms?: string[];
}

export interface CloudOptions {
  mode?: CloudMode;
  /** Entries kept, by frequency. */
  maxWords?: number;
  /** Letters and digits a word needs (words mode). */
  minWordLength?: number;
  /** Which function words to drop; not used for lines and lists. */
  stops?: StopChoice;
  /** Keep tokens without a letter ("2024"). */
  numbers?: boolean;
  letterCase?: LetterCase;
  /** Count word forms together: English plurals by rule, or any form with a dictionary. */
  merge?: "none" | "plurals" | StemLookup;
  /** What the user does not want to see: words, `promo*`, or phrases (see parseExclude). */
  exclude?: readonly string[];
  /** Keys taken out one by one. */
  removed?: ReadonlySet<string>;
  /** Lines mode: an answer "tea, coffee" is two answers. */
  splitCommas?: boolean;
  /** List mode: "вода 2,5" is 2.5 of «вода» (see ListOptions). */
  decimalComma?: boolean;
  /** BCP 47 locale that breaks ties; the host's own by default. */
  locale?: string | string[];
}

export interface CloudCounts {
  entries: CloudEntry[];
  /** Words, phrases or answers counted, or the sum of the numbers of a list. */
  total: number;
  /** Different entries before the cut to `maxWords`. */
  unique: number;
  /** Languages the dropped function words belong to. */
  languages: StopLanguage[];
  /** Function words dropped, occurrences. */
  stopped: number;
  /** List mode only: what could not be used. */
  list?: { withoutNumber: number; skipped: number; header: boolean };
}

const WORD = String.raw`[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’-][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*`;
const TOKENS = new RegExp(
  String.raw`\p{Nd}+(?:[.,]\p{Nd}+)+(?![\p{L}\p{N}])|${WORD}(?:~${WORD})*`,
  "gu",
);
const HAS_MARK = /\p{M}/u;
const HAS_LETTER = /\p{L}/u;
/** Scripts written without spaces: the browser's own word splitter takes over. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** Address, hashtag and path noise. */
const LINKS = /(?:https?:\/\/|www\.)\S*/gi;
const TITLE_CASE = /^\p{Lu}[\p{Ll}\p{M}'’-]*$/u;
const unYo = (w: string): string => w.replace(/ё/g, "е").replace(/Ё/g, "Е");

/** Letters in a word as a reader counts them (graphemes), ignoring ' ’ - and ~. */
export function letterCount(word: string): number {
  const letters = word.replace(/['’~-]/g, "");
  // Fast path: without combining marks, code points are graphemes.
  return HAS_MARK.test(letters) ? graphemeLength(letters) : [...letters].length;
}

/** String comparison for the locale; an invalid locale falls back to the host default. */
export function textCompare(locale?: string | string[]): (a: string, b: string) => number {
  try {
    return new Intl.Collator(locale).compare;
  } catch {
    return new Intl.Collator().compare;
  }
}

interface Token {
  /** As written, `~` still in place. */
  text: string;
  /** Lower case. */
  low: string;
  /** Titlecased only because it opens a sentence, as far as this place can tell. */
  opening: boolean;
}

/** Is the character before `index` (spaces, quotes and brackets aside) an end of sentence? */
function opensSentence(text: string, index: number): boolean {
  for (let i = index - 1, n = 0; i >= 0 && n < 12; i--, n++) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r") return true;
    if (/[\s"'«»“”„‘’(\[*•–—-]/.test(ch)) continue;
    return /[.!?…:]/.test(ch);
  }
  return true;
}

let segmenter: Intl.Segmenter | null | undefined;
function wordSegmenter(): Intl.Segmenter | null {
  if (segmenter === undefined) {
    segmenter =
      typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
        ? new Intl.Segmenter(undefined, { granularity: "word" })
        : null;
  }
  return segmenter;
}

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(TOKENS)) {
    const raw = m[0];
    const splitter = UNSPACED.test(raw) ? wordSegmenter() : null;
    if (splitter) {
      for (const part of splitter.segment(raw)) {
        if (part.isWordLike) {
          out.push({ text: part.segment, low: part.segment.toLowerCase(), opening: false });
        }
      }
      continue;
    }
    out.push({
      text: raw,
      low: raw.toLowerCase(),
      opening: TITLE_CASE.test(raw) && opensSentence(text, m.index),
    });
  }
  return out;
}

/** A text in capitals has no names to keep: more than half of its words are all-caps. */
function isShouting(tokens: readonly Token[]): boolean {
  let caps = 0;
  let all = 0;
  for (const t of tokens) {
    if (t.text.length < 2 || !HAS_LETTER.test(t.text)) continue;
    all++;
    if (t.text !== t.low && t.text === t.text.toUpperCase()) caps++;
  }
  return all > 0 && caps > all / 2;
}

/** One entry being counted: occurrences by spelling. */
interface Slot {
  count: number;
  /** Spelling → occurrences. */
  forms: Map<string, number>;
  /** Occurrences per merged form (lower case, ё → е), when forms are merged. */
  bases: Map<string, number>;
}

const add = (map: Map<string, number>, key: string, n = 1): void => {
  map.set(key, (map.get(key) ?? 0) + n);
};

function slotOf(slots: Map<string, Slot>, key: string): Slot {
  let slot = slots.get(key);
  if (!slot) {
    slot = { count: 0, forms: new Map(), bases: new Map() };
    slots.set(key, slot);
  }
  return slot;
}

const mostFrequent = (forms: Iterable<[string, number]>): string => {
  let best = "";
  let bestCount = -1;
  for (const [form, n] of forms) {
    if (n > bestCount) {
      best = form;
      bestCount = n;
    }
  }
  return best;
};

/** The spelling to draw: in lower case if the text ever writes the word so. */
function spelling(forms: Map<string, number>): string {
  const lower = [...forms].filter(([f]) => f === f.toLowerCase());
  return mostFrequent(lower.length > 0 ? lower : forms);
}

interface ExcludeRule {
  test(low: string): boolean;
}

/**
 * What the "leave out" field means. Words are separated by commas, semicolons or lines, in
 * words mode by spaces as well; an asterisk stands for any letters at either end.
 */
export function parseExclude(field: string, mode: CloudMode = "words"): string[] {
  return field
    .split(mode === "words" ? /[\s,;]+/ : /[,;\r\n]+/)
    .map((w) => w.trim())
    .filter((w) => /[\p{L}\p{N}]/u.test(w));
}

function excludeRules(patterns: readonly string[]): ExcludeRule {
  const exact = new Set<string>();
  const wild: Array<(w: string) => boolean> = [];
  for (const raw of patterns) {
    const p = unYo(raw.toLowerCase().replace(/’/g, "'"));
    const start = p.startsWith("*");
    const end = p.endsWith("*");
    const core = p.replace(/^\*+|\*+$/g, "");
    if (!core) continue;
    if (start && end) wild.push((w) => w.includes(core));
    else if (start) wild.push((w) => w.endsWith(core));
    else if (end) wild.push((w) => w.startsWith(core));
    else exact.add(core);
  }
  return {
    test(low) {
      const w = unYo(low.replace(/’/g, "'"));
      return exact.has(w) || wild.some((f) => f(w));
    },
  };
}

function applyCase(word: string, letterCase: LetterCase, locale?: string | string[]): string {
  if (letterCase !== "upper" && letterCase !== "lower") return word;
  try {
    return letterCase === "upper" ? word.toLocaleUpperCase(locale) : word.toLocaleLowerCase(locale);
  } catch {
    return letterCase === "upper" ? word.toUpperCase() : word.toLowerCase();
  }
}

/** "New~York" was kept together while counting and is drawn with a space. */
const unTilde = (w: string): string => w.replace(/~/g, " ");

/** How a token is spelled on the picture, before forms are compared. */
function spelled(token: Token, letterCase: LetterCase, shouting: boolean): string {
  if (letterCase === "typed") return token.text;
  if (letterCase !== "smart" || shouting) return token.low;
  return token.text;
}

/** Ranks the slots and cuts the list. */
function finish(
  slots: Map<string, Slot>,
  label: (key: string, slot: Slot) => { word: string; forms?: string[] },
  options: CloudOptions,
  extra: Pick<CloudCounts, "languages" | "stopped" | "list">,
): CloudCounts {
  const compare = textCompare(options.locale);
  const ranked = [...slots].map(([key, slot]) => ({ key, slot, ...label(key, slot) }));
  ranked.sort((a, b) => b.slot.count - a.slot.count || compare(a.word, b.word));
  let total = 0;
  for (const r of ranked) total += r.slot.count;
  const top = ranked.slice(0, Math.max(1, Math.round(options.maxWords ?? 60)));
  const max = top[0]?.slot.count ?? 1;
  const entries = top.map((r): CloudEntry => {
    const entry: CloudEntry = {
      word: r.word,
      count: r.slot.count,
      weight: r.slot.count / max,
      key: r.key,
    };
    if (r.forms && r.forms.length > 1) entry.forms = r.forms;
    return entry;
  });
  return { entries, total, unique: ranked.length, ...extra };
}

/** Word → what it is counted under, for the chosen kind of merging. */
function mergeMap(
  counts: ReadonlyMap<string, number>,
  merge: CloudOptions["merge"],
): Map<string, string> {
  if (!merge || merge === "none") return new Map();
  return merge === "plurals" ? pluralMap(counts) : stemMap(counts, merge);
}

function countWords(text: string, options: CloudOptions): CloudCounts {
  const { minWordLength = 2, numbers = true, letterCase = "smart", locale } = options;
  const tokens = tokenize(text.replace(LINKS, " "));
  const shouting = letterCase === "smart" && isShouting(tokens);
  const stops = stopFilter(
    options.stops ?? "auto",
    tokens.map((t) => t.low),
  );
  const exclude = excludeRules(options.exclude ?? []);
  const minimum = Math.max(1, minWordLength);
  let stopped = 0;
  const stoppedWords = new Set<string>();
  const kept: Token[] = [];
  for (const t of tokens) {
    if (letterCount(t.text) < minimum) continue;
    if (!numbers && !HAS_LETTER.test(t.text)) continue;
    if (stops.has(t.low)) {
      stopped++;
      stoppedWords.add(t.low);
      continue;
    }
    if (exclude.test(unTilde(t.low))) continue;
    kept.push(t);
  }

  const counts = new Map<string, number>();
  for (const t of kept) add(counts, unYo(t.low));
  const merged = mergeMap(counts, options.merge);
  // A dictionary stem may itself be a word the list drops («был» → «быть»).
  const slots = new Map<string, Slot>();
  const typed = letterCase === "typed";
  for (const t of kept) {
    const base = typed ? unYo(t.text) : unYo(t.low);
    const key = typed ? base : unYo(merged.get(base) ?? base).toLowerCase();
    if (options.removed?.has(key)) continue;
    const slot = slotOf(slots, key);
    slot.count++;
    add(slot.bases, t.low);
    // A capital at the start of a sentence says nothing about the word.
    add(slot.forms, t.opening && !typed ? t.low : spelled(t, letterCase, shouting));
  }
  // A word met only at starts of sentences was filed in lower case above; if it is a name
  // the text also writes in the middle of a sentence, that spelling must win.
  const neutral = new Map<string, number>();
  if (letterCase === "smart" && !shouting) {
    for (const t of kept) if (t.opening) add(neutral, t.low);
  }

  return finish(
    slots,
    (key, slot) => {
      const forms = new Map(slot.forms);
      for (const [form, n] of forms) {
        const only = form === form.toLowerCase() && neutral.get(form) === n;
        const title = [...forms.keys()].some(
          (f) => f !== form && f.toLowerCase() === form && f !== f.toLowerCase(),
        );
        if (only && title) forms.delete(form);
      }
      const bases = [...slot.bases].sort((a, b) => b[1] - a[1]).map(([b]) => b);
      const groups = new Set(bases.map(unYo));
      let word: string;
      if (groups.size > 1) {
        // Several forms: plurals show the more frequent one, a dictionary its own headword.
        const lemma =
          typeof options.merge === "function"
            ? (bases.find((b) => unYo(b) === key) ?? key)
            : bases[0];
        const ofLemma = new Map([...forms].filter(([f]) => unYo(f.toLowerCase()) === unYo(lemma)));
        word = ofLemma.size > 0 ? spelling(ofLemma) : lemma;
      } else {
        word = typed ? mostFrequent(forms) : spelling(forms);
      }
      return {
        word: applyCase(unTilde(word), letterCase, locale),
        forms: groups.size > 1 ? bases.map(unTilde) : undefined,
      };
    },
    options,
    { languages: stops.used(stoppedWords), stopped },
  );
}

/** Where a phrase cannot run on. */
const BREAKS = /[.!?…;:,()[\]{}"«»“”„|/\\\r\n\t—]|\s[-–]\s/;
/** Longest phrase looked for, in words. */
const MAX_PHRASE = 3;

function countPhrases(text: string, options: CloudOptions): CloudCounts {
  const { numbers = true, letterCase = "smart", locale } = options;
  const clean = text.replace(LINKS, " . ");
  const pieces = clean.split(BREAKS).map(tokenize);
  const every = pieces.flat();
  const shouting = letterCase === "smart" && isShouting(every);
  const stops = stopFilter(
    options.stops ?? "auto",
    every.map((t) => t.low),
  );
  const exclude = excludeRules(options.exclude ?? []);
  const counts = new Map<string, number>();
  for (const t of every) add(counts, unYo(t.low));
  const merged = options.merge === "plurals" ? pluralMap(counts) : new Map<string, string>();
  const keyOf = (t: Token) => {
    const low = unYo(t.low);
    return merged.get(low) ?? low;
  };
  const edge = (t: Token) =>
    !stops.has(t.low) && letterCount(t.text) > 1 && (numbers || HAS_LETTER.test(t.text));

  const slots = new Map<string, Slot>();
  const sizes = new Map<string, number>();
  for (const piece of pieces) {
    for (let i = 0; i < piece.length; i++) {
      if (!edge(piece[i])) continue;
      for (let n = 2; n <= MAX_PHRASE && i + n <= piece.length; n++) {
        const last = piece[i + n - 1];
        if (!edge(last)) continue;
        const parts = piece.slice(i, i + n);
        const key = parts.map(keyOf).join(" ");
        const slot = slotOf(slots, key);
        sizes.set(key, n);
        slot.count++;
        const low = parts.map((t) => t.low).join(" ");
        add(slot.bases, low);
        add(
          slot.forms,
          parts
            .map((t, k) => (k === 0 && t.opening ? t.low : spelled(t, letterCase, shouting)))
            .join(" "),
        );
      }
    }
  }
  // Only what repeats; and a pair that never appears outside a repeated triple is that triple.
  const inTriple = new Map<string, number>();
  for (const [key, slot] of slots) {
    if (sizes.get(key) !== MAX_PHRASE || slot.count < 2) continue;
    const w = key.split(" ");
    for (const pair of [`${w[0]} ${w[1]}`, `${w[1]} ${w[2]}`]) {
      inTriple.set(pair, Math.max(inTriple.get(pair) ?? 0, slot.count));
    }
  }
  for (const [key, slot] of slots) {
    const words = unTilde(key);
    const low = [...slot.bases.keys()];
    const drop =
      slot.count < 2 ||
      (inTriple.get(key) ?? 0) >= slot.count ||
      options.removed?.has(key) ||
      exclude.test(words) ||
      low.some((b) => exclude.test(unTilde(b)));
    if (drop) slots.delete(key);
  }
  return finish(
    slots,
    (_, slot) => {
      const bases = [...slot.bases].sort((a, b) => b[1] - a[1]).map(([b]) => b);
      return {
        word: applyCase(unTilde(spelling(slot.forms)), letterCase, locale),
        forms: bases.length > 1 ? bases.map(unTilde) : undefined,
      };
    },
    options,
    { languages: stops.languages, stopped: 0 },
  );
}

/** Longest answer drawn; the rest of a longer one is cut with "…". */
export const MAX_LABEL = 80;

const BULLET = /^(?:[-*•–—·▪◦]+|\(?\d{1,3}[.)])\s+/;
const OPENING = /["'«“„‘\s]/;
const CLOSING = /["'»”’\s.!;,]/;

const cutLabel = (text: string): string => {
  const chars = segmentGraphemes(text);
  return chars.length > MAX_LABEL
    ? `${chars
        .slice(0, MAX_LABEL - 1)
        .join("")
        .trimEnd()}…`
    : text;
};

/** An answer without its bullet, quotes and final full stop; "" when nothing is left. */
export function cleanAnswer(line: string): string {
  // Trimmed by index: a regex anchored at the end would rescan every run of spaces.
  const body = line.trim().replace(BULLET, "");
  let from = 0;
  let to = body.length;
  while (from < to && OPENING.test(body[from])) from++;
  while (to > from && CLOSING.test(body[to - 1])) to--;
  const text = body.slice(from, to).replace(/\s+/g, " ");
  return /[\p{L}\p{N}]/u.test(text) ? text : "";
}

function countLines(text: string, options: CloudOptions): CloudCounts {
  const { letterCase = "smart", locale } = options;
  const exclude = excludeRules(options.exclude ?? []);
  const slots = new Map<string, Slot>();
  for (const line of text.split(/\r\n|[\r\n\u2028\u2029]/)) {
    const parts = options.splitCommas ? line.split(/[,;]/) : [line];
    for (const part of parts) {
      const answer = cleanAnswer(part);
      if (!answer) continue;
      const key = unYo(answer.toLowerCase());
      if (options.removed?.has(key) || exclude.test(answer.toLowerCase())) continue;
      const slot = slotOf(slots, key);
      slot.count++;
      add(slot.forms, answer);
    }
  }
  return finish(
    slots,
    (_, slot) => ({ word: applyCase(cutLabel(mostFrequent(slot.forms)), letterCase, locale) }),
    options,
    { languages: [], stopped: 0 },
  );
}

function countList(text: string, options: CloudOptions): CloudCounts {
  const { letterCase = "smart", locale } = options;
  const exclude = excludeRules(options.exclude ?? []);
  const { items, withoutNumber, skipped, header } = parseWeightedList(text, {
    decimalComma: options.decimalComma,
  });
  const slots = new Map<string, Slot>();
  for (const { word, weight } of items) {
    const key = unYo(word.toLowerCase());
    if (options.removed?.has(key) || exclude.test(word.toLowerCase())) continue;
    const slot = slotOf(slots, key);
    slot.count += weight;
    add(slot.forms, word);
  }
  return finish(
    slots,
    (_, slot) => ({ word: applyCase(cutLabel(mostFrequent(slot.forms)), letterCase, locale) }),
    options,
    { languages: [], stopped: 0, list: { withoutNumber, skipped, header } },
  );
}

/** Counts a text for a cloud in the chosen mode. */
export function buildCloud(text: string, options: CloudOptions = {}): CloudCounts {
  switch (options.mode ?? "words") {
    case "phrases":
      return countPhrases(text, options);
    case "lines":
      return countLines(text, options);
    case "list":
      return countList(text, options);
    default:
      return countWords(text, options);
  }
}
