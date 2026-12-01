/**
 * Reads linear barcodes back from pixels: one scan line at a time, both directions, then rows
 * and columns of a whole picture. Code 128 (and GS1-128), EAN-13, EAN-8, UPC-A, UPC-E, Code 39,
 * Code 93, ITF, Codabar; MSI and Pharmacode only when asked for, as they carry too little
 * structure to be told from noise.
 */
import { gs1CheckDigit, gs1CheckOk } from "./_barcode-gs1.js";
import {
  CODABAR_PATTERNS,
  CODE39_CHARS,
  CODE39_PATTERNS,
  CODE93_CHARS,
  CODE93_PATTERNS,
  CODE128_PATTERNS,
  EAN13_PARITY,
  G_CODE,
  ITF_PATTERNS,
  L_CODE,
  R_CODE,
  UPCE_PARITY,
} from "./_barcode-tables.js";

export type DecodedFormat =
  | "code128"
  | "gs1128"
  | "ean13"
  | "ean8"
  | "upca"
  | "upce"
  | "itf"
  | "code39"
  | "code93"
  | "codabar"
  | "msi"
  | "pharmacode";

export interface Decoded {
  format: DecodedFormat;
  /** The data; GS1-128 separators are U+001D. */
  text: string;
  /** Code 128: the code sets used, in order ("B", "BC"…). */
  sets?: string;
}

export interface DecodeRowOptions {
  /** Read MSI or Pharmacode as well. */
  also?: "msi" | "pharmacode";
}

/** Black and white runs of a line, starting with a light one. Edges are interpolated. */
function runsOf(line: ArrayLike<number>, from: number, to: number): number[] | null {
  let lo = 255;
  let hi = 0;
  for (let i = from; i < to; i++) {
    if (line[i] < lo) lo = line[i];
    if (line[i] > hi) hi = line[i];
  }
  // Less than 20 % contrast: what ISO/IEC 15416 fails as well.
  if (hi - lo < 51) return null;
  const n = to - from;
  // Local threshold: the middle of the local extremes, so shadows do not swallow bars.
  const win = Math.max(8, Math.round(n / 12));
  const blocks = Math.max(1, Math.ceil(n / win));
  const mins: number[] = [];
  const maxs: number[] = [];
  for (let b = 0; b < blocks; b++) {
    let bl = 255;
    let bh = 0;
    for (let i = from + b * win; i < Math.min(to, from + (b + 1) * win); i++) {
      if (line[i] < bl) bl = line[i];
      if (line[i] > bh) bh = line[i];
    }
    mins.push(bl);
    maxs.push(bh);
  }
  const global = (lo + hi) / 2;
  const limits = mins.map((_, b) => {
    const a = Math.max(0, b - 1);
    const z = Math.min(blocks - 1, b + 1);
    const l = Math.min(...mins.slice(a, z + 1));
    const h = Math.max(...maxs.slice(a, z + 1));
    return h - l < (hi - lo) * 0.35 ? global : (l + h) / 2;
  });
  const limit = (i: number) => limits[Math.min(blocks - 1, Math.floor((i - from) / win))];
  const runs: number[] = [];
  let dark = false;
  let start = from;
  for (let i = from; i < to; i++) {
    const isDark = line[i] < limit(i);
    if (isDark === dark) continue;
    let edge = i;
    if (i > from) {
      const a = line[i - 1];
      const b = line[i];
      const t = limit(i);
      if (a !== b) edge = i - 1 + Math.min(1, Math.max(0, (t - a) / (b - a))) + 0.5;
    }
    runs.push(Math.max(0, edge - start));
    start = edge;
    dark = isDark;
  }
  runs.push(to - start);
  if (!dark) return runs;
  runs.push(0);
  return runs;
}

/** Mean absolute difference per module between measured runs and a pattern, or Infinity. */
function distance(runs: number[], at: number, pattern: number[], modules: number): number {
  let total = 0;
  for (let k = 0; k < pattern.length; k++) total += runs[at + k];
  if (!(total > 0)) return Number.POSITIVE_INFINITY;
  const unit = total / modules;
  let diff = 0;
  for (let k = 0; k < pattern.length; k++) {
    const d = Math.abs(runs[at + k] / unit - pattern[k]);
    if (d > 0.85) return Number.POSITIVE_INFINITY;
    diff += d;
  }
  return diff / modules;
}

const P128 = CODE128_PATTERNS.map((p) => [...p].map(Number));
const P93 = CODE93_PATTERNS.map((p) => [...p].map(Number));

const toRuns = (bits: string): number[] => {
  const out: number[] = [];
  for (let i = 0; i < bits.length; i++) {
    if (i === 0 || bits[i] !== bits[i - 1]) out.push(0);
    out[out.length - 1]++;
  }
  return out;
};
const PL = L_CODE.map(toRuns);
const PG = G_CODE.map(toRuns);
const PR = R_CODE.map(toRuns);

const LIMIT = 0.2;

function bestOf(runs: number[], at: number, patterns: number[][], modules: number): number {
  let best = -1;
  let score = LIMIT;
  for (let v = 0; v < patterns.length; v++) {
    const d = distance(runs, at, patterns[v], modules);
    if (d < score) {
      score = d;
      best = v;
    }
  }
  return best;
}

const sumOf = (runs: number[], at: number, n: number): number => {
  let s = 0;
  for (let k = 0; k < n; k++) s += runs[at + k] ?? 0;
  return s;
};

/** Is there a quiet zone of `need` modules before run `at` (a bar)? Image edges count half. */
function quietBefore(runs: number[], at: number, unit: number, need: number): boolean {
  return runs[at - 1] >= unit * need || (at === 1 && runs[0] >= unit * Math.min(1, need));
}

function quietAfter(runs: number[], at: number, unit: number, need: number): boolean {
  if (at >= runs.length) return true;
  return (
    runs[at] >= unit * need || (at === runs.length - 1 && runs[at] >= unit * Math.min(1, need))
  );
}

function read128(runs: number[], at: number): Decoded | null {
  if (at + 6 > runs.length) return null;
  let start = -1;
  let score = LIMIT;
  for (let v = 103; v <= 105; v++) {
    const d = distance(runs, at, P128[v], 11);
    if (d < score) {
      score = d;
      start = v;
    }
  }
  if (start < 0) return null;
  const unit = sumOf(runs, at, 6) / 11;
  if (!quietBefore(runs, at, unit, 4)) return null;
  const values = [start];
  let i = at + 6;
  for (;;) {
    if (i + 7 <= runs.length) {
      const stop = distance(runs, i, P128[106], 13);
      const other = bestOf(runs, i, P128.slice(0, 103), 11);
      if (stop < LIMIT && (other < 0 || distance(runs, i, P128[other], 11) > stop)) {
        if (!quietAfter(runs, i + 7, unit, 3)) return null;
        break;
      }
      if (other < 0) return null;
      const next = sumOf(runs, i, 6) / 11;
      if (next < unit * 0.6 || next > unit * 1.6) return null;
      values.push(other);
      i += 6;
    } else return null;
    if (values.length > 110) return null;
  }
  if (values.length < 3) return null;
  let sum = values[0];
  for (let k = 1; k < values.length - 1; k++) sum += values[k] * k;
  if (sum % 103 !== values[values.length - 1]) return null;
  let set = "ABC"[start - 103];
  let sets = set;
  let out = "";
  let gs1 = false;
  let shift = false;
  values.slice(1, -1).forEach((v, k) => {
    const use: string = shift ? (set === "A" ? "B" : "A") : set;
    shift = false;
    if (v === 102) {
      if (k === 0) gs1 = true;
      else out += "\u001d";
      return;
    }
    if (use === "C") {
      if (v < 100) out += String(v).padStart(2, "0");
      else {
        set = v === 100 ? "B" : "A";
        sets += set;
      }
      return;
    }
    if (v < 64) out += String.fromCharCode(v + 32);
    else if (v < 96) out += String.fromCharCode(use === "A" ? v - 64 : v + 32);
    else if (v === 98) shift = true;
    else if (v === 99) {
      set = "C";
      sets += set;
    } else if (v === 100 && use === "A") {
      set = "B";
      sets += set;
    } else if (v === 101 && use === "B") {
      set = "A";
      sets += set;
    }
  });
  return out ? { format: gs1 ? "gs1128" : "code128", text: out, sets } : null;
}

const guardOk = (runs: number[], at: number, n: number, unit: number): boolean => {
  for (let k = 0; k < n; k++)
    if (runs[at + k] < unit * 0.4 || runs[at + k] > unit * 1.8) return false;
  return true;
};

/** Six or four left digits (number sets L and G) from run `at`. */
function leftDigits(
  runs: number[],
  at: number,
  count: number,
): { digits: string; parity: string } | null {
  let digits = "";
  let parity = "";
  for (let k = 0; k < count; k++) {
    const i = at + k * 4;
    const l = bestOf(runs, i, PL, 7);
    const g = bestOf(runs, i, PG, 7);
    const dl = l < 0 ? Number.POSITIVE_INFINITY : distance(runs, i, PL[l], 7);
    const dg = g < 0 ? Number.POSITIVE_INFINITY : distance(runs, i, PG[g], 7);
    if (!Number.isFinite(Math.min(dl, dg))) return null;
    digits += dl <= dg ? l : g;
    parity += dl <= dg ? "L" : "G";
  }
  return { digits, parity };
}

function rightDigits(runs: number[], at: number, count: number): string | null {
  let digits = "";
  for (let k = 0; k < count; k++) {
    const r = bestOf(runs, at + k * 4, PR, 7);
    if (r < 0) return null;
    digits += r;
  }
  return digits;
}

function readEan(runs: number[], at: number): Decoded | null {
  const unit = sumOf(runs, at, 3) / 3;
  if (!(unit > 0) || !guardOk(runs, at, 3, unit) || !quietBefore(runs, at, unit, 4)) return null;
  // EAN-13 and UPC-A: 3 + 24 + 5 + 24 + 3 runs.
  if (
    at + 59 <= runs.length &&
    guardOk(runs, at + 27, 5, unit) &&
    guardOk(runs, at + 56, 3, unit)
  ) {
    const left = leftDigits(runs, at + 3, 6);
    const right = left && rightDigits(runs, at + 32, 6);
    if (left && right && quietAfter(runs, at + 59, unit, 4)) {
      const first = EAN13_PARITY.indexOf(left.parity);
      const full = first < 0 ? "" : `${first}${left.digits}${right}`;
      if (full && gs1CheckOk(full))
        return first === 0
          ? { format: "upca", text: full.slice(1) }
          : { format: "ean13", text: full };
    }
  }
  // EAN-8: 3 + 16 + 5 + 16 + 3 runs.
  if (
    at + 43 <= runs.length &&
    guardOk(runs, at + 19, 5, unit) &&
    guardOk(runs, at + 40, 3, unit)
  ) {
    const left = leftDigits(runs, at + 3, 4);
    const right = left && rightDigits(runs, at + 24, 4);
    if (left && left.parity === "LLLL" && right && quietAfter(runs, at + 43, unit, 4)) {
      const full = left.digits + right;
      if (gs1CheckOk(full)) return { format: "ean8", text: full };
    }
  }
  // UPC-E: 3 + 24 + 6 runs.
  if (at + 33 <= runs.length && guardOk(runs, at + 27, 6, unit)) {
    const six = leftDigits(runs, at + 3, 6);
    const check = six ? UPCE_PARITY.indexOf(six.parity) : -1;
    if (six && check >= 0 && quietAfter(runs, at + 33, unit, 4)) {
      const text = `0${six.digits}${check}`;
      const [a, b, c, d, e, f] = six.digits;
      const body =
        f <= "2"
          ? `0${a}${b}${f}0000${c}${d}${e}`
          : f === "3"
            ? `0${a}${b}${c}00000${d}${e}`
            : f === "4"
              ? `0${a}${b}${c}${d}00000${e}`
              : `0${a}${b}${c}${d}${e}0000${f}`;
      if (gs1CheckDigit(body) === check) return { format: "upce", text };
    }
  }
  return null;
}

/** Sorts n elements into narrow and wide; null when there is no clear gap between them. */
function wideMask(runs: number[], at: number, n: number, wides: number): string | null {
  const slice = runs.slice(at, at + n);
  if (slice.length < n) return null;
  const sorted = [...slice].sort((a, b) => a - b);
  const narrow = sorted[n - wides - 1];
  const wide = sorted[n - wides];
  if (!(wide > narrow * 1.35)) return null;
  if (sorted[0] <= 0 || sorted[n - 1] > wide * 1.9 || narrow > sorted[0] * 2.4) return null;
  return slice.map((w) => (w >= wide ? "w" : "n")).join("");
}

const REV39 = Object.fromEntries(Object.entries(CODE39_PATTERNS).map(([c, p]) => [p, c]));
const REVCODABAR = Object.fromEntries(Object.entries(CODABAR_PATTERNS).map(([c, p]) => [p, c]));

function read39(runs: number[], at: number): Decoded | null {
  const first = wideMask(runs, at, 9, 3);
  if (!first || REV39[first] !== "*") return null;
  const unit = sumOf(runs, at, 9) / 15;
  if (!quietBefore(runs, at, unit, 4)) return null;
  let out = "";
  let i = at + 10;
  while (i + 9 <= runs.length) {
    if (runs[i - 1] > unit * 5) return null;
    const mask = wideMask(runs, i, 9, 3);
    const ch = mask ? REV39[mask] : undefined;
    if (ch === undefined) return null;
    if (ch === "*") {
      return out && quietAfter(runs, i + 9, unit, 4) ? { format: "code39", text: out } : null;
    }
    out += ch;
    i += 10;
  }
  return null;
}

function read93(runs: number[], at: number): Decoded | null {
  if (distance(runs, at, P93[47], 9) > LIMIT) return null;
  const unit = sumOf(runs, at, 6) / 9;
  if (!quietBefore(runs, at, unit, 4)) return null;
  const values: number[] = [];
  let i = at + 6;
  while (i + 7 <= runs.length) {
    const v = bestOf(runs, i, P93, 9);
    if (v < 0) return null;
    i += 6;
    if (v === 47) break;
    values.push(v);
  }
  if (values.length < 3 || runs[i] > unit * 1.8 || runs[i] < unit * 0.4) return null;
  if (!quietAfter(runs, i + 1, unit, 4)) return null;
  const weighted = (list: number[], max: number) =>
    list.reduce((sum, v, k) => sum + v * (((list.length - 1 - k) % max) + 1), 0) % 47;
  const k = values.pop();
  const c = values.pop() ?? -1;
  if (weighted(values, 20) !== c || weighted([...values, c], 15) !== k) return null;
  let out = "";
  for (let n = 0; n < values.length; n++) {
    const ch = CODE93_CHARS[values[n]];
    if (!"abcd".includes(ch)) {
      out += ch;
      continue;
    }
    const letter = CODE93_CHARS[values[++n]];
    if (!letter || !/[A-Z]/.test(letter)) return null;
    out += unshift(ch, letter.charCodeAt(0));
  }
  return out ? { format: "code93", text: out } : null;
}

function unshift(shift: string, code: number): string {
  if (shift === "a") return String.fromCharCode(code - 64);
  if (shift === "d") return String.fromCharCode(code + 32);
  if (shift === "c") return code === 79 ? "/" : code === 90 ? ":" : String.fromCharCode(code - 32);
  if (code <= 69) return String.fromCharCode(code - 38);
  if (code <= 74) return String.fromCharCode(code - 11);
  if (code <= 79) return String.fromCharCode(code + 16);
  if (code <= 84) return String.fromCharCode(code + 43);
  return code === 85 ? "\u0000" : code === 86 ? "@" : "`";
}

const ITF_DIGIT = Object.fromEntries(ITF_PATTERNS.map((p, d) => [p, String(d)]));

function readItf(runs: number[], at: number): Decoded | null {
  const unit = sumOf(runs, at, 4) / 4;
  if (!(unit > 0) || !guardOk(runs, at, 4, unit) || !quietBefore(runs, at, unit, 8)) return null;
  let out = "";
  let i = at + 4;
  while (i + 3 <= runs.length) {
    // Stop: wide bar, narrow space, narrow bar, quiet zone.
    if (
      out.length >= 6 &&
      runs[i] > unit * 1.6 &&
      runs[i] < unit * 4 &&
      runs[i + 1] < unit * 1.6 &&
      runs[i + 2] < unit * 1.6 &&
      quietAfter(runs, i + 3, unit, 8)
    )
      return { format: "itf", text: out };
    if (i + 10 > runs.length) return null;
    const bars = [0, 2, 4, 6, 8].map((k) => runs[i + k]);
    const spaces = [1, 3, 5, 7, 9].map((k) => runs[i + k]);
    const a = wideMask(bars, 0, 5, 2);
    const b = wideMask(spaces, 0, 5, 2);
    const x = a ? ITF_DIGIT[a] : undefined;
    const y = b ? ITF_DIGIT[b] : undefined;
    if (x === undefined || y === undefined) return null;
    out += x + y;
    i += 10;
  }
  return null;
}

function readCodabar(runs: number[], at: number): Decoded | null {
  const charAt = (i: number): string | undefined => {
    const seven = runs.slice(i, i + 7);
    if (seven.length < 7) return undefined;
    for (const wides of [2, 3]) {
      const mask = wideMask(seven, 0, 7, wides);
      if (mask && REVCODABAR[mask] !== undefined) return REVCODABAR[mask];
    }
    return undefined;
  };
  const first = charAt(at);
  if (!first || !/[A-D]/.test(first)) return null;
  const unit = Math.min(...runs.slice(at, at + 7));
  if (!quietBefore(runs, at, unit, 5)) return null;
  let out = first;
  let i = at + 8;
  while (i + 7 <= runs.length) {
    if (runs[i - 1] > unit * 4.5) return null;
    const ch = charAt(i);
    if (ch === undefined) return null;
    out += ch;
    if (/[A-D]/.test(ch))
      return out.length >= 5 && quietAfter(runs, i + 7, unit, 5)
        ? { format: "codabar", text: out }
        : null;
    i += 8;
  }
  return null;
}

function readMsi(runs: number[]): Decoded | null {
  const r = runs.slice(1, -1);
  const total = r.reduce((a, b) => a + b, 0);
  // Start 3, 12 per digit, stop 4 modules.
  const digits = (r.length - 5) / 8;
  if (!Number.isInteger(digits) || digits < 2) return null;
  const unit = total / (7 + 12 * digits);
  const m = r.map((w) => Math.round(w / unit));
  let bits = "";
  for (let i = 2; i < m.length - 3; i += 2) {
    if (m[i] === 2 && m[i + 1] === 1) bits += "1";
    else if (m[i] === 1 && m[i + 1] === 2) bits += "0";
    else return null;
  }
  const out = (bits.match(/.{4}/g) ?? []).map((b) => Number.parseInt(b, 2));
  return out.every((d) => d <= 9) ? { format: "msi", text: out.join("") } : null;
}

function readPharmacode(runs: number[]): Decoded | null {
  const r = runs.slice(1, -1);
  if (r.length < 3 || r.length % 2 === 0 || r.length > 31) return null;
  const spaces = r.filter((_, i) => i % 2 === 1);
  const unit = spaces.reduce((a, b) => a + b, 0) / spaces.length / 2;
  let n = 0;
  for (let i = 0; i < r.length; i += 2) n = n * 2 + (r[i] > unit * 2 ? 2 : 1);
  return { format: "pharmacode", text: String(n) };
}

const READERS = [read128, readEan, read39, read93, readItf, readCodabar];

function readRuns(runs: number[], options: DecodeRowOptions): Decoded | null {
  if (options.also === "msi") {
    const msi = readMsi(runs);
    if (msi) return msi;
  }
  if (options.also === "pharmacode") return readPharmacode(runs);
  for (let at = 1; at < runs.length - 5; at += 2) {
    for (const read of READERS) {
      const hit = read(runs, at);
      if (hit) return hit;
    }
  }
  return null;
}

/** Reads one line of grey values (0 dark, 255 light), left to right or right to left. */
export function decodeRow(line: ArrayLike<number>, options: DecodeRowOptions = {}): Decoded | null {
  const runs = runsOf(line, 0, line.length);
  if (!runs || runs.length < 7) return null;
  const hit = readRuns(runs, options);
  if (hit || options.also === "pharmacode") return hit;
  return readRuns([...runs].reverse(), options);
}

export interface PixelImage {
  width: number;
  height: number;
  /** RGBA, as in ImageData. */
  data: Uint8ClampedArray | Uint8Array;
}

export interface ImageHit extends Decoded {
  /** Scan lines that read this value. */
  lines: number;
}

/** Directions of the scan lines, degrees: along and across first, then tilted ones. */
const ANGLES = [[0], [90], [12, -12], [24, -24, 37, -37], [50, -50, 65, -65, 78, -78]];

/** Lines that must agree: formats without a strong check need more than a lucky one. */
const NEEDED: Partial<Record<DecodedFormat, number>> = { upce: 3, itf: 3, codabar: 3, code39: 3 };

/**
 * Reads every barcode the scan lines of a picture cross. A value needs two agreeing lines (three
 * for formats with weak checks), so a chance read of noise does not pass; the most often read
 * value comes first.
 */
export function decodeImage(image: PixelImage, options: { lines?: number } = {}): ImageHit[] {
  const { width, height, data } = image;
  if (width < 20 || height < 3) return [];
  const want = options.lines ?? 48;
  const hits = new Map<string, ImageHit>();
  const grey = (x: number, y: number): number => {
    const i = (y * width + x) * 4;
    return (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
  };
  const scan = (degrees: number) => {
    const rad = (degrees * Math.PI) / 180;
    const c = Math.cos(rad);
    const sn = Math.sin(rad);
    // Extent of the picture along the line and across it.
    const along = Math.abs(width * c) + Math.abs(height * sn);
    const across = Math.abs(width * sn) + Math.abs(height * c);
    const step = Math.max(1, across / want);
    for (let o = step / 2; o < across; o += step) {
      const line: number[] = [];
      for (let k = 0; k < along; k++) {
        const u = k - along / 2 + 0.5;
        let sum = 0;
        let n = 0;
        // Three neighbouring lines averaged: evens out noise and compression blocks.
        for (let w = -1; w <= 1; w++) {
          const v = o - across / 2 + w;
          const x = Math.floor(width / 2 + u * c - v * sn);
          const y = Math.floor(height / 2 + u * sn + v * c);
          if (x < 0 || y < 0 || x >= width || y >= height) continue;
          sum += grey(x, y);
          n++;
        }
        if (n) line.push(sum / n);
        else if (line.length) break;
      }
      if (line.length < 20) continue;
      const hit = decodeRow(line);
      if (!hit) continue;
      const key = `${hit.format}:${hit.text}`;
      const known = hits.get(key);
      if (known) known.lines++;
      else hits.set(key, { ...hit, lines: 1 });
    }
  };
  const sure = () =>
    [...hits.values()]
      .filter((h) => h.lines >= (NEEDED[h.format] ?? 2))
      .sort((p, q) => q.lines - p.lines);
  for (const group of ANGLES) {
    for (const degrees of group) scan(degrees);
    const list = sure();
    if (list.length) return list;
  }
  // 13 digits with a check digit and number sets that agree: one clean line is enough.
  return [...hits.values()].filter((h) => h.format === "ean13" || h.format === "upca").slice(0, 1);
}

/** Check characters of Code 39 (mod 43), when the last one matches. */
export function code39HasCheck(text: string): boolean {
  if (text.length < 2) return false;
  let sum = 0;
  for (const ch of text.slice(0, -1)) sum += CODE39_CHARS.indexOf(ch);
  return CODE39_CHARS[sum % 43] === text.slice(-1);
}
