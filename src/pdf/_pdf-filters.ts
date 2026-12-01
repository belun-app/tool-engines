/**
 * Stream filters of PDF (ISO 32000-1, 7.4): the one place that undoes them.
 *
 * A stream may pass through several filters, undone in the order /Filter lists them:
 * `[/ASCII85Decode /FlateDecode]` is what reportlab writes by default. ASCII85, ASCIIHex, LZW,
 * RunLength and the predictors are decoded here; Flate goes through the injected `inflate`
 * (the browser's DecompressionStream).
 */

export interface FilterParms {
  predictor: number;
  colors: number;
  bpc: number;
  columns: number;
  earlyChange: number;
}

/** One entry of a stream's /Filter with its own /DecodeParms. */
export interface FilterStep {
  name: string;
  parms: FilterParms | null;
}

export interface DecodedStream {
  data: Uint8Array;
  /** Filters left in place, from the first one this module does not undo (DCTDecode, …). */
  rest: string[];
}

/* ------------------------------------------------------------------ *
 * Growing output
 * ------------------------------------------------------------------ */

class ByteSink {
  private buf: Uint8Array;
  length = 0;

  constructor(capacity: number) {
    this.buf = new Uint8Array(Math.max(64, capacity));
  }

  private reserve(extra: number): void {
    if (this.length + extra <= this.buf.length) return;
    const grown = new Uint8Array(Math.max(this.buf.length * 2, this.length + extra));
    grown.set(this.buf.subarray(0, this.length));
    this.buf = grown;
  }

  push(byte: number): void {
    this.reserve(1);
    this.buf[this.length++] = byte;
  }

  append(bytes: Uint8Array): void {
    this.reserve(bytes.length);
    this.buf.set(bytes, this.length);
    this.length += bytes.length;
  }

  fill(byte: number, count: number): void {
    this.reserve(count);
    this.buf.fill(byte, this.length, this.length + count);
    this.length += count;
  }

  /** Repeats earlier output. The source may run into the bytes being written. */
  copy(start: number, count: number): void {
    this.reserve(count);
    for (let i = 0; i < count; i++) this.buf[this.length++] = this.buf[start + i];
  }

  done(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

/* ------------------------------------------------------------------ *
 * Decoders
 * ------------------------------------------------------------------ */

const isBlank = (c: number) =>
  c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || c === 0x0c || c === 0;

export function decodeAscii85(data: Uint8Array): Uint8Array {
  const out = new ByteSink(Math.ceil(data.length * 0.8) + 4);
  let i = 0;
  while (i < data.length && isBlank(data[i])) i++;
  // The "<~" of PostScript and btoa is not part of the PDF form, but some writers keep it.
  if (data[i] === 0x3c && data[i + 1] === 0x7e) i += 2;

  let tuple = 0;
  let count = 0;
  for (; i < data.length; i++) {
    const c = data[i];
    if (c === 0x7e) break; // "~>"
    if (c === 0x7a && count === 0) {
      out.fill(0, 4);
      continue;
    }
    if (c < 0x21 || c > 0x75) continue;
    tuple = tuple * 85 + (c - 0x21);
    count++;
    if (count === 5) {
      out.push((tuple >>> 24) & 0xff);
      out.push((tuple >>> 16) & 0xff);
      out.push((tuple >>> 8) & 0xff);
      out.push(tuple & 0xff);
      tuple = 0;
      count = 0;
    }
  }
  // A short last group of n characters stands for n - 1 bytes.
  for (let k = count; k > 0 && k < 5; k++) tuple = tuple * 85 + 84;
  for (let k = 0; k < count - 1; k++) out.push((tuple >>> (24 - 8 * k)) & 0xff);
  return out.done();
}

function hexValue(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  return -1;
}

export function decodeAsciiHex(data: Uint8Array): Uint8Array {
  const out = new ByteSink((data.length >> 1) + 1);
  let hi = -1;
  for (const c of data) {
    if (c === 0x3e) break; // ">"
    const v = hexValue(c);
    if (v < 0) continue;
    if (hi < 0) hi = v;
    else {
      out.push((hi << 4) | v);
      hi = -1;
    }
  }
  if (hi >= 0) out.push(hi << 4);
  return out.done();
}

export function decodeRunLength(data: Uint8Array): Uint8Array {
  const out = new ByteSink(data.length * 2);
  let i = 0;
  while (i < data.length) {
    const len = data[i++];
    if (len === 128) break;
    if (len < 128) {
      out.append(data.subarray(i, i + len + 1));
      i += len + 1;
    } else if (i < data.length) {
      out.fill(data[i++], 257 - len);
    }
  }
  return out.done();
}

/**
 * LZW as PDF and TIFF write it: codes of 9 to 12 bits, most significant bit first, 256 clears
 * the table and 257 ends the data. Every table entry is a stretch of the output (the sequence
 * before it plus one byte), so it is kept as a position and a length. Bad data ends the output.
 */
export function decodeLzw(data: Uint8Array, earlyChange = 1): Uint8Array {
  const out = new ByteSink(data.length * 3);
  const starts = new Int32Array(4096);
  const lengths = new Int32Array(4096);
  let next = 258;
  let width = 9;
  let prevStart = 0;
  let prevLength = 0;
  let acc = 0;
  let bits = 0;
  let i = 0;

  for (;;) {
    while (bits < width && i < data.length) {
      acc = ((acc << 8) | data[i++]) & 0xffffff;
      bits += 8;
    }
    if (bits < width) break;
    const code = (acc >> (bits - width)) & ((1 << width) - 1);
    bits -= width;

    if (code === 256) {
      next = 258;
      width = 9;
      prevLength = 0;
      continue;
    }
    if (code === 257) break;

    const at = out.length;
    if (code < 256) out.push(code);
    else if (code < next) out.copy(starts[code], lengths[code]);
    else if (code === next && prevLength > 0) out.copy(prevStart, prevLength + 1);
    else break;

    if (prevLength > 0 && next < 4096) {
      starts[next] = prevStart;
      lengths[next] = prevLength + 1;
      next++;
    }
    prevStart = at;
    prevLength = out.length - at;

    const limit = next + earlyChange;
    width = limit >= 2048 ? 12 : limit >= 1024 ? 11 : limit >= 512 ? 10 : 9;
  }
  return out.done();
}

/* ------------------------------------------------------------------ *
 * Predictors
 * ------------------------------------------------------------------ */

/** Adds the previous pixel's samples along every row, whatever the sample size. */
function undoTiffPredictor(
  data: Uint8Array,
  colors: number,
  bpc: number,
  rowLen: number,
): Uint8Array {
  const out = new Uint8Array(data);
  for (let base = 0; base < out.length; base += rowLen) {
    const end = Math.min(base + rowLen, out.length);
    if (bpc === 8) {
      for (let i = base + colors; i < end; i++) out[i] = (out[i] + out[i - colors]) & 0xff;
    } else if (bpc === 16) {
      for (let i = base + 2 * colors; i + 1 < end; i += 2) {
        const left = (out[i - 2 * colors] << 8) | out[i - 2 * colors + 1];
        const sum = ((out[i] << 8) | out[i + 1]) + left;
        out[i] = (sum >> 8) & 0xff;
        out[i + 1] = sum & 0xff;
      }
    } else {
      const mask = (1 << bpc) - 1;
      const left = new Uint8Array(colors);
      const samples = Math.floor(((end - base) * 8) / bpc);
      for (let s = 0; s < samples; s++) {
        const at = base + ((s * bpc) >> 3);
        const shift = 8 - bpc - ((s * bpc) & 7);
        const value = (((out[at] >> shift) & mask) + left[s % colors]) & mask;
        left[s % colors] = value;
        out[at] = (out[at] & ~(mask << shift)) | (value << shift);
      }
    }
  }
  return out;
}

function undoPngPredictor(data: Uint8Array, bpp: number, rowLen: number): Uint8Array {
  // A last row cut short still counts, as in other readers.
  const rows = Math.ceil(data.length / (rowLen + 1));
  const out = new Uint8Array(data.length - rows);
  for (let r = 0; r < rows; r++) {
    const from = r * (rowLen + 1);
    const tag = data[from];
    const base = r * rowLen;
    const length = Math.min(rowLen, data.length - from - 1);
    for (let i = 0; i < length; i++) {
      const left = i >= bpp ? out[base + i - bpp] : 0;
      const up = r > 0 ? out[base - rowLen + i] : 0;
      let value = data[from + 1 + i];
      if (tag === 1) value += left;
      else if (tag === 2) value += up;
      else if (tag === 3) value += (left + up) >> 1;
      else if (tag === 4) {
        const upLeft = r > 0 && i >= bpp ? out[base - rowLen + i - bpp] : 0;
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      out[base + i] = value & 0xff;
    }
  }
  return out;
}

/**
 * Undoes a PNG (10–15) or TIFF (2) predictor, or returns null when the /DecodeParms values are
 * unusable: /Colors and /Columns must be positive integers and /BitsPerComponent one of 1, 2,
 * 4, 8 or 16, a row under 2 GB. A file can put any number in /Columns; nothing is allocated
 * from these values.
 */
export function applyPredictor(data: Uint8Array, parms: FilterParms): Uint8Array | null {
  const { predictor, colors, bpc, columns } = parms;
  if (predictor !== 2 && predictor < 10) return data;
  if (!Number.isInteger(colors) || colors < 1 || colors > 32) return null;
  if (bpc !== 1 && bpc !== 2 && bpc !== 4 && bpc !== 8 && bpc !== 16) return null;
  if (!Number.isInteger(columns) || columns < 1) return null;
  const rowLen = Math.ceil((colors * bpc * columns) / 8);
  if (rowLen >= 2 ** 31) return null;
  if (predictor === 2) return undoTiffPredictor(data, colors, bpc, rowLen);
  return undoPngPredictor(data, Math.max(1, Math.ceil((colors * bpc) / 8)), rowLen);
}

/* ------------------------------------------------------------------ *
 * Chain
 * ------------------------------------------------------------------ */

/**
 * Undoes the filters in order and stops at the first one that is not handled here (a JPEG, for
 * one), which the caller sees in `rest`. Null means the data could not be decoded: callers must
 * not take it for an empty stream.
 */
export async function decodeFilters(
  raw: Uint8Array,
  steps: FilterStep[],
  inflate: (data: Uint8Array) => Promise<Uint8Array>,
): Promise<DecodedStream | null> {
  let data = raw;
  try {
    for (const [i, { name, parms }] of steps.entries()) {
      let out: Uint8Array;
      if (name === "FlateDecode" || name === "Fl") {
        // A stream with no bytes at all has nothing to inflate and nothing to lose.
        out = raw.length > 0 ? await inflate(data) : data;
      } else if (name === "LZWDecode" || name === "LZW") {
        out = decodeLzw(data, parms?.earlyChange ?? 1);
        // A clear code and an end code take three bytes; more than that held something.
        if (out.length === 0 && data.length > 4) return null;
      } else if (name === "ASCII85Decode" || name === "A85") {
        data = decodeAscii85(data);
        continue;
      } else if (name === "ASCIIHexDecode" || name === "AHx") {
        data = decodeAsciiHex(data);
        continue;
      } else if (name === "RunLengthDecode" || name === "RL") {
        data = decodeRunLength(data);
        continue;
      } else return { data, rest: steps.slice(i).map((s) => s.name) };

      const undone = parms ? applyPredictor(out, parms) : out;
      if (!undone) return null;
      data = undone;
    }
  } catch {
    return null;
  }
  return { data, rest: [] };
}
