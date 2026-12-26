/**
 * Converts text to hexadecimal bytes and back. UTF-8 by default (what TextEncoder, Python's
 * `str.encode().hex()` and most converters produce); UTF-16 in both byte orders (Windows
 * "Unicode" files are little-endian); the single-byte Cyrillic code pages Windows-1251,
 * KOI8-R and CP866 and the Western Windows-1252, found in old files and dumps.
 *
 * The decoder reads hex the way it is pasted from other places: bytes separated by spaces,
 * line breaks, commas, colons, semicolons, dashes, underscores or pipes; with 0x, \x or %
 * before a byte or h after it; or as an `xxd` / `hexdump -C` dump, whose offsets and text
 * column are dropped. Groups that cannot be read are reported and skipped; the rest decode.
 */

import { decodeWindows1252 } from "../text/_text-encoding.js";
import { textScore } from "./text-to-binary.js";

export type HexEncoding =
  | "utf-8"
  | "utf-16le"
  | "utf-16be"
  | "windows-1251"
  | "koi8-r"
  | "ibm866"
  | "windows-1252";
export type HexSeparator = "space" | "none" | "comma" | "colon" | "newline";
export type HexPrefix = "none" | "0x" | "\\x" | "%";
export type HexCase = "lower" | "upper";

/** Every encoding, in the order the tool lists them. */
export const HEX_ENCODINGS: readonly HexEncoding[] = [
  "utf-8",
  "utf-16le",
  "utf-16be",
  "windows-1251",
  "koi8-r",
  "ibm866",
  "windows-1252",
];

export const HEX_SEPARATORS: readonly HexSeparator[] = [
  "space",
  "none",
  "comma",
  "colon",
  "newline",
];
export const HEX_PREFIXES: readonly HexPrefix[] = ["none", "0x", "\\x", "%"];

type SingleByte = "windows-1251" | "koi8-r" | "ibm866" | "windows-1252";

function isSingleByte(e: HexEncoding): e is SingleByte {
  return e !== "utf-8" && e !== "utf-16le" && e !== "utf-16be";
}

const SEPARATORS: Record<HexSeparator, string> = {
  space: " ",
  none: "",
  comma: ", ",
  colon: ":",
  newline: "\n",
};

const codePageMaps = new Map<SingleByte, Map<string, number>>();

/**
 * Bytes of a single-byte code page as browsers read them. Windows-1252 goes by its own table,
 * since some Node releases decode it as Latin-1 (0x80–0x9F as C1 controls).
 */
function decodeSingleByte(bytes: Uint8Array, encoding: SingleByte): string {
  return encoding === "windows-1252"
    ? decodeWindows1252(bytes)
    : new TextDecoder(encoding).decode(bytes);
}

/** Character → byte of a code page, built from the decoder above (no hand-typed table). */
function codePage(encoding: SingleByte): Map<string, number> {
  const cached = codePageMaps.get(encoding);
  if (cached) return cached;
  const map = new Map<string, number>();
  for (let b = 0; b < 256; b++) {
    const ch = decodeSingleByte(Uint8Array.of(b), encoding);
    if (ch !== "\uFFFD" && !map.has(ch)) map.set(ch, b);
  }
  codePageMaps.set(encoding, map);
  return map;
}

/** The bytes of `text` in `encoding`, and the characters the code page has no byte for. */
export function encodeText(
  text: string,
  encoding: HexEncoding = "utf-8",
): { bytes: Uint8Array; unencodable: string[] } {
  if (encoding === "utf-8") return { bytes: new TextEncoder().encode(text), unencodable: [] };
  if (encoding === "utf-16le" || encoding === "utf-16be") {
    const bytes = new Uint8Array(text.length * 2);
    const hiFirst = encoding === "utf-16be";
    for (let i = 0; i < text.length; i++) {
      const unit = text.charCodeAt(i);
      bytes[i * 2 + (hiFirst ? 0 : 1)] = unit >> 8;
      bytes[i * 2 + (hiFirst ? 1 : 0)] = unit & 0xff;
    }
    return { bytes, unencodable: [] };
  }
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

const LOWER = Array.from({ length: 256 }, (_, b) => b.toString(16).padStart(2, "0"));
const UPPER = LOWER.map((h) => h.toUpperCase());

export interface TextToHexOptions {
  encoding?: HexEncoding;
  separator?: HexSeparator;
  prefix?: HexPrefix;
  case?: HexCase;
}

export interface TextToHexResult {
  hex: string;
  /** Characters counted by Unicode code point, so an emoji is one character. */
  charCount: number;
  byteCount: number;
  /** Characters the chosen code page cannot represent; they are left out of the hex. */
  unencodable: string[];
}

/** Writes bytes as hex: two digits each, with the chosen prefix, case and separator. */
export function formatBytes(bytes: Uint8Array, options: TextToHexOptions = {}): string {
  const digits = options.case === "upper" ? UPPER : LOWER;
  const prefix = options.prefix && options.prefix !== "none" ? options.prefix : "";
  const sep = SEPARATORS[options.separator ?? "space"];
  const parts = new Array<string>(bytes.length);
  for (let i = 0; i < bytes.length; i++) parts[i] = prefix + digits[bytes[i]];
  return parts.join(sep);
}

export function textToHex(text: string, options: TextToHexOptions = {}): TextToHexResult {
  if (!text) return { hex: "", charCount: 0, byteCount: 0, unencodable: [] };
  const { bytes, unencodable } = encodeText(text, options.encoding ?? "utf-8");
  return {
    hex: formatBytes(bytes, options),
    charCount: Array.from(text).length,
    byteCount: bytes.length,
    unencodable,
  };
}

export type HexIssue =
  /** A group with something other than hex digits (after prefixes are removed). */
  | { kind: "not-hex"; group: string }
  /** A group with an odd number of digits, which cannot be cut into whole bytes. */
  | { kind: "odd-digits"; group: string; digits: number }
  /** UTF-16 needs two bytes per unit; the last byte has no pair and was dropped. */
  | { kind: "odd-bytes"; bytes: number }
  /** The bytes are not valid UTF-8; the text shows U+FFFD where a sequence breaks. */
  | { kind: "invalid-utf8" }
  /** A UTF-16 surrogate without its pair; the text shows U+FFFD in its place. */
  | { kind: "invalid-utf16" };

/** A byte-order mark at the start of the bytes: it marks the encoding and is not text. */
export type HexBom = "utf-8" | "utf-16le" | "utf-16be";

export interface HexToTextResult {
  text: string;
  charCount: number;
  /** Bytes decoded, the byte-order mark included; rejected groups do not count. */
  byteCount: number;
  isValid: boolean;
  issues: HexIssue[];
  /** The byte-order mark the bytes start with, removed from `text`; null when none. */
  bom: HexBom | null;
  /** True when offsets and a text column of an xxd or hexdump -C dump were removed. */
  dump: boolean;
}

/** One digit 0–9, a–f, A–F → its value; -1 otherwise. */
function hexDigit(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  return -1;
}

/** True for a non-empty run of hex digits. A loop: a regexp on megabyte runs can blow the stack. */
function isHex(group: string): boolean {
  if (group.length === 0) return false;
  for (let i = 0; i < group.length; i++) {
    if (hexDigit(group.charCodeAt(i)) < 0) return false;
  }
  return true;
}

/** An xxd line: an offset of 6+ hex digits and a colon ("00000010: 4865 6c6c  Hello"). */
const XXD_LINE = /^\s*[0-9a-f]{6,16}:\s/i;
/** A hexdump -C line: offset, two spaces, bytes, the text between pipes at the end. */
const HEXDUMP_LINE = /^\s*[0-9a-f]{6,16} {2}.*\|.*\|\s*$/i;
/** The last line of hexdump -C: only the offset after the last byte. */
const OFFSET_ONLY = /^\s*[0-9a-f]{6,16}\s*$/i;

/**
 * The hex part of a pasted xxd or hexdump -C dump: offsets and the text column go, the bytes
 * stay. Returns null when the input is not a dump, so ordinary hex is never cut.
 */
function stripDump(input: string): string | null {
  const lines = input.split(/\r?\n/);
  if (!lines.some((l) => XXD_LINE.test(l) || HEXDUMP_LINE.test(l))) return null;
  const out: string[] = [];
  for (const line of lines) {
    if (XXD_LINE.test(line)) {
      // xxd: bytes in groups separated by one space; two or more spaces before the text.
      out.push(line.replace(/^\s*[0-9a-f]+:\s?/i, "").split(/ {2,}/)[0]);
    } else if (HEXDUMP_LINE.test(line)) {
      out.push(line.replace(/^\s*[0-9a-f]+ {2}/i, "").replace(/\|.*\|\s*$/, ""));
    } else if (!OFFSET_ONLY.test(line)) {
      // Anything else (hexdump's "*" for repeated lines) is kept, so it is reported.
      out.push(line);
    }
  }
  return out.join("\n");
}

/** Groups of hex: separators split, prefixes (0x, \x, %, U+ is not one) and an h suffix go. */
function splitHex(input: string): string[] {
  return (
    input
      // \x48\x65 and %48%65 are written without separators: each prefix starts a group.
      .replace(/\\x|%|0x/gi, " ")
      .split(/[\s,;:|_-]+/)
      .map((g) => (/^[0-9a-f]+h$/i.test(g) ? g.slice(0, -1) : g))
      .filter(Boolean)
  );
}

interface ParsedHex {
  bytes: Uint8Array;
  issues: HexIssue[];
  dump: boolean;
}

/** The bytes of a hex string, and the groups that could not be read. */
export function parseHex(input: string): ParsedHex {
  const stripped = stripDump(input);
  const groups = splitHex(stripped ?? input);
  const issues: HexIssue[] = [];
  let total = 0;
  const good: string[] = [];
  for (const g of groups) {
    if (!isHex(g)) issues.push({ kind: "not-hex", group: g });
    else if (g.length % 2 !== 0) issues.push({ kind: "odd-digits", group: g, digits: g.length });
    else {
      good.push(g);
      total += g.length / 2;
    }
  }
  const bytes = new Uint8Array(total);
  let k = 0;
  for (const g of good) {
    for (let i = 0; i < g.length; i += 2) {
      bytes[k++] = hexDigit(g.charCodeAt(i)) * 16 + hexDigit(g.charCodeAt(i + 1));
    }
  }
  return { bytes, issues, dump: stripped !== null };
}

const BOMS: { bom: HexBom; bytes: number[] }[] = [
  { bom: "utf-8", bytes: [0xef, 0xbb, 0xbf] },
  { bom: "utf-16le", bytes: [0xff, 0xfe] },
  { bom: "utf-16be", bytes: [0xfe, 0xff] },
];

/** The byte-order mark the bytes start with, when it is the mark of `encoding`. */
function bomOf(bytes: Uint8Array, encoding: HexEncoding): HexBom | null {
  for (const { bom, bytes: mark } of BOMS) {
    if (bom === encoding && mark.every((b, i) => bytes[i] === b)) return bom;
  }
  return null;
}

/** Decodes bytes in `encoding`; a BOM of that encoding is reported and left out of the text. */
export function decodeBytes(
  bytes: Uint8Array,
  encoding: HexEncoding = "utf-8",
): { text: string; issues: HexIssue[]; bom: HexBom | null } {
  const issues: HexIssue[] = [];
  const bom = bomOf(bytes, encoding);
  let data = bom ? bytes.subarray(bom === "utf-8" ? 3 : 2) : bytes;
  if (isSingleByte(encoding)) return { text: decodeSingleByte(data, encoding), issues, bom };
  if (encoding !== "utf-8" && data.length % 2 !== 0) {
    issues.push({ kind: "odd-bytes", bytes: bytes.length });
    data = data.subarray(0, data.length - 1);
  }
  // ignoreBOM: the mark was taken off above; a second one inside the text stays visible.
  try {
    const text = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(data);
    return { text, issues, bom };
  } catch {
    const text = new TextDecoder(encoding, { ignoreBOM: true }).decode(data);
    issues.push({ kind: encoding === "utf-8" ? "invalid-utf8" : "invalid-utf16" });
    return { text, issues, bom };
  }
}

/** Decodes hex to text. Unreadable groups are reported in `issues` and skipped. */
export function hexToText(hex: string, options: { encoding?: HexEncoding } = {}): HexToTextResult {
  const encoding = options.encoding ?? "utf-8";
  const parsed = parseHex(hex);
  const decoded = decodeBytes(parsed.bytes, encoding);
  const issues = [...parsed.issues, ...decoded.issues];
  return {
    text: decoded.text,
    charCount: Array.from(decoded.text).length,
    byteCount: parsed.bytes.length,
    isValid: issues.length === 0,
    issues,
    bom: decoded.bom,
    dump: parsed.dump,
  };
}

export interface CharBreakdown {
  char: string;
  codePoint: number;
  /** The character's bytes in the encoding as hex; empty when the code page lacks it. */
  hex: string;
}

/** Character by character: its code point and its bytes in the encoding (first `limit`). */
export function breakdown(
  text: string,
  options: TextToHexOptions = {},
  limit = 64,
): { rows: CharBreakdown[]; total: number } {
  const chars = Array.from(text);
  const rows = chars.slice(0, limit).map((char) => ({
    char,
    codePoint: char.codePointAt(0) ?? 0,
    hex: formatBytes(encodeText(char, options.encoding).bytes, {
      ...options,
      separator: "space",
    }),
  }));
  return { rows, total: chars.length };
}

/** Control characters other than tab and line breaks: a sign the bytes were read the wrong way. */
function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || (c >= 0x7f && c <= 0x9f)) {
      return true;
    }
  }
  return false;
}

/** Bytes scored to compare encodings: enough to tell them apart, fast on a pasted megabyte. */
const SAMPLE_BYTES = 4096;

/** The first bytes, cut where a character of `encoding` starts so valid input stays valid. */
function sample(bytes: Uint8Array, encoding: HexEncoding): Uint8Array {
  if (bytes.length <= SAMPLE_BYTES) return bytes;
  let end = SAMPLE_BYTES;
  if (encoding === "utf-8") {
    // A UTF-8 tail byte (10xxxxxx) continues the character before it.
    while (end > SAMPLE_BYTES - 4 && (bytes[end] & 0xc0) === 0x80) end--;
  } else if (encoding === "utf-16le" || encoding === "utf-16be") {
    // The unit after the cut must not be a low surrogate (dc00–dfff), which ends a pair.
    const high = bytes[encoding === "utf-16le" ? end + 1 : end];
    if ((high & 0xfc) === 0xdc) end -= 2;
  }
  return bytes.subarray(0, end);
}

export interface EncodingSuggestion {
  encoding: HexEncoding;
  /** The decoded text in that encoding, so the user can see it is right before switching. */
  text: string;
}

/** A reading must score this much per character to be offered. */
const MIN_SCORE = 0.35;
/** ...and beat the current reading by this much. */
const MARGIN = 0.25;
/** Readings this close to the best are offered too: the bytes alone cannot tell them apart. */
const CLOSE = 0.15;

/**
 * Other encodings the hex probably came from, best first; empty when the current reading is
 * fine or nothing reads better. Every encoding is tried on a sample of the bytes and its text
 * scored for real words (`textScore`); one is offered when it reads as text and clearly better
 * than the current reading, or the current reading has errors. When two readings score close
 * (a short word reads as letters in Windows-1251 and in KOI8-R), both are returned.
 *
 * Pass the full decode of the current encoding as `currentResult` when you have it: its
 * errors, not the sample's, decide whether the current reading is broken.
 */
export function suggestEncodings(
  input: string,
  current: HexEncoding,
  currentResult?: HexToTextResult,
): EncodingSuggestion[] {
  const parsed = parseHex(input);
  // Fix the groups first: a guess over half-read bytes would mislead.
  if (parsed.issues.length || parsed.bytes.length === 0) return [];
  const now = decodeBytes(sample(parsed.bytes, current), current);
  const nowValid = currentResult ? currentResult.isValid : now.issues.length === 0;
  const nowScore =
    nowValid && !hasControl(now.text) ? textScore(now.text) : Number.NEGATIVE_INFINITY;

  const candidates: (EncodingSuggestion & { score: number })[] = [];
  const seen = new Set([now.text]);
  for (const encoding of HEX_ENCODINGS) {
    if (encoding === current) continue;
    const r = decodeBytes(sample(parsed.bytes, encoding), encoding);
    if (r.issues.length || !r.text || hasControl(r.text) || seen.has(r.text)) continue;
    seen.add(r.text);
    let score = textScore(r.text);
    // Random bytes are rarely valid UTF-8: two or more decoded characters beyond ASCII, or
    // one four-byte character, are strong evidence.
    if (encoding === "utf-8") {
      const multi = Array.from(r.text).filter((ch) => ch > "\u007f");
      if ((multi.length >= 2 || (multi[0]?.codePointAt(0) ?? 0) > 0xffff) && score > 0) {
        score += 0.5;
      }
    }
    // A byte-order mark names its encoding outright.
    if (r.bom) score += 1;
    // One or two characters that already read fine prove nothing about the encoding.
    if (nowScore > Number.NEGATIVE_INFINITY && !r.bom && r.text.replace(/\s/g, "").length < 3) {
      continue;
    }
    if (score >= MIN_SCORE && score >= nowScore + MARGIN) {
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
