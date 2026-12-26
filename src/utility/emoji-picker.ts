/**
 * Searchable emoji catalogue: every fully-qualified emoji of the Unicode emoji list (without
 * the skin-tone variants, which are applied on request), grouped as Unicode groups them,
 * with the English and Russian CLDR names and keywords.
 *
 * Search matches whole words and word beginnings, never the middle of a word; Russian е and
 * ё are one letter; a word typed in the other language still finds the emoji.
 */

import { CLDR_VERSION, EMOJI_ROWS, EMOJI_VERSION } from "./_emoji-data.js";

export { CLDR_VERSION, EMOJI_VERSION };

export type EmojiGroupId = keyof typeof EMOJI_ROWS;

export type EmojiLocale = "en" | "ru";

export interface Emoji {
  /** Base character, without any skin-tone modifier applied */
  char: string;
  name: string;
  nameRu: string;
  keywords: string[];
  keywordsRu: string[];
  group: EmojiGroupId;
  /** True when the emoji accepts a Fitzpatrick skin-tone modifier */
  tone: boolean;
  /** Emoji version that added the character, e.g. 0.6 for 😀, 14 for 🫠 */
  version: number;
  /** Emoji version that added its skin-tone variants; 0 when it has none */
  toneVersion: number;
}

export interface EmojiGroupInfo {
  id: EmojiGroupId;
  label: string;
  labelRu: string;
  icon: string;
}

export interface EmojiMatch {
  /** Character with the requested skin tone already applied */
  char: string;
  /** Base character without a modifier — use it as a stable key */
  base: string;
  name: string;
  group: EmojiGroupId;
  tone: boolean;
  /** Emoji version of `char` (of its skin-tone variant when a tone was applied) */
  version: number;
}

export interface EmojiSearchOptions {
  group?: EmojiGroupId | "all" | "";
  locale?: EmojiLocale;
  /** 0 = default yellow, 1–5 = Fitzpatrick types I-II to VI */
  tone?: number;
  limit?: number;
  /**
   * Newest emoji version the device can draw. Newer emoji are left out (and counted in
   * `hidden`); a skin tone newer than that is not applied. Omit to keep everything.
   */
  maxVersion?: number;
}

export interface EmojiSearchResult {
  items: EmojiMatch[];
  /** Number of matches before the limit was applied */
  total: number;
  /** Matches left out because they are newer than `maxVersion` */
  hidden: number;
  query: string;
  group: EmojiGroupId | "all";
}

/** Fitzpatrick modifiers, index 1–5; index 0 is the default yellow */
export const SKIN_TONE_MODIFIERS = [
  "",
  "\u{1F3FB}",
  "\u{1F3FC}",
  "\u{1F3FD}",
  "\u{1F3FE}",
  "\u{1F3FF}",
];

export const EMOJI_GROUPS: EmojiGroupInfo[] = [
  { id: "smileys", label: "Smileys & Emotion", labelRu: "Смайлы и эмоции", icon: "😀" },
  { id: "people", label: "People & Body", labelRu: "Люди и жесты", icon: "👋" },
  { id: "animals", label: "Animals & Nature", labelRu: "Животные и природа", icon: "🐶" },
  { id: "food", label: "Food & Drink", labelRu: "Еда и напитки", icon: "🍔" },
  { id: "travel", label: "Travel & Places", labelRu: "Путешествия и места", icon: "✈️" },
  { id: "activity", label: "Activities", labelRu: "Праздники и спорт", icon: "⚽" },
  { id: "objects", label: "Objects", labelRu: "Предметы", icon: "💡" },
  { id: "symbols", label: "Symbols", labelRu: "Символы", icon: "❤️" },
  { id: "flags", label: "Flags", labelRu: "Флаги", icon: "🏁" },
];

/**
 * Year each emoji version came out (unicode.org/emoji/charts/emoji-versions.html). Emoji 0.6
 * and 0.7 are the emoji of Unicode 6.0 (2010) and 7.0 (2014), before emoji had versions.
 */
export const EMOJI_VERSION_YEARS: Readonly<Record<string, number>> = {
  "0.6": 2010,
  "0.7": 2014,
  "1": 2015,
  "2": 2015,
  "3": 2016,
  "4": 2016,
  "5": 2017,
  "11": 2018,
  "12": 2019,
  "12.1": 2019,
  "13": 2020,
  "13.1": 2020,
  "14": 2021,
  "15": 2022,
  "15.1": 2023,
  "16": 2024,
  "17": 2025,
  "18": 2026,
};

/** Year of an emoji version (keys are `String(version)`: 1, not "1.0"), or 0 if unknown. */
export function emojiVersionYear(version: number): number {
  return EMOJI_VERSION_YEARS[String(version)] ?? 0;
}

const FIELD = "~";
const LIST = "|";
const VARIATION_SELECTOR = "\uFE0F";
const TONE_RE = /\u{1F3FB}|\u{1F3FC}|\u{1F3FD}|\u{1F3FE}|\u{1F3FF}/gu;

/** Places of the skin-tone modifier, for the emoji that do not take it after code point 0 */
const TONE_POSITIONS = new Map<string, number[]>();
/** Keywords marked "=" in the data: words for which this emoji is the main answer */
const LEAD_WORDS = new Map<string, { en: string[]; ru: string[] }>();
const LEAD = "=";

function splitKeywords(field: string): { keywords: string[]; lead: string[] } {
  const keywords: string[] = [];
  const lead: string[] = [];
  for (const k of field ? field.split(LIST) : []) {
    if (k.length > 1 && k.startsWith(LEAD)) {
      lead.push(k.slice(1));
      keywords.push(k.slice(1));
    } else {
      keywords.push(k);
    }
  }
  return { keywords, lead };
}

function parseRow(row: string, group: EmojiGroupId): Emoji {
  const [char = "", version = "0", toneField = "", name = "", kw = "", nameRu = "", kwRu = ""] =
    row.split(FIELD);
  const [toneVersion = "", positions = ""] = toneField.split("@");
  if (positions) TONE_POSITIONS.set(char, positions.split(".").map(Number));
  const en = splitKeywords(kw);
  const ru = splitKeywords(kwRu);
  if (en.lead.length > 0 || ru.lead.length > 0) LEAD_WORDS.set(char, { en: en.lead, ru: ru.lead });
  return {
    char,
    name,
    nameRu,
    keywords: en.keywords,
    keywordsRu: ru.keywords,
    group,
    tone: toneVersion !== "",
    version: Number(version),
    toneVersion: toneVersion ? Number(toneVersion) : 0,
  };
}

export const EMOJI_LIST: Emoji[] = EMOJI_GROUPS.flatMap((g) =>
  EMOJI_ROWS[g.id].map((row) => parseRow(row, g.id)),
);

/** Key of an emoji: without skin tones and without the emoji presentation selector */
const keyOf = (char: string) => char.replace(TONE_RE, "").replaceAll(VARIATION_SELECTOR, "");
const BY_KEY = new Map<string, Emoji>(EMOJI_LIST.map((e) => [keyOf(e.char), e]));

/** Remove any Fitzpatrick modifier from a character sequence. */
export function stripSkinTone(char: string): string {
  return char.replace(TONE_RE, "");
}

/**
 * Apply a Fitzpatrick modifier. The modifier belongs directly after the base code point
 * (after both people in 🧑‍🤝‍🧑, which the catalogue records), which matters for ZWJ
 * sequences such as 👩‍💻, and it replaces the emoji presentation selector right after the
 * base when one is present (✌️ + tone → ✌🏽). Tone 0 or an unknown tone removes the tone.
 */
export function applySkinTone(char: string, tone: number): string {
  const base = stripSkinTone(char);
  const modifier = SKIN_TONE_MODIFIERS[tone] ?? "";
  if (!modifier) return base;

  const entry = BY_KEY.get(keyOf(base));
  const positions = (entry && TONE_POSITIONS.get(entry.char)) ?? [0];
  const points = Array.from(base);
  let out = "";
  for (let i = 0; i < points.length; i++) {
    out += points[i];
    if (positions.includes(i)) {
      out += modifier;
      // A later FE0F belongs to another ZWJ component (👩‍⚕️ ends in ⚕ + FE0F) and stays
      if (points[i + 1] === VARIATION_SELECTOR) i++;
    }
  }
  return out;
}

/**
 * The emoji of the catalogue with the most code points, with the given skin tone applied
 * where the emoji takes one (the longest toned emoji can be another one than the longest
 * plain one). The first in catalogue order wins a tie.
 */
export function longestEmoji(tone = 0): string {
  let best = "";
  let bestLength = 0;
  for (const e of EMOJI_LIST) {
    const char = tone > 0 && e.tone ? applySkinTone(e.char, tone) : e.char;
    const length = Array.from(char).length;
    if (length > bestLength) {
      best = char;
      bestLength = length;
    }
  }
  return best;
}

/** Human-readable code points, e.g. "U+1F469 U+200D U+1F4BB". */
export function toCodePoints(char: string): string {
  return Array.from(char)
    .map((p) => `U+${(p.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`)
    .join(" ");
}

/** HTML numeric character references, e.g. "&#x1F469;&#x200D;&#x1F4BB;". */
export function toHtmlEntity(char: string): string {
  return Array.from(char)
    .map((p) => `&#x${(p.codePointAt(0) ?? 0).toString(16).toUpperCase()};`)
    .join("");
}

/** Look up an emoji by character, with or without a skin tone or presentation selector. */
export function findEmoji(char: string): Emoji | undefined {
  return char ? BY_KEY.get(keyOf(char)) : undefined;
}

/**
 * One emoji per emoji version, newest version first, for testing what a device can draw:
 * a single code point when the version has one (a flag or keycap only when it has nothing
 * else), else its first sequence.
 */
export function versionSamples(): { version: number; char: string }[] {
  const byVersion = new Map<number, Emoji[]>();
  for (const e of EMOJI_LIST) {
    const list = byVersion.get(e.version) ?? [];
    list.push(e);
    byVersion.set(e.version, list);
  }
  return [...byVersion]
    .sort((a, b) => b[0] - a[0])
    .map(([version, list]) => {
      const plain = list.filter((e) => e.group !== "flags" && !e.char.includes("\u20E3"));
      const single = plain.find((e) => Array.from(keyOf(e.char)).length === 1);
      return { version, char: (single ?? plain[0] ?? list[0]).char };
    });
}

// ── search ─────────────────────────────────────────────────────────────────────

const normalize = (s: string) => s.toLowerCase().replaceAll("ё", "е");
const wordsOf = (s: string) =>
  normalize(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const CYRILLIC = /[а-я]/;
const RU_ENDINGS_2 = /(?:ой|ей|ий|ый|ая|яя|ое|ее|ые|ие|ов|ев|ам|ям|ах|ях|ом|ем|ую|юю|ми)$/;
const RU_ENDING_1 = /[аяоеыиуюйь]$/;

/** A crude stem, so that кошка/кошки, слезы/слез and heart/hearts meet. */
function stem(word: string): string {
  if (CYRILLIC.test(word)) {
    if (word.length >= 5 && RU_ENDINGS_2.test(word)) return word.slice(0, -2);
    if (word.length >= 4 && RU_ENDING_1.test(word)) return word.slice(0, -1);
    return word;
  }
  if (word.length >= 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length >= 4 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/**
 * The key a word is compared by in stem matching. A Russian stem of three letters joins only
 * words of the same length (рука/руки), so «евро» and «еврей» do not meet through «евр»;
 * a word that is the stem itself still matches (`root`: «кота» finds «кот»).
 */
function stemKey(word: string): string {
  const s = stem(word);
  return s.length < 4 && s !== word && CYRILLIC.test(word) ? `${s}#${word.length}` : s;
}

interface Terms {
  /** term → weight: 12 for a lead word, 10 for a word of the name, 8 for a word of a keyword */
  words: Map<string, number>;
  /** stem → weight */
  stems: Map<string, number>;
  /** The name and every keyword, normalised, for a whole-phrase match */
  phrases: Set<string>;
  name: string;
}

interface Indexed {
  emoji: Emoji;
  index: number;
  key: string;
  points: Set<number>;
  en: Terms;
  ru: Terms;
}

function buildTerms(name: string, keywords: string[], lead: string[] = []): Terms {
  const words = new Map<string, number>();
  const stems = new Map<string, number>();
  const add = (w: string, weight: number) => {
    if (!words.has(w) || (words.get(w) ?? 0) < weight) words.set(w, weight);
    const s = stemKey(w);
    if (!stems.has(s) || (stems.get(s) ?? 0) < weight) stems.set(s, weight);
  };
  for (const k of lead) for (const w of wordsOf(k)) add(w, 12);
  for (const w of wordsOf(name)) add(w, 10);
  for (const k of keywords) {
    for (const w of wordsOf(k)) add(w, 8);
    // Emoticons, "+1", "ха-ха": the keyword itself is a term too
    const whole = normalize(k);
    if (!whole.includes(" ") && /[^\p{L}\p{N}]/u.test(whole)) add(whole, 8);
  }
  const phrases = new Set([normalize(name), ...keywords.map(normalize)]);
  return { words, stems, phrases, name: normalize(name) };
}

let INDEX: Indexed[] | undefined;
let ALL_TERMS: Set<string> | undefined;

function getIndex(): Indexed[] {
  if (!INDEX) {
    INDEX = EMOJI_LIST.map((emoji, index) => ({
      emoji,
      index,
      key: keyOf(emoji.char),
      points: new Set(Array.from(emoji.char, (p) => p.codePointAt(0) ?? 0)),
      en: buildTerms(emoji.name, emoji.keywords, LEAD_WORDS.get(emoji.char)?.en),
      ru: buildTerms(emoji.nameRu, emoji.keywordsRu, LEAD_WORDS.get(emoji.char)?.ru),
    }));
    ALL_TERMS = new Set(INDEX.flatMap((x) => [...x.en.words.keys(), ...x.ru.words.keys()]));
  }
  return INDEX;
}

type Token =
  | { kind: "word"; text: string; stem: string; root: string }
  | { kind: "char"; key: string }
  | { kind: "codepoint"; cp: number };

/** Split a query into tokens; every token must match. */
function tokenize(query: string): Map<string, { token: Token; count: number }> {
  getIndex();
  const tokens = new Map<string, { token: Token; count: number }>();
  const push = (id: string, token: Token) => {
    const known = tokens.get(id);
    if (known) known.count++;
    else tokens.set(id, { token, count: 1 });
  };
  for (const raw of normalize(query).split(/\s+/)) {
    if (!raw) continue;
    const cp = raw.match(/^u\+([0-9a-f]{4,6})$/);
    if (cp) {
      push(raw, { kind: "codepoint", cp: Number.parseInt(cp[1] ?? "0", 16) });
      continue;
    }
    const pasted = findEmoji(raw);
    if (pasted && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(raw)) {
      push(`#${keyOf(pasted.char)}`, { kind: "char", key: keyOf(pasted.char) });
      continue;
    }
    // ":)", "+1" and "ха-ха" are terms as typed; anything else is matched word by word
    const parts = ALL_TERMS?.has(raw) ? [raw] : wordsOf(raw);
    if (parts.length === 0) parts.push(raw);
    for (const p of parts) push(p, { kind: "word", text: p, stem: stemKey(p), root: stem(p) });
  }
  return tokens;
}

const WHOLE = 1000;
/**
 * Emoji kept after the whole-word matches of a word still being typed, because they only
 * start with it ("birth" → 🎂 birthday after 🍼 birth): enough for the next row or two.
 */
const PREFIX_TAIL = 24;

/**
 * Emoji people send most (the top of Unicode's published emoji frequency ranking). Among
 * matches of the same quality they come first: «сердце» starts with ❤️, not 💘.
 */
const POPULAR_LIST = [
  "😂",
  "❤️",
  "🤣",
  "👍",
  "😭",
  "🙏",
  "😘",
  "🥰",
  "😍",
  "😊",
  "🎉",
  "😁",
  "💕",
  "🥺",
  "😅",
  "🔥",
  "☺️",
  "🤦",
  "♥️",
  "🤷",
  "🙄",
  "😆",
  "🤗",
  "😉",
  "🎂",
  "🤔",
  "👏",
  "🙂",
  "😳",
  "🥳",
  "😎",
  "👌",
  "💜",
  "😔",
  "💪",
  "✨",
  "💖",
  "👀",
  "😋",
  "😏",
  "😢",
  "👉",
  "💗",
  "😩",
  "💯",
  "🌹",
  "💞",
  "🎈",
  "💙",
  "😃",
  "😡",
  "💐",
  "😜",
  "🙈",
  "🤞",
  "😄",
  "🤤",
  "🙌",
  "🤪",
  "❣️",
  "😀",
  "💋",
  "💀",
  "👇",
  "💔",
  "😌",
  "💓",
  "🤩",
  "🙃",
  "😬",
  "😱",
  "😴",
  "🤭",
  "😐",
  "🌞",
  "😒",
  "😇",
  "🌸",
  "😈",
  "🎶",
  "✌️",
  "🎊",
  "🥵",
  "😞",
  "💚",
  "☀️",
  "🖤",
  "💰",
  "😚",
  "👑",
  "🎁",
  "💥",
  "🙋",
  "☹️",
  "😑",
  "🥴",
  "👈",
  "💩",
  "✅",
].map(keyOf);
/** 3 points, plus up to one more for the higher places of the list */
const POPULAR = new Map(POPULAR_LIST.map((k, i) => [k, 4 - i / POPULAR_LIST.length]));

/**
 * How well one emoji matches one token: 0 for no match, a weight for a word beginning, and
 * WHOLE plus a weight for a whole word or a word with the same stem.
 */
function matchToken(x: Indexed, token: Token, locale: EmojiLocale): number {
  if (token.kind === "char") return x.key === token.key ? WHOLE + 30 : 0;
  if (token.kind === "codepoint") {
    if (!x.points.has(token.cp)) return 0;
    return WHOLE + (x.emoji.char.codePointAt(0) === token.cp ? 20 : 5);
  }
  const primary = locale === "ru" ? x.ru : x.en;
  const other = locale === "ru" ? x.en : x.ru;
  const exact = primary.words.get(token.text);
  if (exact) return WHOLE + exact;
  // A stem is trusted only for a word of four letters or more: «сер» is the start of
  // «сердце», not another form of «серое»
  const stems = token.text.length >= 4;
  const stemmed = stems
    ? (primary.stems.get(token.stem) ?? primary.words.get(token.root))
    : undefined;
  if (stemmed) return WHOLE + stemmed - 3;
  // A word of the other language ranks below the page's language, in the same order
  const foreign = other.words.get(token.text);
  if (foreign) return WHOLE + foreign - 5;
  if (stems && other.stems.has(token.stem)) return WHOLE + 4;
  let best = 0;
  for (const [w, weight] of primary.words) {
    if (w.startsWith(token.text)) best = Math.max(best, weight >= 10 ? 4 : 3);
  }
  if (best === 0) {
    for (const w of other.words.keys()) {
      if (w.startsWith(token.text)) {
        best = 2;
        break;
      }
    }
  }
  return best;
}

export function searchEmoji(query: string, options: EmojiSearchOptions = {}): EmojiSearchResult {
  const locale: EmojiLocale = options.locale === "ru" ? "ru" : "en";
  const group = options.group && options.group !== "all" ? options.group : "all";
  const tone = Number.isFinite(options.tone) ? Math.min(5, Math.max(0, Number(options.tone))) : 0;
  const limit =
    options.limit && options.limit > 0 ? Math.floor(options.limit) : Number.MAX_SAFE_INTEGER;
  const maxVersion =
    typeof options.maxVersion === "number" && !Number.isNaN(options.maxVersion)
      ? options.maxVersion
      : Number.POSITIVE_INFINITY;

  const index = getIndex();
  const pool = group === "all" ? index : index.filter((x) => x.emoji.group === group);
  // A word typed twice counts twice but is matched once, so a pasted query of thousands of
  // repeated words costs no more than its distinct words.
  const tokens = tokenize(query);

  // The last word of a query that does not end in a space may still be being typed
  const entries = [...tokens.values()];
  const typing = /\S$/.test(query) ? entries[entries.length - 1] : undefined;

  let matched: Indexed[];
  if (tokens.size === 0) {
    matched = pool;
  } else {
    // `tail`: matched by the start of a longer word only, shown after the whole-word matches
    let candidates = pool.map((x) => ({ x, score: 0, tail: false }));
    for (const entry of entries) {
      const { token, count } = entry;
      const scored = candidates.map((c) => ({ c, s: matchToken(c.x, token, locale) }));
      // When a word matches some emoji whole, emoji that only start with it drop out: "cat "
      // does not bring up "caterpillar", «череп » not «черепаха». A word still being typed
      // keeps a few of them after the whole matches, so the list does not jump as it grows.
      const anyWhole = scored.some((r) => r.s >= WHOLE);
      const keepTail = anyWhole && entry === typing;
      const floor = anyWhole && !keepTail ? WHOLE : 1;
      candidates = scored
        .filter((r) => r.s >= floor)
        .map((r) => ({
          x: r.c.x,
          score: r.c.score + (r.s % WHOLE) * count,
          tail: r.c.tail || (anyWhole && r.s < WHOLE),
        }));
      if (candidates.length === 0) break;
    }
    const phrase = [...tokens.values()]
      .map((t) => (t.token.kind === "word" ? t.token.text : ""))
      .join(" ")
      .trim();
    for (const c of candidates) {
      const terms = locale === "ru" ? c.x.ru : c.x.en;
      c.score += POPULAR.get(c.x.key) ?? 0;
      if (phrase && terms.name === phrase) c.score += 25;
      else if (phrase.includes(" ") && terms.phrases.has(phrase)) c.score += 15;
    }
    candidates.sort(
      (a, b) => Number(a.tail) - Number(b.tail) || b.score - a.score || a.x.index - b.x.index,
    );
    const whole = candidates.filter((c) => !c.tail);
    const tail = candidates.filter((c) => c.tail).slice(0, PREFIX_TAIL);
    matched = [...whole, ...tail].map((c) => c.x);
  }

  const visible = matched.filter((x) => x.emoji.version <= maxVersion);
  const items = visible.slice(0, limit).map(({ emoji }) => {
    const toned = tone > 0 && emoji.tone && emoji.toneVersion <= maxVersion;
    return {
      char: toned ? applySkinTone(emoji.char, tone) : emoji.char,
      base: emoji.char,
      name: locale === "ru" ? emoji.nameRu : emoji.name,
      group: emoji.group,
      tone: emoji.tone,
      version: toned ? Math.max(emoji.version, emoji.toneVersion) : emoji.version,
    };
  });

  return {
    items,
    total: visible.length,
    hidden: matched.length - visible.length,
    query,
    group,
  };
}
