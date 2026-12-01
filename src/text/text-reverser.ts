/**
 * Reverses text letter by letter, by word order, by line or within each word, mirrors it or turns
 * it upside down (Latin and Cyrillic), reads such text back, and checks for palindromes.
 */

import { segmentGraphemes } from "../_graphemes.js";

export {
  type FontMetrics,
  type PictureLayout,
  type Reflection,
  REFLECTIONS,
  buildPictureSvg,
  layoutPicture,
  pixelSize,
  reflectionMatrix,
  setPngDpi,
} from "./_text-picture.js";

export type TextReverserMode =
  | "letter"
  | "word"
  | "flip"
  | "mirror"
  | "eachWord"
  | "line"
  | "decode";

export const TEXT_REVERSER_MODES: readonly TextReverserMode[] = [
  "letter",
  "flip",
  "mirror",
  "word",
  "eachWord",
  "line",
  "decode",
];

/** Which words the "each word" mode touches. */
export type WordShare = "all" | "second" | "random";

/** Alphabet a decoded word is read in. */
export type Script = "latin" | "cyrillic";

/** What the decode mode took the text for. */
export type EncodedKind = "flip" | "mirror" | "letter";

export interface ReverseOptions {
  /** Letters, upside down and decode: treat every line on its own, line order stays. */
  perLine?: boolean;
  /** Each word: punctuation stays where it is, only letters and digits move. */
  keepPunctuation?: boolean;
  /** Each word: capitals stay at their positions ("Hello" → "Olleh"). */
  keepCase?: boolean;
  /** Each word: every word, every second one, or about half of them at random. */
  share?: WordShare;
  /** Seed of the random share; the same seed picks the same words. */
  seed?: number;
  /** Decode: alphabet to prefer when nothing in the text tells the two apart. */
  prefer?: Script;
  /** Decode: read every word in this alphabet if it can be, whatever the rest of the text says. */
  alphabet?: Script;
}

/** Letters of decoded words that share their glyph with another letter. */
export interface DecodeDoubts {
  /** Pairs that occur, the letter the decoder picked first: "ь/ъ", "ш/щ". */
  pairs: string[];
  /** Decoded words that hold such a letter, in reading order, without repeats. */
  words: string[];
}

export interface TextReverserResult {
  output: string;
  /** Decode mode only: how the input was written. */
  decoded?: EncodedKind;
  /** Decode mode only: words worth a second look; missing when every letter is certain. */
  doubts?: DecodeDoubts;
}

/**
 * Glyphs that read as their partner when the page is rotated 180°.
 * Latin, Cyrillic, digits and punctuation. Every pair is registered in both
 * directions below, so flipping twice restores Latin letters, digits and
 * punctuation. It does not restore every Cyrillic letter: where a Cyrillic letter
 * shares its rotated glyph with an earlier entry (Л → V, М → W, т → ɯ), the glyph
 * rotates back to that entry, so Л comes back as Λ and М as M. decodeText is the
 * way to read Cyrillic back.
 */
const ROTATION_PAIRS: Array<[string, string]> = [
  // Latin lowercase
  ["a", "ɐ"],
  ["b", "q"],
  ["c", "ɔ"],
  ["d", "p"],
  ["e", "ǝ"],
  ["f", "ɟ"],
  ["g", "ƃ"],
  ["h", "ɥ"],
  ["i", "ᴉ"],
  ["j", "ɾ"],
  ["k", "ʞ"],
  ["m", "ɯ"],
  ["n", "u"],
  ["r", "ɹ"],
  ["t", "ʇ"],
  ["v", "ʌ"],
  ["w", "ʍ"],
  ["y", "ʎ"],
  // Latin uppercase
  ["A", "∀"],
  ["B", "ᗺ"],
  ["C", "Ɔ"],
  ["D", "ᗡ"],
  ["E", "Ǝ"],
  ["F", "Ⅎ"],
  ["G", "⅁"],
  ["J", "ſ"],
  ["K", "ꓘ"],
  ["L", "⅂"],
  ["M", "W"],
  ["P", "Ԁ"],
  ["Q", "Ò"],
  ["R", "ᴚ"],
  ["T", "⊥"],
  ["U", "∩"],
  ["V", "Λ"],
  ["Y", "⅄"],
  // Digits
  ["1", "Ɩ"],
  ["2", "ᄅ"],
  ["3", "Ɛ"],
  ["4", "ㄣ"],
  ["5", "ϛ"],
  ["6", "9"],
  ["7", "ㄥ"],
  // Punctuation
  [".", "˙"],
  [",", "'"],
  ['"', "„"],
  ["?", "¿"],
  ["!", "¡"],
  ["[", "]"],
  ["(", ")"],
  ["{", "}"],
  ["<", ">"],
  ["_", "‾"],
  [";", "؛"],
  ["&", "⅋"],
  // Cyrillic lowercase
  ["а", "ɐ"], // а
  ["б", "ƍ"], // б
  ["в", "ʚ"], // в
  ["г", "ɹ"], // г — the turned r reads as a г seen upside down
  ["д", "ɓ"], // д
  ["е", "ǝ"], // е
  ["ё", "ǝ\u0324"], // ё — the dots move below the letter
  ["з", "ε"], // з
  ["й", "и\u032f"], // й — the breve moves below the letter
  ["к", "ʞ"], // к
  ["л", "v"], // л
  ["м", "w"], // м
  ["п", "u"], // п
  ["р", "d"], // р
  ["с", "ɔ"], // с
  ["т", "ɯ"], // т
  ["у", "ʎ"], // у
  ["ц", "ǹ"], // ц
  ["ч", "һ"], // ч
  ["ш", "m"], // ш
  ["щ", "m"], // щ
  ["ь", "q"], // ь
  ["ъ", "q"], // ъ
  ["э", "є"], // э
  ["я", "ʁ"], // я
  // Cyrillic uppercase
  ["А", "∀"], // А
  ["Б", "ƍ"], // Б
  ["В", "ᗺ"], // В
  ["Г", "⅃"], // Г — stem on the right and the bar at the bottom once rotated
  ["Д", "Ɓ"], // Д
  ["Е", "Ǝ"], // Е
  ["Ё", "Ǝ\u0324"], // Ё
  ["З", "Ɛ"], // З
  ["Й", "И\u032f"], // Й
  ["К", "ꓘ"], // К
  ["Л", "V"], // Л
  ["М", "W"], // М
  ["П", "U"], // П
  ["Р", "Ԁ"], // Р
  ["С", "Ɔ"], // С
  ["Т", "⊥"], // Т
  ["У", "⅄"], // У
  ["Ц", "Ǹ"], // Ц
  ["Ч", "Һ"], // Ч
  ["Ш", "ᗰ"], // Ш — three legs up; W is the rotated М
  ["Щ", "ᗰ"], // Щ
  ["Ь", "ꟼ"], // Ь
  ["Ъ", "ꟼ"], // Ъ
  ["Э", "Є"], // Э
  ["Я", "ʁ"], // Я
];

/** Multi-code-point rotations — no single glyph exists for these. */
const ROTATION_EXTRA: ReadonlyArray<readonly [string, string]> = [
  ["ы", "ıq"],
  ["Ы", "Iꟼ"],
  ["ю", "oı"],
  ["Ю", "OI"],
];

/** "←→ ↑↓" → every sign of a pair points at the other one. */
function symbolMap(pairs: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const pair of pairs.split(" ")) {
    const [a, b] = segmentGraphemes(pair);
    map[a] = b;
    map[b] = a;
  }
  return map;
}

/** Signs that turn into each other when rotated 180°. */
const ROTATION_SYMBOLS = symbolMap(
  "←→ ↑↓ ⇐⇒ ⇑⇓ ↖↘ ↗↙ ⟵⟶ «» ‹› ≤≥ ≪≫ ∈∋ ⊂⊃ ⊆⊇ ⊢⊣ ∧∨ ⌈⌋ ⌉⌊ ⟨⟩ 《》 〈〉 「」 " +
    "◀▶ ◁▷ ◂▸ ▲▼ △▽ ▴▾ ◐◑ ◣◥ ◢◤ ▌▐ ▀▄ ☜☞ ☚☛ ⬅➡ ⬅️➡️ ⬆⬇ ⬆️⬇️ 👈👉 👆👇",
);

/** Signs that turn into each other in a mirror (left to right). */
const MIRROR_SYMBOLS = symbolMap(
  "←→ ⇐⇒ ↖↗ ↙↘ ↩↪ ⟵⟶ «» ‹› ≤≥ ≪≫ ∈∋ ⊂⊃ ⊆⊇ ⊢⊣ ⌈⌉ ⌊⌋ ⟨⟩ 《》 〈〉 【】 " +
    "◀▶ ◁▷ ◂▸ ◐◑ ◖◗ ◣◢ ◤◥ ▌▐ ╱╲ ☜☞ ☚☛ ☾☽ ⬅➡ ⬅️➡️ 👈👉",
);

const ROTATION_MAP: Record<string, string> = (() => {
  const map: Record<string, string> = Object.fromEntries(ROTATION_EXTRA);
  Object.assign(map, ROTATION_SYMBOLS);
  for (const [from, to] of ROTATION_PAIRS) {
    if (!(from in map)) map[from] = to;
    if (!(to in map)) map[to] = from;
  }
  return map;
})();

/**
 * Glyphs that read as their partner in a mirror (reflected left to right). Unicode has a
 * mirrored look-alike for only part of the alphabet: letters without one (and the
 * symmetric ones such as o, x, А, Ж) stay as they are. Pairs are registered in both
 * directions; when two letters share a mirror image (Latin N and Cyrillic И), the first
 * one listed wins on the way back.
 */
const MIRROR_PAIRS: Array<[string, string]> = [
  // Latin lowercase
  ["a", "ɒ"],
  ["b", "d"],
  ["c", "ɔ"],
  ["e", "ɘ"],
  ["f", "ʇ"],
  ["g", "ϱ"],
  ["h", "ʜ"],
  ["j", "ꞁ"],
  ["k", "ʞ"],
  ["p", "q"],
  ["r", "ɿ"],
  ["s", "ƨ"],
  ["t", "ƚ"],
  ["y", "γ"],
  ["z", "ƹ"],
  // Latin uppercase
  ["B", "ᗺ"],
  ["C", "Ɔ"],
  ["D", "ᗡ"],
  ["E", "Ǝ"],
  ["F", "ꟻ"],
  ["G", "Ꭾ"],
  ["J", "Ⴑ"],
  ["K", "ꓘ"],
  ["L", "⅃"],
  ["N", "И"],
  ["P", "ꟼ"],
  ["R", "Я"],
  ["S", "Ƨ"],
  ["Z", "Ƹ"],
  // Digits and punctuation
  ["3", "Ɛ"],
  ["?", "⸮"],
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
  ["<", ">"],
  ["/", "\\"],
  // Cyrillic
  ["а", "ɒ"],
  ["б", "∂"],
  ["в", "ʚ"],
  ["г", "ɿ"],
  ["е", "ɘ"],
  ["ё", "ɘ\u0308"],
  ["з", "ɛ"],
  ["и", "ɴ"], // a small N: ᴎ is the letter и itself
  ["й", "ɴ\u0306"],
  ["к", "ʞ"],
  ["р", "q"],
  ["с", "ɔ"],
  ["у", "γ"],
  ["ц", "ꙡ"], // Cyrillic reversed tse
  ["ь", "d"],
  ["ъ", "d"],
  ["э", "є"],
  ["ю", "ꙕ"], // Cyrillic reversed yu
  ["я", "ʀ"], // a small R: ʁ is я turned upside down
  ["Б", "Ƌ"],
  ["В", "ᗺ"],
  ["Г", "⅂"], // stem on the right, bar still on top (⅃ is the rotated Г)
  ["Е", "Ǝ"],
  ["Ё", "Ǝ\u0308"],
  ["З", "Ɛ"],
  ["И", "N"],
  ["Й", "N\u0306"],
  ["К", "ꓘ"],
  ["Р", "ꟼ"],
  ["С", "Ɔ"],
  ["Ц", "Ꙡ"],
  ["Ь", "Ԁ"],
  ["Ъ", "Ԁ"],
  ["Э", "Є"],
  ["Ю", "Ꙕ"],
  ["Я", "R"],
];

/** Multi-code-point reflections — no single glyph exists for these. */
const MIRROR_EXTRA: ReadonlyArray<readonly [string, string]> = [
  ["ы", "ıd"],
  ["Ы", "IԀ"],
];

const MIRROR_MAP: Record<string, string> = (() => {
  const map: Record<string, string> = Object.fromEntries(MIRROR_EXTRA);
  Object.assign(map, MIRROR_SYMBOLS);
  for (const [from, to] of MIRROR_PAIRS) {
    if (!(from in map)) map[from] = to;
    if (!(to in map)) map[to] = from;
  }
  return map;
})();

/** Letters and digits that look the same in a mirror (Л and Д nearly so, depending on the font). */
const MIRROR_SYMMETRIC = new Set([
  ..."джлмноптфхшАДЖЛМНОПТФХШ",
  ..."ilmnouvwxAHIMOTUVWXY",
  ..."08",
]);

export type MirrorKind = "twin" | "symmetric" | "none";

/**
 * How one letter survives the mirror mode: it has a mirrored twin in Unicode, it is symmetric
 * and needs none, or it has no twin and stays unreflected.
 */
export function mirrorKind(letter: string): MirrorKind {
  if (letter in MIRROR_MAP) return "twin";
  return MIRROR_SYMMETRIC.has(letter) ? "symmetric" : "none";
}

/** A glyph of the map; a decomposed letter (и + U+0306, as macOS writes file names) counts as й. */
function lookUp(map: Record<string, string>, grapheme: string): string {
  const direct = map[grapheme];
  if (direct !== undefined || grapheme.length === 1) return direct ?? grapheme;
  return map[grapheme.normalize("NFC")] ?? grapheme;
}

/** Swap every glyph for its partner in the map, in reverse order. */
function swapAndReverse(text: string, map: Record<string, string>): string {
  return segmentGraphemes(text)
    .map((g) => lookUp(map, g))
    .reverse()
    .join("");
}

/**
 * Rotate every glyph 180° and reverse the whole text — lines included, because a
 * screen turned upside down shows the last line on top.
 */
const flipUpsideDown = (text: string): string => swapAndReverse(text, ROTATION_MAP);

/** Reflect one line left to right. */
const mirrorLine = (line: string): string => swapAndReverse(line, MIRROR_MAP);

const reverseLetters = (text: string): string => segmentGraphemes(text).reverse().join("");

/** Apply a transform to the whole text or to each line on its own. */
function byLine(text: string, separately: boolean, transform: (part: string) => string): string {
  return separately ? text.split("\n").map(transform).join("\n") : transform(text);
}

const isWordChar = (grapheme: string): boolean => /[\p{L}\p{N}]/u.test(grapheme);

/** "upper" or "lower" for a letter that has case, "" for the rest. */
function caseOf(grapheme: string): "upper" | "lower" | "" {
  const upper = grapheme.toUpperCase();
  if (grapheme.toLowerCase() === upper) return "";
  return grapheme === upper ? "upper" : "lower";
}

function reverseOneWord(word: string, options: ReverseOptions): string {
  const source = segmentGraphemes(word);
  let out: string[];
  if (options.keepPunctuation) {
    const letters = source.filter(isWordChar);
    out = source.map((g) => (isWordChar(g) ? (letters.pop() ?? g) : g));
  } else {
    out = [...source].reverse();
  }
  if (options.keepCase) {
    const cases = source.filter(isWordChar).map(caseOf);
    let i = 0;
    out = out.map((g) => {
      if (!isWordChar(g)) return g;
      const wanted = cases[i++];
      return wanted === "upper" ? g.toUpperCase() : wanted === "lower" ? g.toLowerCase() : g;
    });
  }
  return out.join("");
}

/** mulberry32: a small seeded generator, so a random share can be repeated. */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Reverse the letters inside every word; words, spaces and lines stay where they are. */
function reverseEachWord(text: string, options: ReverseOptions): string {
  const random = seededRandom(options.seed ?? 1);
  let index = 0;
  return text
    .split(/(\s+)/)
    .map((part) => {
      if (/^\s*$/.test(part)) return part;
      // A lone dash or an emoji is not a word for the "every second word" count.
      const counts = /[\p{L}\p{N}]/u.test(part);
      if (counts) index++;
      if (options.share === "second" && (!counts || index % 2 === 1)) return part;
      if (options.share === "random" && (!counts || random() < 0.5)) return part;
      return reverseOneWord(part, options);
    })
    .join("");
}

/** Glyph → letter tables for reading encoded text back, one per alphabet. */
interface ReadingTables {
  latin: Map<string, string>;
  cyrillic: Map<string, string>;
  /** Two-glyph groups of the Cyrillic table ("ıq" → ы). */
  groups: Map<string, string>;
  /** Cyrillic glyph → the other letter it may stand for: q is read as ь, but ъ has it too. */
  rivals: Map<string, string>;
  symbols: Record<string, string>;
}

const isRussianLetter = (ch: string): boolean => /^[а-яё]$/i.test(ch);
const isLatinLetter = (ch: string): boolean => /^[a-z]$/i.test(ch);

/** In both tables the first letter listed wins: щ comes back as ш and ъ as ь. */
function readingTables(
  pairs: ReadonlyArray<readonly [string, string]>,
  extra: ReadonlyArray<readonly [string, string]>,
  symbols: Record<string, string>,
): ReadingTables {
  const latin = new Map<string, string>();
  const cyrillic = new Map<string, string>();
  const put = (table: Map<string, string>, glyph: string, letter: string) => {
    if (!table.has(glyph)) table.set(glyph, letter);
  };
  const rivals = new Map<string, string>();
  for (const [letter, glyph] of pairs) {
    if (!isRussianLetter(letter)) continue;
    put(cyrillic, glyph, letter);
    const read = cyrillic.get(glyph) ?? letter;
    // Б and б share a glyph too, but a wrong capital does not change the word.
    if (read.toLowerCase() !== letter.toLowerCase()) rivals.set(glyph, letter);
  }
  for (const [letter, glyph] of pairs) {
    if (isRussianLetter(letter)) continue;
    const tables = isLatinLetter(letter) ? [latin] : [latin, cyrillic];
    for (const table of tables) {
      put(table, glyph, letter);
      // Two plain characters that turn into each other: b ↔ q, 6 ↔ 9, ( ↔ ).
      if (glyph.charCodeAt(0) < 128) put(table, letter, glyph);
    }
  }
  const groups = new Map(extra.map(([letter, group]) => [group, letter]));
  return { latin, cyrillic, groups, rivals, symbols };
}

const UNFLIP = readingTables(ROTATION_PAIRS, ROTATION_EXTRA, ROTATION_SYMBOLS);
const UNMIRROR = readingTables(MIRROR_PAIRS, MIRROR_EXTRA, MIRROR_SYMBOLS);

// Glyphs other generators use for the same letters.
for (const [glyph, letter] of [
  ["ņ", "й"],
  ["Ņ", "Й"],
  ["Һ", "ч"],
  ["Ɐ", "А"],
  ["ə", "е"],
]) {
  UNFLIP.cyrillic.set(glyph, letter);
}
UNMIRROR.cyrillic.set("ε", "з");
UNMIRROR.cyrillic.set("ᴙ", "я");
UNMIRROR.cyrillic.set("ᴎ", "и");

interface Reading {
  text: string;
  /** Doubtful letter pairs of the word: "ь/ъ". */
  doubts: string[];
}

/** The word read in one alphabet, or null when a letter of it cannot come from there. */
function readWord(word: string, tables: ReadingTables, script: Script): Reading | null {
  const table = tables[script];
  const glyphs = segmentGraphemes(word);
  const out: string[] = [];
  const rivals = new Map<number, string>();
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    const group = script === "cyrillic" ? tables.groups.get(g + (glyphs[i + 1] ?? "")) : undefined;
    if (group !== undefined) {
      out.push(group);
      i++;
      continue;
    }
    const hit = table.get(g) ?? table.get(g.normalize("NFC")) ?? table.get(g.normalize("NFD"));
    if (hit !== undefined) {
      const rival = script === "cyrillic" ? tables.rivals.get(g) : undefined;
      if (rival !== undefined) rivals.set(out.length, rival);
      out.push(hit);
      continue;
    }
    if (/\p{L}/u.test(g)) {
      const own = script === "cyrillic" ? /^\p{Script=Cyrillic}/u.test(g) : isLatinLetter(g);
      if (!own) return null;
    }
    out.push(tables.symbols[g] ?? g);
  }
  const doubts: string[] = [];
  for (const [i, rival] of rivals) {
    // The glyphs run backwards: the letter that follows in the word comes just before.
    // ъ stands only before a vowel, so the ь of «день» is certain.
    if (rival.toLowerCase() === "ъ" && !/^[аеёюя]/i.test(out[i - 1] ?? "")) continue;
    doubts.push(`${out[i]}/${rival}`.toLowerCase());
  }
  const read = out.reverse().join("");
  return { text: script === "cyrillic" ? tidyCyrillic(read) : read, doubts };
}

/** Undoes what one glyph per two characters loses: З or 3, and capitals without a glyph. */
function tidyCyrillic(word: string): string {
  if (/З/.test(word) && /^[\dЗ\p{P}]+$/u.test(word)) return word.replace(/З/g, "3");
  const letters = [...word].filter((c) => caseOf(c) !== "");
  const capitals = letters.filter((c) => caseOf(c) === "upper").length;
  // ЯБЛОКО: б, ч and я have one glyph for both cases, the rest of the word is in capitals.
  if (capitals >= 2 && letters.every((c) => caseOf(c) === "upper" || /[бчя]/.test(c))) {
    return word.toUpperCase();
  }
  return word;
}

/** Glyphs nobody types by accident: they give away which mode wrote the text. */
function tellTale(pairs: ReadonlyArray<readonly [string, string]>): Set<string> {
  const glyphs = pairs.map(([, glyph]) => glyph);
  // є is an ordinary Ukrainian letter; „, ¿ and ¡ are ordinary punctuation.
  return new Set(glyphs.filter((g) => !/^[\p{ASCII}а-яёєЄ„¿¡˙‾]+$/iu.test(g)));
}

const FLIP_GLYPHS = tellTale([...ROTATION_PAIRS, ...ROTATION_EXTRA]);
const MIRROR_GLYPHS = tellTale([...MIRROR_PAIRS, ...MIRROR_EXTRA]);

/** Guesses how the text was written: upside down, mirrored, or simply backwards. */
export function detectEncoding(text: string): EncodedKind {
  let flip = 0;
  let mirrored = 0;
  const glyphs = segmentGraphemes(text);
  for (let i = 0; i < glyphs.length; i++) {
    const pair = glyphs[i] + (glyphs[i + 1] ?? "");
    const inFlip = FLIP_GLYPHS.has(glyphs[i]) || FLIP_GLYPHS.has(pair);
    const inMirror = MIRROR_GLYPHS.has(glyphs[i]) || MIRROR_GLYPHS.has(pair);
    // A glyph both modes produce (ɔ, Ǝ, ʞ) says the text is encoded, but not how.
    if (inFlip) flip += inMirror ? 0.1 : 1;
    if (inMirror) mirrored += inFlip ? 0.1 : 1;
  }
  // Some Cyrillic letters turn into plain Latin ones, so a word mixes two alphabets: «NWN», «qNϽ».
  for (const word of text.match(/\p{L}+/gu) ?? []) {
    if (!/[а-яё]/i.test(word) || !/[a-z]/i.test(word)) continue;
    for (const c of word) {
      if (/[NR]/.test(c)) mirrored += 0.5;
      else if (/[uvwmUVW]/.test(c)) flip += 0.5;
      else if (/[dq]/.test(c)) flip += 0.1;
    }
  }
  if (flip === 0 && mirrored === 0) return "letter";
  return mirrored > flip ? "mirror" : "flip";
}

/**
 * Alphabet of the whole text. A word such as "ɐɯ" fits both («та», "ma"); the words that fit only
 * one of them decide, the longer side wins. `prefer` decides when there is nothing to go by.
 */
function mainScript(
  parts: ReadonlyArray<{ latin: Reading | null; cyrillic: Reading | null }>,
  prefer: Script,
): Script {
  let balance = 0;
  for (const { latin, cyrillic } of parts) {
    if (cyrillic && !latin) balance += cyrillic.text.length;
    if (latin && !cyrillic) balance -= latin.text.length;
  }
  if (balance === 0) return prefer;
  return balance > 0 ? "cyrillic" : "latin";
}

/**
 * Reads encoded text back: upside-down and mirrored text letter by letter, anything else as
 * plain backwards text. Every word is read in the alphabet of the text if it can be.
 */
export function decodeText(
  text: string,
  options: Pick<ReverseOptions, "prefer" | "alphabet" | "perLine"> = {},
): { output: string; kind: EncodedKind; doubts?: DecodeDoubts } {
  const kind = detectEncoding(text);
  const separately = options.perLine === true;
  if (kind === "letter") return { output: byLine(text, separately, reverseLetters), kind };
  const tables = kind === "flip" ? UNFLIP : UNMIRROR;
  const map = kind === "flip" ? ROTATION_MAP : MIRROR_MAP;
  const lines = text.split("\n").map((line) =>
    line.split(/(\s+)/).map((part) => {
      const blank = /^\s*$/.test(part);
      return {
        part,
        blank,
        latin: blank ? null : readWord(part, tables, "latin"),
        cyrillic: blank ? null : readWord(part, tables, "cyrillic"),
      };
    }),
  );
  // Turning the page over also puts the last line on top; a mirror keeps the lines in place.
  if (kind === "flip" && !separately) lines.reverse();
  const script = options.alphabet ?? mainScript(lines.flat(), options.prefer ?? "latin");
  const other: Script = script === "latin" ? "cyrillic" : "latin";
  const pairs = new Set<string>();
  const words = new Set<string>();
  const readPart = (word: (typeof lines)[number][number]): string => {
    if (word.blank) return word.part;
    const reading = word[script] ?? word[other];
    if (!reading) return swapAndReverse(word.part, map);
    for (const pair of reading.doubts) pairs.add(pair);
    if (reading.doubts.length > 0) {
      words.add(reading.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""));
    }
    return reading.text;
  };
  const output = lines.map((parts) => parts.reverse().map(readPart).join("")).join("\n");
  if (pairs.size === 0) return { output, kind };
  return { output, kind, doubts: { pairs: [...pairs].sort(), words: [...words] } };
}

/**
 * A palindrome reads the same both ways once case, spaces and punctuation are ignored
 * («А роза упала на лапу Азора», "Was it a car or a cat I saw?"); ё counts as е.
 * Needs at least three letters or digits, so "a" or "ok" is not reported.
 */
export function isPalindrome(text: string): boolean {
  const chars = [...text.toLowerCase().replace(/ё/g, "е")].filter((c) => /[\p{L}\p{Nd}]/u.test(c));
  if (chars.length < 3) return false;
  for (let i = 0, j = chars.length - 1; i < j; i++, j--) if (chars[i] !== chars[j]) return false;
  return true;
}

export function reverseText(
  text: string,
  mode: TextReverserMode,
  options: ReverseOptions = {},
): TextReverserResult {
  if (!text) return { output: "" };
  // A CR left over from Windows would lead the reversed line.
  const source = text.replace(/\r\n?/g, "\n");
  const separately = options.perLine === true;

  switch (mode) {
    case "letter":
      return { output: byLine(source, separately, reverseLetters) };
    case "flip":
      return { output: byLine(source, separately, flipUpsideDown) };
    case "mirror":
      return { output: byLine(source, true, mirrorLine) };
    case "eachWord":
      return { output: reverseEachWord(source, options) };
    case "line":
      return { output: source.split("\n").reverse().join("\n") };
    case "decode": {
      const { output, kind, doubts } = decodeText(source, options);
      return doubts ? { output, decoded: kind, doubts } : { output, decoded: kind };
    }
    default:
      return {
        output: byLine(source, true, (line) =>
          line.split(/\s+/).filter(Boolean).reverse().join(" "),
        ),
      };
  }
}
