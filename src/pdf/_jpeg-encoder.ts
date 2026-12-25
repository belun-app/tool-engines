/*
  Copyright (c) 2008, Adobe Systems Incorporated
  All rights reserved.

  Redistribution and use in source and binary forms, with or without
  modification, are permitted provided that the following conditions are
  met:

  * Redistributions of source code must retain the above copyright notice,
    this list of conditions and the following disclaimer.

  * Redistributions in binary form must reproduce the above copyright
    notice, this list of conditions and the following disclaimer in the
    documentation and/or other materials provided with the distribution.

  * Neither the name of Adobe Systems Incorporated nor the names of its
    contributors may be used to endorse or promote products derived from
    this software without specific prior written permission.

  THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS
  IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
  THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
  PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
  CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
  EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
  PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
  PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
  LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
  NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
  SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
*/
/*
  JPEG encoder ported to JavaScript and optimized by Andreas Ritter, www.bytestrom.eu, 11/2009
*/

/*
 * A baseline JPEG encoder (ISO/IEC 10918-1, sequential DCT, Huffman coded): the pictures of a PDF
 * that are photographs, once decoded to pixels, go into the Word file as JPEG and not as PNG.
 *
 * Ported to TypeScript from jpeg-js `lib/encoder.js` at revision 1031ccd7
 * (https://github.com/jpeg-js/jpeg-js, BSD 3-Clause; the encoder is Andreas Ritter's port of
 * Adobe's AS3 encoder, under the notice above). The tables, the colour conversion, the forward
 * DCT and its rounding are those of that file. Changes from it:
 * - types and typed arrays; the bytes go into a growing `Uint8Array`, the Huffman codes and the
 *   bits of a value are computed rather than looked up in tables of arrays;
 * - a grey picture is written with one component (the luminance tables only), a colour one with
 *   three, both sampled at full size (no chroma subsampling, as the original);
 * - no EXIF, comment or APP0 thumbnail options; quality is a number from 1 to 100.
 */

/** RGBA pixels, four bytes a pixel, rows top to bottom. */
export interface JpegInput {
  width: number;
  height: number;
  data: Uint8Array;
}

const ZIG_ZAG = Uint8Array.from([
  0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18,
  24, 31, 40, 44, 53, 10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21, 34, 37,
  47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63,
]);

const STD_DC_LUMINANCE_NRCODES = [0, 0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const STD_DC_LUMINANCE_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const STD_AC_LUMINANCE_NRCODES = [0, 0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
// prettier-ignore
const STD_AC_LUMINANCE_VALUES = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

const STD_DC_CHROMINANCE_NRCODES = [0, 0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const STD_DC_CHROMINANCE_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const STD_AC_CHROMINANCE_NRCODES = [0, 0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
// prettier-ignore
const STD_AC_CHROMINANCE_VALUES = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
  0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
  0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
  0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
  0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

// prettier-ignore
const YQT = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
  92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
// prettier-ignore
const UVQT = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];

const AASF = [1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379];

/** A Huffman table as code and code length by symbol. */
interface Huffman {
  code: Uint16Array;
  size: Uint8Array;
}

function huffman(nrcodes: readonly number[], values: readonly number[]): Huffman {
  const code = new Uint16Array(256);
  const size = new Uint8Array(256);
  let value = 0;
  let at = 0;
  for (let k = 1; k <= 16; k++) {
    for (let j = 1; j <= nrcodes[k]; j++) {
      code[values[at]] = value;
      size[values[at]] = k;
      at++;
      value++;
    }
    value *= 2;
  }
  return { code, size };
}

const YDC = huffman(STD_DC_LUMINANCE_NRCODES, STD_DC_LUMINANCE_VALUES);
const UVDC = huffman(STD_DC_CHROMINANCE_NRCODES, STD_DC_CHROMINANCE_VALUES);
const YAC = huffman(STD_AC_LUMINANCE_NRCODES, STD_AC_LUMINANCE_VALUES);
const UVAC = huffman(STD_AC_CHROMINANCE_NRCODES, STD_AC_CHROMINANCE_VALUES);

/** RGB → YCbCr in 16.16 fixed point, eight rows of 256 (the original's `RGB_YUV_TABLE`). */
const RGB_YUV = (() => {
  const t = new Int32Array(2048);
  for (let i = 0; i < 256; i++) {
    t[i] = 19595 * i;
    t[i + 256] = 38470 * i;
    t[i + 512] = 7471 * i + 0x8000;
    t[i + 768] = -11059 * i;
    t[i + 1024] = -21709 * i;
    t[i + 1280] = 32768 * i + 0x807fff;
    t[i + 1536] = -27439 * i;
    t[i + 1792] = -5329 * i;
  }
  return t;
})();

/** The quantisation tables of a quality, in zig-zag order, and their DCT scale factors. */
function quantTables(quality: number) {
  const q = Math.min(100, Math.max(1, Math.round(quality)));
  const sf = q < 50 ? Math.floor(5000 / q) : Math.floor(200 - q * 2);
  const y = new Uint8Array(64);
  const uv = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    y[ZIG_ZAG[i]] = Math.min(255, Math.max(1, Math.floor((YQT[i] * sf + 50) / 100)));
    uv[ZIG_ZAG[i]] = Math.min(255, Math.max(1, Math.floor((UVQT[i] * sf + 50) / 100)));
  }
  const fy = new Float64Array(64);
  const fuv = new Float64Array(64);
  let k = 0;
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 8; col++) {
      fy[k] = 1.0 / (y[ZIG_ZAG[k]] * AASF[row] * AASF[col] * 8.0);
      fuv[k] = 1.0 / (uv[ZIG_ZAG[k]] * AASF[row] * AASF[col] * 8.0);
      k++;
    }
  return { y, uv, fy, fuv };
}

/** Bytes written with JPEG's bit stuffing (a 0x00 after every 0xFF of entropy-coded data). */
class Writer {
  buf: Uint8Array;
  length = 0;
  private bits = 0;
  private count = 0;

  constructor(capacity: number) {
    this.buf = new Uint8Array(Math.max(1024, capacity));
  }

  byte(v: number): void {
    if (this.length === this.buf.length) {
      const grown = new Uint8Array(this.buf.length * 2);
      grown.set(this.buf);
      this.buf = grown;
    }
    this.buf[this.length++] = v;
  }

  word(v: number): void {
    this.byte((v >> 8) & 0xff);
    this.byte(v & 0xff);
  }

  /** The low `size` bits of `value`, most significant first. */
  put(value: number, size: number): void {
    this.bits = ((this.bits << size) | (value & ((1 << size) - 1))) >>> 0;
    this.count += size;
    while (this.count >= 8) {
      this.count -= 8;
      const b = (this.bits >>> this.count) & 0xff;
      this.byte(b);
      if (b === 0xff) this.byte(0);
    }
    this.bits &= (1 << this.count) - 1;
  }

  /** Pads the last byte with ones, as the standard asks before a marker. */
  flush(): void {
    if (this.count > 0) this.put(0x7f, 8 - this.count);
  }
}

/** cos(π/4) to the nine digits of the original (not Math.SQRT1_2: the same products as it). */
// biome-ignore lint/suspicious/noApproximativeNumericConstant: the original's constant
const C4 = 0.707106781;

/** Forward DCT (the AAN float version of the original) and quantisation, in place into `out`. */
function fdctQuant(data: Float64Array, fdtbl: Float64Array, out: Int32Array): void {
  let off = 0;
  for (let i = 0; i < 8; i++) {
    const d0 = data[off];
    const d1 = data[off + 1];
    const d2 = data[off + 2];
    const d3 = data[off + 3];
    const d4 = data[off + 4];
    const d5 = data[off + 5];
    const d6 = data[off + 6];
    const d7 = data[off + 7];
    const tmp0 = d0 + d7;
    const tmp7 = d0 - d7;
    const tmp1 = d1 + d6;
    const tmp6 = d1 - d6;
    const tmp2 = d2 + d5;
    const tmp5 = d2 - d5;
    const tmp3 = d3 + d4;
    const tmp4 = d3 - d4;
    // even part
    let tmp10 = tmp0 + tmp3;
    const tmp13 = tmp0 - tmp3;
    let tmp11 = tmp1 + tmp2;
    let tmp12 = tmp1 - tmp2;
    data[off] = tmp10 + tmp11;
    data[off + 4] = tmp10 - tmp11;
    const z1 = (tmp12 + tmp13) * C4;
    data[off + 2] = tmp13 + z1;
    data[off + 6] = tmp13 - z1;
    // odd part
    tmp10 = tmp4 + tmp5;
    tmp11 = tmp5 + tmp6;
    tmp12 = tmp6 + tmp7;
    const z5 = (tmp10 - tmp12) * 0.382683433;
    const z2 = 0.5411961 * tmp10 + z5;
    const z4 = 1.306562965 * tmp12 + z5;
    const z3 = tmp11 * C4;
    const z11 = tmp7 + z3;
    const z13 = tmp7 - z3;
    data[off + 5] = z13 + z2;
    data[off + 3] = z13 - z2;
    data[off + 1] = z11 + z4;
    data[off + 7] = z11 - z4;
    off += 8;
  }
  off = 0;
  for (let i = 0; i < 8; i++) {
    const d0 = data[off];
    const d1 = data[off + 8];
    const d2 = data[off + 16];
    const d3 = data[off + 24];
    const d4 = data[off + 32];
    const d5 = data[off + 40];
    const d6 = data[off + 48];
    const d7 = data[off + 56];
    const tmp0 = d0 + d7;
    const tmp7 = d0 - d7;
    const tmp1 = d1 + d6;
    const tmp6 = d1 - d6;
    const tmp2 = d2 + d5;
    const tmp5 = d2 - d5;
    const tmp3 = d3 + d4;
    const tmp4 = d3 - d4;
    let tmp10 = tmp0 + tmp3;
    const tmp13 = tmp0 - tmp3;
    let tmp11 = tmp1 + tmp2;
    let tmp12 = tmp1 - tmp2;
    data[off] = tmp10 + tmp11;
    data[off + 32] = tmp10 - tmp11;
    const z1 = (tmp12 + tmp13) * C4;
    data[off + 16] = tmp13 + z1;
    data[off + 48] = tmp13 - z1;
    tmp10 = tmp4 + tmp5;
    tmp11 = tmp5 + tmp6;
    tmp12 = tmp6 + tmp7;
    const z5 = (tmp10 - tmp12) * 0.382683433;
    const z2 = 0.5411961 * tmp10 + z5;
    const z4 = 1.306562965 * tmp12 + z5;
    const z3 = tmp11 * C4;
    const z11 = tmp7 + z3;
    const z13 = tmp7 - z3;
    data[off + 40] = z13 + z2;
    data[off + 24] = z13 - z2;
    data[off + 8] = z11 + z4;
    data[off + 56] = z11 - z4;
    off++;
  }
  for (let i = 0; i < 64; i++) {
    const v = data[i] * fdtbl[i];
    out[ZIG_ZAG[i]] = v > 0 ? (v + 0.5) | 0 : (v - 0.5) | 0;
  }
}

/** The bits a value of a category is written with (the original's `bitcode`, `category`). */
const categoryOf = (v: number): number => (v === 0 ? 0 : 32 - Math.clz32(v < 0 ? -v : v));

/** Encodes one 8×8 block; returns its DC value, the next block's prediction. */
function encodeBlock(
  w: Writer,
  block: Float64Array,
  fdtbl: Float64Array,
  dc: number,
  hdc: Huffman,
  hac: Huffman,
  du: Int32Array,
): number {
  fdctQuant(block, fdtbl, du);
  const diff = du[0] - dc;
  if (diff === 0) w.put(hdc.code[0], hdc.size[0]);
  else {
    const cat = categoryOf(diff);
    w.put(hdc.code[cat], hdc.size[cat]);
    w.put(diff < 0 ? diff + (1 << cat) - 1 : diff, cat);
  }
  let end = 63;
  while (end > 0 && du[end] === 0) end--;
  if (end === 0) {
    w.put(hac.code[0x00], hac.size[0x00]);
    return du[0];
  }
  let i = 1;
  while (i <= end) {
    const start = i;
    while (du[i] === 0 && i <= end) i++;
    let zeroes = i - start;
    if (zeroes >= 16) {
      for (let m = zeroes >> 4; m > 0; m--) w.put(hac.code[0xf0], hac.size[0xf0]);
      zeroes &= 0xf;
    }
    const v = du[i];
    const cat = categoryOf(v);
    const sym = (zeroes << 4) + cat;
    w.put(hac.code[sym], hac.size[sym]);
    w.put(v < 0 ? v + (1 << cat) - 1 : v, cat);
    i++;
  }
  if (end !== 63) w.put(hac.code[0x00], hac.size[0x00]);
  return du[0];
}

function writeHuffman(
  w: Writer,
  cls: number,
  nrcodes: readonly number[],
  values: readonly number[],
) {
  w.byte(cls);
  for (let i = 1; i <= 16; i++) w.byte(nrcodes[i]);
  for (const v of values) w.byte(v);
}

/**
 * Encodes RGBA pixels as a baseline JPEG of `quality` (1–100, the IJG scale). Alpha is ignored. A
 * picture whose pixels are all grey (R = G = B) is written with one component.
 */
export function encodeJpeg(image: JpegInput, quality: number): Uint8Array {
  const { width, height, data } = image;
  if (width <= 0 || height <= 0 || width > 65535 || height > 65535)
    throw new RangeError("JPEG size out of range");
  let grey = true;
  for (let i = 0; i < width * height * 4; i += 4)
    if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) {
      grey = false;
      break;
    }
  const comps = grey ? 1 : 3;
  const t = quantTables(quality);
  const w = new Writer(((width * height * comps) >> 3) + 1024);

  w.word(0xffd8); // SOI
  // APP0: JFIF 1.1, no units, 1:1
  w.word(0xffe0);
  w.word(16);
  for (const c of [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0]) w.byte(c);
  w.word(1);
  w.word(1);
  w.byte(0);
  w.byte(0);
  // DQT
  w.word(0xffdb);
  w.word(grey ? 67 : 132);
  w.byte(0);
  for (let i = 0; i < 64; i++) w.byte(t.y[i]);
  if (!grey) {
    w.byte(1);
    for (let i = 0; i < 64; i++) w.byte(t.uv[i]);
  }
  // SOF0
  w.word(0xffc0);
  w.word(8 + 3 * comps);
  w.byte(8);
  w.word(height);
  w.word(width);
  w.byte(comps);
  for (let c = 0; c < comps; c++) {
    w.byte(c + 1);
    w.byte(0x11);
    w.byte(c === 0 ? 0 : 1);
  }
  // DHT
  w.word(0xffc4);
  w.word(grey ? 2 + 17 + 12 + 17 + 162 : 0x01a2);
  writeHuffman(w, 0x00, STD_DC_LUMINANCE_NRCODES, STD_DC_LUMINANCE_VALUES);
  writeHuffman(w, 0x10, STD_AC_LUMINANCE_NRCODES, STD_AC_LUMINANCE_VALUES);
  if (!grey) {
    writeHuffman(w, 0x01, STD_DC_CHROMINANCE_NRCODES, STD_DC_CHROMINANCE_VALUES);
    writeHuffman(w, 0x11, STD_AC_CHROMINANCE_NRCODES, STD_AC_CHROMINANCE_VALUES);
  }
  // SOS
  w.word(0xffda);
  w.word(6 + 2 * comps);
  w.byte(comps);
  for (let c = 0; c < comps; c++) {
    w.byte(c + 1);
    w.byte(c === 0 ? 0 : 0x11);
  }
  w.byte(0);
  w.byte(0x3f);
  w.byte(0);

  const ydu = new Float64Array(64);
  const udu = new Float64Array(64);
  const vdu = new Float64Array(64);
  const du = new Int32Array(64);
  let dcy = 0;
  let dcu = 0;
  let dcv = 0;
  const stride = width * 4;
  for (let y = 0; y < height; y += 8) {
    for (let x = 0; x < width; x += 8) {
      for (let pos = 0; pos < 64; pos++) {
        // Past the right or bottom edge the last column or row is repeated.
        const row = Math.min(y + (pos >> 3), height - 1);
        const col = Math.min(x + (pos & 7), width - 1);
        const p = row * stride + col * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        ydu[pos] = ((RGB_YUV[r] + RGB_YUV[g + 256] + RGB_YUV[b + 512]) >> 16) - 128;
        if (!grey) {
          udu[pos] = ((RGB_YUV[r + 768] + RGB_YUV[g + 1024] + RGB_YUV[b + 1280]) >> 16) - 128;
          vdu[pos] = ((RGB_YUV[r + 1280] + RGB_YUV[g + 1536] + RGB_YUV[b + 1792]) >> 16) - 128;
        }
      }
      dcy = encodeBlock(w, ydu, t.fy, dcy, YDC, YAC, du);
      if (!grey) {
        dcu = encodeBlock(w, udu, t.fuv, dcu, UVDC, UVAC, du);
        dcv = encodeBlock(w, vdu, t.fuv, dcv, UVDC, UVAC, du);
      }
    }
  }
  w.flush();
  w.word(0xffd9); // EOI
  return w.buf.slice(0, w.length);
}
