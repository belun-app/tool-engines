/**
 * URL percent-encoding and decoding.
 *
 * Two scopes:
 * - "url": a whole address. The separators (:// ? & = # /) stay, existing %XX escapes are not
 *   encoded twice, a non-ASCII domain is written in punycode (IDNA). Decoding keeps the escapes
 *   of separators (%26, %2F, %3D…) so the address still means the same, like `decodeURI`.
 * - "value": one value (a query parameter, a path segment, a file name). Every reserved
 *   character is encoded, as `encodeURIComponent` does; decoding decodes everything.
 * "auto" picks "url" when the text starts with a scheme (`https://`) or `www.`.
 *
 * Text is encoded as UTF-8 (the URL standard) or as Windows-1251 (old Russian sites).
 * Decoding never fails as a whole: valid sequences are decoded, a bad `%` or bytes that are not
 * valid in the charset stay as they were and are reported.
 */

export type Scope = "url" | "value";
export type Charset = "utf-8" | "windows-1251";

export interface EncodeOptions {
  /** Default "auto". */
  scope?: Scope | "auto";
  /** Write spaces as "+" (HTML form encoding; in a whole URL only in the query). Default false. */
  plusForSpace?: boolean;
  /** Default "utf-8". */
  charset?: Charset;
}

export type EncodeResult =
  | {
      ok: true;
      output: string;
      scope: Scope;
      /** Characters that were percent-encoded (or turned into "+"). */
      encoded: number;
      /** %XX escapes that were already in the text and were kept (whole URL only). */
      kept: number;
      /** The domain, rewritten in punycode, or null when it was not touched. */
      punycode: string | null;
    }
  | {
      ok: false;
      error: "charset";
      /** The first character the charset has no code for. */
      char: string;
      /** Its position, in characters (code points) from 0. */
      index: number;
    };

export interface DecodeOptions {
  /** Default "auto". */
  scope?: Scope | "auto";
  /** Read "+" as a space (HTML forms; in a whole URL only in the query). Default true. */
  plusAsSpace?: boolean;
  /** "auto" tries UTF-8 and falls back to Windows-1251. Default "auto". */
  charset?: Charset | "auto";
}

export interface DecodeResult {
  output: string;
  scope: Scope;
  charset: Charset;
  /** True when "auto" chose Windows-1251 because the bytes are not valid UTF-8. */
  charsetDetected: boolean;
  /** Characters produced from %XX escapes. */
  decoded: number;
  /** Escapes of separators kept as they were (whole URL only), e.g. ["%26", "%2F"]. */
  keptReserved: string[];
  keptReservedCount: number;
  /** Bad sequences left as they were: a "%" without two hex digits, bytes invalid in the charset. */
  invalid: string[];
  invalidCount: number;
  /** "+" read as spaces. */
  plus: number;
  /** The domain, read back from punycode, or null. */
  punycode: string | null;
}

const MAX_LISTED = 5;

const HEX = "0123456789ABCDEF";
const pct = (byte: number) => `%${HEX[byte >> 4]}${HEX[byte & 15]}`;
const isHex = (c: string | undefined) => c !== undefined && /^[0-9A-Fa-f]$/.test(c);

/** Characters `encodeURIComponent` leaves alone. */
const VALUE_SAFE = /^[A-Za-z0-9\-_.!~*'()]$/;
/** What a form (URLSearchParams) leaves alone; the space becomes "+". */
const FORM_SAFE = /^[A-Za-z0-9*\-._]$/;
/** What `encodeURI` leaves alone: the value set plus the separators of a URL. */
const URL_SAFE = /^[A-Za-z0-9\-_.!~*'();,/?:@&=+$#]$/;
/** Characters whose escapes a whole-URL decode keeps (as `decodeURI` does). */
const RESERVED = new Set([";", "/", "?", ":", "@", "&", "=", "+", "$", ",", "#"]);

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;

function hasNonAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0x7f) return true;
  return false;
}

/** "url" when the text starts with a scheme or "www.", else "value". */
export function detectScope(input: string): Scope {
  const s = input.trimStart();
  return SCHEME.test(s) || /^www\./i.test(s) ? "url" : "value";
}

function resolveScope(input: string, scope: Scope | "auto" | undefined): Scope {
  return scope === "url" || scope === "value" ? scope : detectScope(input);
}

// ---------------------------------------------------------------- Windows-1251

let cp1251Map: Map<string, number> | null = null;
let cp1251Decoder: TextDecoder | null = null;

function cp1251(): { map: Map<string, number>; decoder: TextDecoder } {
  if (!cp1251Map || !cp1251Decoder) {
    cp1251Decoder = new TextDecoder("windows-1251");
    cp1251Map = new Map();
    for (let b = 0x80; b <= 0xff; b++) {
      cp1251Map.set(cp1251Decoder.decode(new Uint8Array([b])), b);
    }
  }
  return { map: cp1251Map, decoder: cp1251Decoder };
}

/** The Windows-1251 byte of a character, or null when the charset has none. */
export function cp1251Byte(ch: string): number | null {
  const code = ch.codePointAt(0) ?? 0;
  if (ch.length === 1 && code < 0x80) return code;
  return cp1251().map.get(ch) ?? null;
}

// ------------------------------------------------------------------- UTF-8

const utf8 = new TextEncoder();

function utf8Bytes(ch: string): Uint8Array {
  // A lone surrogate (half an emoji from a cut paste) is written as U+FFFD, as browsers do.
  const code = ch.charCodeAt(0);
  if (ch.length === 1 && code >= 0xd800 && code <= 0xdfff) return utf8.encode("\uFFFD");
  return utf8.encode(ch);
}

/**
 * Splits bytes into valid UTF-8 characters and invalid bytes (the same rules as a fatal
 * TextDecoder: no overlong forms, no surrogates, nothing above U+10FFFF).
 */
function readUtf8(bytes: number[]): ({ ch: string } | { bad: number })[] {
  const out: ({ ch: string } | { bad: number })[] = [];
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    let need = 0;
    let lo = 0x80;
    let hi = 0xbf;
    let cp = 0;
    if (b < 0x80) {
      out.push({ ch: String.fromCharCode(b) });
      i++;
      continue;
    }
    if (b >= 0xc2 && b <= 0xdf) {
      need = 1;
      cp = b & 0x1f;
    } else if (b >= 0xe0 && b <= 0xef) {
      need = 2;
      cp = b & 0x0f;
      if (b === 0xe0) lo = 0xa0;
      if (b === 0xed) hi = 0x9f;
    } else if (b >= 0xf0 && b <= 0xf4) {
      need = 3;
      cp = b & 0x07;
      if (b === 0xf0) lo = 0x90;
      if (b === 0xf4) hi = 0x8f;
    } else {
      out.push({ bad: b });
      i++;
      continue;
    }
    let ok = true;
    for (let k = 1; k <= need; k++) {
      const c = bytes[i + k];
      const min = k === 1 ? lo : 0x80;
      const max = k === 1 ? hi : 0xbf;
      if (c === undefined || c < min || c > max) {
        ok = false;
        break;
      }
      cp = (cp << 6) | (c & 0x3f);
    }
    if (!ok) {
      out.push({ bad: b });
      i++;
      continue;
    }
    out.push({ ch: String.fromCodePoint(cp) });
    i += need + 1;
  }
  return out;
}

// ---------------------------------------------------------------- Punycode (RFC 3492)

const BASE = 36;
const TMIN = 1;
const TMAX = 26;
const SKEW = 38;
const DAMP = 700;

function adapt(delta: number, points: number, first: boolean): number {
  let d = first ? Math.floor(delta / DAMP) : delta >> 1;
  d += Math.floor(d / points);
  let k = 0;
  while (d > ((BASE - TMIN) * TMAX) >> 1) {
    d = Math.floor(d / (BASE - TMIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - TMIN + 1) * d) / (d + SKEW));
}

const threshold = (k: number, bias: number) =>
  k <= bias ? TMIN : k >= bias + TMAX ? TMAX : k - bias;

const digitChar = (d: number) => String.fromCharCode(d < 26 ? 97 + d : 22 + d);

function charDigit(c: number): number {
  if (c >= 48 && c <= 57) return c - 22;
  if (c >= 65 && c <= 90) return c - 65;
  if (c >= 97 && c <= 122) return c - 97;
  return BASE;
}

/** Punycode of one label, without the "xn--" prefix. */
export function punycodeEncode(label: string): string {
  const cps = Array.from(label, (c) => c.codePointAt(0) ?? 0);
  let out = cps
    .filter((c) => c < 0x80)
    .map((c) => String.fromCharCode(c))
    .join("");
  const basic = out.length;
  let h = basic;
  if (basic > 0) out += "-";
  let n = 0x80;
  let delta = 0;
  let bias = 72;
  while (h < cps.length) {
    let m = Number.MAX_SAFE_INTEGER;
    for (const c of cps) if (c >= n && c < m) m = c;
    delta += (m - n) * (h + 1);
    n = m;
    for (const c of cps) {
      if (c < n) delta++;
      if (c === n) {
        let q = delta;
        for (let k = BASE; ; k += BASE) {
          const t = threshold(k, bias);
          if (q < t) break;
          out += digitChar(t + ((q - t) % (BASE - t)));
          q = Math.floor((q - t) / (BASE - t));
        }
        out += digitChar(q);
        bias = adapt(delta, h + 1, h === basic);
        delta = 0;
        h++;
      }
    }
    delta++;
    n++;
  }
  return out;
}

/** The Unicode label of a punycode label (without "xn--"); throws on a malformed one. */
export function punycodeDecode(input: string): string {
  const dash = input.lastIndexOf("-");
  const out: number[] = [];
  for (let j = 0; j < Math.max(dash, 0); j++) {
    const c = input.charCodeAt(j);
    if (c >= 0x80) throw new Error("not basic");
    out.push(c);
  }
  let pos = dash > 0 ? dash + 1 : 0;
  let i = 0;
  let n = 0x80;
  let bias = 72;
  while (pos < input.length) {
    const old = i;
    let w = 1;
    for (let k = BASE; ; k += BASE) {
      if (pos >= input.length) throw new Error("truncated");
      const d = charDigit(input.charCodeAt(pos++));
      if (d >= BASE) throw new Error("bad digit");
      i += d * w;
      const t = threshold(k, bias);
      if (d < t) break;
      w *= BASE - t;
      if (w > 0x10ffff * BASE) throw new Error("overflow");
    }
    const len = out.length + 1;
    bias = adapt(i - old, len, old === 0);
    n += Math.floor(i / len);
    i %= len;
    if (n > 0x10ffff) throw new Error("overflow");
    out.splice(i, 0, n);
    i++;
  }
  return String.fromCodePoint(...out);
}

/** A domain in ASCII: every non-ASCII label lower-cased and written as xn--…. */
export function domainToAscii(host: string): string {
  return host
    .split(".")
    .map((label) => {
      const l = label.normalize("NFC").toLowerCase();
      return hasNonAscii(l) ? `xn--${punycodeEncode(l)}` : label;
    })
    .join(".");
}

/** A domain with every xn-- label read back; a malformed label stays as it was. */
export function domainToUnicode(host: string): string {
  return host
    .split(".")
    .map((label) => {
      if (!/^xn--/i.test(label)) return label;
      try {
        return punycodeDecode(label.slice(4).toLowerCase());
      } catch {
        return label;
      }
    })
    .join(".");
}

/** Where the host of a whole URL sits: [start, end) in the string, or null. */
function hostSpan(s: string): [number, number] | null {
  const scheme = SCHEME.exec(s);
  let start = 0;
  if (scheme) start = scheme[0].length;
  else if (!/^www\./i.test(s)) return null;
  let end = start;
  while (end < s.length && !"/?#".includes(s[end])) end++;
  // userinfo@host:port
  const at = s.lastIndexOf("@", end - 1);
  if (at >= start) start = at + 1;
  const port = /:\d*$/.exec(s.slice(start, end));
  if (port && !s.slice(start, end).startsWith("[")) end -= port[0].length;
  return end > start ? [start, end] : null;
}

/** [start, end) of the query (after "?", before "#") of a whole URL; [-1, -1] when none. */
function querySpan(s: string): [number, number] {
  const hash = s.indexOf("#");
  const q = s.indexOf("?");
  if (q < 0 || (hash >= 0 && hash < q)) return [-1, -1];
  return [q + 1, hash < 0 ? s.length : hash];
}

// ------------------------------------------------------------------- encode

export function encode(input: string, options: EncodeOptions = {}): EncodeResult {
  const scope = resolveScope(input, options.scope);
  const charset = options.charset ?? "utf-8";
  const plus = options.plusForSpace === true;

  let text = input;
  let punycode: string | null = null;
  let hostEnd = 0;
  if (scope === "url") {
    const span = hostSpan(text);
    if (span && hasNonAscii(text.slice(span[0], span[1]))) {
      const ascii = domainToAscii(text.slice(span[0], span[1]));
      text = text.slice(0, span[0]) + ascii + text.slice(span[1]);
      punycode = ascii;
      hostEnd = span[0] + ascii.length;
    }
  }
  const [qStart, qEnd] = scope === "url" ? querySpan(text) : [0, text.length];

  const parts: string[] = [];
  let encoded = 0;
  let kept = 0;
  let index = 0;
  let pos = 0;
  for (const ch of text) {
    const at = pos;
    pos += ch.length;
    index++;
    if (at < hostEnd) {
      parts.push(ch);
      continue;
    }
    if (ch === " " && plus && at >= qStart && at < qEnd) {
      parts.push("+");
      encoded++;
      continue;
    }
    if (scope === "url") {
      if (ch === "%" && isHex(text[at + 1]) && isHex(text[at + 2])) {
        parts.push(ch);
        kept++;
        continue;
      }
      if (URL_SAFE.test(ch)) {
        parts.push(ch);
        continue;
      }
    } else if ((plus ? FORM_SAFE : VALUE_SAFE).test(ch)) {
      parts.push(ch);
      continue;
    }
    let bytes: ArrayLike<number>;
    if (charset === "windows-1251") {
      const b = cp1251Byte(ch);
      if (b === null) return { ok: false, error: "charset", char: ch, index: index - 1 };
      bytes = [b];
    } else {
      bytes = utf8Bytes(ch);
    }
    let s = "";
    for (let k = 0; k < bytes.length; k++) s += pct(bytes[k]);
    parts.push(s);
    encoded++;
  }
  return { ok: true, output: parts.join(""), scope, encoded, kept, punycode };
}

// ------------------------------------------------------------------- decode

type Piece =
  | { kind: "text"; text: string; at: number }
  | { kind: "bytes"; bytes: number[]; at: number }
  | { kind: "bad"; text: string; at: number };

function split(s: string): Piece[] {
  const pieces: Piece[] = [];
  let i = 0;
  let textStart = 0;
  const flushText = (end: number) => {
    if (end > textStart)
      pieces.push({ kind: "text", text: s.slice(textStart, end), at: textStart });
  };
  while (i < s.length) {
    if (s[i] !== "%") {
      i++;
      continue;
    }
    flushText(i);
    if (isHex(s[i + 1]) && isHex(s[i + 2])) {
      const at = i;
      const bytes: number[] = [];
      while (s[i] === "%" && isHex(s[i + 1]) && isHex(s[i + 2])) {
        bytes.push(Number.parseInt(s.slice(i + 1, i + 3), 16));
        i += 3;
      }
      pieces.push({ kind: "bytes", bytes, at });
    } else {
      // A "%" that starts no escape: show it with what follows ("%zz", "% s", "%").
      let end = i + 1;
      while (end < s.length && end < i + 3 && s[end] !== "%" && !/\s/.test(s[end])) end++;
      pieces.push({ kind: "bad", text: s.slice(i, end), at: i });
      i = end;
    }
    textStart = i;
  }
  flushText(s.length);
  return pieces;
}

/** Windows-1251 bytes of Russian text: А–я, Ё, ё, №, «», „“, dashes, …, no-break space. */
function isCp1251Text(b: number): boolean {
  return (
    b >= 0xc0 ||
    [0xa8, 0xb8, 0xb9, 0xab, 0xbb, 0x84, 0x93, 0x94, 0x96, 0x97, 0x85, 0xa0].includes(b)
  );
}

/**
 * Windows-1251 when no high byte forms valid UTF-8 and every high byte is a Russian letter or
 * punctuation in Windows-1251; otherwise UTF-8 (broken bytes are then reported, not guessed).
 */
function chooseCharset(pieces: Piece[]): Charset {
  let valid = 0;
  let invalid = 0;
  let cyrillic = true;
  for (const p of pieces) {
    if (p.kind !== "bytes" || p.bytes.every((b) => b < 0x80)) continue;
    for (const b of p.bytes) if (b >= 0x80 && !isCp1251Text(b)) cyrillic = false;
    for (const r of readUtf8(p.bytes)) {
      if ("bad" in r) invalid++;
      else if (r.ch.charCodeAt(0) >= 0x80) valid++;
    }
  }
  return invalid > 0 && valid === 0 && cyrillic ? "windows-1251" : "utf-8";
}

export function decode(input: string, options: DecodeOptions = {}): DecodeResult {
  const scope = resolveScope(input, options.scope);
  const plusAsSpace = options.plusAsSpace !== false;
  const pieces = split(input);
  const asked = options.charset ?? "auto";
  const charset = asked === "auto" ? chooseCharset(pieces) : asked;
  const [qStart, qEnd] = scope === "url" ? querySpan(input) : [0, input.length];

  const out: string[] = [];
  const invalid: string[] = [];
  let invalidCount = 0;
  const keptReserved: string[] = [];
  let keptReservedCount = 0;
  let decoded = 0;
  let plus = 0;
  const noteBad = (s: string) => {
    invalidCount++;
    if (invalid.length < MAX_LISTED && !invalid.includes(s)) invalid.push(s);
  };

  for (const p of pieces) {
    if (p.kind === "bad") {
      noteBad(p.text);
      out.push(p.text);
    } else if (p.kind === "text") {
      if (!plusAsSpace || !p.text.includes("+")) {
        out.push(p.text);
        continue;
      }
      let t = "";
      for (let k = 0; k < p.text.length; k++) {
        const at = p.at + k;
        if (p.text[k] === "+" && at >= qStart && at < qEnd) {
          t += " ";
          plus++;
        } else t += p.text[k];
      }
      out.push(t);
    } else {
      const chars =
        charset === "utf-8"
          ? readUtf8(p.bytes)
          : p.bytes.map((b) => ({ ch: cp1251().decoder.decode(new Uint8Array([b])) }));
      for (const r of chars) {
        if ("bad" in r) {
          noteBad(pct(r.bad));
          out.push(pct(r.bad));
        } else if (scope === "url" && RESERVED.has(r.ch)) {
          const code = pct(r.ch.charCodeAt(0));
          keptReservedCount++;
          if (keptReserved.length < MAX_LISTED && !keptReserved.includes(code)) {
            keptReserved.push(code);
          }
          out.push(code);
        } else {
          out.push(r.ch);
          decoded++;
        }
      }
    }
  }

  let output = out.join("");
  let punycode: string | null = null;
  if (scope === "url") {
    const span = hostSpan(output);
    if (span && /(^|\.)xn--/i.test(output.slice(span[0], span[1]))) {
      const host = domainToUnicode(output.slice(span[0], span[1]));
      if (host !== output.slice(span[0], span[1])) {
        output = output.slice(0, span[0]) + host + output.slice(span[1]);
        punycode = host;
      }
    }
  }

  return {
    output,
    scope,
    charset,
    charsetDetected: asked === "auto" && charset === "windows-1251",
    decoded,
    keptReserved,
    keptReservedCount,
    invalid,
    invalidCount,
    plus,
    punycode,
  };
}

/** True when the text has %XX escapes and nothing a whole-URL encode would change. */
export function looksEncoded(input: string): boolean {
  if (!/%[0-9A-Fa-f]{2}/.test(input)) return false;
  const r = encode(input, { scope: "url" });
  return r.ok && r.encoded === 0 && r.punycode === null;
}
