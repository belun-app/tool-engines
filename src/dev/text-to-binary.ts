/**
 * Converts text to binary and back, byte by byte. UTF-8 by default (what TextEncoder and
 * every byte-based converter produce); Windows-1251 as an option for Cyrillic school tasks.
 * Each byte is written as eight bits.
 */

export type BinaryEncoding = "utf-8" | "windows-1251";
export type BinarySeparator = "space" | "none" | "newline";

export interface TextToBinaryOptions {
  encoding?: BinaryEncoding;
  separator?: BinarySeparator;
}

export interface TextToBinaryResult {
  binary: string;
  /** Characters counted by Unicode code point, so an emoji is one character. */
  charCount: number;
  byteCount: number;
  bitCount: number;
  /** Characters the chosen encoding cannot represent (Windows-1251 only); they are left out. */
  unencodable: string[];
}

export type BinaryIssue =
  /** A group with something other than 0 and 1 (a 0b prefix is fine). */
  | { kind: "not-binary"; group: string }
  /** A group longer than 8 bits whose length is neither a multiple of 8 nor of 7. */
  | { kind: "not-whole-bytes"; group: string; bits: number }
  /** The bytes are not valid UTF-8; the text shows U+FFFD where a sequence breaks. */
  | { kind: "invalid-utf8" };

export interface BinaryToTextResult {
  text: string;
  charCount: number;
  byteCount: number;
  /** Bits in the groups that were decoded; rejected groups do not count. */
  bitCount: number;
  isValid: boolean;
  issues: BinaryIssue[];
}

const SEPARATORS: Record<BinarySeparator, string> = { space: " ", none: "", newline: "\n" };

let cp1251Map: Map<string, number> | null = null;

/** Character → Windows-1251 byte, built from the platform's own decoder (no hand-typed table). */
function cp1251(): Map<string, number> {
  if (cp1251Map) return cp1251Map;
  const decoder = new TextDecoder("windows-1251");
  const map = new Map<string, number>();
  for (let b = 0; b < 256; b++) {
    const ch = decoder.decode(Uint8Array.of(b));
    if (ch !== "�" && !map.has(ch)) map.set(ch, b);
  }
  cp1251Map = map;
  return map;
}

/** The bytes of `text` in the given encoding, and the characters it could not encode. */
export function encodeText(
  text: string,
  encoding: BinaryEncoding = "utf-8",
): { bytes: Uint8Array; unencodable: string[] } {
  if (encoding === "utf-8") return { bytes: new TextEncoder().encode(text), unencodable: [] };
  const map = cp1251();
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

/** Eight bits of one byte, e.g. 72 → "01001000". */
export function byteToBits(byte: number): string {
  return byte.toString(2).padStart(8, "0");
}

export function textToBinary(text: string, options: TextToBinaryOptions = {}): TextToBinaryResult {
  if (!text) return { binary: "", charCount: 0, byteCount: 0, bitCount: 0, unencodable: [] };
  const { bytes, unencodable } = encodeText(text, options.encoding);
  const binary = Array.from(bytes, byteToBits).join(SEPARATORS[options.separator ?? "space"]);
  return {
    binary,
    charCount: Array.from(text).length,
    byteCount: bytes.length,
    bitCount: bytes.length * 8,
    unencodable,
  };
}

/** Splits one group of bits into byte values; null when it is not a whole number of bytes. */
function groupToBytes(group: string): number[] | null {
  if (group.length <= 8) return [Number.parseInt(group, 2)];
  // A run of bits without separators: 8-bit bytes first, 7-bit ASCII as the fallback.
  for (const width of [8, 7]) {
    if (group.length % width !== 0) continue;
    const out: number[] = [];
    for (let i = 0; i < group.length; i += width) {
      out.push(Number.parseInt(group.slice(i, i + width), 2));
    }
    return out;
  }
  return null;
}

/**
 * Decodes binary to text. Groups may be separated by spaces, line breaks, commas, semicolons
 * or pipes, may carry a 0b prefix, and may be written without any separator at all (split
 * into 8-bit bytes, or 7-bit ASCII when the length is not a multiple of 8). Groups that cannot
 * be read are reported in `issues` and left out; the rest still decode.
 */
export function binaryToText(
  binary: string,
  options: { encoding?: BinaryEncoding } = {},
): BinaryToTextResult {
  const groups = binary
    .split(/[\s,;|]+/)
    .map((g) => g.replace(/^0b/i, ""))
    .filter(Boolean);
  if (groups.length === 0) {
    return { text: "", charCount: 0, byteCount: 0, bitCount: 0, isValid: true, issues: [] };
  }

  const issues: BinaryIssue[] = [];
  const bytes: number[] = [];
  let bitCount = 0;
  for (const group of groups) {
    if (!/^[01]+$/.test(group)) {
      issues.push({ kind: "not-binary", group });
      continue;
    }
    const values = groupToBytes(group);
    if (!values) {
      issues.push({ kind: "not-whole-bytes", group, bits: group.length });
      continue;
    }
    bytes.push(...values);
    bitCount += group.length;
  }

  const data = Uint8Array.from(bytes);
  const encoding = options.encoding ?? "utf-8";
  let text: string;
  if (encoding === "utf-8") {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch {
      text = new TextDecoder("utf-8").decode(data);
      issues.push({ kind: "invalid-utf8" });
    }
  } else {
    text = new TextDecoder("windows-1251").decode(data);
  }

  return {
    text,
    charCount: Array.from(text).length,
    byteCount: data.length,
    bitCount,
    isValid: issues.length === 0,
    issues,
  };
}
