/**
 * HEVC (H.265) still-picture decoder.
 *
 * Decodes one intra-coded picture — what a HEIC image item holds — into Y, Cb and Cr
 * planes, in plain TypeScript, so a browser with no system HEVC decoder (Chrome, Edge
 * and Firefox on Windows and Linux) can still open an iPhone photo without uploading it.
 *
 * Scope: the Main, Main 10 and Main Still Picture profiles — 4:2:0 or 4:0:0 chroma,
 * 8 to 12 bits, I slices, with tiles, wavefront parallel processing, multiple and
 * dependent slice segments, scaling lists, transform skip, PCM, lossless coding,
 * the deblocking filter and sample adaptive offset. Inter prediction is not here:
 * a HEIF image item never needs it. Everything follows ITU-T H.265 (v4, 12/2016);
 * clause numbers in comments refer to it.
 */

/** "unsupported": a valid file that uses something outside this decoder; "damaged": broken data. */
export type HevcErrorKind = "damaged" | "unsupported";

export class HevcError extends Error {
  readonly kind: HevcErrorKind;
  constructor(message: string, kind: HevcErrorKind = "damaged") {
    super(message);
    this.name = "HevcError";
    this.kind = kind;
  }
}

export interface HevcColour {
  /** ISO/IEC 23091-2 code points, as in the VUI or a HEIF `nclx` colour box. */
  primaries: number;
  transfer: number;
  matrix: number;
  fullRange: boolean;
}

export interface HevcPicture {
  /** Size after the conformance window crop. */
  width: number;
  height: number;
  /** 0 = monochrome, 1 = 4:2:0. */
  chromaFormat: number;
  bitDepthY: number;
  bitDepthC: number;
  /** Planes with stride = width (luma) and = ceil(width / 2) (chroma). */
  y: Uint16Array;
  cb: Uint16Array | null;
  cr: Uint16Array | null;
  /** Colour description from the SPS VUI, when the stream carries one. */
  colour: HevcColour | null;
}

// ------------------------------------------------------------------ bit reading

/** Strips emulation-prevention bytes (00 00 03 → 00 00), clause 7.4.2. */
export function nalToRbsp(nal: Uint8Array): Uint8Array {
  let zeros = 0;
  let found = false;
  for (let i = 0; i < nal.length; i++) {
    if (zeros >= 2 && nal[i] === 3) {
      found = true;
      break;
    }
    zeros = nal[i] === 0 ? zeros + 1 : 0;
  }
  if (!found) return nal;
  const out = new Uint8Array(nal.length);
  let n = 0;
  zeros = 0;
  for (let i = 0; i < nal.length; i++) {
    const b = nal[i];
    if (zeros >= 2 && b === 3) {
      zeros = 0;
      continue;
    }
    out[n++] = b;
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return out.subarray(0, n);
}

class BitReader {
  readonly buf: Uint8Array;
  pos: number;
  constructor(buf: Uint8Array, bytePos = 0) {
    this.buf = buf;
    this.pos = bytePos * 8;
  }

  bit(): number {
    const p = this.pos++;
    const byte = p >> 3;
    if (byte >= this.buf.length) throw new HevcError("Parameter set or slice header is truncated");
    return (this.buf[byte] >> (7 - (p & 7))) & 1;
  }

  u(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 2 + this.bit();
    return v;
  }

  ue(): number {
    let zeros = 0;
    while (this.bit() === 0) {
      zeros++;
      if (zeros > 31) throw new HevcError("Invalid Exp-Golomb code");
    }
    return 2 ** zeros - 1 + this.u(zeros);
  }

  se(): number {
    const k = this.ue();
    return k & 1 ? (k + 1) / 2 : -(k / 2);
  }

  skip(n: number): void {
    this.pos += n;
  }

  byteAlign(): void {
    this.pos = (this.pos + 7) & ~7;
  }
}

// ------------------------------------------------------------------ CABAC (9.3)

const RANGE_TAB_LPS = new Uint8Array([
  128, 176, 208, 240, 128, 167, 197, 227, 128, 158, 187, 216, 123, 150, 178, 205, 116, 142, 169,
  195, 111, 135, 160, 185, 105, 128, 152, 175, 100, 122, 144, 166, 95, 116, 137, 158, 90, 110, 130,
  150, 85, 104, 123, 142, 81, 99, 117, 135, 77, 94, 111, 128, 73, 89, 105, 122, 69, 85, 100, 116,
  66, 80, 95, 110, 62, 76, 90, 104, 59, 72, 86, 99, 56, 69, 81, 94, 53, 65, 77, 89, 51, 62, 73, 85,
  48, 59, 69, 80, 46, 56, 66, 76, 43, 53, 63, 72, 41, 50, 59, 69, 39, 48, 56, 65, 37, 45, 54, 62,
  35, 43, 51, 59, 33, 41, 48, 56, 32, 39, 46, 53, 30, 37, 43, 50, 29, 35, 41, 48, 27, 33, 39, 45,
  26, 31, 37, 43, 24, 30, 35, 41, 23, 28, 33, 39, 22, 27, 32, 37, 21, 26, 30, 35, 20, 24, 29, 33,
  19, 23, 27, 31, 18, 22, 26, 30, 17, 21, 25, 28, 16, 20, 23, 27, 15, 19, 22, 25, 14, 18, 21, 24,
  14, 17, 20, 23, 13, 16, 19, 22, 12, 15, 18, 21, 12, 14, 17, 20, 11, 14, 16, 19, 11, 13, 15, 18,
  10, 12, 15, 17, 10, 12, 14, 16, 9, 11, 13, 15, 9, 11, 12, 14, 8, 10, 12, 14, 8, 9, 11, 13, 7, 9,
  11, 12, 7, 9, 10, 12, 7, 8, 10, 11, 6, 8, 9, 11, 6, 7, 9, 10, 6, 7, 8, 9, 2, 2, 2, 2,
]);

const TRANS_IDX_LPS = new Uint8Array([
  0, 0, 1, 2, 2, 4, 4, 5, 6, 7, 8, 9, 9, 11, 11, 12, 13, 13, 15, 15, 16, 16, 18, 18, 19, 19, 21, 21,
  22, 22, 23, 24, 24, 25, 26, 26, 27, 27, 28, 29, 29, 30, 30, 30, 31, 32, 32, 33, 33, 33, 34, 34,
  35, 35, 35, 36, 36, 36, 37, 37, 37, 38, 38, 63,
]);

const TRANS_IDX_MPS = new Uint8Array(64);
for (let i = 0; i < 64; i++) TRANS_IDX_MPS[i] = i < 62 ? i + 1 : i;

// Context index layout (initType 0 only: every slice here is an I slice).
const CTX_SAO_MERGE = 0;
const CTX_SAO_TYPE = 1;
const CTX_SPLIT_CU = 2;
const CTX_TQ_BYPASS = 5;
const CTX_PART_MODE = 6;
const CTX_PREV_INTRA = 7;
const CTX_CHROMA_MODE = 8;
const CTX_SPLIT_TF = 9;
const CTX_CBF_LUMA = 12;
const CTX_CBF_CHROMA = 14;
const CTX_QP_DELTA = 19;
const CTX_TSKIP = 21;
const CTX_LAST_X = 23;
const CTX_LAST_Y = 41;
const CTX_CSBF = 59;
const CTX_SIG = 63;
const CTX_GT1 = 107;
const CTX_GT2 = 131;
const CTX_COUNT = 137;

const LAST_PREFIX_INIT = [
  110, 110, 124, 125, 140, 153, 125, 127, 140, 109, 111, 143, 127, 111, 79, 108, 123, 63,
];

const INIT_VALUES = new Uint8Array([
  153, // sao_merge_left/up_flag
  200, // sao_type_idx
  139,
  141,
  157, // split_cu_flag
  154, // cu_transquant_bypass_flag
  184, // part_mode
  184, // prev_intra_luma_pred_flag
  63, // intra_chroma_pred_mode
  153,
  138,
  138, // split_transform_flag
  111,
  141, // cbf_luma
  94,
  138,
  182,
  154,
  154, // cbf_cb, cbf_cr
  154,
  154, // cu_qp_delta_abs
  139,
  139, // transform_skip_flag (luma, chroma)
  ...LAST_PREFIX_INIT, // last_sig_coeff_x_prefix
  ...LAST_PREFIX_INIT, // last_sig_coeff_y_prefix
  91,
  171,
  134,
  141, // coded_sub_block_flag
  // sig_coeff_flag
  111,
  111,
  125,
  110,
  110,
  94,
  124,
  108,
  124,
  107,
  125,
  141,
  179,
  153,
  125,
  107,
  125,
  141,
  179,
  153,
  125,
  107,
  125,
  141,
  179,
  153,
  125,
  140,
  139,
  182,
  182,
  152,
  136,
  152,
  136,
  153,
  136,
  139,
  111,
  136,
  139,
  111,
  141,
  111,
  // coeff_abs_level_greater1_flag
  140,
  92,
  137,
  138,
  140,
  152,
  138,
  139,
  153,
  74,
  149,
  92,
  139,
  107,
  122,
  152,
  140,
  179,
  166,
  182,
  140,
  227,
  122,
  197,
  // coeff_abs_level_greater2_flag
  138,
  153,
  136,
  167,
  152,
  152,
]);

if (INIT_VALUES.length !== CTX_COUNT) throw new Error("HEVC context table size mismatch");

/** Context states: (pStateIdx << 1) | valMps, initialised per clause 9.3.2.2. */
function initContexts(states: Uint8Array, sliceQp: number): void {
  const qp = Math.min(51, Math.max(0, sliceQp));
  for (let i = 0; i < CTX_COUNT; i++) {
    const v = INIT_VALUES[i];
    const m = (v >> 4) * 5 - 45;
    const n = ((v & 15) << 3) - 16;
    const pre = Math.min(126, Math.max(1, ((m * qp) >> 4) + n));
    states[i] = pre <= 63 ? (63 - pre) << 1 : ((pre - 64) << 1) | 1;
  }
}

class Cabac {
  buf: Uint8Array;
  pos = 0;
  range = 510;
  value = 0;
  readonly ctx = new Uint8Array(CTX_COUNT);

  constructor(buf: Uint8Array) {
    this.buf = buf;
  }

  /** 9.3.2.5 — starts the arithmetic decoder at a byte position. */
  start(bytePos: number): void {
    this.pos = bytePos * 8;
    this.range = 510;
    this.value = 0;
    for (let i = 0; i < 9; i++) this.value = (this.value << 1) | this.bit();
  }

  bit(): number {
    const p = this.pos++;
    const byte = p >> 3;
    // Reading past the end yields zeros; a damaged stream is caught by the CTU count.
    return byte < this.buf.length ? (this.buf[byte] >> (7 - (p & 7))) & 1 : 0;
  }

  decide(ctxIdx: number): number {
    const states = this.ctx;
    const s = states[ctxIdx];
    const p = s >> 1;
    let mps = s & 1;
    const lps = RANGE_TAB_LPS[(p << 2) + ((this.range >> 6) & 3)];
    this.range -= lps;
    let bin: number;
    if (this.value < this.range) {
      bin = mps;
      states[ctxIdx] = (TRANS_IDX_MPS[p] << 1) | mps;
    } else {
      this.value -= this.range;
      this.range = lps;
      bin = 1 - mps;
      if (p === 0) mps = 1 - mps;
      states[ctxIdx] = (TRANS_IDX_LPS[p] << 1) | mps;
    }
    while (this.range < 256) {
      this.range <<= 1;
      this.value = (this.value << 1) | this.bit();
    }
    return bin;
  }

  bypass(): number {
    this.value = (this.value << 1) | this.bit();
    if (this.value >= this.range) {
      this.value -= this.range;
      return 1;
    }
    return 0;
  }

  bypassBits(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 2 + this.bypass();
    return v;
  }

  terminate(): number {
    this.range -= 2;
    if (this.value >= this.range) return 1;
    while (this.range < 256) {
      this.range <<= 1;
      this.value = (this.value << 1) | this.bit();
    }
    return 0;
  }

  /**
   * After a terminating bin equal to 1 the decoder has consumed exactly up to the
   * final 1 bit the encoder's flush wrote (9.3.4.3.5); the rest of the byte is zeros.
   */
  alignedBytePos(): number {
    return (this.pos + 7) >> 3;
  }
}

// ------------------------------------------------------------------ tables

/** Scan orders (6.5.3–6.5.5): SCAN[log2BlkSize][scanIdx] = interleaved x, y pairs. */
const SCAN: Uint8Array[][] = [];
for (let log2 = 0; log2 <= 3; log2++) {
  const size = 1 << log2;
  const diag: number[] = [];
  let x = 0;
  let y = 0;
  while (diag.length < size * size * 2) {
    while (y >= 0) {
      if (x < size && y < size) diag.push(x, y);
      y--;
      x++;
    }
    y = x;
    x = 0;
  }
  const hor: number[] = [];
  const ver: number[] = [];
  for (let a = 0; a < size; a++) {
    for (let b = 0; b < size; b++) {
      hor.push(b, a);
      ver.push(a, b);
    }
  }
  SCAN.push([new Uint8Array(diag), new Uint8Array(hor), new Uint8Array(ver)]);
}

/** Inverse of SCAN[2]: position within a 4×4 sub-block → scan index. */
const SCAN4_POS = [0, 1, 2].map((s) => {
  const inv = new Uint8Array(16);
  const scan = SCAN[2][s];
  for (let i = 0; i < 16; i++) inv[(scan[i * 2 + 1] << 2) | scan[i * 2]] = i;
  return inv;
});

const CTX_IDX_MAP_4X4 = new Uint8Array([0, 1, 4, 5, 2, 3, 4, 5, 6, 6, 8, 8, 7, 7, 8, 8]);

const INTRA_PRED_ANGLE = new Int8Array([
  0, 0, 32, 26, 21, 17, 13, 9, 5, 2, 0, -2, -5, -9, -13, -17, -21, -26, -32, -26, -21, -17, -13, -9,
  -5, -2, 0, 2, 5, 9, 13, 17, 21, 26, 32,
]);

const INV_ANGLE: Record<number, number> = {
  11: -4096,
  12: -1638,
  13: -910,
  14: -630,
  15: -482,
  16: -390,
  17: -315,
  18: -256,
  19: -315,
  20: -390,
  21: -482,
  22: -630,
  23: -910,
  24: -1638,
  25: -4096,
};

const LEVEL_SCALE = [40, 45, 51, 57, 64, 72];

/** Table 8-10: QpC as a function of qPi for 4:2:0. */
function chromaQpMapping(qPi: number): number {
  if (qPi < 30) return qPi;
  if (qPi > 43) return qPi - 6;
  return [29, 30, 31, 32, 33, 33, 34, 34, 35, 35, 36, 36, 37, 37][qPi - 30];
}

const BETA_TABLE = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18,
  20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 44, 46, 48, 50, 52, 54, 56, 58, 60, 62, 64,
]);

const TC_TABLE = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3,
  3, 3, 4, 4, 4, 5, 5, 6, 6, 7, 8, 9, 10, 11, 13, 14, 16, 18, 20, 22, 24,
]);

/** Magnitudes of cos(πm/64)·64·√2 as rounded by the standard, m = 0…32 (8.6.4.2). */
const DCT_COEF = [
  64, 90, 90, 90, 89, 88, 87, 85, 83, 82, 80, 78, 75, 73, 70, 67, 64, 61, 57, 54, 50, 46, 43, 38,
  36, 31, 25, 22, 18, 13, 9, 4, 0,
];

/** Inverse-transform matrices, MAT[log2][k * N + n] = coefficient of frequency k at sample n. */
const DCT_MAT: Int32Array[] = [];
for (let log2 = 2; log2 <= 5; log2++) {
  const n = 1 << log2;
  const mat = new Int32Array(n * n);
  for (let k = 0; k < n; k++) {
    for (let s = 0; s < n; s++) {
      if (k === 0) {
        mat[s] = 64;
        continue;
      }
      let m = (k * (32 / n) * (2 * s + 1)) % 128;
      if (m > 64) m = 128 - m;
      mat[k * n + s] = m > 32 ? -DCT_COEF[64 - m] : DCT_COEF[m];
    }
  }
  DCT_MAT[log2] = mat;
}

const DST_MAT = new Int32Array([
  29, 55, 74, 84, 74, 74, 0, -74, 84, -29, -74, 55, 55, -84, 74, -29,
]);

/** ODD[log2][j * N/2 + n] = DCT_MAT[log2][(2j + 1) * N + n]: the odd rows, first half. */
const ODD: Int32Array[] = [];
for (let log2 = 3; log2 <= 5; log2++) {
  const n = 1 << log2;
  const half = n >> 1;
  const odd = new Int32Array(half * half);
  for (let j = 0; j < half; j++) {
    for (let k = 0; k < half; k++) odd[j * half + k] = DCT_MAT[log2][(2 * j + 1) * n + k];
  }
  ODD[log2] = odd;
}
const EVEN_OUT = [0, 1, 2, 3, 4].map((l) => new Int32Array(1 << l));
const ODD_OUT = [0, 1, 2, 3, 4, 5].map((l) => new Int32Array(1 << l));
const TX_LINE = new Int32Array(32);

/**
 * One-dimensional inverse DCT by even/odd decomposition (the matrices are symmetric, so
 * out[n] = E[n] + O[n] and out[N−1−n] = E[n] − O[n]). Reads `limit` coefficients at
 * src[off + i * stride]; the rest are zero.
 */
function inverseDct(
  log2: number,
  src: Int32Array,
  off: number,
  stride: number,
  limit: number,
  out: Int32Array,
): void {
  if (log2 === 2) {
    const x0 = src[off];
    const x1 = limit > 1 ? src[off + stride] : 0;
    const x2 = limit > 2 ? src[off + 2 * stride] : 0;
    const x3 = limit > 3 ? src[off + 3 * stride] : 0;
    const e0 = 64 * (x0 + x2);
    const e1 = 64 * (x0 - x2);
    const o0 = 83 * x1 + 36 * x3;
    const o1 = 36 * x1 - 83 * x3;
    out[0] = e0 + o0;
    out[1] = e1 + o1;
    out[2] = e1 - o1;
    out[3] = e0 - o0;
    return;
  }
  const n = 1 << log2;
  const half = n >> 1;
  const even = EVEN_OUT[log2 - 1];
  inverseDct(log2 - 1, src, off, stride * 2, (limit + 1) >> 1, even);
  const odd = ODD[log2];
  const o = ODD_OUT[log2 - 1];
  o.fill(0, 0, half);
  for (let j = 0; 2 * j + 1 < limit; j++) {
    const v = src[off + (2 * j + 1) * stride];
    if (v === 0) continue;
    const row = j * half;
    for (let k = 0; k < half; k++) o[k] += odd[row + k] * v;
  }
  for (let k = 0; k < half; k++) {
    out[k] = even[k] + o[k];
    out[n - 1 - k] = even[k] - o[k];
  }
}

function inverseDst(src: Int32Array, off: number, stride: number, out: Int32Array): void {
  const x0 = src[off];
  const x1 = src[off + stride];
  const x2 = src[off + 2 * stride];
  const x3 = src[off + 3 * stride];
  for (let k = 0; k < 4; k++) {
    out[k] = DST_MAT[k] * x0 + DST_MAT[4 + k] * x1 + DST_MAT[8 + k] * x2 + DST_MAT[12 + k] * x3;
  }
}

// Default scaling lists (Table 7-6), in up-right diagonal order of an 8×8 block.
const DEFAULT_INTRA_8X8 = [
  16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 17, 16, 17, 16, 17, 18, 17, 18, 18, 17, 18, 21, 19, 20,
  21, 20, 19, 21, 24, 22, 22, 24, 24, 22, 22, 24, 25, 25, 27, 30, 27, 25, 25, 29, 31, 35, 35, 31,
  29, 36, 41, 44, 41, 36, 47, 54, 54, 47, 65, 70, 65, 88, 88, 115,
];
const DEFAULT_INTER_8X8 = [
  16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 17, 17, 17, 17, 17, 18, 18, 18, 18, 18, 18, 20, 20, 20,
  20, 20, 20, 20, 24, 24, 24, 24, 24, 24, 24, 24, 25, 25, 25, 25, 25, 25, 25, 28, 28, 28, 28, 28,
  28, 33, 33, 33, 33, 33, 41, 41, 41, 41, 54, 54, 54, 71, 71, 91,
];

/** factors[sizeId][matrixId] = N×N row-major scaling factors (sizeId 0…3 = 4…32). */
type ScalingFactors = Uint8Array[][];

function defaultList(sizeId: number, matrixId: number): number[] {
  if (sizeId === 0) return new Array(16).fill(16);
  return matrixId < 3 ? DEFAULT_INTRA_8X8 : DEFAULT_INTER_8X8;
}

function parseScalingListData(r: BitReader | null): ScalingFactors {
  // lists[sizeId][matrixId] = coefficients in diagonal order; dc[sizeId][matrixId]
  const lists: number[][][] = [[], [], [], []];
  const dc: number[][] = [[], [], [], []];
  for (let sizeId = 0; sizeId < 4; sizeId++) {
    const step = sizeId === 3 ? 3 : 1;
    for (let matrixId = 0; matrixId < 6; matrixId += step) {
      const coefNum = Math.min(64, 1 << (4 + (sizeId << 1)));
      if (!r) {
        lists[sizeId][matrixId] = defaultList(sizeId, matrixId);
        dc[sizeId][matrixId] = 16;
        continue;
      }
      const predModeFlag = r.bit();
      if (!predModeFlag) {
        const delta = r.ue() * step;
        if (delta === 0) {
          lists[sizeId][matrixId] = defaultList(sizeId, matrixId);
          dc[sizeId][matrixId] = 16;
        } else {
          const ref = matrixId - delta;
          if (ref < 0 || !lists[sizeId][ref]) throw new HevcError("Invalid scaling list reference");
          lists[sizeId][matrixId] = lists[sizeId][ref].slice();
          dc[sizeId][matrixId] = dc[sizeId][ref];
        }
      } else {
        let next = 8;
        if (sizeId > 1) {
          next = r.se() + 8;
          dc[sizeId][matrixId] = next;
        }
        const list: number[] = [];
        for (let i = 0; i < coefNum; i++) {
          next = (next + r.se() + 256) % 256;
          list.push(next);
        }
        lists[sizeId][matrixId] = list;
        if (sizeId <= 1) dc[sizeId][matrixId] = list[0];
      }
    }
  }
  // 32×32 chroma matrices are not used with 4:2:0; reuse the 16×16 ones for safety.
  for (const m of [1, 2, 4, 5]) {
    lists[3][m] = lists[2][m];
    dc[3][m] = dc[2][m];
  }
  const factors: ScalingFactors = [];
  for (let sizeId = 0; sizeId < 4; sizeId++) {
    factors[sizeId] = [];
    const n = 4 << sizeId;
    for (let matrixId = 0; matrixId < 6; matrixId++) {
      const list = lists[sizeId][matrixId];
      const f = new Uint8Array(n * n);
      if (sizeId === 0) {
        const scan = SCAN[2][0];
        for (let i = 0; i < 16; i++) f[scan[i * 2 + 1] * 4 + scan[i * 2]] = list[i];
      } else {
        const scan = SCAN[3][0];
        const rep = n / 8;
        for (let i = 0; i < 64; i++) {
          const x = scan[i * 2];
          const y = scan[i * 2 + 1];
          for (let dy = 0; dy < rep; dy++) {
            for (let dx = 0; dx < rep; dx++) f[(y * rep + dy) * n + x * rep + dx] = list[i];
          }
        }
        if (sizeId > 1) f[0] = dc[sizeId][matrixId];
      }
      factors[sizeId][matrixId] = f;
    }
  }
  return factors;
}

// ------------------------------------------------------------------ parameter sets

interface Sps {
  id: number;
  chromaFormat: number;
  width: number;
  height: number;
  confLeft: number;
  confRight: number;
  confTop: number;
  confBottom: number;
  bitDepthY: number;
  bitDepthC: number;
  log2MaxPocLsb: number;
  minCbLog2: number;
  ctbLog2: number;
  minTbLog2: number;
  maxTbLog2: number;
  maxTrafoDepthIntra: number;
  scalingListEnabled: boolean;
  scaling: ScalingFactors | null;
  saoEnabled: boolean;
  pcmEnabled: boolean;
  pcmBitDepthY: number;
  pcmBitDepthC: number;
  pcmMinLog2: number;
  pcmMaxLog2: number;
  pcmLoopFilterDisabled: boolean;
  numShortTermRps: number;
  numDeltaPocs: number[];
  longTermRefsPresent: boolean;
  numLongTermRefsSps: number;
  temporalMvpEnabled: boolean;
  strongIntraSmoothing: boolean;
  colour: HevcColour | null;
}

interface Pps {
  id: number;
  spsId: number;
  dependentSlicesEnabled: boolean;
  outputFlagPresent: boolean;
  numExtraSliceHeaderBits: number;
  signDataHiding: boolean;
  initQp: number;
  transformSkipEnabled: boolean;
  cuQpDeltaEnabled: boolean;
  diffCuQpDeltaDepth: number;
  cbQpOffset: number;
  crQpOffset: number;
  sliceChromaQpOffsetsPresent: boolean;
  transquantBypassEnabled: boolean;
  tilesEnabled: boolean;
  entropySync: boolean;
  tileColumns: number[] | null;
  tileRows: number[] | null;
  uniformSpacing: boolean;
  loopFilterAcrossTiles: boolean;
  loopFilterAcrossSlices: boolean;
  deblockingOverrideEnabled: boolean;
  deblockingDisabled: boolean;
  betaOffsetDiv2: number;
  tcOffsetDiv2: number;
  scaling: ScalingFactors | null;
  sliceHeaderExtension: boolean;
}

function skipProfileTierLevel(r: BitReader, maxSubLayersMinus1: number): void {
  r.skip(96); // general profile (88 bits) + general_level_idc
  const profilePresent: number[] = [];
  const levelPresent: number[] = [];
  for (let i = 0; i < maxSubLayersMinus1; i++) {
    profilePresent.push(r.bit());
    levelPresent.push(r.bit());
  }
  if (maxSubLayersMinus1 > 0) r.skip(2 * (8 - maxSubLayersMinus1));
  for (let i = 0; i < maxSubLayersMinus1; i++) {
    if (profilePresent[i]) r.skip(88);
    if (levelPresent[i]) r.skip(8);
  }
}

function parseShortTermRps(r: BitReader, idx: number, num: number, numDeltaPocs: number[]): number {
  const interPred = idx !== 0 ? r.bit() : 0;
  if (interPred) {
    const deltaIdxMinus1 = idx === num ? r.ue() : 0;
    r.bit(); // delta_rps_sign
    r.ue(); // abs_delta_rps_minus1
    const refDeltas = numDeltaPocs[idx - (deltaIdxMinus1 + 1)] ?? 0;
    let count = 0;
    for (let j = 0; j <= refDeltas; j++) {
      const used = r.bit();
      const useDelta = used ? 1 : r.bit();
      if (used || useDelta) count++;
    }
    return count;
  }
  const negative = r.ue();
  const positive = r.ue();
  if (negative > 16 || positive > 16) throw new HevcError("Invalid reference picture set");
  for (let i = 0; i < negative + positive; i++) {
    r.ue();
    r.bit();
  }
  return negative + positive;
}

function parseVui(r: BitReader): HevcColour | null {
  let colour: HevcColour | null = null;
  if (r.bit()) {
    // aspect_ratio_info_present_flag
    if (r.u(8) === 255) r.skip(32);
  }
  if (r.bit()) r.skip(1); // overscan
  if (r.bit()) {
    // video_signal_type_present_flag
    r.skip(3);
    const fullRange = r.bit() === 1;
    colour = { primaries: 2, transfer: 2, matrix: 2, fullRange };
    if (r.bit()) {
      colour.primaries = r.u(8);
      colour.transfer = r.u(8);
      colour.matrix = r.u(8);
    }
  }
  // Nothing after the colour description changes how pixels decode.
  return colour;
}

function parseSps(rbsp: Uint8Array): Sps {
  const r = new BitReader(rbsp, 2);
  r.skip(4); // sps_video_parameter_set_id
  const maxSubLayersMinus1 = r.u(3);
  r.skip(1);
  skipProfileTierLevel(r, maxSubLayersMinus1);
  const id = r.ue();
  const chromaFormat = r.ue();
  if (chromaFormat === 3 && r.bit())
    throw new HevcError("Separate colour planes are not supported", "unsupported");
  if (chromaFormat > 1) {
    throw new HevcError(
      `Chroma format ${chromaFormat === 2 ? "4:2:2" : "4:4:4"} is not supported`,
      "unsupported",
    );
  }
  const width = r.ue();
  const height = r.ue();
  let confLeft = 0;
  let confRight = 0;
  let confTop = 0;
  let confBottom = 0;
  if (r.bit()) {
    const sub = chromaFormat === 1 ? 2 : 1;
    confLeft = r.ue() * sub;
    confRight = r.ue() * sub;
    confTop = r.ue() * sub;
    confBottom = r.ue() * sub;
  }
  const bitDepthY = r.ue() + 8;
  const bitDepthC = r.ue() + 8;
  if (bitDepthY > 12 || bitDepthC > 12)
    throw new HevcError("Bit depth above 12 is not supported", "unsupported");
  const log2MaxPocLsb = r.ue() + 4;
  const subLayerOrdering = r.bit();
  for (let i = subLayerOrdering ? 0 : maxSubLayersMinus1; i <= maxSubLayersMinus1; i++) {
    r.ue();
    r.ue();
    r.ue();
  }
  const minCbLog2 = r.ue() + 3;
  const ctbLog2 = minCbLog2 + r.ue();
  const minTbLog2 = r.ue() + 2;
  const maxTbLog2 = minTbLog2 + r.ue();
  r.ue(); // max_transform_hierarchy_depth_inter
  const maxTrafoDepthIntra = r.ue();
  if (
    ctbLog2 > 6 ||
    ctbLog2 < 4 ||
    maxTbLog2 > 5 ||
    minTbLog2 >= minCbLog2 ||
    maxTbLog2 > ctbLog2
  ) {
    throw new HevcError("Invalid block sizes in SPS");
  }
  const scalingListEnabled = r.bit() === 1;
  let scaling: ScalingFactors | null = null;
  if (scalingListEnabled) {
    scaling = parseScalingListData(r.bit() ? r : null);
  }
  r.bit(); // amp_enabled_flag
  const saoEnabled = r.bit() === 1;
  const pcmEnabled = r.bit() === 1;
  let pcmBitDepthY = 8;
  let pcmBitDepthC = 8;
  let pcmMinLog2 = 0;
  let pcmMaxLog2 = 0;
  let pcmLoopFilterDisabled = false;
  if (pcmEnabled) {
    pcmBitDepthY = r.u(4) + 1;
    pcmBitDepthC = r.u(4) + 1;
    pcmMinLog2 = r.ue() + 3;
    pcmMaxLog2 = pcmMinLog2 + r.ue();
    pcmLoopFilterDisabled = r.bit() === 1;
  }
  const numShortTermRps = r.ue();
  if (numShortTermRps > 64) throw new HevcError("Invalid reference picture sets");
  const numDeltaPocs: number[] = [];
  for (let i = 0; i < numShortTermRps; i++) {
    numDeltaPocs.push(parseShortTermRps(r, i, numShortTermRps, numDeltaPocs));
  }
  const longTermRefsPresent = r.bit() === 1;
  let numLongTermRefsSps = 0;
  if (longTermRefsPresent) {
    numLongTermRefsSps = r.ue();
    for (let i = 0; i < numLongTermRefsSps; i++) {
      r.skip(log2MaxPocLsb);
      r.skip(1);
    }
  }
  const temporalMvpEnabled = r.bit() === 1;
  const strongIntraSmoothing = r.bit() === 1;
  const colour = r.bit() ? parseVui(r) : null;
  return {
    id,
    chromaFormat,
    width,
    height,
    confLeft,
    confRight,
    confTop,
    confBottom,
    bitDepthY,
    bitDepthC,
    log2MaxPocLsb,
    minCbLog2,
    ctbLog2,
    minTbLog2,
    maxTbLog2,
    maxTrafoDepthIntra,
    scalingListEnabled,
    scaling,
    saoEnabled,
    pcmEnabled,
    pcmBitDepthY,
    pcmBitDepthC,
    pcmMinLog2,
    pcmMaxLog2,
    pcmLoopFilterDisabled,
    numShortTermRps,
    numDeltaPocs,
    longTermRefsPresent,
    numLongTermRefsSps,
    temporalMvpEnabled,
    strongIntraSmoothing,
    colour,
  };
}

function parsePps(rbsp: Uint8Array): Pps {
  const r = new BitReader(rbsp, 2);
  const id = r.ue();
  const spsId = r.ue();
  const dependentSlicesEnabled = r.bit() === 1;
  const outputFlagPresent = r.bit() === 1;
  const numExtraSliceHeaderBits = r.u(3);
  const signDataHiding = r.bit() === 1;
  r.bit(); // cabac_init_present_flag
  r.ue();
  r.ue();
  const initQp = 26 + r.se();
  r.bit(); // constrained_intra_pred_flag: irrelevant when every block is intra
  const transformSkipEnabled = r.bit() === 1;
  const cuQpDeltaEnabled = r.bit() === 1;
  const diffCuQpDeltaDepth = cuQpDeltaEnabled ? r.ue() : 0;
  const cbQpOffset = r.se();
  const crQpOffset = r.se();
  const sliceChromaQpOffsetsPresent = r.bit() === 1;
  r.bit(); // weighted_pred_flag
  r.bit(); // weighted_bipred_flag
  const transquantBypassEnabled = r.bit() === 1;
  const tilesEnabled = r.bit() === 1;
  const entropySync = r.bit() === 1;
  let tileColumns: number[] | null = null;
  let tileRows: number[] | null = null;
  let uniformSpacing = true;
  let loopFilterAcrossTiles = true;
  if (tilesEnabled) {
    const cols = r.ue() + 1;
    const rows = r.ue() + 1;
    uniformSpacing = r.bit() === 1;
    tileColumns = new Array(cols).fill(0);
    tileRows = new Array(rows).fill(0);
    if (!uniformSpacing) {
      for (let i = 0; i < cols - 1; i++) tileColumns[i] = r.ue() + 1;
      for (let i = 0; i < rows - 1; i++) tileRows[i] = r.ue() + 1;
    }
    loopFilterAcrossTiles = r.bit() === 1;
  }
  const loopFilterAcrossSlices = r.bit() === 1;
  let deblockingOverrideEnabled = false;
  let deblockingDisabled = false;
  let betaOffsetDiv2 = 0;
  let tcOffsetDiv2 = 0;
  if (r.bit()) {
    deblockingOverrideEnabled = r.bit() === 1;
    deblockingDisabled = r.bit() === 1;
    if (!deblockingDisabled) {
      betaOffsetDiv2 = r.se();
      tcOffsetDiv2 = r.se();
    }
  }
  const scaling = r.bit() ? parseScalingListData(r) : null;
  r.bit(); // lists_modification_present_flag
  r.ue(); // log2_parallel_merge_level_minus2
  const sliceHeaderExtension = r.bit() === 1;
  return {
    id,
    spsId,
    dependentSlicesEnabled,
    outputFlagPresent,
    numExtraSliceHeaderBits,
    signDataHiding,
    initQp,
    transformSkipEnabled,
    cuQpDeltaEnabled,
    diffCuQpDeltaDepth,
    cbQpOffset,
    crQpOffset,
    sliceChromaQpOffsetsPresent,
    transquantBypassEnabled,
    tilesEnabled,
    entropySync,
    tileColumns,
    tileRows,
    uniformSpacing,
    loopFilterAcrossTiles,
    loopFilterAcrossSlices,
    deblockingOverrideEnabled,
    deblockingDisabled,
    betaOffsetDiv2,
    tcOffsetDiv2,
    scaling,
    sliceHeaderExtension,
  };
}

interface SliceHeader {
  /** Index into the picture's slice list; one entry per independent slice. */
  index: number;
  segmentAddress: number;
  sliceAddrRs: number;
  dependent: boolean;
  saoLuma: boolean;
  saoChroma: boolean;
  qp: number;
  cbQpOffset: number;
  crQpOffset: number;
  deblockingDisabled: boolean;
  betaOffsetDiv2: number;
  tcOffsetDiv2: number;
  loopFilterAcrossSlices: boolean;
  /** Byte offset of slice_segment_data() in the RBSP. */
  dataOffset: number;
}

// ------------------------------------------------------------------ the picture decoder

const NAL_SPS = 33;
const NAL_PPS = 34;

class Picture {
  readonly sps: Sps;
  readonly pps: Pps;
  readonly w: number;
  readonly h: number;
  readonly cw: number;
  readonly ch: number;
  readonly planes: Uint16Array[];
  readonly strides: number[];
  readonly ctbSize: number;
  readonly widthCtbs: number;
  readonly heightCtbs: number;
  readonly ctbCount: number;
  readonly rsToTs: Int32Array;
  readonly tsToRs: Int32Array;
  readonly tileId: Int32Array;
  readonly colBd: number[];
  readonly rowBd: number[];
  /** Per 4×4 luma block. */
  readonly w4: number;
  readonly h4: number;
  readonly zs: Int32Array;
  readonly predMode: Uint8Array;
  readonly ctDepth: Uint8Array;
  readonly qp: Int8Array;
  /** bit 0: TU edge on the left, bit 1: TU edge on top, bit 2: samples must not be filtered. */
  readonly blockFlags: Uint8Array;
  /** Per CTB (raster): slice index, or −1 before decoding. */
  readonly ctbSlice: Int32Array;
  readonly ctbSliceAddr: Int32Array;
  /** Per CTB (raster) and component: [type, bandPos|eoClass, o1, o2, o3, o4]. */
  readonly sao: Int16Array;
  readonly slices: SliceHeader[] = [];
  readonly bdOffsetY: number;
  readonly bdOffsetC: number;
  readonly log2MinCuQpDeltaSize: number;
  /** QpY of the last coding unit decoded, for the next quantisation group's prediction. */
  lastQpY = 0;
  /** Set once a PCM or lossless block must be left alone by the loop filters. */
  hasNoFilter = false;

  constructor(sps: Sps, pps: Pps) {
    this.sps = sps;
    this.pps = pps;
    this.w = sps.width;
    this.h = sps.height;
    if (!this.w || !this.h || this.w > 16888 || this.h > 16888) {
      throw new HevcError("Picture size out of range");
    }
    if (this.w % (1 << sps.minCbLog2) || this.h % (1 << sps.minCbLog2)) {
      throw new HevcError("Picture size is not a multiple of the coding block size");
    }
    this.cw = sps.chromaFormat ? this.w >> 1 : 0;
    this.ch = sps.chromaFormat ? this.h >> 1 : 0;
    this.planes = [new Uint16Array(this.w * this.h)];
    this.strides = [this.w, this.cw, this.cw];
    if (sps.chromaFormat) {
      this.planes.push(new Uint16Array(this.cw * this.ch), new Uint16Array(this.cw * this.ch));
    }
    this.ctbSize = 1 << sps.ctbLog2;
    this.widthCtbs = Math.ceil(this.w / this.ctbSize);
    this.heightCtbs = Math.ceil(this.h / this.ctbSize);
    this.ctbCount = this.widthCtbs * this.heightCtbs;
    this.bdOffsetY = 6 * (sps.bitDepthY - 8);
    this.bdOffsetC = 6 * (sps.bitDepthC - 8);
    this.log2MinCuQpDeltaSize = sps.ctbLog2 - pps.diffCuQpDeltaDepth;

    // Tiles (6.5.1).
    const colWidths: number[] = [];
    const rowHeights: number[] = [];
    const cols = pps.tileColumns?.length ?? 1;
    const rows = pps.tileRows?.length ?? 1;
    if (cols > this.widthCtbs || rows > this.heightCtbs) throw new HevcError("Invalid tile layout");
    if (pps.uniformSpacing || !pps.tileColumns || !pps.tileRows) {
      for (let i = 0; i < cols; i++) {
        colWidths.push(
          Math.floor(((i + 1) * this.widthCtbs) / cols) - Math.floor((i * this.widthCtbs) / cols),
        );
      }
      for (let j = 0; j < rows; j++) {
        rowHeights.push(
          Math.floor(((j + 1) * this.heightCtbs) / rows) - Math.floor((j * this.heightCtbs) / rows),
        );
      }
    } else {
      let used = 0;
      for (let i = 0; i < cols - 1; i++) {
        colWidths.push(pps.tileColumns[i]);
        used += pps.tileColumns[i];
      }
      colWidths.push(this.widthCtbs - used);
      used = 0;
      for (let j = 0; j < rows - 1; j++) {
        rowHeights.push(pps.tileRows[j]);
        used += pps.tileRows[j];
      }
      rowHeights.push(this.heightCtbs - used);
      if (colWidths.some((v) => v <= 0) || rowHeights.some((v) => v <= 0)) {
        throw new HevcError("Invalid tile layout");
      }
    }
    this.colBd = [0];
    for (const v of colWidths) this.colBd.push(this.colBd[this.colBd.length - 1] + v);
    this.rowBd = [0];
    for (const v of rowHeights) this.rowBd.push(this.rowBd[this.rowBd.length - 1] + v);

    this.rsToTs = new Int32Array(this.ctbCount);
    this.tsToRs = new Int32Array(this.ctbCount);
    this.tileId = new Int32Array(this.ctbCount); // indexed by TS address
    for (let rs = 0; rs < this.ctbCount; rs++) {
      const tbX = rs % this.widthCtbs;
      const tbY = Math.floor(rs / this.widthCtbs);
      let tileX = 0;
      let tileY = 0;
      for (let i = 0; i < cols; i++) if (tbX >= this.colBd[i]) tileX = i;
      for (let j = 0; j < rows; j++) if (tbY >= this.rowBd[j]) tileY = j;
      let v = 0;
      for (let i = 0; i < tileX; i++) v += rowHeights[tileY] * colWidths[i];
      for (let j = 0; j < tileY; j++) v += this.widthCtbs * rowHeights[j];
      v += (tbY - this.rowBd[tileY]) * colWidths[tileX] + tbX - this.colBd[tileX];
      this.rsToTs[rs] = v;
      this.tsToRs[v] = rs;
      this.tileId[v] = tileY * cols + tileX;
    }

    // Z-scan order of 4×4 blocks (6.5.2), at 4×4 rather than min-TB granularity.
    this.w4 = this.w >> 2;
    this.h4 = this.h >> 2;
    this.zs = new Int32Array(this.w4 * this.h4);
    const shift = 2 * (sps.ctbLog2 - 2);
    for (let y = 0; y < this.h4; y++) {
      for (let x = 0; x < this.w4; x++) {
        const ctb = (y >> (sps.ctbLog2 - 2)) * this.widthCtbs + (x >> (sps.ctbLog2 - 2));
        let m = 0;
        for (let i = 0; i < sps.ctbLog2 - 2; i++) {
          const bit = 1 << i;
          m += (x & bit ? bit * bit : 0) + (y & bit ? 2 * bit * bit : 0);
        }
        this.zs[y * this.w4 + x] = (this.rsToTs[ctb] << shift) + m;
      }
    }
    this.predMode = new Uint8Array(this.w4 * this.h4);
    this.ctDepth = new Uint8Array(this.w4 * this.h4);
    this.qp = new Int8Array(this.w4 * this.h4);
    this.blockFlags = new Uint8Array(this.w4 * this.h4);
    this.ctbSlice = new Int32Array(this.ctbCount).fill(-1);
    this.ctbSliceAddr = new Int32Array(this.ctbCount).fill(-1);
    this.sao = new Int16Array(this.ctbCount * 3 * 6);
  }

  ctbAddrOf(x: number, y: number): number {
    return (y >> this.sps.ctbLog2) * this.widthCtbs + (x >> this.sps.ctbLog2);
  }

  /** 6.4.1 — z-scan availability of a neighbouring luma location. */
  available(xCurr: number, yCurr: number, xN: number, yN: number): boolean {
    if (xN < 0 || yN < 0 || xN >= this.w || yN >= this.h) return false;
    const zN = this.zs[(yN >> 2) * this.w4 + (xN >> 2)];
    const zC = this.zs[(yCurr >> 2) * this.w4 + (xCurr >> 2)];
    if (zN > zC) return false;
    const ctbN = this.ctbAddrOf(xN, yN);
    const ctbC = this.ctbAddrOf(xCurr, yCurr);
    if (this.ctbSliceAddr[ctbN] !== this.ctbSliceAddr[ctbC]) return false;
    return this.tileId[this.rsToTs[ctbN]] === this.tileId[this.rsToTs[ctbC]];
  }

  fill4(arr: Uint8Array | Int8Array, x0: number, y0: number, size: number, value: number): void {
    const n = Math.max(1, size >> 2);
    const bx = x0 >> 2;
    const by = y0 >> 2;
    for (let y = by; y < Math.min(by + n, this.h4); y++) {
      const row = y * this.w4;
      for (let x = bx; x < Math.min(bx + n, this.w4); x++) arr[row + x] = value;
    }
  }

  markEdges(x0: number, y0: number, size: number): void {
    const n = size >> 2;
    const bx = x0 >> 2;
    const by = y0 >> 2;
    const f = this.blockFlags;
    for (let i = 0; i < n; i++) {
      if (by + i < this.h4 && bx < this.w4) f[(by + i) * this.w4 + bx] |= 1;
      if (bx + i < this.w4 && by < this.h4) f[by * this.w4 + bx + i] |= 2;
    }
  }
}

/** Mutable state of the slice segment being decoded. */
class SliceDecoder {
  readonly pic: Picture;
  readonly sps: Sps;
  readonly pps: Pps;
  readonly sh: SliceHeader;
  readonly cabac: Cabac;
  // Quantisation
  qpY = 0;
  qpYPred = 0;
  resetQpPrev = true;
  qgPending = false;
  xQg = 0;
  yQg = 0;
  isCuQpDeltaCoded = false;
  cuQpDeltaVal = 0;
  // Current coding unit
  cuBypass = false;
  intraSplit = false;
  maxTrafoDepth = 0;
  chromaMode = 0;
  // Scratch
  readonly coeff = new Int32Array(32 * 32);
  readonly tmp = new Int32Array(32 * 32);
  readonly resid = new Int32Array(32 * 32);
  readonly csbf = new Uint8Array(64);
  readonly refLeft = new Int32Array(129);
  readonly refTop = new Int32Array(129);
  readonly fLeft = new Int32Array(129);
  readonly fTop = new Int32Array(129);
  readonly availLeft = new Uint8Array(129);
  readonly availTop = new Uint8Array(129);
  readonly refMain = new Int32Array(3 * 64 + 1);
  readonly sigPos = new Int32Array(16);
  readonly absLvl = new Int32Array(16);

  constructor(pic: Picture, sh: SliceHeader, rbsp: Uint8Array) {
    this.pic = pic;
    this.sps = pic.sps;
    this.pps = pic.pps;
    this.sh = sh;
    this.cabac = new Cabac(rbsp);
  }

  // ---------------------------------------------------------------- slice data

  decode(wppStore: Uint8Array, dsStore: Uint8Array, dsValid: { ok: boolean }): void {
    const pic = this.pic;
    const sh = this.sh;
    const cabac = this.cabac;
    let ts = pic.rsToTs[sh.segmentAddress];
    const sliceStartTs = ts;
    cabac.start(sh.dataOffset);
    for (;;) {
      if (ts >= pic.ctbCount) throw new HevcError("Slice data runs past the end of the picture");
      const rs = pic.tsToRs[ts];
      const ctbX = rs % pic.widthCtbs;
      const ctbY = Math.floor(rs / pic.widthCtbs);
      pic.ctbSlice[rs] = sh.index;
      pic.ctbSliceAddr[rs] = sh.sliceAddrRs;
      const firstInTile = ts === 0 || pic.tileId[ts] !== pic.tileId[ts - 1];
      const rowStart = this.pps.entropySync && pic.colBd.includes(ctbX);
      const x0 = ctbX << this.sps.ctbLog2;
      const y0 = ctbY << this.sps.ctbLog2;
      if (ts === sliceStartTs || firstInTile || rowStart) {
        if (firstInTile) {
          initContexts(cabac.ctx, sh.qp);
        } else if (rowStart) {
          if (pic.available(x0, y0, x0 + pic.ctbSize, y0 - pic.ctbSize)) cabac.ctx.set(wppStore);
          else initContexts(cabac.ctx, sh.qp);
        } else if (sh.dependent && dsValid.ok) {
          cabac.ctx.set(dsStore);
        } else {
          initContexts(cabac.ctx, sh.qp);
        }
        if (firstInTile || rowStart || !sh.dependent) this.resetQpPrev = true;
      }
      this.codingTreeUnit(x0, y0, rs);
      const tileColStart = pic.colBd[pic.colBd.findLastIndex((b) => b <= ctbX)];
      if (this.pps.entropySync && ctbX - tileColStart === 1) wppStore.set(cabac.ctx);
      const end = cabac.terminate();
      ts++;
      if (end) {
        if (this.pps.dependentSlicesEnabled) {
          dsStore.set(cabac.ctx);
          dsValid.ok = true;
        }
        return;
      }
      if (ts >= pic.ctbCount) throw new HevcError("Slice data runs past the end of the picture");
      const nextRs = pic.tsToRs[ts];
      const nextX = nextRs % pic.widthCtbs;
      const newTile = pic.tileId[ts] !== pic.tileId[ts - 1];
      const newRow = this.pps.entropySync && pic.colBd.includes(nextX);
      if ((this.pps.tilesEnabled && newTile) || newRow) {
        if (!cabac.terminate()) throw new HevcError("Missing end_of_subset_one_bit");
        cabac.start(cabac.alignedBytePos());
      }
    }
  }

  codingTreeUnit(x0: number, y0: number, rs: number): void {
    if (this.sh.saoLuma || this.sh.saoChroma) this.parseSao(x0, y0, rs);
    this.codingQuadtree(x0, y0, this.sps.ctbLog2, 0);
  }

  parseSao(x0: number, y0: number, rs: number): void {
    const pic = this.pic;
    const cabac = this.cabac;
    const ts = pic.rsToTs[rs];
    let mergeLeft = 0;
    let mergeUp = 0;
    const rx = rs % pic.widthCtbs;
    if (rx > 0) {
      const leftInSlice = pic.ctbSliceAddr[rs - 1] === this.sh.sliceAddrRs;
      const leftInTile = pic.tileId[ts] === pic.tileId[pic.rsToTs[rs - 1]];
      if (leftInSlice && leftInTile) mergeLeft = cabac.decide(CTX_SAO_MERGE);
    }
    if (y0 > 0 && !mergeLeft) {
      const up = rs - pic.widthCtbs;
      const upInSlice = pic.ctbSliceAddr[up] === this.sh.sliceAddrRs;
      const upInTile = pic.tileId[ts] === pic.tileId[pic.rsToTs[up]];
      if (upInSlice && upInTile) mergeUp = cabac.decide(CTX_SAO_MERGE);
    }
    const sao = pic.sao;
    const base = rs * 18;
    if (mergeLeft || mergeUp) {
      const src = (mergeLeft ? rs - 1 : rs - pic.widthCtbs) * 18;
      for (let i = 0; i < 18; i++) sao[base + i] = sao[src + i];
      return;
    }
    sao.fill(0, base, base + 18);
    const comps = this.sps.chromaFormat ? 3 : 1;
    for (let c = 0; c < comps; c++) {
      const o = base + c * 6;
      if ((c === 0 && !this.sh.saoLuma) || (c > 0 && !this.sh.saoChroma)) continue;
      let type: number;
      if (c === 2) {
        type = sao[base + 6];
        sao[o] = type;
        if (type === 2) sao[o + 1] = sao[base + 7];
      } else {
        type = cabac.decide(CTX_SAO_TYPE) === 0 ? 0 : cabac.bypass() ? 2 : 1;
        sao[o] = type;
      }
      if (type === 0) continue;
      const bitDepth = c === 0 ? this.sps.bitDepthY : this.sps.bitDepthC;
      const cMax = (1 << (Math.min(bitDepth, 10) - 5)) - 1;
      const abs = [0, 0, 0, 0];
      for (let i = 0; i < 4; i++) {
        let v = 0;
        while (v < cMax && cabac.bypass()) v++;
        abs[i] = v;
      }
      const scale = 1 << (bitDepth - Math.min(bitDepth, 10));
      if (type === 1) {
        for (let i = 0; i < 4; i++) {
          if (abs[i] && cabac.bypass()) abs[i] = -abs[i];
        }
        sao[o + 1] = cabac.bypassBits(5);
        for (let i = 0; i < 4; i++) sao[o + 2 + i] = abs[i] * scale;
      } else {
        if (c === 0) sao[o + 1] = cabac.bypassBits(2);
        if (c === 1) sao[o + 1] = cabac.bypassBits(2);
        sao[o + 2] = abs[0] * scale;
        sao[o + 3] = abs[1] * scale;
        sao[o + 4] = -abs[2] * scale;
        sao[o + 5] = -abs[3] * scale;
      }
    }
  }

  codingQuadtree(x0: number, y0: number, log2: number, depth: number): void {
    const pic = this.pic;
    const sps = this.sps;
    const size = 1 << log2;
    let split: number;
    if (x0 + size <= pic.w && y0 + size <= pic.h && log2 > sps.minCbLog2) {
      let inc = 0;
      if (
        pic.available(x0, y0, x0 - 1, y0) &&
        pic.ctDepth[(y0 >> 2) * pic.w4 + ((x0 - 1) >> 2)] > depth
      )
        inc++;
      if (
        pic.available(x0, y0, x0, y0 - 1) &&
        pic.ctDepth[((y0 - 1) >> 2) * pic.w4 + (x0 >> 2)] > depth
      )
        inc++;
      split = this.cabac.decide(CTX_SPLIT_CU + inc);
    } else {
      split = log2 > sps.minCbLog2 ? 1 : 0;
    }
    if (log2 >= pic.log2MinCuQpDeltaSize) {
      this.isCuQpDeltaCoded = false;
      this.cuQpDeltaVal = 0;
      this.qgPending = true;
      this.xQg = x0;
      this.yQg = y0;
    }
    if (split) {
      const half = size >> 1;
      const x1 = x0 + half;
      const y1 = y0 + half;
      this.codingQuadtree(x0, y0, log2 - 1, depth + 1);
      if (x1 < pic.w) this.codingQuadtree(x1, y0, log2 - 1, depth + 1);
      if (y1 < pic.h) this.codingQuadtree(x0, y1, log2 - 1, depth + 1);
      if (x1 < pic.w && y1 < pic.h) this.codingQuadtree(x1, y1, log2 - 1, depth + 1);
    } else {
      this.codingUnit(x0, y0, log2);
      pic.fill4(pic.ctDepth, x0, y0, size, depth);
    }
  }

  /** 8.6.1 — predicted QP for a new quantisation group, at its first coding unit. */
  startQuantGroup(): void {
    const pic = this.pic;
    const xQg = this.xQg;
    const yQg = this.yQg;
    const ctbMask = pic.ctbSize - 1;
    let prev = pic.lastQpY;
    if (this.resetQpPrev) {
      prev = this.sh.qp;
      this.resetQpPrev = false;
    }
    const a = xQg & ctbMask ? pic.qp[(yQg >> 2) * pic.w4 + ((xQg - 1) >> 2)] : prev;
    const b = yQg & ctbMask ? pic.qp[((yQg - 1) >> 2) * pic.w4 + (xQg >> 2)] : prev;
    this.qpYPred = (a + b + 1) >> 1;
  }

  updateQp(): void {
    const off = this.pic.bdOffsetY;
    this.qpY = ((this.qpYPred + this.cuQpDeltaVal + 52 + 2 * off) % (52 + off)) - off;
  }

  codingUnit(x0: number, y0: number, log2: number): void {
    const pic = this.pic;
    const sps = this.sps;
    const cabac = this.cabac;
    const size = 1 << log2;
    if (this.qgPending) {
      this.startQuantGroup();
      this.qgPending = false;
    }
    this.cuBypass = this.pps.transquantBypassEnabled ? cabac.decide(CTX_TQ_BYPASS) === 1 : false;
    let partNxN = false;
    if (log2 === sps.minCbLog2) partNxN = cabac.decide(CTX_PART_MODE) === 0;
    this.updateQp();
    let pcm = false;
    if (!partNxN && sps.pcmEnabled && log2 >= sps.pcmMinLog2 && log2 <= sps.pcmMaxLog2) {
      pcm = cabac.terminate() === 1;
    }
    if (pcm) {
      this.decodePcm(x0, y0, log2);
      pic.fill4(pic.predMode, x0, y0, size, 1);
      pic.markEdges(x0, y0, size);
      if (sps.pcmLoopFilterDisabled) this.markNoFilter(x0, y0, size);
    } else {
      const nParts = partNxN ? 4 : 1;
      const pb = partNxN ? size >> 1 : size;
      const prev = [0, 0, 0, 0];
      for (let i = 0; i < nParts; i++) prev[i] = cabac.decide(CTX_PREV_INTRA);
      let firstMode = 0;
      for (let i = 0; i < nParts; i++) {
        const xPb = x0 + (i & 1) * pb;
        const yPb = y0 + (i >> 1) * pb;
        let mpmIdx = -1;
        let rem = 0;
        if (prev[i]) mpmIdx = cabac.bypass() ? (cabac.bypass() ? 2 : 1) : 0;
        else rem = cabac.bypassBits(5);
        const mode = this.lumaMode(xPb, yPb, mpmIdx, rem);
        pic.fill4(pic.predMode, xPb, yPb, pb, mode);
        if (i === 0) firstMode = mode;
      }
      if (sps.chromaFormat) {
        const icpm = cabac.decide(CTX_CHROMA_MODE) === 0 ? 4 : cabac.bypassBits(2);
        if (icpm === 4) {
          this.chromaMode = firstMode;
        } else {
          const m = [0, 26, 10, 1][icpm];
          this.chromaMode = m === firstMode ? 34 : m;
        }
      }
      this.intraSplit = partNxN;
      this.maxTrafoDepth = sps.maxTrafoDepthIntra + (partNxN ? 1 : 0);
      this.transformTree(x0, y0, x0, y0, log2, 0, 0, 0, 0);
    }
    pic.fill4(pic.qp, x0, y0, size, this.qpY);
    if (this.cuBypass) this.markNoFilter(x0, y0, size);
    pic.lastQpY = this.qpY;
  }

  markNoFilter(x0: number, y0: number, size: number): void {
    const pic = this.pic;
    pic.hasNoFilter = true;
    const n = size >> 2;
    for (let y = y0 >> 2; y < Math.min((y0 >> 2) + n, pic.h4); y++) {
      for (let x = x0 >> 2; x < Math.min((x0 >> 2) + n, pic.w4); x++)
        pic.blockFlags[y * pic.w4 + x] |= 4;
    }
  }

  /** 8.4.2 — luma intra mode from the most probable mode list. */
  lumaMode(xPb: number, yPb: number, mpmIdx: number, rem: number): number {
    const pic = this.pic;
    const candA = pic.available(xPb, yPb, xPb - 1, yPb)
      ? pic.predMode[(yPb >> 2) * pic.w4 + ((xPb - 1) >> 2)]
      : 1;
    let candB = 1;
    if (pic.available(xPb, yPb, xPb, yPb - 1)) {
      // The row above another CTB is not kept in the line buffer, so it counts as DC.
      const ctbTop = (yPb >> this.sps.ctbLog2) << this.sps.ctbLog2;
      if (yPb - 1 >= ctbTop) candB = pic.predMode[((yPb - 1) >> 2) * pic.w4 + (xPb >> 2)];
    }
    let list: number[];
    if (candA === candB) {
      list = candA < 2 ? [0, 1, 26] : [candA, 2 + ((candA + 29) % 32), 2 + ((candA - 2 + 1) % 32)];
    } else {
      let third: number;
      if (candA !== 0 && candB !== 0) third = 0;
      else if (candA !== 1 && candB !== 1) third = 1;
      else third = 26;
      list = [candA, candB, third];
    }
    if (mpmIdx >= 0) return list[mpmIdx];
    list.sort((p, q) => p - q);
    let mode = rem;
    for (let i = 0; i < 3; i++) if (mode >= list[i]) mode++;
    return mode;
  }

  decodePcm(x0: number, y0: number, log2: number): void {
    const pic = this.pic;
    const sps = this.sps;
    const cabac = this.cabac;
    const r = new BitReader(cabac.buf, cabac.alignedBytePos());
    const size = 1 << log2;
    const y = pic.planes[0];
    const shiftY = sps.bitDepthY - sps.pcmBitDepthY;
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        y[(y0 + j) * pic.w + x0 + i] = r.u(sps.pcmBitDepthY) << shiftY;
      }
    }
    if (sps.chromaFormat) {
      const shiftC = sps.bitDepthC - sps.pcmBitDepthC;
      const cs = size >> 1;
      for (let c = 1; c <= 2; c++) {
        const plane = pic.planes[c];
        for (let j = 0; j < cs; j++) {
          for (let i = 0; i < cs; i++) {
            plane[((y0 >> 1) + j) * pic.cw + (x0 >> 1) + i] = r.u(sps.pcmBitDepthC) << shiftC;
          }
        }
      }
    }
    cabac.start(r.pos >> 3);
  }

  transformTree(
    x0: number,
    y0: number,
    xBase: number,
    yBase: number,
    log2: number,
    depth: number,
    blkIdx: number,
    parentCbfCb: number,
    parentCbfCr: number,
  ): void {
    const sps = this.sps;
    const cabac = this.cabac;
    let split: number;
    if (
      log2 <= sps.maxTbLog2 &&
      log2 > sps.minTbLog2 &&
      depth < this.maxTrafoDepth &&
      !(this.intraSplit && depth === 0)
    ) {
      split = cabac.decide(CTX_SPLIT_TF + 5 - log2);
    } else {
      split = log2 > sps.maxTbLog2 || (this.intraSplit && depth === 0) ? 1 : 0;
    }
    let cbfCb = 0;
    let cbfCr = 0;
    if (sps.chromaFormat && log2 > 2) {
      if (depth === 0 || parentCbfCb) cbfCb = cabac.decide(CTX_CBF_CHROMA + depth);
      if (depth === 0 || parentCbfCr) cbfCr = cabac.decide(CTX_CBF_CHROMA + depth);
    } else if (sps.chromaFormat) {
      // 4×4 luma blocks share the chroma block of their parent.
      cbfCb = parentCbfCb;
      cbfCr = parentCbfCr;
    }
    if (split) {
      const half = 1 << (log2 - 1);
      this.transformTree(x0, y0, x0, y0, log2 - 1, depth + 1, 0, cbfCb, cbfCr);
      this.transformTree(x0 + half, y0, x0, y0, log2 - 1, depth + 1, 1, cbfCb, cbfCr);
      this.transformTree(x0, y0 + half, x0, y0, log2 - 1, depth + 1, 2, cbfCb, cbfCr);
      this.transformTree(x0 + half, y0 + half, x0, y0, log2 - 1, depth + 1, 3, cbfCb, cbfCr);
      return;
    }
    const cbfLuma = cabac.decide(CTX_CBF_LUMA + (depth === 0 ? 1 : 0));
    this.transformUnit(x0, y0, xBase, yBase, log2, blkIdx, cbfLuma, cbfCb, cbfCr);
  }

  transformUnit(
    x0: number,
    y0: number,
    xBase: number,
    yBase: number,
    log2: number,
    blkIdx: number,
    cbfLuma: number,
    cbfCb: number,
    cbfCr: number,
  ): void {
    const pic = this.pic;
    const cabac = this.cabac;
    pic.markEdges(x0, y0, 1 << log2);
    if ((cbfLuma || cbfCb || cbfCr) && this.pps.cuQpDeltaEnabled && !this.isCuQpDeltaCoded) {
      let abs = 0;
      while (abs < 5 && cabac.decide(CTX_QP_DELTA + (abs === 0 ? 0 : 1))) abs++;
      if (abs === 5) {
        let k = 0;
        while (cabac.bypass()) {
          k++;
          if (k > 31) throw new HevcError("Invalid cu_qp_delta_abs");
        }
        abs += (1 << k) - 1 + cabac.bypassBits(k);
      }
      this.cuQpDeltaVal = abs && cabac.bypass() ? -abs : abs;
      this.isCuQpDeltaCoded = true;
      const off = pic.bdOffsetY;
      if (this.cuQpDeltaVal < -(26 + off / 2) || this.cuQpDeltaVal > 25 + off / 2) {
        throw new HevcError("cu_qp_delta out of range");
      }
      this.updateQp();
    }
    const lumaMode = pic.predMode[(y0 >> 2) * pic.w4 + (x0 >> 2)];
    this.reconstruct(0, x0, y0, log2, lumaMode, cbfLuma);
    if (!this.sps.chromaFormat) return;
    if (log2 > 2) {
      this.reconstruct(1, x0 >> 1, y0 >> 1, log2 - 1, this.chromaMode, cbfCb);
      this.reconstruct(2, x0 >> 1, y0 >> 1, log2 - 1, this.chromaMode, cbfCr);
    } else if (blkIdx === 3) {
      this.reconstruct(1, xBase >> 1, yBase >> 1, 2, this.chromaMode, cbfCb);
      this.reconstruct(2, xBase >> 1, yBase >> 1, 2, this.chromaMode, cbfCr);
    }
  }

  /** Intra prediction of one transform block, plus its residual when coded. */
  reconstruct(c: number, x0: number, y0: number, log2: number, mode: number, cbf: number): void {
    this.predict(c, x0, y0, log2, mode);
    if (!cbf) return;
    const n = 1 << log2;
    let scanIdx = 0;
    if (log2 === 2 || (log2 === 3 && c === 0)) {
      if (mode >= 6 && mode <= 14) scanIdx = 2;
      else if (mode >= 22 && mode <= 30) scanIdx = 1;
    }
    const tskip = this.residualCoding(log2, c, scanIdx);
    const resid = this.resid;
    this.dequantTransform(c, log2, tskip, c === 0 && log2 === 2);
    const pic = this.pic;
    const plane = pic.planes[c];
    const stride = pic.strides[c];
    const maxV = (1 << (c === 0 ? this.sps.bitDepthY : this.sps.bitDepthC)) - 1;
    for (let y = 0; y < n; y++) {
      const row = (y0 + y) * stride + x0;
      for (let x = 0; x < n; x++) {
        const v = plane[row + x] + resid[y * n + x];
        plane[row + x] = v < 0 ? 0 : v > maxV ? maxV : v;
      }
    }
  }

  // ---------------------------------------------------------------- residual coding

  /** 7.3.8.11 — fills this.coeff (row-major, n×n); returns transform_skip_flag. */
  residualCoding(log2: number, c: number, scanIdx: number): boolean {
    const cabac = this.cabac;
    const n = 1 << log2;
    const coeff = this.coeff;
    coeff.fill(0, 0, n * n);
    let tskip = false;
    if (this.pps.transformSkipEnabled && !this.cuBypass && log2 === 2) {
      tskip = cabac.decide(CTX_TSKIP + (c ? 1 : 0)) === 1;
    }
    const cMax = (log2 << 1) - 1;
    let ctxOffset: number;
    let ctxShift: number;
    if (c === 0) {
      ctxOffset = 3 * (log2 - 2) + ((log2 - 1) >> 2);
      ctxShift = (log2 + 1) >> 2;
    } else {
      ctxOffset = 15;
      ctxShift = log2 - 2;
    }
    let px = 0;
    while (px < cMax && cabac.decide(CTX_LAST_X + ctxOffset + (px >> ctxShift))) px++;
    let py = 0;
    while (py < cMax && cabac.decide(CTX_LAST_Y + ctxOffset + (py >> ctxShift))) py++;
    let lastX = px;
    let lastY = py;
    if (px > 3) {
      const k = (px >> 1) - 1;
      lastX = (1 << k) * (2 + (px & 1)) + cabac.bypassBits(k);
    }
    if (py > 3) {
      const k = (py >> 1) - 1;
      lastY = (1 << k) * (2 + (py & 1)) + cabac.bypassBits(k);
    }
    if (scanIdx === 2) {
      const t = lastX;
      lastX = lastY;
      lastY = t;
    }
    if (lastX >= n || lastY >= n) throw new HevcError("Last coefficient outside the block");

    const log2Sb = log2 - 2;
    const sbW = 1 << log2Sb;
    const scanSb = SCAN[log2Sb][scanIdx];
    const scan4 = SCAN[2][scanIdx];
    const csbf = this.csbf;
    csbf.fill(0, 0, sbW * sbW);
    // Sub-block and position of the last coefficient in scan order.
    let lastSubBlock = 0;
    const sbx = lastX >> 2;
    const sby = lastY >> 2;
    for (let i = 0; i < sbW * sbW; i++) {
      if (scanSb[i * 2] === sbx && scanSb[i * 2 + 1] === sby) {
        lastSubBlock = i;
        break;
      }
    }
    const lastScanPos = SCAN4_POS[scanIdx][((lastY & 3) << 2) | (lastX & 3)];

    const sdh = this.pps.signDataHiding && !this.cuBypass;
    const sigBase = CTX_SIG + (c ? 27 : 0);
    const gt1Base = CTX_GT1 + (c ? 16 : 0);
    const gt2Base = CTX_GT2 + (c ? 4 : 0);
    const sigPos = this.sigPos;
    const absLvl = this.absLvl;
    let greater1Ctx = 1;

    for (let i = lastSubBlock; i >= 0; i--) {
      const xS = scanSb[i * 2];
      const yS = scanSb[i * 2 + 1];
      let inferSbDc = false;
      let coded = 1;
      if (i < lastSubBlock && i > 0) {
        let ctx = 0;
        if (xS < sbW - 1 && csbf[yS * sbW + xS + 1]) ctx = 1;
        if (yS < sbW - 1 && csbf[(yS + 1) * sbW + xS]) ctx = 1;
        coded = cabac.decide(CTX_CSBF + (c ? 2 : 0) + ctx);
        inferSbDc = true;
      }
      csbf[yS * sbW + xS] = coded;

      let nSig = 0;
      let startN = 15;
      if (i === lastSubBlock) {
        startN = lastScanPos - 1;
        sigPos[nSig++] = lastScanPos;
      }
      if (coded) {
        let prevCsbf = 0;
        if (xS < sbW - 1) prevCsbf |= csbf[yS * sbW + xS + 1];
        if (yS < sbW - 1) prevCsbf |= csbf[(yS + 1) * sbW + xS] << 1;
        for (let p = startN; p >= 0; p--) {
          const xP = scan4[p * 2];
          const yP = scan4[p * 2 + 1];
          if (p === 0 && inferSbDc) {
            sigPos[nSig++] = 0;
            break;
          }
          let sigCtx: number;
          if (log2 === 2) {
            sigCtx = CTX_IDX_MAP_4X4[(yP << 2) | xP];
          } else if (xS === 0 && yS === 0 && xP === 0 && yP === 0) {
            sigCtx = 0;
          } else {
            if (prevCsbf === 0) sigCtx = xP + yP === 0 ? 2 : xP + yP < 3 ? 1 : 0;
            else if (prevCsbf === 1) sigCtx = yP === 0 ? 2 : yP === 1 ? 1 : 0;
            else if (prevCsbf === 2) sigCtx = xP === 0 ? 2 : xP === 1 ? 1 : 0;
            else sigCtx = 2;
            if (c === 0) {
              if (xS || yS) sigCtx += 3;
              sigCtx += log2 === 3 ? (scanIdx === 0 ? 9 : 15) : 21;
            } else {
              sigCtx += log2 === 3 ? 9 : 12;
            }
          }
          if (cabac.decide(sigBase + sigCtx)) {
            sigPos[nSig++] = p;
            inferSbDc = false;
          }
        }
      }
      if (nSig === 0) continue;

      // coeff_abs_level_greater1/2_flag
      let ctxSet = i === 0 || c > 0 ? 0 : 2;
      if (greater1Ctx === 0) ctxSet++;
      greater1Ctx = 1;
      let firstGt1 = -1;
      const nGt1 = Math.min(nSig, 8);
      for (let k = 0; k < nSig; k++) absLvl[k] = 1;
      for (let k = 0; k < nGt1; k++) {
        const flag = cabac.decide(gt1Base + ctxSet * 4 + greater1Ctx);
        if (flag) {
          absLvl[k] = 2;
          greater1Ctx = 0;
          if (firstGt1 < 0) firstGt1 = k;
        } else if (greater1Ctx > 0 && greater1Ctx < 3) {
          greater1Ctx++;
        }
      }
      if (firstGt1 >= 0 && cabac.decide(gt2Base + ctxSet)) absLvl[firstGt1] = 3;

      const signHidden = sdh && sigPos[0] - sigPos[nSig - 1] > 3;
      const nSigns = signHidden ? nSig - 1 : nSig;
      let signs = 0;
      for (let k = 0; k < nSigns; k++) signs = signs * 2 + cabac.bypass();
      if (signHidden) signs *= 2;

      let rice = 0;
      let sumAbs = 0;
      for (let k = 0; k < nSig; k++) {
        let level = absLvl[k];
        const threshold = k < 8 ? (k === firstGt1 ? 3 : 2) : 1;
        if (level === threshold) {
          level += this.coeffAbsLevelRemaining(rice);
          if (level > 3 * (1 << rice)) rice = Math.min(rice + 1, 4);
        }
        const p = sigPos[k];
        const xC = (xS << 2) + scan4[p * 2];
        const yC = (yS << 2) + scan4[p * 2 + 1];
        const negative = Math.floor(signs / 2 ** (nSig - 1 - k)) & 1;
        let value = negative ? -level : level;
        if (signHidden) {
          sumAbs += level;
          if (k === nSig - 1 && sumAbs & 1) value = -value;
        }
        coeff[yC * n + xC] = value;
      }
    }
    return tskip;
  }

  coeffAbsLevelRemaining(rice: number): number {
    const cabac = this.cabac;
    let prefix = 0;
    while (cabac.bypass()) {
      prefix++;
      if (prefix > 32) throw new HevcError("Invalid coefficient level");
    }
    if (prefix < 3) return (prefix << rice) + cabac.bypassBits(rice);
    const bits = prefix - 3 + rice;
    return ((1 << (prefix - 3)) + 2) * 2 ** rice + cabac.bypassBits(bits);
  }

  // ---------------------------------------------------------------- scaling and transform

  dequantTransform(c: number, log2: number, tskip: boolean, dst: boolean): void {
    const n = 1 << log2;
    const coeff = this.coeff;
    const resid = this.resid;
    const total = n * n;
    if (this.cuBypass) {
      for (let i = 0; i < total; i++) resid[i] = coeff[i];
      return;
    }
    const sps = this.sps;
    const bitDepth = c === 0 ? sps.bitDepthY : sps.bitDepthC;
    let qp: number;
    if (c === 0) {
      qp = this.qpY + this.pic.bdOffsetY;
    } else {
      const offset =
        c === 1
          ? this.pps.cbQpOffset + this.sh.cbQpOffset
          : this.pps.crQpOffset + this.sh.crQpOffset;
      const qPi = Math.min(57, Math.max(-this.pic.bdOffsetC, this.qpY + offset));
      qp = chromaQpMapping(qPi) + this.pic.bdOffsetC;
    }
    const bdShift = bitDepth + log2 - 5;
    const add = 1 << (bdShift - 1);
    const div = 2 ** bdShift;
    const base = LEVEL_SCALE[qp % 6] * 2 ** Math.floor(qp / 6);
    const scaling = this.pps.scaling ?? sps.scaling;
    const factors =
      sps.scalingListEnabled && scaling && !(tskip && n > 4) ? scaling[log2 - 2][c] : null;
    let maxX = 0;
    let maxY = 0;
    for (let i = 0; i < total; i++) {
      const level = coeff[i];
      if (level === 0) continue;
      const m = factors ? factors[i] : 16;
      const v = level * m * base + add;
      let d = v >= -2147483648 && v <= 2147483647 ? v >> bdShift : Math.floor(v / div);
      if (d < -32768) d = -32768;
      else if (d > 32767) d = 32767;
      coeff[i] = d;
      const x = i & (n - 1);
      const y = i >> log2;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const bdShift2 = 20 - bitDepth;
    const add2 = 1 << (bdShift2 - 1);
    if (tskip) {
      for (let i = 0; i < total; i++) resid[i] = ((coeff[i] << 7) + add2) >> bdShift2;
      return;
    }
    const tmp = this.tmp;
    if (!dst && maxX === 0 && maxY === 0) {
      // DC only: every output of both passes is the same value.
      let g = (64 * coeff[0] + 64) >> 7;
      if (g < -32768) g = -32768;
      else if (g > 32767) g = 32767;
      resid.fill((64 * g + add2) >> bdShift2, 0, total);
      return;
    }
    const line = TX_LINE;
    // Columns first (vertical), then rows (8.6.4.2).
    // The DST row pass reads all four columns, so all four must be computed.
    const lastCol = dst ? n - 1 : maxX;
    for (let x = 0; x <= lastCol; x++) {
      if (dst) inverseDst(coeff, x, n, line);
      else inverseDct(log2, coeff, x, n, maxY + 1, line);
      for (let y = 0; y < n; y++) {
        let v = (line[y] + 64) >> 7;
        if (v < -32768) v = -32768;
        else if (v > 32767) v = 32767;
        tmp[y * n + x] = v;
      }
    }
    for (let y = 0; y < n; y++) {
      const row = y * n;
      if (dst) inverseDst(tmp, row, 1, line);
      else inverseDct(log2, tmp, row, 1, maxX + 1, line);
      for (let x = 0; x < n; x++) resid[row + x] = (line[x] + add2) >> bdShift2;
    }
  }

  // ---------------------------------------------------------------- intra prediction (8.4.4.2)

  predict(c: number, x0: number, y0: number, log2: number, mode: number): void {
    const pic = this.pic;
    const sps = this.sps;
    const n = 1 << log2;
    const plane = pic.planes[c];
    const stride = pic.strides[c];
    const sub = c === 0 ? 1 : 2;
    const bitDepth = c === 0 ? sps.bitDepthY : sps.bitDepthC;
    const planeW = c === 0 ? pic.w : pic.cw;
    const planeH = c === 0 ? pic.h : pic.ch;
    const xL = x0 * sub;
    const yL = y0 * sub;
    // left[0] = p[-1][-1], left[1 + y] = p[-1][y]; top[1 + x] = p[x][-1].
    const left = this.refLeft;
    const top = this.refTop;
    const aL = this.availLeft;
    const aT = this.availTop;
    const unit = c === 0 ? 4 : 2;
    let any = false;
    const cornerOk = pic.available(xL, yL, xL - 1, yL - 1);
    aL[0] = cornerOk ? 1 : 0;
    if (cornerOk) {
      left[0] = plane[(y0 - 1) * stride + x0 - 1];
      any = true;
    }
    top[0] = left[0];
    aT[0] = aL[0];
    for (let y = 0; y < 2 * n; y += unit) {
      const ok = y0 + y < planeH && pic.available(xL, yL, xL - 1, (y0 + y) * sub);
      for (let k = 0; k < unit; k++) {
        aL[1 + y + k] = ok ? 1 : 0;
        if (ok) left[1 + y + k] = plane[(y0 + y + k) * stride + x0 - 1];
      }
      if (ok) any = true;
    }
    for (let x = 0; x < 2 * n; x += unit) {
      const ok = x0 + x < planeW && pic.available(xL, yL, (x0 + x) * sub, yL - 1);
      for (let k = 0; k < unit; k++) {
        aT[1 + x + k] = ok ? 1 : 0;
        if (ok) top[1 + x + k] = plane[(y0 - 1) * stride + x0 + x + k];
      }
      if (ok) any = true;
    }
    const last = 2 * n;
    if (!any) {
      const v = 1 << (bitDepth - 1);
      left.fill(v, 0, last + 1);
      top.fill(v, 0, last + 1);
    } else {
      // Substitution (8.4.4.2.2): scan from p[-1][2n-1] up to p[-1][-1], then along the top.
      if (!aL[last]) {
        let found = -1;
        for (let y = last - 1; y >= 0 && found < 0; y--) if (aL[y]) found = left[y];
        for (let x = 1; x <= last && found < 0; x++) if (aT[x]) found = top[x];
        left[last] = found;
      }
      for (let y = last - 1; y >= 0; y--) if (!aL[y]) left[y] = left[y + 1];
      top[0] = left[0];
      for (let x = 1; x <= last; x++) if (!aT[x]) top[x] = top[x - 1];
    }

    // Filtering of neighbouring samples (8.4.4.2.3), luma only for 4:2:0.
    let pl = left;
    let pt = top;
    if (c === 0 && mode !== 1 && n !== 4) {
      const dist = Math.min(Math.abs(mode - 26), Math.abs(mode - 10));
      const threshold = n === 8 ? 7 : n === 16 ? 1 : 0;
      if (dist > threshold) {
        const fl = this.fLeft;
        const ft = this.fTop;
        const limit = 1 << (bitDepth - 5);
        if (
          sps.strongIntraSmoothing &&
          n === 32 &&
          Math.abs(left[0] + top[last] - 2 * top[n]) < limit &&
          Math.abs(left[0] + left[last] - 2 * left[n]) < limit
        ) {
          fl[0] = left[0];
          ft[0] = left[0];
          for (let i = 0; i < 63; i++) {
            fl[1 + i] = ((63 - i) * left[0] + (i + 1) * left[64] + 32) >> 6;
            ft[1 + i] = ((63 - i) * left[0] + (i + 1) * top[64] + 32) >> 6;
          }
          fl[64] = left[64];
          ft[64] = top[64];
        } else {
          fl[0] = (left[1] + 2 * left[0] + top[1] + 2) >> 2;
          ft[0] = fl[0];
          for (let i = 1; i < last; i++) {
            fl[i] = (left[i + 1] + 2 * left[i] + left[i - 1] + 2) >> 2;
            ft[i] = (top[i + 1] + 2 * top[i] + top[i - 1] + 2) >> 2;
          }
          fl[last] = left[last];
          ft[last] = top[last];
        }
        pl = fl;
        pt = ft;
      }
    }

    const maxV = (1 << bitDepth) - 1;
    if (mode === 0) {
      // Planar
      const shift = log2 + 1;
      for (let y = 0; y < n; y++) {
        const row = (y0 + y) * stride + x0;
        for (let x = 0; x < n; x++) {
          plane[row + x] =
            ((n - 1 - x) * pl[1 + y] +
              (x + 1) * pt[1 + n] +
              (n - 1 - y) * pt[1 + x] +
              (y + 1) * pl[1 + n] +
              n) >>
            shift;
        }
      }
      return;
    }
    if (mode === 1) {
      let sum = n;
      for (let i = 1; i <= n; i++) sum += pt[i] + pl[i];
      const dc = sum >> (log2 + 1);
      for (let y = 0; y < n; y++) {
        const row = (y0 + y) * stride + x0;
        for (let x = 0; x < n; x++) plane[row + x] = dc;
      }
      if (c === 0 && n < 32) {
        plane[y0 * stride + x0] = (pl[1] + 2 * dc + pt[1] + 2) >> 2;
        for (let x = 1; x < n; x++) plane[y0 * stride + x0 + x] = (pt[1 + x] + 3 * dc + 2) >> 2;
        for (let y = 1; y < n; y++) plane[(y0 + y) * stride + x0] = (pl[1 + y] + 3 * dc + 2) >> 2;
      }
      return;
    }
    // Angular
    const angle = INTRA_PRED_ANGLE[mode];
    const ref = this.refMain;
    const o = 64; // ref[o + i] holds ref[i]; i runs from −n to 2n
    const vertical = mode >= 18;
    const main = vertical ? pt : pl;
    const side = vertical ? pl : pt;
    for (let i = 0; i <= n; i++) ref[o + i] = main[i];
    if (angle < 0) {
      const lo = (n * angle) >> 5;
      if (lo < -1) {
        const inv = INV_ANGLE[mode];
        for (let i = lo; i <= -1; i++) ref[o + i] = side[(i * inv + 128) >> 8];
      }
    } else {
      for (let i = n + 1; i <= 2 * n; i++) ref[o + i] = main[i];
    }
    for (let j = 0; j < n; j++) {
      const pos = (j + 1) * angle;
      const idx = pos >> 5;
      const fact = pos & 31;
      for (let i = 0; i < n; i++) {
        const a = ref[o + i + idx + 1];
        const v = fact ? ((32 - fact) * a + fact * ref[o + i + idx + 2] + 16) >> 5 : a;
        if (vertical) plane[(y0 + j) * stride + x0 + i] = v;
        else plane[(y0 + i) * stride + x0 + j] = v;
      }
    }
    if (c === 0 && n < 32) {
      if (mode === 26) {
        for (let y = 0; y < n; y++) {
          const v = pt[1] + ((pl[1 + y] - pl[0]) >> 1);
          plane[(y0 + y) * stride + x0] = v < 0 ? 0 : v > maxV ? maxV : v;
        }
      } else if (mode === 10) {
        for (let x = 0; x < n; x++) {
          const v = pl[1] + ((pt[1 + x] - pt[0]) >> 1);
          plane[y0 * stride + x0 + x] = v < 0 ? 0 : v > maxV ? maxV : v;
        }
      }
    }
  }
}

// ------------------------------------------------------------------ in-loop filters

function deblock(pic: Picture): void {
  const sps = pic.sps;
  const pps = pic.pps;
  const w4 = pic.w4;
  const flags = pic.blockFlags;
  const y = pic.planes[0];
  const stride = pic.w;
  const maxY = (1 << sps.bitDepthY) - 1;
  const maxC = (1 << sps.bitDepthC) - 1;
  const scaleY = 1 << (sps.bitDepthY - 8);
  const scaleC = 1 << (sps.bitDepthC - 8);

  // Whether the edge between block p and block q (4×4 indices) is filtered at all.
  const edgeAllowed = (px: number, py: number, qx: number, qy: number): SliceHeader | null => {
    const ctbQ = pic.ctbAddrOf(qx << 2, qy << 2);
    const ctbP = pic.ctbAddrOf(px << 2, py << 2);
    const shQ = pic.slices[pic.ctbSlice[ctbQ]];
    if (!shQ || shQ.deblockingDisabled) return null;
    if (ctbP !== ctbQ) {
      if (pic.ctbSliceAddr[ctbP] !== pic.ctbSliceAddr[ctbQ] && !shQ.loopFilterAcrossSlices) {
        return null;
      }
      if (
        !pps.loopFilterAcrossTiles &&
        pic.tileId[pic.rsToTs[ctbP]] !== pic.tileId[pic.rsToTs[ctbQ]]
      ) {
        return null;
      }
    }
    return shQ;
  };

  const lumaEdge = (vertical: boolean) => {
    for (let by = 0; by < pic.h4; by++) {
      for (let bx = 0; bx < w4; bx++) {
        if (vertical ? bx === 0 || bx & 1 : by === 0 || by & 1) continue;
        if (!(flags[by * w4 + bx] & (vertical ? 1 : 2))) continue;
        const px = vertical ? bx - 1 : bx;
        const py = vertical ? by : by - 1;
        const sh = edgeAllowed(px, py, bx, by);
        if (!sh) continue;
        const qpQ = pic.qp[by * w4 + bx];
        const qpP = pic.qp[py * w4 + px];
        const qPL = (qpQ + qpP + 1) >> 1;
        const beta = BETA_TABLE[Math.min(51, Math.max(0, qPL + sh.betaOffsetDiv2 * 2))] * scaleY;
        const tc = TC_TABLE[Math.min(53, Math.max(0, qPL + 2 + sh.tcOffsetDiv2 * 2))] * scaleY;
        if (tc === 0 && beta === 0) continue;
        const noP = (flags[py * w4 + px] & 4) !== 0;
        const noQ = (flags[by * w4 + bx] & 4) !== 0;
        // Sample addressing: base = q0 of line k, step = distance across the edge.
        const along = vertical ? stride : 1;
        const across = vertical ? 1 : stride;
        const origin = (by << 2) * stride + (bx << 2);
        const s = (k: number, i: number) => y[origin + k * along + i * across];
        const dp0 = Math.abs(s(0, -3) - 2 * s(0, -2) + s(0, -1));
        const dp3 = Math.abs(s(3, -3) - 2 * s(3, -2) + s(3, -1));
        const dq0 = Math.abs(s(0, 2) - 2 * s(0, 1) + s(0, 0));
        const dq3 = Math.abs(s(3, 2) - 2 * s(3, 1) + s(3, 0));
        const dpq0 = dp0 + dq0;
        const dpq3 = dp3 + dq3;
        const dp = dp0 + dp3;
        const dq = dq0 + dq3;
        const d = dpq0 + dpq3;
        if (d >= beta) continue;
        const dSam = (k: number, dpq: number) =>
          2 * dpq < beta >> 2 &&
          Math.abs(s(k, -4) - s(k, -1)) + Math.abs(s(k, 0) - s(k, 3)) < beta >> 3 &&
          Math.abs(s(k, -1) - s(k, 0)) < (5 * tc + 1) >> 1;
        const strong = dSam(0, dpq0) && dSam(3, dpq3);
        const dEp = dp < (beta + (beta >> 1)) >> 3;
        const dEq = dq < (beta + (beta >> 1)) >> 3;
        for (let k = 0; k < 4; k++) {
          const at = origin + k * along;
          const p0 = y[at - across];
          const p1 = y[at - 2 * across];
          const p2 = y[at - 3 * across];
          const p3 = y[at - 4 * across];
          const q0 = y[at];
          const q1 = y[at + across];
          const q2 = y[at + 2 * across];
          const q3 = y[at + 3 * across];
          if (strong) {
            const t2 = 2 * tc;
            const clip = (v: number, ref: number) =>
              v < ref - t2 ? ref - t2 : v > ref + t2 ? ref + t2 : v;
            if (!noP) {
              y[at - across] = clip((p2 + 2 * p1 + 2 * p0 + 2 * q0 + q1 + 4) >> 3, p0);
              y[at - 2 * across] = clip((p2 + p1 + p0 + q0 + 2) >> 2, p1);
              y[at - 3 * across] = clip((2 * p3 + 3 * p2 + p1 + p0 + q0 + 4) >> 3, p2);
            }
            if (!noQ) {
              y[at] = clip((p1 + 2 * p0 + 2 * q0 + 2 * q1 + q2 + 4) >> 3, q0);
              y[at + across] = clip((p0 + q0 + q1 + q2 + 2) >> 2, q1);
              y[at + 2 * across] = clip((p0 + q0 + q1 + 3 * q2 + 2 * q3 + 4) >> 3, q2);
            }
          } else {
            let delta = (9 * (q0 - p0) - 3 * (q1 - p1) + 8) >> 4;
            if (Math.abs(delta) >= tc * 10) continue;
            delta = delta < -tc ? -tc : delta > tc ? tc : delta;
            const c1 = (v: number) => (v < 0 ? 0 : v > maxY ? maxY : v);
            const half = tc >> 1;
            if (!noP) {
              y[at - across] = c1(p0 + delta);
              if (dEp) {
                let dP = (((p2 + p0 + 1) >> 1) - p1 + delta) >> 1;
                dP = dP < -half ? -half : dP > half ? half : dP;
                y[at - 2 * across] = c1(p1 + dP);
              }
            }
            if (!noQ) {
              y[at] = c1(q0 - delta);
              if (dEq) {
                let dQ = (((q2 + q0 + 1) >> 1) - q1 - delta) >> 1;
                dQ = dQ < -half ? -half : dQ > half ? half : dQ;
                y[at + across] = c1(q1 + dQ);
              }
            }
          }
        }
      }
    }
  };

  const chromaEdge = (vertical: boolean) => {
    const cw = pic.cw;
    // Chroma edges lie on an 8-sample chroma grid, i.e. every 16 luma samples; each
    // segment covers 4 chroma lines = 8 luma lines = two 4×4 luma blocks.
    for (let by = 0; by < pic.h4; by += vertical ? 2 : 4) {
      for (let bx = 0; bx < w4; bx += vertical ? 4 : 2) {
        if (vertical ? bx === 0 : by === 0) continue;
        if (!(flags[by * w4 + bx] & (vertical ? 1 : 2))) continue;
        const px = vertical ? bx - 1 : bx;
        const py = vertical ? by : by - 1;
        const sh = edgeAllowed(px, py, bx, by);
        if (!sh) continue;
        const qpQ = pic.qp[by * w4 + bx];
        const qpP = pic.qp[py * w4 + px];
        const noP = (flags[py * w4 + px] & 4) !== 0;
        const noQ = (flags[by * w4 + bx] & 4) !== 0;
        const along = vertical ? cw : 1;
        const across = vertical ? 1 : cw;
        const origin = (by << 1) * cw + (bx << 1);
        const lines = Math.min(4, vertical ? pic.ch - (by << 1) : cw - (bx << 1));
        for (let comp = 1; comp <= 2; comp++) {
          const plane = pic.planes[comp];
          const offset = comp === 1 ? pps.cbQpOffset : pps.crQpOffset;
          const qpC = chromaQpMapping(((qpQ + qpP + 1) >> 1) + offset);
          const tc = TC_TABLE[Math.min(53, Math.max(0, qpC + 2 + sh.tcOffsetDiv2 * 2))] * scaleC;
          if (tc === 0) continue;
          for (let k = 0; k < lines; k++) {
            const at = origin + k * along;
            const p0 = plane[at - across];
            const p1 = plane[at - 2 * across];
            const q0 = plane[at];
            const q1 = plane[at + across];
            let delta = (((q0 - p0) << 2) + p1 - q1 + 4) >> 3;
            delta = delta < -tc ? -tc : delta > tc ? tc : delta;
            if (!noP) {
              const v = p0 + delta;
              plane[at - across] = v < 0 ? 0 : v > maxC ? maxC : v;
            }
            if (!noQ) {
              const v = q0 - delta;
              plane[at] = v < 0 ? 0 : v > maxC ? maxC : v;
            }
          }
        }
      }
    }
  };

  lumaEdge(true);
  if (sps.chromaFormat) chromaEdge(true);
  lumaEdge(false);
  if (sps.chromaFormat) chromaEdge(false);
}

const SAO_EO = [
  [-1, 0, 1, 0],
  [0, -1, 0, 1],
  [-1, -1, 1, 1],
  [1, -1, -1, 1],
];

function applySao(pic: Picture): void {
  const sps = pic.sps;
  const comps = sps.chromaFormat ? 3 : 1;
  for (let c = 0; c < comps; c++) {
    let used = false;
    for (let rs = 0; rs < pic.ctbCount && !used; rs++) if (pic.sao[rs * 18 + c * 6]) used = true;
    if (!used) continue;
    const plane = pic.planes[c];
    const src = plane.slice();
    const pw = c === 0 ? pic.w : pic.cw;
    const ph = c === 0 ? pic.h : pic.ch;
    const sub = c === 0 ? 0 : 1;
    const ctb = pic.ctbSize >> sub;
    const bitDepth = c === 0 ? sps.bitDepthY : sps.bitDepthC;
    const maxV = (1 << bitDepth) - 1;
    const bandShift = bitDepth - 5;
    const band = new Int32Array(32);
    for (let rs = 0; rs < pic.ctbCount; rs++) {
      const o = rs * 18 + c * 6;
      const type = pic.sao[o];
      if (!type) continue;
      const sh = pic.slices[pic.ctbSlice[rs]];
      // A merged CTB copies all parameters, but SAO runs only where its slice enables it.
      if (!sh || (c === 0 ? !sh.saoLuma : !sh.saoChroma)) continue;
      const x0 = (rs % pic.widthCtbs) * ctb;
      const y0 = Math.floor(rs / pic.widthCtbs) * ctb;
      const x1 = Math.min(x0 + ctb, pw);
      const y1 = Math.min(y0 + ctb, ph);
      if (type === 1) {
        band.fill(0);
        for (let k = 0; k < 4; k++) band[(k + pic.sao[o + 1]) & 31] = pic.sao[o + 2 + k];
      }
      const noFilter = pic.hasNoFilter;
      if (type === 1) {
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            if (noFilter && pic.blockFlags[((y << sub) >> 2) * pic.w4 + ((x << sub) >> 2)] & 4)
              continue;
            const v = src[y * pw + x];
            const offset = band[v >> bandShift];
            if (offset) {
              const r = v + offset;
              plane[y * pw + x] = r < 0 ? 0 : r > maxV ? maxV : r;
            }
          }
        }
        continue;
      }
      const [hx0, vy0, hx1, vy1] = SAO_EO[pic.sao[o + 1] & 3];
      // Offsets by raw edge index 2 + sign(v − a) + sign(v − b): 0 → 1, 1 → 2, 2 → none, 3, 4.
      const e0 = pic.sao[o + 2];
      const e1 = pic.sao[o + 3];
      const e3 = pic.sao[o + 4];
      const e4 = pic.sao[o + 5];
      const crossCheck = !sh.loopFilterAcrossSlices || !pic.pps.loopFilterAcrossTiles;
      // Samples whose neighbour falls outside the picture stay as they are.
      const ys = Math.max(y0, -Math.min(vy0, vy1));
      const ye = Math.min(y1, ph - Math.max(vy0, vy1));
      const xs = Math.max(x0, -Math.min(hx0, hx1));
      const xe = Math.min(x1, pw - Math.max(hx0, hx1));
      const da = vy0 * pw + hx0;
      const db = vy1 * pw + hx1;
      for (let y = ys; y < ye; y++) {
        for (let x = xs; x < xe; x++) {
          if (noFilter && pic.blockFlags[((y << sub) >> 2) * pic.w4 + ((x << sub) >> 2)] & 4)
            continue;
          const at = y * pw + x;
          const v = src[at];
          const a = src[at + da];
          const b = src[at + db];
          const edge = (v > a ? 1 : v < a ? -1 : 0) + (v > b ? 1 : v < b ? -1 : 0);
          if (edge === 0) continue;
          const offset = edge === -2 ? e0 : edge === -1 ? e1 : edge === 1 ? e3 : e4;
          if (!offset) continue;
          if (crossCheck) {
            const xl = x << sub;
            const yl = y << sub;
            if (!saoNeighbourOk(pic, xl, yl, (x + hx0) << sub, (y + vy0) << sub)) continue;
            if (!saoNeighbourOk(pic, xl, yl, (x + hx1) << sub, (y + vy1) << sub)) continue;
          }
          const r = v + offset;
          plane[at] = r < 0 ? 0 : r > maxV ? maxV : r;
        }
      }
    }
  }
}

/** SAO must not reach across a slice or tile boundary where filtering across it is off. */
function saoNeighbourOk(pic: Picture, x: number, y: number, xN: number, yN: number): boolean {
  const ctbC = pic.ctbAddrOf(x, y);
  const ctbN = pic.ctbAddrOf(xN, yN);
  if (ctbC === ctbN) return true;
  if (pic.ctbSliceAddr[ctbC] !== pic.ctbSliceAddr[ctbN]) {
    const shC = pic.slices[pic.ctbSlice[ctbC]];
    const shN = pic.slices[pic.ctbSlice[ctbN]];
    const zC = pic.zs[(y >> 2) * pic.w4 + (x >> 2)];
    const zN = pic.zs[(yN >> 2) * pic.w4 + (xN >> 2)];
    if (zN < zC && !shC?.loopFilterAcrossSlices) return false;
    if (zC < zN && !shN?.loopFilterAcrossSlices) return false;
  }
  if (
    !pic.pps.loopFilterAcrossTiles &&
    pic.tileId[pic.rsToTs[ctbC]] !== pic.tileId[pic.rsToTs[ctbN]]
  ) {
    return false;
  }
  return true;
}

// ------------------------------------------------------------------ entry point

/** NAL units of an `hvcC` box payload (ISO/IEC 14496-15 §8.3.3). */
function configNals(config: Uint8Array): { nals: Uint8Array[]; lengthSize: number } {
  if (config.length < 23) throw new HevcError("hvcC box is too short");
  const lengthSize = (config[21] & 3) + 1;
  const arrays = config[22];
  const nals: Uint8Array[] = [];
  let p = 23;
  for (let a = 0; a < arrays && p + 3 <= config.length; a++) {
    const count = (config[p + 1] << 8) | config[p + 2];
    p += 3;
    for (let i = 0; i < count && p + 2 <= config.length; i++) {
      const len = (config[p] << 8) | config[p + 1];
      p += 2;
      if (p + len > config.length) throw new HevcError("hvcC box is truncated");
      nals.push(config.subarray(p, p + len));
      p += len;
    }
  }
  return { nals, lengthSize };
}

function parseSliceHeader(
  rbsp: Uint8Array,
  nalType: number,
  spsMap: Map<number, Sps>,
  ppsMap: Map<number, Pps>,
  pic: Picture | null,
): { sh: Omit<SliceHeader, "index">; first: boolean; pps: Pps; sps: Sps } {
  const r = new BitReader(rbsp, 2);
  const first = r.bit() === 1;
  if (nalType >= 16 && nalType <= 23) r.bit(); // no_output_of_prior_pics_flag
  const pps = ppsMap.get(r.ue());
  if (!pps) throw new HevcError("Slice refers to a missing PPS");
  const sps = spsMap.get(pps.spsId);
  if (!sps) throw new HevcError("PPS refers to a missing SPS");
  let dependent = false;
  let address = 0;
  if (!first) {
    if (pps.dependentSlicesEnabled) dependent = r.bit() === 1;
    const ctbs =
      Math.ceil(sps.width / (1 << sps.ctbLog2)) * Math.ceil(sps.height / (1 << sps.ctbLog2));
    address = r.u(Math.ceil(Math.log2(ctbs)));
  }
  const prev = pic?.slices[pic.slices.length - 1];
  if (dependent && !prev) throw new HevcError("Dependent slice without a preceding slice");
  const sh: Omit<SliceHeader, "index"> = {
    segmentAddress: address,
    sliceAddrRs: dependent && prev ? prev.sliceAddrRs : address,
    dependent,
    saoLuma: prev?.saoLuma ?? false,
    saoChroma: prev?.saoChroma ?? false,
    qp: prev?.qp ?? pps.initQp,
    cbQpOffset: prev?.cbQpOffset ?? 0,
    crQpOffset: prev?.crQpOffset ?? 0,
    deblockingDisabled: prev?.deblockingDisabled ?? pps.deblockingDisabled,
    betaOffsetDiv2: prev?.betaOffsetDiv2 ?? pps.betaOffsetDiv2,
    tcOffsetDiv2: prev?.tcOffsetDiv2 ?? pps.tcOffsetDiv2,
    loopFilterAcrossSlices: prev?.loopFilterAcrossSlices ?? pps.loopFilterAcrossSlices,
    dataOffset: 0,
  };
  if (!dependent) {
    r.skip(pps.numExtraSliceHeaderBits);
    const sliceType = r.ue();
    if (sliceType !== 2)
      throw new HevcError("Only intra-coded (I) slices are supported", "unsupported");
    if (pps.outputFlagPresent) r.bit();
    if (nalType !== 19 && nalType !== 20) {
      r.skip(sps.log2MaxPocLsb);
      const spsRps = r.bit();
      if (!spsRps) {
        parseShortTermRps(r, sps.numShortTermRps, sps.numShortTermRps, sps.numDeltaPocs);
      } else if (sps.numShortTermRps > 1) {
        r.skip(Math.ceil(Math.log2(sps.numShortTermRps)));
      }
      if (sps.longTermRefsPresent) {
        const numLtSps = sps.numLongTermRefsSps > 0 ? r.ue() : 0;
        const numLtPics = r.ue();
        for (let i = 0; i < numLtSps + numLtPics; i++) {
          if (i < numLtSps) {
            if (sps.numLongTermRefsSps > 1) r.skip(Math.ceil(Math.log2(sps.numLongTermRefsSps)));
          } else {
            r.skip(sps.log2MaxPocLsb + 1);
          }
          if (r.bit()) r.ue();
        }
      }
      if (sps.temporalMvpEnabled) r.bit();
    }
    sh.saoLuma = false;
    sh.saoChroma = false;
    if (sps.saoEnabled) {
      sh.saoLuma = r.bit() === 1;
      if (sps.chromaFormat) sh.saoChroma = r.bit() === 1;
    }
    sh.qp = pps.initQp + r.se();
    if (sh.qp < -6 * (sps.bitDepthY - 8) || sh.qp > 51)
      throw new HevcError("Slice QP out of range");
    sh.cbQpOffset = 0;
    sh.crQpOffset = 0;
    if (pps.sliceChromaQpOffsetsPresent) {
      sh.cbQpOffset = r.se();
      sh.crQpOffset = r.se();
    }
    let override = false;
    if (pps.deblockingOverrideEnabled) override = r.bit() === 1;
    sh.deblockingDisabled = pps.deblockingDisabled;
    sh.betaOffsetDiv2 = pps.betaOffsetDiv2;
    sh.tcOffsetDiv2 = pps.tcOffsetDiv2;
    if (override) {
      sh.deblockingDisabled = r.bit() === 1;
      if (!sh.deblockingDisabled) {
        sh.betaOffsetDiv2 = r.se();
        sh.tcOffsetDiv2 = r.se();
      }
    }
    sh.loopFilterAcrossSlices = pps.loopFilterAcrossSlices;
    if (pps.loopFilterAcrossSlices && (sh.saoLuma || sh.saoChroma || !sh.deblockingDisabled)) {
      sh.loopFilterAcrossSlices = r.bit() === 1;
    }
  }
  if (pps.tilesEnabled || pps.entropySync) {
    const entries = r.ue();
    if (entries > 0) {
      const bits = r.ue() + 1;
      if (bits > 32) throw new HevcError("Invalid entry point offsets");
      r.skip(entries * bits);
    }
  }
  if (pps.sliceHeaderExtension) r.skip(r.ue() * 8);
  // byte_alignment(): a 1 bit, then zeros.
  r.bit();
  r.byteAlign();
  sh.dataOffset = r.pos >> 3;
  return { sh, first, pps, sps };
}

/**
 * Decodes the first picture of an HEVC elementary stream as stored in HEIF: `config` is
 * the payload of the item's `hvcC` property, `data` the item's length-prefixed NAL units.
 */
export function decodeHevcPicture(config: Uint8Array, data: Uint8Array): HevcPicture {
  const { nals: configList, lengthSize } = configNals(config);
  const nals = [...configList];
  for (let p = 0; p + lengthSize <= data.length; ) {
    let len = 0;
    for (let i = 0; i < lengthSize; i++) len = len * 256 + data[p + i];
    p += lengthSize;
    if (len === 0) continue;
    if (p + len > data.length) throw new HevcError("Image data is truncated");
    nals.push(data.subarray(p, p + len));
    p += len;
  }

  const spsMap = new Map<number, Sps>();
  const ppsMap = new Map<number, Pps>();
  let pic: Picture | null = null;
  const wppStore = new Uint8Array(CTX_COUNT);
  const dsStore = new Uint8Array(CTX_COUNT);
  const dsValid = { ok: false };
  let decodedCtbs = false;

  for (const nal of nals) {
    if (nal.length < 2) continue;
    const type = (nal[0] >> 1) & 0x3f;
    const layer = ((nal[0] & 1) << 5) | (nal[1] >> 3);
    if (layer !== 0) continue;
    if (type === NAL_SPS) {
      const sps = parseSps(nalToRbsp(nal));
      spsMap.set(sps.id, sps);
    } else if (type === NAL_PPS) {
      const pps = parsePps(nalToRbsp(nal));
      ppsMap.set(pps.id, pps);
    } else if (type <= 9 || (type >= 16 && type <= 21)) {
      const rbsp = nalToRbsp(nal);
      const { sh, first, pps, sps } = parseSliceHeader(rbsp, type, spsMap, ppsMap, pic);
      if (first && decodedCtbs) break; // the next picture starts — a still image needs one
      if (!pic) {
        if (!first) throw new HevcError("The first slice of the picture is missing");
        pic = new Picture(sps, pps);
      }
      const header: SliceHeader = { ...sh, index: pic.slices.length };
      pic.slices.push(header);
      new SliceDecoder(pic, header, rbsp).decode(wppStore, dsStore, dsValid);
      decodedCtbs = true;
    }
  }
  if (!pic) throw new HevcError("No picture data in the image item");
  for (let rs = 0; rs < pic.ctbCount; rs++) {
    if (pic.ctbSlice[rs] < 0) throw new HevcError("Picture is incomplete");
  }

  deblock(pic);
  applySao(pic);

  const sps = pic.sps;
  const width = pic.w - sps.confLeft - sps.confRight;
  const height = pic.h - sps.confTop - sps.confBottom;
  if (width <= 0 || height <= 0) throw new HevcError("Invalid conformance window");
  const crop = (
    plane: Uint16Array,
    stride: number,
    x: number,
    yy: number,
    w: number,
    h: number,
  ) => {
    if (x === 0 && yy === 0 && w === stride && plane.length === w * h) return plane;
    const out = new Uint16Array(w * h);
    for (let j = 0; j < h; j++)
      out.set(plane.subarray((yy + j) * stride + x, (yy + j) * stride + x + w), j * w);
    return out;
  };
  const yPlane = crop(pic.planes[0], pic.w, sps.confLeft, sps.confTop, width, height);
  let cb: Uint16Array | null = null;
  let cr: Uint16Array | null = null;
  if (sps.chromaFormat) {
    const cw = (width + 1) >> 1;
    const chh = (height + 1) >> 1;
    cb = crop(pic.planes[1], pic.cw, sps.confLeft >> 1, sps.confTop >> 1, cw, chh);
    cr = crop(pic.planes[2], pic.cw, sps.confLeft >> 1, sps.confTop >> 1, cw, chh);
  }
  return {
    width,
    height,
    chromaFormat: sps.chromaFormat,
    bitDepthY: sps.bitDepthY,
    bitDepthC: sps.bitDepthC,
    y: yPlane,
    cb,
    cr,
    colour: sps.colour,
  };
}
