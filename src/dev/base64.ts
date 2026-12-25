/**
 * Base64 (RFC 4648) encoding and decoding of text and bytes.
 *
 * - Encoding: the standard alphabet or base64url (RFC 4648 §5), with or without `=` padding, optionally
 *   split into lines (76 characters for MIME e-mail, RFC 2045; 64 for PEM, RFC 7468). Text is
 *   turned into bytes as UTF-8, UTF-16LE or a single-byte code page (Windows-1251, KOI8-R,
 *   Windows-1252).
 * - Decoding: both alphabets, missing padding, whitespace and line breaks, a `data:…;base64,`
 *   prefix, surrounding quotes, and email headers with MIME encoded words (`=?UTF-8?B?…?=` and
 *   `?Q?`, RFC 2047), each read in its own charset. Errors name the character and its line and
 *   column. Bytes that are not text are reported as binary, with the file type read from their
 *   first bytes, instead of being printed as replacement characters.
 *
 * Pure and DOM-free: TextDecoder is the only platform API used.
 */

/** The standard alphabet (RFC 4648, Table 1). base64url replaces + and / by - and _. */
export const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export const BASE64URL_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Line lengths of the two common wrapped forms. */
export const MIME_LINE = 76;
export const PEM_LINE = 64;

/**
 * Text encodings the tool offers. Windows-1252 is what browsers use for "ISO-8859-1"; UTF-16LE is
 * what PowerShell -EncodedCommand and Windows APIs expect.
 */
export type Charset = "utf-8" | "windows-1251" | "koi8-r" | "windows-1252" | "utf-16le";
export type CodePage = "windows-1251" | "koi8-r" | "windows-1252";
export const CHARSETS: readonly Charset[] = [
  "utf-8",
  "windows-1251",
  "koi8-r",
  "windows-1252",
  "utf-16le",
];
export const CHARSET_NAMES: Record<Charset, string> = {
  "utf-8": "UTF-8",
  "windows-1251": "Windows-1251",
  "koi8-r": "KOI8-R",
  "windows-1252": "Windows-1252",
  "utf-16le": "UTF-16LE",
};

/** Reverse lookup for both alphabets: char code → 6-bit value, -1 for anything else. */
const LOOKUP = (() => {
  const table = new Int8Array(128).fill(-1);
  for (let i = 0; i < 64; i++) table[BASE64_ALPHABET.charCodeAt(i)] = i;
  table[45] = 62; // -
  table[95] = 63; // _
  return table;
})();

// ---------------------------------------------------------------------------------------------
// Encoding

export interface EncodeOptions {
  /** base64url: - and _ instead of + and /. Default false. */
  urlSafe?: boolean;
  /** Pad the last group with = to a multiple of 4. Default true. */
  padding?: boolean;
  /** Break the output into lines of this many characters (CRLF between them). 0 = one line. */
  lineLength?: number;
}

/** Base64 length of `byteLength` bytes, line breaks (CRLF) included. */
export function encodedLength(byteLength: number, options: EncodeOptions = {}): number {
  const n = Math.max(0, Math.floor(byteLength));
  const chars = options.padding === false ? Math.ceil((n * 4) / 3) : Math.ceil(n / 3) * 4;
  const line = options.lineLength ?? 0;
  if (line <= 0 || chars === 0) return chars;
  return chars + (Math.ceil(chars / line) - 1) * 2;
}

/** Encodes bytes. Fast enough for tens of megabytes: no per-byte string concatenation. */
export function encodeBytes(bytes: Uint8Array, options: EncodeOptions = {}): string {
  const alphabet = options.urlSafe ? BASE64URL_ALPHABET : BASE64_ALPHABET;
  const pad = options.padding !== false;
  const parts: string[] = [];
  const CHUNK = 3 * 8192;
  for (let start = 0; start < bytes.length; start += CHUNK) {
    const end = Math.min(bytes.length, start + CHUNK);
    const codes: number[] = [];
    let i = start;
    for (; i + 2 < end; i += 3) {
      const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      codes.push(
        alphabet.charCodeAt(v >> 18),
        alphabet.charCodeAt((v >> 12) & 63),
        alphabet.charCodeAt((v >> 6) & 63),
        alphabet.charCodeAt(v & 63),
      );
    }
    const rest = end - i;
    if (rest === 1) {
      const v = bytes[i] << 16;
      codes.push(alphabet.charCodeAt(v >> 18), alphabet.charCodeAt((v >> 12) & 63));
      if (pad) codes.push(61, 61);
    } else if (rest === 2) {
      const v = (bytes[i] << 16) | (bytes[i + 1] << 8);
      codes.push(
        alphabet.charCodeAt(v >> 18),
        alphabet.charCodeAt((v >> 12) & 63),
        alphabet.charCodeAt((v >> 6) & 63),
      );
      if (pad) codes.push(61);
    }
    parts.push(String.fromCharCode(...codes));
  }
  const out = parts.join("");
  const line = Math.floor(options.lineLength ?? 0);
  if (line <= 0 || out.length <= line) return out;
  const lines: string[] = [];
  for (let i = 0; i < out.length; i += line) lines.push(out.slice(i, i + line));
  return lines.join("\r\n");
}

/** byte → char tables of the single-byte code pages, and the reverse, built on first use. */
const singleByte = new Map<Charset, { decode: string[]; encode: Map<string, number> }>();

/**
 * 0x80–0x9F of Windows-1252 (WHATWG Encoding index). Node's TextDecoder reads them as Latin-1
 * controls, browsers as these letters; the table keeps the engine the same in both.
 */
const CP1252_80 =
  "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f" +
  "\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";

function codePage(charset: CodePage): { decode: string[]; encode: Map<string, number> } {
  let page = singleByte.get(charset);
  if (!page) {
    const decoder = charset === "windows-1252" ? null : new TextDecoder(charset);
    const decode: string[] = [];
    const encode = new Map<string, number>();
    for (let b = 0; b < 256; b++) {
      const ch = decoder
        ? decoder.decode(new Uint8Array([b]))
        : b >= 0x80 && b < 0xa0
          ? CP1252_80[b - 0x80]
          : String.fromCharCode(b);
      decode.push(ch);
      // The bytes Windows-1252 leaves undefined decode to C1 controls; never encode to them.
      if (ch.length === 1 && !(ch.charCodeAt(0) >= 0x80 && ch.charCodeAt(0) < 0xa0)) {
        if (!encode.has(ch)) encode.set(ch, b);
      }
    }
    page = { decode, encode };
    singleByte.set(charset, page);
  }
  return page;
}

export type TextToBytesResult =
  | { ok: true; bytes: Uint8Array }
  /** The first character the code page has no byte for, and its index in characters. */
  | { ok: false; char: string; index: number };

export function textToBytes(text: string, charset: Charset = "utf-8"): TextToBytesResult {
  if (charset === "utf-8") return { ok: true, bytes: new TextEncoder().encode(text) };
  if (charset === "utf-16le") {
    const out = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      out[i * 2] = c & 0xff;
      out[i * 2 + 1] = c >> 8;
    }
    return { ok: true, bytes: out };
  }
  const { encode } = codePage(charset);
  const out = new Uint8Array(text.length);
  let n = 0;
  let index = 0;
  for (const ch of text) {
    const b = encode.get(ch);
    if (b === undefined) return { ok: false, char: ch, index };
    out[n++] = b;
    index++;
  }
  return { ok: true, bytes: out.subarray(0, n) };
}

export type EncodeTextResult =
  | { ok: true; base64: string; byteLength: number }
  | { ok: false; code: "unmappable"; char: string; index: number; error: string };

/** Encodes text in the given charset. A character the code page lacks is an error, not a "?". */
export function encodeText(
  text: string,
  options: EncodeOptions & { charset?: Charset } = {},
): EncodeTextResult {
  const charset = options.charset ?? "utf-8";
  const r = textToBytes(text, charset);
  if (!r.ok) {
    return {
      ok: false,
      code: "unmappable",
      char: r.char,
      index: r.index,
      error: `"${r.char}" (character ${r.index + 1}) does not exist in ${CHARSET_NAMES[charset]}`,
    };
  }
  return { ok: true, base64: encodeBytes(r.bytes, options), byteLength: r.bytes.length };
}

/** UTF-8 text → Base64. */
export function encodeBase64(input: string, options: EncodeOptions = {}): string {
  return encodeBytes(new TextEncoder().encode(input), options);
}

// ---------------------------------------------------------------------------------------------
// Decoding

export type ParseErrorCode = "invalid-char" | "bad-length" | "bad-padding";

export interface ParsedBase64 {
  ok: true;
  bytes: Uint8Array;
  /** MIME type from a data: prefix, lower case; "" without one. */
  mime: string;
  /** The input used - or _ (base64url). */
  urlSafe: boolean;
  /** Base64 characters read, padding and whitespace excluded. */
  chars: number;
}

export interface ParseError {
  ok: false;
  code: ParseErrorCode;
  /** invalid-char: the character; bad-padding: the first =. */
  char: string;
  /** Position in the input, 1-based line and column (columns count UTF-16 code units). */
  line: number;
  column: number;
  /** Index in the input string. -1 for bad-length. */
  index: number;
}

function position(input: string, index: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < index; i++) {
    if (input.charCodeAt(i) === 10) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, column: index - lineStart + 1 };
}

function fail(input: string, code: ParseErrorCode, index: number): ParseError {
  if (index < 0) return { ok: false, code, char: "", line: 0, column: 0, index: -1 };
  const cp = input.codePointAt(index) ?? 0;
  return { ok: false, code, char: String.fromCodePoint(cp), ...position(input, index), index };
}

/** Decodes the Base64 characters of input[from, to). */
function decodeRange(
  input: string,
  from: number,
  to: number,
): { ok: true; bytes: Uint8Array; urlSafe: boolean; chars: number } | ParseError {
  const out = new Uint8Array(Math.ceil(((to - from) * 3) / 4) + 3);
  let n = 0;
  let acc = 0;
  let bits = 0;
  let chars = 0;
  let urlSafe = false;
  let padAt = -1;
  let pads = 0;
  for (let i = from; i < to; i++) {
    const c = input.charCodeAt(i);
    // Whitespace and line breaks are ignored wherever they are.
    if (c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11) continue;
    if (c === 61) {
      if (padAt < 0) padAt = i;
      pads++;
      continue;
    }
    const v = c < 128 ? LOOKUP[c] : -1;
    if (v < 0) return fail(input, "invalid-char", i);
    // Data after padding: point at the first =, which is the one out of place.
    if (padAt >= 0) return fail(input, "bad-padding", padAt);
    if (c === 45 || c === 95) urlSafe = true;
    chars++;
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 0xff;
    }
  }
  // One character left over carries 6 bits: not even one byte.
  if (chars % 4 === 1) return fail(input, "bad-length", -1);
  if (pads > 0 && (pads > 2 || (chars + pads) % 4 !== 0)) return fail(input, "bad-padding", padAt);
  return { ok: true, bytes: out.subarray(0, n), urlSafe, chars };
}

/**
 * Reads pasted Base64 into bytes. Accepts the standard and URL-safe alphabets (also mixed),
 * missing padding, whitespace anywhere, surrounding quotes and a data: URI prefix. Empty input
 * gives zero bytes. MIME encoded words are read by decodeEncodedWords.
 */
export function parseBase64(input: string): ParsedBase64 | ParseError {
  let from = 0;
  let to = input.length;
  while (from < to && /\s/.test(input[from])) from++;
  while (to > from && /\s/.test(input[to - 1])) to--;

  // A value copied from JSON or code: "…" or '…'.
  const q = input[from];
  if (to - from >= 2 && (q === '"' || q === "'" || q === "`") && input[to - 1] === q) {
    from++;
    to--;
  }

  let mime = "";
  const prefix = /^data:([^;,]*)(?:;[^;,]*)*;base64,/i.exec(input.slice(from, to));
  if (prefix) {
    mime = prefix[1].trim().toLowerCase();
    from += prefix[0].length;
  }

  const r = decodeRange(input, from, to);
  if (!r.ok) return r;
  return { ok: true, bytes: r.bytes, mime, urlSafe: r.urlSafe, chars: r.chars };
}

/** True when the bytes hold control characters no text has (NUL, BEL, ESC, DEL…). */
export function hasBinaryBytes(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 0x20) {
      // Tab, line feed, form feed, carriage return.
      if (b !== 9 && b !== 10 && b !== 12 && b !== 13) return true;
    } else if (b === 0x7f) return true;
  }
  return false;
}

/** UTF-8 if the bytes are valid UTF-8, null otherwise. */
function utf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Decodes bytes in the charset; in a single-byte code page every byte is a character. */
export function decodeCodePage(bytes: Uint8Array, charset: Charset): string {
  if (charset === "utf-8" || charset === "utf-16le") return new TextDecoder(charset).decode(bytes);
  const { decode } = codePage(charset);
  const parts: string[] = [];
  for (let start = 0; start < bytes.length; start += 8192) {
    let s = "";
    const end = Math.min(bytes.length, start + 8192);
    for (let i = start; i < end; i++) s += decode[bytes[i]];
    parts.push(s);
  }
  return parts.join("");
}

/** The ten most frequent Russian letters (о е а и н т с р в л): about 60 % of Russian text. */
const FREQUENT_RU = new Set(Array.from("оеаинтсрвл", (c) => c.charCodeAt(0)));

/** How many bytes read as one of the frequent Russian letters, in either case. */
function russianScore(bytes: Uint8Array, charset: "windows-1251" | "koi8-r"): number {
  const { decode } = codePage(charset);
  let score = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] < 0xc0) continue;
    if (FREQUENT_RU.has(decode[bytes[i]].toLowerCase().charCodeAt(0))) score++;
  }
  return score;
}

/**
 * Which code page text that is not UTF-8 was most likely written in. Text whose letters are
 * mostly ASCII with a few accented ones is Windows-1252. Otherwise it is Cyrillic, and
 * Windows-1251 and KOI8-R put the same letters in different places of 0xC0–0xFF: the reading
 * with more of the frequent Russian letters wins, which also works for text in capitals.
 */
export function guessCodePage(bytes: Uint8Array): CodePage {
  let ascii = 0;
  let high = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if ((b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a)) ascii++;
    else if (b >= 0x80) high++;
  }
  if (high === 0 || ascii > high * 2) return "windows-1252";
  return russianScore(bytes, "koi8-r") > russianScore(bytes, "windows-1251")
    ? "koi8-r"
    : "windows-1251";
}

export interface FileType {
  /** Format name as people know it: "PNG", "PDF", "ZIP". */
  format: string;
  kind: "image" | "document" | "archive" | "audio" | "video" | "font" | "certificate";
  ext: string;
  mime: string;
}

function startsWith(bytes: Uint8Array, sig: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (bytes[offset + i] !== sig[i]) return false;
  return true;
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let s = "";
  for (let i = offset; i < offset + length && i < bytes.length; i++) {
    s += String.fromCharCode(bytes[i]);
  }
  return s;
}

/**
 * The file format, read from the first bytes ("magic numbers"). null when not recognised.
 *
 * Many signatures are printable letters ("BM", "ID3", "GIF8", "OTTO"…), and ordinary text can
 * start with them ("BMW X5", "OTTO GmbH"). Real files of these formats always hold control bytes
 * (sizes, versions, reserved zero fields), so such a signature counts only when the bytes are not
 * plain text. "%PDF-" is the one kept on its own: text does not start with it.
 */
export function detectFileType(bytes: Uint8Array): FileType | null {
  let text: boolean | null = null;
  const t = (format: string, kind: FileType["kind"], ext: string, mime: string): FileType => ({
    format,
    kind,
    ext,
    mime,
  });
  /** A signature of printable characters: the file type only when the bytes are not text. */
  const a = (format: string, kind: FileType["kind"], ext: string, mime: string) => {
    text ??= !hasBinaryBytes(bytes);
    return text ? null : t(format, kind, ext, mime);
  };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return t("PNG", "image", "png", "image/png");
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return t("JPEG", "image", "jpg", "image/jpeg");
  if (ascii(bytes, 0, 4) === "GIF8") return a("GIF", "image", "gif", "image/gif");
  if (ascii(bytes, 0, 4) === "RIFF") {
    const sub = ascii(bytes, 8, 4);
    if (sub === "WEBP") return a("WebP", "image", "webp", "image/webp");
    if (sub === "WAVE") return a("WAV", "audio", "wav", "audio/wav");
    if (sub === "AVI ") return a("AVI", "video", "avi", "video/x-msvideo");
  }
  if (ascii(bytes, 0, 5) === "%PDF-") return t("PDF", "document", "pdf", "application/pdf");
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) {
    return t("ZIP", "archive", "zip", "application/zip");
  }
  if (startsWith(bytes, [0x1f, 0x8b])) return t("GZIP", "archive", "gz", "application/gzip");
  if (startsWith(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return t("7z", "archive", "7z", "application/x-7z-compressed");
  }
  if (startsWith(bytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]))
    return t("RAR", "archive", "rar", "application/vnd.rar");
  if (ascii(bytes, 4, 4) === "ftyp") {
    const brand = ascii(bytes, 8, 4);
    if (brand === "avif" || brand === "avis") return a("AVIF", "image", "avif", "image/avif");
    if (/^(heic|heix|mif1)$/.test(brand)) return a("HEIC", "image", "heic", "image/heic");
    if (brand === "qt  ") return a("QuickTime", "video", "mov", "video/quicktime");
    if (/^M4A/.test(brand)) return a("M4A", "audio", "m4a", "audio/mp4");
    return a("MP4", "video", "mp4", "video/mp4");
  }
  if (startsWith(bytes, [0xff, 0xfb])) return t("MP3", "audio", "mp3", "audio/mpeg");
  if (ascii(bytes, 0, 3) === "ID3") return a("MP3", "audio", "mp3", "audio/mpeg");
  if (ascii(bytes, 0, 4) === "OggS") return a("Ogg", "audio", "ogg", "audio/ogg");
  if (ascii(bytes, 0, 4) === "fLaC") return a("FLAC", "audio", "flac", "audio/flac");
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return t("WebM", "video", "webm", "video/webm");
  if (ascii(bytes, 0, 4) === "wOFF") return a("WOFF", "font", "woff", "font/woff");
  if (ascii(bytes, 0, 4) === "wOF2") return a("WOFF2", "font", "woff2", "font/woff2");
  if (startsWith(bytes, [0x00, 0x01, 0x00, 0x00, 0x00])) return t("TTF", "font", "ttf", "font/ttf");
  if (ascii(bytes, 0, 4) === "OTTO") return a("OTF", "font", "otf", "font/otf");
  if (ascii(bytes, 0, 2) === "BM" && bytes.length >= 14) {
    return a("BMP", "image", "bmp", "image/bmp");
  }
  if (startsWith(bytes, [0x00, 0x00, 0x01, 0x00])) return t("ICO", "image", "ico", "image/x-icon");
  // A DER certificate or key: SEQUENCE with a two-byte length, then another SEQUENCE.
  if (startsWith(bytes, [0x30, 0x82]) && bytes[4] === 0x30) {
    return t("DER (ASN.1)", "certificate", "der", "application/pkix-cert");
  }
  return null;
}

/** Classic hex dump: offset, 16 bytes in hex, the printable ASCII. At most `maxBytes` bytes. */
export function hexDump(bytes: Uint8Array, maxBytes = 4096): string {
  const n = Math.min(bytes.length, maxBytes);
  const lines: string[] = [];
  for (let off = 0; off < n; off += 16) {
    let hex = "";
    let text = "";
    for (let i = 0; i < 16; i++) {
      if (off + i < n) {
        const b = bytes[off + i];
        hex += `${b.toString(16).padStart(2, "0")} `;
        text += b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ".";
      } else hex += "   ";
      if (i === 7) hex += " ";
    }
    lines.push(`${off.toString(16).padStart(8, "0")}  ${hex} |${text}|`);
  }
  return lines.join("\n");
}

export type DecodeCode = ParseErrorCode | "binary";

export interface DecodeResult {
  /** The text, or null when the bytes are not text (or the input is not Base64). */
  result: string | null;
  /** English description of the problem, null on success. */
  error: string | null;
  code: DecodeCode | null;
  /** The decoded bytes; null only when the input is not Base64. */
  bytes: Uint8Array | null;
  /**
   * The charset the text was read in (a WHATWG encoding name, lower case); for an email header
   * the charsets of its encoded words, joined by ", ". null when there is no text.
   */
  charset: string | null;
  /** True when the charset was not given or named but guessed from the bytes. */
  fallback: boolean;
  fileType: FileType | null;
  /** data: prefix MIME type, "" without one. */
  mime: string;
  urlSafe: boolean;
  /** MIME encoded words decoded in the input (an email header); 0 for plain Base64. */
  words: number;
  /** The parse error, for its position. */
  parseError: ParseError | null;
}

const MESSAGES: Record<ParseErrorCode, string> = {
  "invalid-char": "Invalid Base64 string",
  "bad-length": "Invalid Base64 string",
  "bad-padding": "Invalid Base64 string",
};

// ---------------------------------------------------------------------------------------------
// MIME encoded words (RFC 2047)

/** =?charset?B?base64?= or =?charset?Q?quoted-printable?=; the charset may carry *language. */
const ENCODED_WORD = /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g;

/** Labels that mean Latin-1; browsers read all of them as Windows-1252. */
const LATIN1_LABELS = /^(?:iso-?8859-1|latin-?1|l1|us-ascii|ascii|windows-1252|cp1252)$/;

export interface HeaderText {
  ok: true;
  text: string;
  /** The bytes of every encoded word, in order. */
  bytes: Uint8Array;
  /** The charsets used, in order of first use, as WHATWG names ("utf-8", "windows-1251"). */
  charsets: string[];
  words: number;
  /** A word's charset was unknown or did not fit its bytes, and the reading was guessed. */
  guessed: boolean;
  urlSafe: boolean;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The Q encoding: =XX is a byte, _ is a space, anything else stands for itself. */
function decodeQ(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const hex = c === 61 ? text.slice(i + 1, i + 3) : "";
    if (c === 95) out.push(32);
    else if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
      out.push(Number.parseInt(hex, 16));
      i += 2;
    } else if (c < 128) out.push(c);
    else out.push(...new TextEncoder().encode(text[i]));
  }
  return Uint8Array.from(out);
}

/** Text of an encoded word's bytes in the charset it names; a guess when that fails. */
function wordText(
  bytes: Uint8Array,
  label: string,
): { text: string; charset: string; guessed: boolean } {
  if (LATIN1_LABELS.test(label)) {
    return { text: decodeCodePage(bytes, "windows-1252"), charset: "windows-1252", guessed: false };
  }
  try {
    const decoder = new TextDecoder(label, { fatal: true });
    return { text: decoder.decode(bytes), charset: decoder.encoding, guessed: false };
  } catch {
    // An unknown label, or bytes that are not in it.
  }
  const u = utf8(bytes);
  if (u !== null) return { text: u, charset: "utf-8", guessed: true };
  const guess = guessCodePage(bytes);
  return { text: decodeCodePage(bytes, guess), charset: guess, guessed: true };
}

/** Header folding (RFC 5322): a line break followed by a space or tab is not text. */
function unfold(s: string): string {
  return s.replace(/\r?\n(?=[ \t])/g, "");
}

/**
 * Decodes every MIME encoded word in an email header or a pasted subject line, in place: "Re: ",
 * "Subject: " and any other plain text between the words stays as it is. Each word is read in the
 * charset it names; neighbouring words of one charset are joined before reading, because mailers
 * split a multi-byte letter between two words. The space between two encoded words is dropped
 * (RFC 2047, section 6.2). null when the input has no encoded word.
 */
export function decodeEncodedWords(input: string): HeaderText | ParseError | null {
  const matches = Array.from(input.matchAll(ENCODED_WORD));
  if (matches.length === 0) return null;
  const pieces: string[] = [];
  const charsets: string[] = [];
  const all: Uint8Array[] = [];
  let guessed = false;
  let urlSafe = false;
  /** The run of encoded words that share a charset and are not yet read. */
  const run: { label: string; parts: Uint8Array[] } = { label: "", parts: [] };
  const flush = () => {
    if (run.parts.length === 0) return;
    const bytes = concat(run.parts);
    all.push(bytes);
    const r = wordText(bytes, run.label);
    pieces.push(r.text);
    guessed ||= r.guessed;
    if (!charsets.includes(r.charset)) charsets.push(r.charset);
    run.parts = [];
  };
  let last = 0;
  for (const m of matches) {
    const at = m.index ?? 0;
    const between = input.slice(last, at);
    if (run.parts.length === 0 || /\S/.test(between)) {
      flush();
      pieces.push(unfold(between));
    }
    const label = m[1].split("*")[0].toLowerCase();
    if (label !== run.label) flush();
    run.label = label;
    if (m[2] === "B" || m[2] === "b") {
      const start = at + m[0].length - 2 - m[3].length;
      const r = decodeRange(input, start, start + m[3].length);
      if (!r.ok) return r;
      urlSafe ||= r.urlSafe;
      run.parts.push(r.bytes);
    } else run.parts.push(decodeQ(m[3]));
    last = at + m[0].length;
  }
  flush();
  pieces.push(unfold(input.slice(last)));
  pieces[0] = pieces[0].trimStart();
  pieces[pieces.length - 1] = pieces[pieces.length - 1].trimEnd();
  return {
    ok: true,
    text: pieces.join(""),
    bytes: concat(all),
    charsets,
    words: matches.length,
    guessed,
    urlSafe,
  };
}

// ---------------------------------------------------------------------------------------------
// UTF-16

/**
 * Whether bytes with NUL or other control bytes are UTF-16 text: a byte order mark, or nearly
 * every pair sharing its high byte (00 for Latin letters, 04 for Cyrillic, plus 00 for spaces and
 * digits). PowerShell -EncodedCommand and Windows APIs give UTF-16LE.
 */
export function detectUtf16(bytes: Uint8Array): "utf-16le" | "utf-16be" | null {
  if (bytes.length < 2 || bytes.length % 2 !== 0) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  const pairs = bytes.length / 2;
  if (pairs < 4) return null;
  const shared = (offset: number) => {
    const counts = new Uint32Array(256);
    for (let i = offset; i < bytes.length; i += 2) counts[bytes[i]]++;
    let top = 0;
    for (let v = 1; v < 256; v++) if (counts[v] > top) top = counts[v];
    return counts[0] + top;
  };
  if (shared(1) >= pairs * 0.9) return "utf-16le";
  if (shared(0) >= pairs * 0.9) return "utf-16be";
  return null;
}

/** Readable text: no control characters but tab and line breaks, no U+FFFD, some letter. */
function isCleanText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x20 ? c !== 9 && c !== 10 && c !== 12 && c !== 13 : c >= 0x7f && c < 0xa0) {
      return false;
    }
    if (c === 0xfffd || c === 0xfffe || c === 0xffff) return false;
  }
  return /\p{L}/u.test(text);
}

function utf16Text(bytes: Uint8Array): { text: string; charset: string } | null {
  const charset = detectUtf16(bytes);
  if (!charset) return null;
  try {
    const text = new TextDecoder(charset, { fatal: true }).decode(bytes);
    return isCleanText(text) ? { text, charset } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------

/**
 * Base64 → text. `charset` "utf-8" (the default) reads UTF-8 and, when the bytes are not valid
 * UTF-8, guesses (`fallback`): UTF-16 for text with NUL bytes, otherwise a code page. Any other
 * charset is used as given. Input with MIME encoded words is read as an email header, each word
 * in its own charset. Bytes with control characters, or with the signature of a known file
 * format, are binary: `result` is null and `code` is "binary".
 */
export function decodeBase64(input: string, charset: Charset = "utf-8"): DecodeResult {
  const header = decodeEncodedWords(input);
  const parsed = header ?? parseBase64(input);
  if (!parsed.ok) {
    return {
      result: null,
      error: MESSAGES[parsed.code],
      code: parsed.code,
      bytes: null,
      charset: null,
      fallback: false,
      fileType: null,
      mime: "",
      urlSafe: false,
      words: 0,
      parseError: parsed,
    };
  }
  if ("text" in parsed) {
    return {
      result: parsed.text,
      error: null,
      code: null,
      bytes: parsed.bytes,
      charset: parsed.charsets.join(", "),
      fallback: parsed.guessed,
      fileType: null,
      mime: "",
      urlSafe: parsed.urlSafe,
      words: parsed.words,
      parseError: null,
    };
  }
  const { bytes, mime, urlSafe } = parsed;
  const base = { bytes, mime, urlSafe, words: 0, parseError: null, error: null, code: null };
  const text = (result: string, cs: string, fallback = false): DecodeResult => ({
    ...base,
    result,
    charset: cs,
    fallback,
    fileType: null,
  });
  const fileType = detectFileType(bytes);
  if (!fileType) {
    if (charset === "utf-16le") return text(decodeCodePage(bytes, charset), charset);
    if (charset === "utf-8" && hasBinaryBytes(bytes)) {
      const u = utf16Text(bytes);
      if (u) return text(u.text, u.charset, true);
    }
  }
  if (fileType || hasBinaryBytes(bytes)) {
    return {
      ...base,
      result: null,
      error: "Binary data, not text",
      code: "binary",
      charset: null,
      fallback: false,
      fileType,
    };
  }
  if (charset !== "utf-8") return text(decodeCodePage(bytes, charset), charset);
  const u = utf8(bytes);
  if (u !== null) return text(u, "utf-8");
  const guess = guessCodePage(bytes);
  return text(decodeCodePage(bytes, guess), guess, true);
}

/**
 * Whether text pasted for encoding is most likely Base64 already: only Base64 characters, at
 * least 8 of them, a valid length, and it decodes to readable UTF-8 text or a known file type.
 */
export function looksLikeBase64(input: string): boolean {
  const s = input.trim();
  if (s.length < 8 || !/^[A-Za-z0-9+/\-_\s]+={0,2}$/.test(s)) return false;
  if (!/[0-9+/=]/.test(s) && !/[A-Z].*[a-z]|[a-z].*[A-Z]/.test(s)) return false;
  // A single word of letters ("Encyclopaedia") is text, not Base64.
  if (/^[A-Za-z]+$/.test(s) && !/[a-z][A-Z]/.test(s)) return false;
  const r = parseBase64(s);
  if (!r.ok || r.bytes.length === 0) return false;
  if (detectFileType(r.bytes)) return true;
  return !hasBinaryBytes(r.bytes) && utf8(r.bytes) !== null;
}
