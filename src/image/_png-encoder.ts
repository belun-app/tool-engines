/**
 * PNG writer pieces (ISO/IEC 15948), for images too large for one canvas.
 *
 * The rows are filtered here, strip by strip; the caller compresses the filtered bytes
 * with a zlib stream (`CompressionStream("deflate")` in the browser) and wraps the
 * result in IDAT chunks. Filtering picks, per row, the filter with the smallest sum of
 * absolute byte values — the heuristic libpng uses by default.
 */

import { crc32 } from "../_zip.js";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** One chunk: length, type, data, CRC over type and data. */
export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(latin1(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Signature plus IHDR for 8-bit RGB (`alpha` false) or RGBA. */
export function pngHeader(width: number, height: number, alpha: boolean): Uint8Array {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  const chunk = pngChunk("IHDR", ihdr);
  const out = new Uint8Array(SIGNATURE.length + chunk.length);
  out.set(SIGNATURE);
  out.set(chunk, SIGNATURE.length);
  return out;
}

/** iCCP chunk from an already zlib-compressed ICC profile. */
export function pngIccChunk(compressedProfile: Uint8Array): Uint8Array {
  const name = latin1("ICC Profile");
  const data = new Uint8Array(name.length + 2 + compressedProfile.length);
  data.set(name);
  // name terminator, then compression method 0 (zlib)
  data.set(compressedProfile, name.length + 2);
  return pngChunk("iCCP", data);
}

export function pngEnd(): Uint8Array {
  return pngChunk("IEND", new Uint8Array(0));
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Turns RGBA rows into filtered PNG scanlines, keeping the previous row between calls. */
export class PngRowFilter {
  readonly width: number;
  readonly channels: 3 | 4;
  private prev: Uint8Array;
  private readonly cur: Uint8Array;
  private readonly candidates: Uint8Array[];

  constructor(width: number, alpha: boolean) {
    this.width = width;
    this.channels = alpha ? 4 : 3;
    const len = width * this.channels;
    this.prev = new Uint8Array(len);
    this.cur = new Uint8Array(len);
    this.candidates = [0, 1, 2, 3, 4].map(() => new Uint8Array(len + 1));
  }

  /** Filters `rows` rows of RGBA input; returns one byte array of (1 + width·channels)·rows. */
  filterRows(rgba: ArrayLike<number>, rows: number): Uint8Array {
    const bpp = this.channels;
    const len = this.width * bpp;
    const out = new Uint8Array((len + 1) * rows);
    const cur = this.cur;
    for (let r = 0; r < rows; r++) {
      let s = r * this.width * 4;
      for (let x = 0, d = 0; x < this.width; x++, s += 4) {
        cur[d++] = rgba[s];
        cur[d++] = rgba[s + 1];
        cur[d++] = rgba[s + 2];
        if (bpp === 4) cur[d++] = rgba[s + 3];
      }
      const prev = this.prev;
      let best = 0;
      let bestSum = Number.POSITIVE_INFINITY;
      for (let f = 0; f < 5; f++) {
        const line = this.candidates[f];
        line[0] = f;
        let sum = 0;
        for (let i = 0; i < len; i++) {
          const a = i >= bpp ? cur[i - bpp] : 0;
          const b = prev[i];
          const c = i >= bpp ? prev[i - bpp] : 0;
          let v = cur[i];
          if (f === 1) v -= a;
          else if (f === 2) v -= b;
          else if (f === 3) v -= (a + b) >> 1;
          else if (f === 4) v -= paeth(a, b, c);
          v &= 0xff;
          line[i + 1] = v;
          sum += v < 128 ? v : 256 - v;
        }
        if (sum < bestSum) {
          bestSum = sum;
          best = f;
        }
      }
      out.set(this.candidates[best], r * (len + 1));
      this.prev.set(cur);
    }
    return out;
  }
}
