/**
 * Converts text to binary and back. UTF-8 bytes by default (what TextEncoder and every
 * byte-based converter produce); UTF-16 code units (16 bits each); the single-byte Cyrillic
 * code pages Windows-1251, KOI8-R and CP866 used in school tasks and old files; and the
 * "Unicode code points" form some converters write (each character's number in base 2,
 * not padded to bytes), so their output can be read back.
 */

export type BinaryEncoding =
  | "utf-8"
  | "utf-16"
  | "windows-1251"
  | "koi8-r"
  | "ibm866"
  | "code-points";
export type BinarySeparator = "space" | "none" | "newline";

/** Every encoding, in the order the tool lists them. */
export const BINARY_ENCODINGS: readonly BinaryEncoding[] = [
  "utf-8",
  "utf-16",
  "windows-1251",
  "koi8-r",
  "ibm866",
  "code-points",
];

type SingleByte = "windows-1251" | "koi8-r" | "ibm866";
const SINGLE_BYTE: readonly SingleByte[] = ["windows-1251", "koi8-r", "ibm866"];

function isSingleByte(e: BinaryEncoding): e is SingleByte {
  return (SINGLE_BYTE as readonly string[]).includes(e);
}

/** Bits per group the encoding writes: a byte, a UTF-16 code unit, or a whole code point. */
export function groupWidth(encoding: BinaryEncoding): 8 | 16 | null {
  if (encoding === "utf-16") return 16;
  if (encoding === "code-points") return null;
  return 8;
}

export interface TextToBinaryOptions {
  encoding?: BinaryEncoding;
  separator?: BinarySeparator;
}

export interface TextToBinaryResult {
  binary: string;
  /** Characters counted by Unicode code point, so an emoji is one character. */
  charCount: number;
  /** Bytes the text takes in the encoding; null for code points, which are not bytes. */
  byteCount: number | null;
  bitCount: number;
  /** Characters the chosen single-byte code page cannot represent; they are left out. */
  unencodable: string[];
}

export type BinaryIssue =
  /** A group with something other than 0 and 1 (a 0b prefix is fine). */
  | { kind: "not-binary"; group: string }
  /** A run of bits that cannot be cut into whole bytes (or 16-bit units in UTF-16). */
  | { kind: "not-whole-bytes"; group: string; bits: number }
  /** In code-point mode: a number above U+10FFFF or a surrogate, which is not a character. */
  | { kind: "not-code-point"; group: string }
  /** The bytes are not valid UTF-8; the text shows U+FFFD where a sequence breaks. */
  | { kind: "invalid-utf8" }
  /** A UTF-16 surrogate without its pair; the text shows U+FFFD in its place. */
  | { kind: "invalid-utf16" };

export interface BinaryToTextResult {
  text: string;
  charCount: number;
  /** Bytes decoded; null for code points. */
  byteCount: number | null;
  /** Bits in the groups that were decoded; rejected groups do not count. */
  bitCount: number;
  isValid: boolean;
  issues: BinaryIssue[];
}

const SEPARATORS: Record<BinarySeparator, string> = { space: " ", none: "", newline: "\n" };

const codePageMaps = new Map<SingleByte, Map<string, number>>();

/** Character → byte of a code page, built from the platform's own decoder (no hand-typed table). */
function codePage(encoding: SingleByte): Map<string, number> {
  const cached = codePageMaps.get(encoding);
  if (cached) return cached;
  const decoder = new TextDecoder(encoding);
  const map = new Map<string, number>();
  for (let b = 0; b < 256; b++) {
    const ch = decoder.decode(Uint8Array.of(b));
    if (ch !== "\uFFFD" && !map.has(ch)) map.set(ch, b);
  }
  codePageMaps.set(encoding, map);
  return map;
}

/**
 * The bytes of `text` in a byte encoding, and the characters it could not encode. UTF-16 is
 * big-endian, so the bytes read in the same order as the 16-bit groups. Code points are not
 * bytes: that form is handled by `textToBinary` directly and gets UTF-8 here.
 */
export function encodeText(
  text: string,
  encoding: BinaryEncoding = "utf-8",
): { bytes: Uint8Array; unencodable: string[] } {
  if (encoding === "utf-16") {
    const bytes = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) {
      const unit = text.charCodeAt(i);
      bytes[i * 2] = unit >> 8;
      bytes[i * 2 + 1] = unit & 0xff;
    }
    return { bytes, unencodable: [] };
  }
  if (!isSingleByte(encoding)) return { bytes: new TextEncoder().encode(text), unencodable: [] };
  const map = codePage(encoding);
  const out: number[] = [];
  const unencodable: string[] = [];
  for (const ch of text) {
    const b = map.get(ch);
    if (b === undefined) {
      if (!unencodable.includes(ch)) unencodable.push(ch);
    } else out.push(b);
  }
  return { bytes: Uint8Array.from(out), unencodable };
}

const BYTE_BITS = Array.from({ length: 256 }, (_, b) => b.toString(2).padStart(8, "0"));

const BYTE_OF = new Map(BYTE_BITS.map((bits, b) => [bits, b]));

/** Eight bits of one byte, e.g. 72 → "01001000". */
export function byteToBits(byte: number): string {
  return BYTE_BITS[byte & 0xff];
}

/** A code point in base 2, at least 8 digits so ASCII reads as in UTF-8: я → "10001001111". */
export function codePointToBits(codePoint: number): string {
  return codePoint.toString(2).padStart(8, "0");
}

/** The groups of bits for `text`: bytes, 16-bit UTF-16 units, or code points. */
function toGroups(
  text: string,
  encoding: BinaryEncoding,
): { groups: string[]; unencodable: string[] } {
  if (encoding === "code-points") {
    return {
      groups: Array.from(text, (ch) => codePointToBits(ch.codePointAt(0) ?? 0)),
      unencodable: [],
    };
  }
  if (encoding === "utf-16") {
    const groups: string[] = [];
    for (let i = 0; i < text.length; i++) {
      groups.push(text.charCodeAt(i).toString(2).padStart(16, "0"));
    }
    return { groups, unencodable: [] };
  }
  const { bytes, unencodable } = encodeText(text, encoding);
  return { groups: Array.from(bytes, byteToBits), unencodable };
}

export function textToBinary(text: string, options: TextToBinaryOptions = {}): TextToBinaryResult {
  const encoding = options.encoding ?? "utf-8";
  if (!text) {
    return {
      binary: "",
      charCount: 0,
      byteCount: encoding === "code-points" ? null : 0,
      bitCount: 0,
      unencodable: [],
    };
  }
  const { groups, unencodable } = toGroups(text, encoding);
  // Code points have no fixed width, so without a separator they could not be read back.
  let separator = options.separator ?? "space";
  if (encoding === "code-points" && separator === "none") separator = "space";
  let bitCount = 0;
  for (const g of groups) bitCount += g.length;
  return {
    binary: groups.join(SEPARATORS[separator]),
    charCount: Array.from(text).length,
    byteCount: encoding === "code-points" ? null : bitCount / 8,
    bitCount,
    unencodable,
  };
}

export interface CharBreakdown {
  char: string;
  codePoint: number;
  /** The character's groups of bits in the encoding; empty when the code page lacks it. */
  groups: string[];
}

/** Character by character: its code point and its bits in the encoding (first `limit` only). */
export function breakdown(
  text: string,
  encoding: BinaryEncoding = "utf-8",
  limit = 64,
): { rows: CharBreakdown[]; total: number } {
  const chars = Array.from(text);
  const rows = chars.slice(0, limit).map((char) => ({
    char,
    codePoint: char.codePointAt(0) ?? 0,
    groups: toGroups(char, encoding).groups,
  }));
  return { rows, total: chars.length };
}

/** Splits one group of bits into values of `width` bits; null when it does not divide evenly. */
function splitGroup(group: string, width: 8 | 16): number[] | null {
  if (group.length <= width) return [BYTE_OF.get(group) ?? Number.parseInt(group, 2)];
  // A run of bits without separators: whole units first, 7-bit ASCII as the byte fallback.
  const widths = width === 8 ? [8, 7] : [16];
  for (const w of widths) {
    if (group.length % w !== 0) continue;
    const out: number[] = [];
    for (let i = 0; i < group.length; i += w) {
      out.push(Number.parseInt(group.slice(i, i + w), 2));
    }
    return out;
  }
  return null;
}

/**
 * True for a group of 0 and 1 only. A loop, not /^[01]+$/: on a run of millions of bits the
 * regexp can exhaust V8's backtracking stack (seen under coverage and on a busy machine).
 */
function isBits(group: string): boolean {
  if (group.length === 0) return false;
  for (let i = 0; i < group.length; i++) {
    const c = group.charCodeAt(i);
    if (c !== 0x30 && c !== 0x31) return false;
  }
  return true;
}

/** Groups of a binary string: split on spaces, line breaks, commas, semicolons or pipes; 0b dropped. */
function splitBinary(binary: string): string[] {
  return binary
    .split(/[\s,;|]+/)
    .map((g) => g.replace(/^0b/i, ""))
    .filter(Boolean);
}

const EMPTY: BinaryToTextResult = {
  text: "",
  charCount: 0,
  byteCount: 0,
  bitCount: 0,
  isValid: true,
  issues: [],
};

/**
 * Decodes binary to text. Groups may be separated by spaces, line breaks, commas, semicolons
 * or pipes, may carry a 0b prefix, and may be written without any separator at all (split
 * into 8-bit bytes, or 7-bit ASCII when the length is not a multiple of 8; into 16-bit units
 * in UTF-16). Groups that cannot be read are reported in `issues` and left out; the rest
 * still decode.
 */
export function binaryToText(
  binary: string,
  options: { encoding?: BinaryEncoding } = {},
): BinaryToTextResult {
  const encoding = options.encoding ?? "utf-8";
  const groups = splitBinary(binary);
  if (groups.length === 0) {
    return { ...EMPTY, byteCount: encoding === "code-points" ? null : 0 };
  }

  const issues: BinaryIssue[] = [];
  const values: number[] = [];
  let bitCount = 0;
  const width = groupWidth(encoding);
  for (const group of groups) {
    if (!isBits(group)) {
      issues.push({ kind: "not-binary", group });
      continue;
    }
    if (width === null) {
      const cp = group.length <= 21 ? Number.parseInt(group, 2) : -1;
      if (cp < 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
        issues.push({ kind: "not-code-point", group });
        continue;
      }
      values.push(cp);
      bitCount += group.length;
      continue;
    }
    const split = splitGroup(group, width);
    if (!split) {
      issues.push({ kind: "not-whole-bytes", group, bits: group.length });
      continue;
    }
    // One by one: spreading a megabit run would overflow the call stack.
    for (const v of split) values.push(v);
    bitCount += group.length;
  }

  let text: string;
  let byteCount: number | null = values.length;
  if (encoding === "code-points") {
    byteCount = null;
    const parts: string[] = [];
    for (let i = 0; i < values.length; i += 4096) {
      parts.push(String.fromCodePoint(...values.slice(i, i + 4096)));
    }
    text = parts.join("");
  } else if (encoding === "utf-16") {
    byteCount = values.length * 2;
    // A lone surrogate is not a character: it becomes U+FFFD and is reported.
    let lone = false;
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (v >= 0xd800 && v <= 0xdbff && values[i + 1] >= 0xdc00 && values[i + 1] <= 0xdfff) {
        i++;
      } else if (v >= 0xd800 && v <= 0xdfff) {
        values[i] = 0xfffd;
        lone = true;
      }
    }
    const parts: string[] = [];
    for (let i = 0; i < values.length; i += 4096) {
      parts.push(String.fromCharCode(...values.slice(i, i + 4096)));
    }
    text = parts.join("");
    if (lone) issues.push({ kind: "invalid-utf16" });
  } else if (encoding === "utf-8") {
    const data = Uint8Array.from(values);
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch {
      text = new TextDecoder("utf-8").decode(data);
      issues.push({ kind: "invalid-utf8" });
    }
  } else {
    text = new TextDecoder(encoding).decode(Uint8Array.from(values));
  }

  return {
    text,
    charCount: Array.from(text).length,
    byteCount,
    bitCount,
    isValid: issues.length === 0,
    issues,
  };
}

/**
 * Russian letter frequencies, % (Национальный корпус русского языка, as listed in Wikipedia's
 * «Частотность»). ё is raised from 0.04 because the corpus mostly writes it as е.
 */
const RU_FREQ: Record<string, number> = {
  о: 10.97,
  е: 8.45,
  а: 8.01,
  и: 7.35,
  н: 6.7,
  т: 6.26,
  с: 5.47,
  р: 4.73,
  в: 4.54,
  л: 4.4,
  к: 3.49,
  м: 3.21,
  д: 2.98,
  п: 2.81,
  у: 2.62,
  я: 2.01,
  ы: 1.9,
  ь: 1.74,
  г: 1.7,
  з: 1.65,
  б: 1.59,
  ч: 1.44,
  й: 1.21,
  х: 0.97,
  ж: 0.94,
  ш: 0.73,
  ю: 0.64,
  ц: 0.48,
  щ: 0.36,
  э: 0.32,
  ф: 0.26,
  ъ: 0.04,
  ё: 0.2,
};
const RU_VOWELS = new Set("аеёиоуыэюя");
/**
 * How common each pair of Russian letters is, row = first letter, column = second, in the
 * order of RU_ALPHABET (ё counted as е). Counted once over the Russian text of this site
 * (620,000 letter pairs): digit = floor(ln(observed / expected from the two letters' own
 * frequencies) + 5), clamped to 1–9; 0 = seen fewer than 3 times.
 * Misread bytes give letter soup whose neighbours rarely pair; this tells "кофе" from its
 * KOI8-R reading "ЙНТЕ".
 */
const RU_ALPHABET = "абвгдежзийклмнопрстуфхцчшщъыьэюя";
const RU_PAIRS = [
  "15555466165555154554555556000065",
  "42110514404533526216044006863433",
  "50412503504434544535040135064003",
  "42035400402533605104005200000600",
  "53513533504515554415334320553034",
  "14465355155556146552544455000211",
  "40006601504155230104000300003000",
  "65535430404255404105003100453004",
  "24444446355555144551656554000055",
  "00205000005655122560404450000000",
  "51430321501523515536003010000400",
  "53120542603313500215400302057066",
  "54530600503253550316200100052005",
  "51334511504304511445404232064034",
  "16666354265554165552545554000713",
  "40001400503412646115001020033004",
  "51422542504143521345452132053014",
  "43422440405533453464242550445336",
  "53413501404224545514300400056023",
  "25365366145564064550450656000070",
  "50000302500431605144620000020000",
  "32532400403334606405003030000000",
  "53500500601000200305003200060000",
  "50000500604005120053000040004000",
  "52000600605404344145000003003000",
  "50000600600003000004000000602000",
  "00000700000000000000000000040007",
  "06655522074451054440070663011000",
  "03142205206046000450405283000473",
  "00000002006553000070640040000030",
  "17005003041202003360000708000042",
  "04555545142364023460067606000074",
].join("");

function pairScore(a: string, b: string): number {
  const i = RU_ALPHABET.indexOf(a === "ё" ? "е" : a);
  const j = RU_ALPHABET.indexOf(b === "ё" ? "е" : b);
  if (i < 0 || j < 0) return 0;
  const bucket = Number(RU_PAIRS[i * 32 + j]);
  return bucket === 0 ? -1.2 : (bucket - 4.5) * 0.3;
}
/** Ukrainian and Belarusian letters: real text, but rarer here than Russian. */
const OTHER_CYRILLIC = new Set("іїєґў");
/** Signs common in real text, in Russian typography and next to numbers. */
const COMMON_SIGNS = new Set("«»„“”‘’—–…°");
const CURRENCY = new Set("€£¥₽$");
/** Signs that real text has now and then; neutral evidence. */
const RARE_SIGNS = new Set("©®±·§¢");

const reLetter = /\p{L}/u;
const reUpper = /\p{Lu}/u;
const reLower = /\p{Ll}/u;
const reCyrillic = /\p{Script=Cyrillic}/u;
const reLatin = /\p{Script=Latin}/u;
const reKnownScript =
  /[\p{Script=Greek}\p{Script=Armenian}\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Thai}\p{Script=Georgian}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const reEmoji = /\p{Extended_Pictographic}/u;

function letterScore(ch: string): number {
  const lower = ch.toLowerCase();
  const freq = RU_FREQ[lower];
  if (freq !== undefined) return Math.min(0.95, Math.max(-0.6, 0.3 + 0.25 * Math.log(freq)));
  if (ch < "\u0080") return 1;
  if (reLatin.test(ch)) return 0.5;
  if (OTHER_CYRILLIC.has(lower)) return 0;
  if (reCyrillic.test(ch)) return -0.5;
  if (reKnownScript.test(ch)) return 0.4;
  return -2;
}

/** Score of one word (a run of letters): its letters plus what its shape says. */
function wordScore(word: string[], latinMinority: boolean, cyrMinority: boolean): number {
  let score = 0;
  let ascii = 0;
  let accented = 0;
  let cyr = 0;
  let ru = 0;
  let vowels = 0;
  for (const ch of word) {
    score += letterScore(ch);
    if (ch < "\u0080") ascii++;
    else if (reLatin.test(ch)) accented++;
    else if (reCyrillic.test(ch)) {
      cyr++;
      const lower = ch.toLowerCase();
      if (RU_FREQ[lower] !== undefined) ru++;
      if (RU_VOWELS.has(lower)) vowels++;
    }
  }
  const latin = ascii + accented;
  // Latin and Cyrillic letters in one word: a misread byte (é read as И gives "cafИ").
  if (latin && cyr) score -= 3;
  // Case: lower, Capitalised or CAPITALS; anything else ("РџСЂРёРІ", "пРИВЕТ") is misread.
  const cased = word.filter((ch) => reUpper.test(ch) || reLower.test(ch));
  if (cased.length > 1) {
    const upperAt = cased.map((ch) => reUpper.test(ch));
    const allUpper = upperAt.every(Boolean);
    const restLower = upperAt.slice(1).every((u) => !u);
    // Lowercase text read in the other KOI8-R / Windows-1251 half comes out in capitals.
    if (allUpper) score -= 0.25 * cased.length;
    else if (!restLower) score -= 2;
  }
  if (ru > 1 && ru === word.length) {
    // No vowel: not a word, unless an abbreviation in capitals (СССР).
    if (vowels === 0) score -= cased.every((ch) => reUpper.test(ch)) ? 0.5 : 2;
    if ("ьъы".includes(word[0].toLowerCase())) score -= 1.5;
    const lower = word.join("").toLowerCase();
    for (let i = 1; i < word.length; i++) {
      score += pairScore(lower[i - 1], lower[i]);
    }
  }
  if (accented) {
    // é inside an English word reads right; a word of accented letters only does not.
    if (accented > ascii && word.length > 1) score -= 1.5;
    else if (ascii) score += 0.5;
  }
  if ((cyr && cyrMinority) || (latin && latinMinority)) score -= 1;
  return score;
}

/**
 * How much `text` looks like real writing, per character: letters of a known script in words
 * of a natural shape score high; box drawing, symbols, letters of rare scripts and words that
 * mix scripts or case score low. Used to compare readings of the same bits, nothing more.
 */
export function textScore(text: string): number {
  const chars = Array.from(text);
  let latin = 0;
  let cyr = 0;
  for (const ch of chars) {
    if (reCyrillic.test(ch)) cyr++;
    else if (reLatin.test(ch)) latin++;
  }
  // In text of mostly one script, a word or two of the other is a sign of a misread byte.
  const cyrMinority = cyr > 0 && latin >= 2 * cyr;
  const latinMinority = latin > 0 && cyr >= 2 * latin;
  let score = 0;
  let counted = 0;
  let word: string[] = [];
  const flush = () => {
    if (word.length) score += wordScore(word, latinMinority, cyrMinority);
    word = [];
  };
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (reLetter.test(ch)) {
      word.push(ch);
      counted++;
      continue;
    }
    flush();
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") continue;
    counted++;
    const c = ch.codePointAt(0) ?? 0;
    if (c >= 0x30 && c <= 0x39) score += 0.5;
    else if (c < 0x80) score += c < 0x20 || c === 0x7f ? -3 : 0.3;
    else if (COMMON_SIGNS.has(ch)) score += 0.3;
    else if (CURRENCY.has(ch))
      score += /\d/.test(chars[i - 1] ?? "") || /\d/.test(chars[i + 1] ?? "") ? 1 : 0.5;
    else if (RARE_SIGNS.has(ch)) score -= 0.3;
    else if (/\s/u.test(ch)) score -= 1;
    else if (ch === "№") score += /[\s\d]/.test(chars[i + 1] ?? " ") ? 0.1 : -1;
    else if (reEmoji.test(ch)) score += 0.4;
    else if (/\p{Nd}/u.test(ch)) score += 0.2;
    else if (c === 0xfffd || /[\p{Cc}\p{Co}\p{Cn}\p{Cs}]/u.test(ch)) score -= 3;
    else score -= 2;
  }
  flush();
  return counted ? score / counted : 0;
}

/** Control characters other than tab and line breaks: a sign the bits were read the wrong way. */
function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || (c >= 0x7f && c <= 0x9f)) {
      return true;
    }
  }
  return false;
}

const SAMPLE_GROUPS = 2048;
const SAMPLE_BITS = 16384;

/** True when a group continues the character before it: a UTF-8 tail byte or a low surrogate. */
function continues(bits: string): boolean {
  return (
    (bits.length === 8 && bits.startsWith("10")) || (bits.length === 16 && /^110111/.test(bits))
  );
}

/**
 * The first 2,048 groups of `binary`, a long unseparated run cut to about 16,384 bits. The cut
 * always falls between two characters, so a valid input never turns into a broken sample.
 */
function sample(binary: string): string[] {
  const sliced = binary.length > SAMPLE_BITS * 2;
  const groups = splitBinary(sliced ? binary.slice(0, SAMPLE_BITS * 2) : binary);
  // The slice may have cut the last group short; its first bits still say what it starts.
  let next = sliced && groups.length > 1 ? groups.pop() : undefined;
  if (groups.length > SAMPLE_GROUPS) {
    next = groups[SAMPLE_GROUPS];
    groups.length = SAMPLE_GROUPS;
  }
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g.length <= SAMPLE_BITS) continue;
    let end: number;
    if (g.length % 8 !== 0 && g.length % 7 === 0) end = Math.floor(SAMPLE_BITS / 56) * 56 + 7;
    else {
      // Whole 16-bit units, cut before a byte or unit that starts a character.
      end = SAMPLE_BITS;
      while (end > 16 && (g.startsWith("10", end) || g.startsWith("110111", end))) end -= 16;
    }
    groups[i] = g.slice(0, end);
    groups.length = i + 1;
    return groups;
  }
  while (next !== undefined && groups.length > 1 && continues(next)) next = groups.pop();
  return groups;
}

export interface EncodingSuggestion {
  encoding: BinaryEncoding;
  /** The decoded text in that encoding, so the user can see it is right before switching. */
  text: string;
}

/** A reading must score this much per character to be offered. */
const MIN_SCORE = 0.35;
/** ...and beat the current reading by this much. */
const MARGIN = 0.25;
/** Readings this close to the best are offered too: the bits alone cannot tell them apart. */
const CLOSE = 0.15;

/**
 * Other encodings the binary probably came from, best first; empty when the current reading
 * is fine or nothing reads better. Every encoding that can read the bits is tried and its
 * text scored (`textScore`); one is offered when it reads as text and clearly better than
 * the current reading, or the current reading has errors. When two readings score close
 * (a short word can be real in Windows-1251 and in KOI8-R), both are returned.
 *
 * Pass the full decode of the current encoding as `current` result when you have it: its
 * errors, not the sample's, decide whether the current reading is broken.
 */
export function suggestEncodings(
  input: string,
  current: BinaryEncoding,
  currentResult?: BinaryToTextResult,
): EncodingSuggestion[] {
  // A sample is enough to tell encodings apart, and keeps a pasted megabyte responsive.
  const groups = sample(input);
  if (groups.length === 0 || groups.some((g) => !isBits(g))) return [];
  const binary = groups.join(" ");
  const now = binaryToText(binary, { encoding: current });
  const nowValid = currentResult ? currentResult.isValid : now.isValid;
  const nowScore =
    nowValid && !hasControl(now.text) ? textScore(now.text) : Number.NEGATIVE_INFINITY;

  const codePointsFit = groups.every((g) => g.length <= 21);
  // A 14- or 21-bit run reads as 7-bit ASCII and as one code point alike: offer the other.
  const sevenBitRun = groups.some((g) => g.length > 8 && g.length % 8 !== 0);
  const utf16Fits = groups.every((g) => g.length % 16 === 0);

  const candidates: (EncodingSuggestion & { score: number })[] = [];
  const seen = new Set([now.text]);
  for (const encoding of BINARY_ENCODINGS) {
    if (encoding === current) continue;
    if (encoding === "code-points" && !codePointsFit) continue;
    if (encoding === "utf-16" && !utf16Fits) continue;
    const r = binaryToText(binary, { encoding });
    if (!r.isValid || !r.text || hasControl(r.text) || seen.has(r.text)) continue;
    seen.add(r.text);
    let score = textScore(r.text);
    // Random bytes are rarely valid UTF-8: two or more decoded characters of known scripts,
    // or one four-byte character, are strong evidence.
    if (encoding === "utf-8") {
      const multi = Array.from(r.text).filter((ch) => ch > "\u007f");
      if ((multi.length >= 2 || (multi[0]?.codePointAt(0) ?? 0) > 0xffff) && score > 0) {
        score += 0.5;
      }
    }
    const hint = encoding === "code-points" && sevenBitRun;
    // One or two characters that already read fine prove nothing about the encoding.
    if (nowScore > Number.NEGATIVE_INFINITY && !hint && r.text.replace(/\s/g, "").length < 3)
      continue;
    const margin = hint ? Number.NEGATIVE_INFINITY : MARGIN;
    if (score >= MIN_SCORE && score >= nowScore + margin) {
      candidates.push({ encoding, text: r.text, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (!best) return [];
  // A byte or two can be a letter in every code page: show them all and let the reader pick.
  const short = best.text.replace(/\s/g, "").length < 3;
  return candidates
    .filter((c) => short || c.score >= best.score - CLOSE)
    .slice(0, 4)
    .map(({ encoding, text }) => ({ encoding, text }));
}
