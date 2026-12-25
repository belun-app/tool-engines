/**
 * Baseline JPEG encoder (ITU-T T.81), fed row by row.
 *
 * Canvas `toBlob` needs the whole picture on one canvas, and browsers cap the canvas area,
 * so a large photo could have to be shrunk. This encoder takes RGBA rows in strips of
 * any height and never holds more than 16 rows, so the output keeps the full resolution. It writes 4:2:0 YCbCr with the Annex K
 * quantisation tables scaled the IJG way (quality 1–100, the scale canvas encoders use),
 * the Annex K Huffman tables, a JFIF header and, optionally, an ICC profile.
 */

const ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
  13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52,
  45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);

// Annex K.1, natural (row-major) order.
const BASE_LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
  92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const BASE_CHROMA = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];

// Annex K.3: code lengths (count per length 1…16) and values.
const DC_LUMA_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_CHROMA_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_LUMA_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_LUMA_VALUES = [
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
const AC_CHROMA_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const AC_CHROMA_VALUES = [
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

/** Exposed for tests: the tables must each list every symbol exactly once. */
export const JPEG_HUFFMAN_TABLES = {
  dcLuma: { bits: DC_LUMA_BITS, values: DC_VALUES },
  dcChroma: { bits: DC_CHROMA_BITS, values: DC_VALUES },
  acLuma: { bits: AC_LUMA_BITS, values: AC_LUMA_VALUES },
  acChroma: { bits: AC_CHROMA_BITS, values: AC_CHROMA_VALUES },
};

interface HuffTable {
  code: Uint16Array;
  size: Uint8Array;
}

/** Canonical code assignment, T.81 Annex C. */
function buildHuffman(bits: number[], values: number[]): HuffTable {
  const code = new Uint16Array(256);
  const size = new Uint8Array(256);
  let k = 0;
  let c = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < bits[len - 1]; i++) {
      code[values[k]] = c;
      size[values[k]] = len;
      k++;
      c++;
    }
    c <<= 1;
  }
  return { code, size };
}

/** IJG quality scaling: 50 keeps Annex K, 100 gives all ones. */
export function jpegQuantTable(base: number[], quality: number): Uint8Array {
  const q = Math.min(100, Math.max(1, Math.round(quality)));
  const scale = q < 50 ? Math.floor(5000 / q) : 200 - q * 2;
  const out = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    out[i] = Math.min(255, Math.max(1, Math.floor((base[i] * scale + 50) / 100)));
  }
  return out;
}

const AAN_SCALE = [
  1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379,
];

function divisors(table: Uint8Array): Float32Array {
  const out = new Float32Array(64);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      out[r * 8 + c] = 1 / (table[r * 8 + c] * AAN_SCALE[r] * AAN_SCALE[c] * 8);
    }
  }
  return out;
}

/** In-place float forward DCT (Arai–Agui–Nakajima, as in libjpeg's jfdctflt). */
function fdct(d: Float32Array): void {
  for (let pass = 0; pass < 2; pass++) {
    const step = pass === 0 ? 1 : 8;
    const lineStep = pass === 0 ? 8 : 1;
    for (let line = 0; line < 8; line++) {
      const o = line * lineStep;
      const d0 = d[o];
      const d1 = d[o + step];
      const d2 = d[o + 2 * step];
      const d3 = d[o + 3 * step];
      const d4 = d[o + 4 * step];
      const d5 = d[o + 5 * step];
      const d6 = d[o + 6 * step];
      const d7 = d[o + 7 * step];
      const t0 = d0 + d7;
      const t7 = d0 - d7;
      const t1 = d1 + d6;
      const t6 = d1 - d6;
      const t2 = d2 + d5;
      const t5 = d2 - d5;
      const t3 = d3 + d4;
      const t4 = d3 - d4;
      let t10 = t0 + t3;
      const t13 = t0 - t3;
      let t11 = t1 + t2;
      let t12 = t1 - t2;
      d[o] = t10 + t11;
      d[o + 4 * step] = t10 - t11;
      const z1 = (t12 + t13) * Math.SQRT1_2;
      d[o + 2 * step] = t13 + z1;
      d[o + 6 * step] = t13 - z1;
      t10 = t4 + t5;
      t11 = t5 + t6;
      t12 = t6 + t7;
      const z5 = (t10 - t12) * 0.382683433;
      const z2 = 0.5411961 * t10 + z5;
      const z4 = 1.306562965 * t12 + z5;
      const z3 = t11 * Math.SQRT1_2;
      const z11 = t7 + z3;
      const z13 = t7 - z3;
      d[o + 5 * step] = z13 + z2;
      d[o + 3 * step] = z13 - z2;
      d[o + step] = z11 + z4;
      d[o + 7 * step] = z11 - z4;
    }
  }
}

class ByteSink {
  chunks: Uint8Array[] = [];
  buf = new Uint8Array(1 << 16);
  pos = 0;

  byte(b: number): void {
    if (this.pos === this.buf.length) this.flush();
    this.buf[this.pos++] = b;
  }

  bytes(data: ArrayLike<number>): void {
    for (let i = 0; i < data.length; i++) this.byte(data[i]);
  }

  u16(v: number): void {
    this.byte((v >> 8) & 0xff);
    this.byte(v & 0xff);
  }

  flush(): void {
    if (this.pos) this.chunks.push(this.buf.slice(0, this.pos));
    this.pos = 0;
  }
}

export interface JpegEncoderOptions {
  /** 1–100, the same scale as canvas `toBlob`'s quality × 100. */
  quality: number;
  /** ICC profile to embed (APP2), so wide-gamut pixels keep their colours. */
  icc?: Uint8Array | null;
  /** APP1 payload ("Exif\0\0" + TIFF, at most 65533 bytes) to write after APP0. */
  exif?: Uint8Array | null;
}

export class JpegEncoder {
  readonly width: number;
  readonly height: number;
  private readonly out = new ByteSink();
  private readonly qY: Float32Array;
  private readonly qC: Float32Array;
  private readonly dcY = buildHuffman(DC_LUMA_BITS, DC_VALUES);
  private readonly dcC = buildHuffman(DC_CHROMA_BITS, DC_VALUES);
  private readonly acY = buildHuffman(AC_LUMA_BITS, AC_LUMA_VALUES);
  private readonly acC = buildHuffman(AC_CHROMA_BITS, AC_CHROMA_VALUES);
  /** 16 rows of Y, Cb, Cr at full resolution, padded to a multiple of 16 columns. */
  private readonly paddedW: number;
  private readonly rowsY: Float32Array;
  private readonly rowsCb: Float32Array;
  private readonly rowsCr: Float32Array;
  private buffered = 0;
  private rowsDone = 0;
  private bitBuf = 0;
  private bitCount = 0;
  private prevY = 0;
  private prevCb = 0;
  private prevCr = 0;
  private readonly block = new Float32Array(64);
  private readonly zz = new Int32Array(64);

  constructor(width: number, height: number, options: JpegEncoderOptions) {
    if (width < 1 || height < 1 || width > 65535 || height > 65535) {
      throw new RangeError("JPEG sides must be between 1 and 65535 pixels");
    }
    this.width = width;
    this.height = height;
    this.paddedW = Math.ceil(width / 16) * 16;
    this.rowsY = new Float32Array(this.paddedW * 16);
    this.rowsCb = new Float32Array(this.paddedW * 16);
    this.rowsCr = new Float32Array(this.paddedW * 16);
    const tY = jpegQuantTable(BASE_LUMA, options.quality);
    const tC = jpegQuantTable(BASE_CHROMA, options.quality);
    this.qY = divisors(tY);
    this.qC = divisors(tC);
    this.writeHeaders(tY, tC, options.icc ?? null, options.exif ?? null);
  }

  private writeHeaders(
    tY: Uint8Array,
    tC: Uint8Array,
    icc: Uint8Array | null,
    exif: Uint8Array | null,
  ): void {
    const o = this.out;
    o.u16(0xffd8);
    // APP0 JFIF 1.01, aspect ratio 1:1, no thumbnail.
    o.u16(0xffe0);
    o.u16(16);
    o.bytes([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
    if (exif?.length && exif.length <= 65533) {
      o.u16(0xffe1);
      o.u16(2 + exif.length);
      o.bytes(exif);
    }
    if (icc?.length) {
      const max = 65519;
      const count = Math.ceil(icc.length / max);
      if (count <= 255) {
        for (let i = 0; i < count; i++) {
          const part = icc.subarray(i * max, Math.min(icc.length, (i + 1) * max));
          o.u16(0xffe2);
          o.u16(2 + 12 + 2 + part.length);
          o.bytes([0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0]); // ICC_PROFILE\0
          o.byte(i + 1);
          o.byte(count);
          o.bytes(part);
        }
      }
    }
    o.u16(0xffdb);
    o.u16(2 + 2 * 65);
    o.byte(0);
    for (let i = 0; i < 64; i++) o.byte(tY[ZIGZAG[i]]);
    o.byte(1);
    for (let i = 0; i < 64; i++) o.byte(tC[ZIGZAG[i]]);
    // SOF0: 8-bit, three components, luma sampled 2×2.
    o.u16(0xffc0);
    o.u16(17);
    o.byte(8);
    o.u16(this.height);
    o.u16(this.width);
    o.byte(3);
    o.bytes([1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
    const tables: [number, number[], number[]][] = [
      [0x00, DC_LUMA_BITS, DC_VALUES],
      [0x10, AC_LUMA_BITS, AC_LUMA_VALUES],
      [0x01, DC_CHROMA_BITS, DC_VALUES],
      [0x11, AC_CHROMA_BITS, AC_CHROMA_VALUES],
    ];
    o.u16(0xffc4);
    o.u16(2 + tables.reduce((n, [, , v]) => n + 17 + v.length, 0));
    for (const [id, bits, values] of tables) {
      o.byte(id);
      o.bytes(bits);
      o.bytes(values);
    }
    o.u16(0xffda);
    o.u16(12);
    o.byte(3);
    o.bytes([1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]);
  }

  /**
   * Adds `rows` rows of RGBA pixels (4 bytes each, `width` per row). Alpha is ignored:
   * callers flatten transparency onto a background first.
   */
  writeRows(rgba: ArrayLike<number>, rows: number): void {
    const w = this.width;
    for (let r = 0; r < rows; r++) {
      if (this.rowsDone + this.buffered >= this.height) return;
      const base = this.buffered * this.paddedW;
      let p = r * w * 4;
      for (let x = 0; x < w; x++, p += 4) {
        const R = rgba[p];
        const G = rgba[p + 1];
        const B = rgba[p + 2];
        this.rowsY[base + x] = 0.299 * R + 0.587 * G + 0.114 * B - 128;
        this.rowsCb[base + x] = -0.168735892 * R - 0.331264108 * G + 0.5 * B;
        this.rowsCr[base + x] = 0.5 * R - 0.418687589 * G - 0.081312411 * B;
      }
      // Replicate the last column into the padding.
      for (let x = w; x < this.paddedW; x++) {
        this.rowsY[base + x] = this.rowsY[base + w - 1];
        this.rowsCb[base + x] = this.rowsCb[base + w - 1];
        this.rowsCr[base + x] = this.rowsCr[base + w - 1];
      }
      this.buffered++;
      if (this.buffered === 16) this.encodeStripe();
    }
  }

  /** Writes the remaining rows and the end marker; returns the file as chunks. */
  finish(): Uint8Array[] {
    if (this.rowsDone + this.buffered < this.height) {
      throw new Error(`JPEG encoder got ${this.rowsDone + this.buffered} of ${this.height} rows`);
    }
    if (this.buffered > 0) this.encodeStripe();
    // Pad the last byte with ones (T.81 F.1.2.3).
    if (this.bitCount > 0) this.putBits(0x7f, 7);
    this.out.u16(0xffd9);
    this.out.flush();
    return this.out.chunks;
  }

  private encodeStripe(): void {
    const pw = this.paddedW;
    // Replicate the last row into the padding at the bottom of the picture.
    for (let r = this.buffered; r < 16; r++) {
      this.rowsY.copyWithin(r * pw, (this.buffered - 1) * pw, this.buffered * pw);
      this.rowsCb.copyWithin(r * pw, (this.buffered - 1) * pw, this.buffered * pw);
      this.rowsCr.copyWithin(r * pw, (this.buffered - 1) * pw, this.buffered * pw);
    }
    const block = this.block;
    for (let mx = 0; mx < pw; mx += 16) {
      for (let by = 0; by < 16; by += 8) {
        for (let bx = 0; bx < 16; bx += 8) {
          for (let y = 0; y < 8; y++) {
            const row = (by + y) * pw + mx + bx;
            for (let x = 0; x < 8; x++) block[y * 8 + x] = this.rowsY[row + x];
          }
          this.prevY = this.encodeBlock(this.prevY, this.qY, this.dcY, this.acY);
        }
      }
      for (const plane of [this.rowsCb, this.rowsCr]) {
        for (let y = 0; y < 8; y++) {
          const r0 = 2 * y * pw + mx;
          const r1 = r0 + pw;
          for (let x = 0; x < 8; x++) {
            const c = r0 + 2 * x;
            const d = r1 + 2 * x;
            block[y * 8 + x] = (plane[c] + plane[c + 1] + plane[d] + plane[d + 1]) / 4;
          }
        }
        if (plane === this.rowsCb)
          this.prevCb = this.encodeBlock(this.prevCb, this.qC, this.dcC, this.acC);
        else this.prevCr = this.encodeBlock(this.prevCr, this.qC, this.dcC, this.acC);
      }
    }
    this.rowsDone += this.buffered;
    this.buffered = 0;
  }

  private encodeBlock(prevDc: number, q: Float32Array, dc: HuffTable, ac: HuffTable): number {
    const block = this.block;
    fdct(block);
    const zz = this.zz;
    for (let i = 0; i < 64; i++) {
      const pos = ZIGZAG[i];
      zz[i] = Math.round(block[pos] * q[pos]);
    }
    const diff = zz[0] - prevDc;
    this.putCoded(dc, diff, 0);
    let run = 0;
    for (let i = 1; i < 64; i++) {
      const v = zz[i];
      if (v === 0) {
        run++;
        continue;
      }
      while (run > 15) {
        this.putBits(ac.code[0xf0], ac.size[0xf0]);
        run -= 16;
      }
      this.putCoded(ac, v, run);
      run = 0;
    }
    if (run > 0) this.putBits(ac.code[0], ac.size[0]);
    return zz[0];
  }

  /** Huffman symbol (run << 4 | size) followed by the value's size bits (F.1.2.1). */
  private putCoded(table: HuffTable, value: number, run: number): void {
    const abs = value < 0 ? -value : value;
    let size = 0;
    while (abs >> size) size++;
    const symbol = (run << 4) | size;
    this.putBits(table.code[symbol], table.size[symbol]);
    if (size) this.putBits(value < 0 ? value + (1 << size) - 1 : value, size);
  }

  private putBits(value: number, count: number): void {
    this.bitBuf = (this.bitBuf << count) | (value & ((1 << count) - 1));
    this.bitCount += count;
    while (this.bitCount >= 8) {
      const b = (this.bitBuf >> (this.bitCount - 8)) & 0xff;
      this.out.byte(b);
      if (b === 0xff) this.out.byte(0);
      this.bitCount -= 8;
    }
    this.bitBuf &= (1 << this.bitCount) - 1;
  }
}
