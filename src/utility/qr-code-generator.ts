/**
 * QR code encoder (ISO/IEC 18004), versions 1-40, error correction levels L, M, Q and H, byte
 * mode with UTF-8 text. Chooses the version, adds Reed-Solomon error correction, places and masks
 * the modules and returns the module matrix. Also builds the Wi-Fi, contact (vCard) and e-mail
 * payloads scanners act on, and checks whether a colour pair is likely to scan.
 */

export type QrEcLevel = "L" | "M" | "Q" | "H";

/** Levels from the weakest to the strongest. */
export const QR_EC_LEVELS: readonly QrEcLevel[] = ["L", "M", "Q", "H"];

/**
 * Share of codewords each level can restore, as DENSO WAVE gives it (approximate figures:
 * https://www.qrcode.com/en/about/error_correction.html).
 */
export const QR_EC_RECOVERY: Record<QrEcLevel, number> = { L: 7, M: 15, Q: 25, H: 30 };

export type QrErrorCode = "too-long";

export interface QrCodeResult {
  matrix: boolean[][];
  version: number;
  size: number;
  /** English message, kept for older callers; use `errorCode` to show your own words. */
  error: string | null;
  errorCode: QrErrorCode | null;
  /** The level actually used: the requested one, raised when it fits the same version for free. */
  ecLevel: QrEcLevel;
  /** UTF-8 length of the text. */
  bytes: number;
  /** Bytes the chosen version holds at the chosen level. */
  capacity: number;
  /** Largest text the requested level can take at all (version 40). */
  maxBytes: number;
  /** Data mask 0-7 picked by the penalty rules. */
  mask: number;
}

export interface QrOptions {
  /** Lowest acceptable level; default M. */
  ecLevel?: QrEcLevel;
  /** Raise the level while the code stays the same size; default true. */
  boost?: boolean;
  /** Smallest version to use, 1-40; default 1 (a centre logo needs 2, see the mount). */
  minVersion?: number;
}

export const QR_MIN_VERSION = 1;
export const QR_MAX_VERSION = 40;

// Format-information bits of each level (ISO 18004 table 12).
const EC_FORMAT_BITS: Record<QrEcLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };

// ISO 18004 table 9: error correction codewords per block, index = version (0 unused).
const EC_PER_BLOCK: Record<QrEcLevel, number[]> = {
  L: [
    0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30,
    30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  M: [
    0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28,
    28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  ],
  Q: [
    0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30,
    30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  H: [
    0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
};

// ISO 18004 table 9: number of error correction blocks, index = version.
const EC_BLOCKS: Record<QrEcLevel, number[]> = {
  L: [
    0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14,
    15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25,
  ],
  M: [
    0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25,
    26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
  ],
  Q: [
    0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34,
    34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68,
  ],
  H: [
    0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37,
    40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81,
  ],
};

// GF(256) tables for Reed-Solomon
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(function initGF() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
    x &= 0xff;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function gfPow(x: number, power: number): number {
  return GF_EXP[(GF_LOG[x] * power) % 255];
}

/**
 * Generator polynomial (x - α^0)(x - α^1)…(x - α^(degree-1)), coefficients
 * low-to-high: g[j] is the coefficient of x^j and g[degree] = 1.
 */
function rsGeneratorPoly(degree: number): Uint8Array {
  const g = new Uint8Array(degree + 1);
  g[0] = 1;
  for (let i = 0; i < degree; i++) {
    const root = gfPow(2, i);
    for (let j = i + 1; j > 0; j--) {
      g[j] = g[j - 1] ^ gfMul(g[j], root);
    }
    g[0] = gfMul(g[0], root);
  }
  return g;
}

const GEN_CACHE = new Map<number, Uint8Array>();

/**
 * Reed–Solomon error-correction codewords: the remainder of data(x)·x^ecLen
 * divided by the generator. The message is high-to-low (result[i] is the
 * highest remaining term), so the generator is walked from its leading
 * coefficient g[ecLen] down to g[0].
 */
export function rsEncode(data: Uint8Array, ecLen: number): Uint8Array {
  let gen = GEN_CACHE.get(ecLen);
  if (!gen) {
    gen = rsGeneratorPoly(ecLen);
    GEN_CACHE.set(ecLen, gen);
  }
  const result = new Uint8Array(data.length + ecLen);
  result.set(data);
  for (let i = 0; i < data.length; i++) {
    const c = result[i];
    if (c !== 0) {
      for (let j = 0; j <= ecLen; j++) {
        result[i + j] ^= gfMul(gen[ecLen - j], c);
      }
    }
  }
  return result.slice(data.length);
}

/** Alignment pattern centre coordinates of a version (ISO 18004 annex E). */
export function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const out = [6];
  for (let pos = version * 4 + 10; out.length < count; pos -= step) out.splice(1, 0, pos);
  return out;
}

/** Modules left for data and error correction once the function patterns are drawn. */
function rawDataModules(version: number): number {
  let n = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (version >= 7) n -= 36;
  }
  return n;
}

/** Data codewords of a version at a level. */
export function dataCodewords(version: number, level: QrEcLevel): number {
  return (
    Math.floor(rawDataModules(version) / 8) -
    EC_PER_BLOCK[level][version] * EC_BLOCKS[level][version]
  );
}

/** Byte-mode capacity: 4 mode bits, an 8-bit (v1-9) or 16-bit (v10-40) count, 8 bits a byte. */
export function qrCapacity(version: number, level: QrEcLevel): number {
  const countBits = version <= 9 ? 8 : 16;
  return Math.floor((dataCodewords(version, level) * 8 - 4 - countBits) / 8);
}

/** The most bytes a code can hold: version 40, level L. */
export const QR_MAX_BYTES = qrCapacity(QR_MAX_VERSION, "L");

/** UTF-8 bytes of a string; a lone surrogate becomes U+FFFD, as TextEncoder does. */
export function toUtf8(str: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const lo = str.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (lo - 0xdc00) + 0x10000;
        i++;
      } else code = 0xfffd;
    } else if (code >= 0xdc00 && code <= 0xdfff) code = 0xfffd;
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return bytes;
}

export function utf8Length(str: string): number {
  return toUtf8(str).length;
}

function pushBits(arr: number[], val: number, len: number): void {
  for (let i = len - 1; i >= 0; i--) arr.push((val >> i) & 1);
}

function bitsToBytes(bits: number[]): Uint8Array {
  const bytes = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bytes.length; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | (bits[i * 8 + j] ?? 0);
    bytes[i] = b;
  }
  return bytes;
}

function setMod(
  m: number[][],
  func: boolean[][],
  r: number,
  c: number,
  val: number,
  isFunc: boolean,
): void {
  m[r][c] = val;
  func[r][c] = isFunc;
}

function placeFinderPattern(m: number[][], func: boolean[][], row: number, col: number): void {
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      const dark =
        r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
      setMod(m, func, row + r, col + c, dark ? 1 : 0, true);
    }
  }
}

function placeAlignmentPattern(m: number[][], func: boolean[][], r: number, c: number): void {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
      setMod(m, func, r + dr, c + dc, dark ? 1 : 0, true);
    }
  }
}

/** Alignment patterns are skipped only where they would overlap a finder pattern. */
function skipAlignment(r: number, c: number, size: number): boolean {
  return (r <= 8 && c <= 8) || (r <= 8 && c >= size - 8) || (r >= size - 8 && c <= 8);
}

/** 18-bit version information (ISO/IEC 18004 §7.10): 6-bit version + BCH(18,6) remainder. */
function versionInfo(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | (rem & 0xfff);
}

/** Both 6×3 version-information blocks, required from version 7 up. */
function placeVersionInfo(m: number[][], func: boolean[][], version: number, size: number): void {
  if (version < 7) return;
  const bits = versionInfo(version);
  for (let i = 0; i < 18; i++) {
    const bit = (bits >> i) & 1;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setMod(m, func, b, a, bit, true); // top-right block
    setMod(m, func, a, b, bit, true); // bottom-left block
  }
}

/** 15-bit format information: 2 level bits + 3 mask bits + BCH(15,5), XOR 0x5412. */
function formatInfo(level: QrEcLevel, mask: number): number {
  const data = (EC_FORMAT_BITS[level] << 3) | mask;
  let poly = data << 10;
  for (let i = 14; i >= 10; i--) {
    if (poly & (1 << i)) poly ^= 0x537 << (i - 10);
  }
  return ((data << 10) | (poly & 0x3ff)) ^ 0x5412;
}

const FORMAT_POSITIONS: Array<[number, number]> = [
  [8, 0],
  [8, 1],
  [8, 2],
  [8, 3],
  [8, 4],
  [8, 5],
  [8, 7],
  [8, 8],
  [7, 8],
  [5, 8],
  [4, 8],
  [3, 8],
  [2, 8],
  [1, 8],
  [0, 8],
];

function writeFormatInfo(m: number[][], level: QrEcLevel, maskId: number, size: number): void {
  const bits = formatInfo(level, maskId);
  // Around top-left finder
  for (let i = 0; i < 15; i++) {
    const [r, c] = FORMAT_POSITIONS[i];
    m[r][c] = (bits >> (14 - i)) & 1;
  }
  // Second copy: bits 0–7 along the top-right, bits 8–14 down the bottom-left
  for (let i = 0; i < 8; i++) {
    m[8][size - 1 - i] = (bits >> i) & 1;
  }
  for (let i = 8; i < 15; i++) {
    m[size - 15 + i][8] = (bits >> i) & 1;
  }
}

function maskFn(maskId: number, r: number, c: number): boolean {
  switch (maskId) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function applyMask(m: number[][], func: boolean[][], maskId: number, size: number): void {
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!func[r][c] && maskFn(maskId, r, c)) m[r][c] ^= 1;
    }
  }
}

function calcPenalty(m: number[][], size: number): number {
  let penalty = 0;

  // Rule 1: runs of 5+ same color in rows and columns
  for (let r = 0; r < size; r++) {
    for (let isCol = 0; isCol < 2; isCol++) {
      let run = 1;
      let cur = isCol ? m[0][r] : m[r][0];
      for (let i = 1; i < size; i++) {
        const val = isCol ? m[i][r] : m[r][i];
        if (val === cur) {
          run++;
          if (run === 5) penalty += 3;
          else if (run > 5) penalty += 1;
        } else {
          cur = val;
          run = 1;
        }
      }
    }
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = m[r][c];
      if (m[r][c + 1] === v && m[r + 1][c] === v && m[r + 1][c + 1] === v) penalty += 3;
    }
  }

  // Rule 3: finder-like patterns
  const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  for (let r = 0; r < size; r++) {
    for (let isCol = 0; isCol < 2; isCol++) {
      for (let c = 0; c <= size - 11; c++) {
        let m1 = true;
        let m2 = true;
        for (let k = 0; k < 11 && (m1 || m2); k++) {
          const v = isCol ? m[c + k][r] : m[r][c + k];
          if (v !== p1[k]) m1 = false;
          if (v !== p2[k]) m2 = false;
        }
        if (m1) penalty += 40;
        if (m2) penalty += 40;
      }
    }
  }

  // Rule 4: dark module ratio
  let dark = 0;
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (m[r][c]) dark++;
  const pct = (dark * 100) / (size * size);
  penalty += Math.floor(Math.abs(pct - 50) / 5) * 10;

  return penalty;
}

function emptyResult(level: QrEcLevel, bytes: number): QrCodeResult {
  return {
    matrix: [],
    version: 0,
    size: 0,
    error: null,
    errorCode: null,
    ecLevel: level,
    bytes,
    capacity: 0,
    maxBytes: qrCapacity(QR_MAX_VERSION, level),
    mask: 0,
  };
}

/** Smallest version 1-40 that holds `bytes` at `level`, or 0 when none does. */
export function fitVersion(bytes: number, level: QrEcLevel, minVersion = QR_MIN_VERSION): number {
  const from = Math.min(QR_MAX_VERSION, Math.max(QR_MIN_VERSION, Math.floor(minVersion) || 1));
  for (let v = from; v <= QR_MAX_VERSION; v++) {
    if (bytes <= qrCapacity(v, level)) return v;
  }
  return 0;
}

export function generateQrCode(text: string, options: QrOptions = {}): QrCodeResult {
  const requested: QrEcLevel = options.ecLevel ?? "M";
  if (!text) return emptyResult(requested, 0);

  const bytes = toUtf8(text);
  const version = fitVersion(bytes.length, requested, options.minVersion);
  if (version === 0) {
    const r = emptyResult(requested, bytes.length);
    r.errorCode = "too-long";
    r.error = `Text too long: ${bytes.length} bytes, the most a QR code holds at level ${requested} is ${r.maxBytes} bytes`;
    return r;
  }

  // A stronger level is free while the text still fits the same version.
  let level = requested;
  if (options.boost !== false) {
    for (const l of QR_EC_LEVELS.slice(QR_EC_LEVELS.indexOf(requested) + 1)) {
      if (bytes.length <= qrCapacity(version, l)) level = l;
    }
  }

  const totalData = dataCodewords(version, level);
  const ecPerBlock = EC_PER_BLOCK[level][version];
  const numBlocks = EC_BLOCKS[level][version];
  const rawCodewords = Math.floor(rawDataModules(version) / 8);

  // Build data bitstream
  const bits: number[] = [];
  pushBits(bits, 0b0100, 4); // byte mode
  pushBits(bits, bytes.length, version <= 9 ? 8 : 16); // char count
  for (const b of bytes) pushBits(bits, b, 8);
  const termLen = Math.min(4, totalData * 8 - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (bits.length < totalData * 8) pushBits(bits, padBytes[pi++ % 2], 8);

  const dataBytes = bitsToBytes(bits);

  // Blocks: the short ones come first, the long ones carry one more data codeword.
  const numShort = numBlocks - (rawCodewords % numBlocks);
  const shortData = Math.floor(rawCodewords / numBlocks) - ecPerBlock;
  const allDataBlocks: Uint8Array[] = [];
  const allEcBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let b = 0; b < numBlocks; b++) {
    const len = shortData + (b < numShort ? 0 : 1);
    const block = dataBytes.slice(offset, offset + len);
    allDataBlocks.push(block);
    allEcBlocks.push(rsEncode(block, ecPerBlock));
    offset += len;
  }

  // Interleave
  const finalBits: number[] = [];
  for (let i = 0; i <= shortData; i++) {
    for (const block of allDataBlocks) {
      if (i < block.length) pushBits(finalBits, block[i], 8);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const block of allEcBlocks) pushBits(finalBits, block[i], 8);
  }
  // Remainder bits stay 0 (the placement loop fills the rest with 0).

  // Build matrix
  const size = 17 + 4 * version;
  const matrix: number[][] = Array.from({ length: size }, () => new Array(size).fill(0));
  const func: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));

  // Finder patterns
  placeFinderPattern(matrix, func, 0, 0);
  placeFinderPattern(matrix, func, size - 7, 0);
  placeFinderPattern(matrix, func, 0, size - 7);

  // Separators
  for (let i = 0; i < 8; i++) {
    setMod(matrix, func, 7, i, 0, true);
    setMod(matrix, func, i, 7, 0, true);
    setMod(matrix, func, size - 8, i, 0, true);
    setMod(matrix, func, i, size - 8, 0, true);
    setMod(matrix, func, 7, size - 8 + i, 0, true);
    setMod(matrix, func, size - 8 + i, 7, 0, true);
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setMod(matrix, func, 6, i, i % 2 === 0 ? 1 : 0, true);
    setMod(matrix, func, i, 6, i % 2 === 0 ? 1 : 0, true);
  }

  // Alignment patterns
  const apos = alignmentPositions(version);
  for (const r of apos) {
    for (const c of apos) {
      if (!skipAlignment(r, c, size)) placeAlignmentPattern(matrix, func, r, c);
    }
  }

  // Dark module
  setMod(matrix, func, 4 * version + 9, 8, 1, true);

  // Version information (versions 7+)
  placeVersionInfo(matrix, func, version, size);

  // Format info placeholders (reserved, written later)
  for (const [r, c] of FORMAT_POSITIONS) setMod(matrix, func, r, c, 0, true);
  for (let i = 0; i < 8; i++) setMod(matrix, func, 8, size - 1 - i, 0, true);
  for (let i = 0; i < 7; i++) setMod(matrix, func, size - 7 + i, 8, 0, true);

  // Place data bits (fill non-function modules)
  let bitIdx = 0;
  let up = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let i = 0; i < size; i++) {
      const row = up ? size - 1 - i : i;
      for (let dc = 0; dc <= 1; dc++) {
        const c = col - dc;
        if (!func[row][c]) {
          matrix[row][c] = bitIdx < finalBits.length ? finalBits[bitIdx++] : 0;
        }
      }
    }
    up = !up;
  }

  // Try all 8 masks, pick best
  let bestMatrix: number[][] = matrix;
  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  for (let maskId = 0; maskId < 8; maskId++) {
    const m = matrix.map((row) => [...row]);
    applyMask(m, func, maskId, size);
    writeFormatInfo(m, level, maskId, size);
    const p = calcPenalty(m, size);
    if (p < bestPenalty) {
      bestPenalty = p;
      bestMatrix = m;
      bestMask = maskId;
    }
  }

  return {
    matrix: bestMatrix.map((row) => row.map((v) => v === 1)),
    version,
    size,
    error: null,
    errorCode: null,
    ecLevel: level,
    bytes: bytes.length,
    capacity: qrCapacity(version, level),
    maxBytes: qrCapacity(QR_MAX_VERSION, requested),
    mask: bestMask,
  };
}

// ---------------------------------------------------------------------------------------------
// Payloads that scanners act on

export type WifiSecurity = "WPA" | "WEP" | "nopass";

export interface WifiInput {
  ssid: string;
  password?: string;
  security?: WifiSecurity;
  hidden?: boolean;
}

export type PayloadIssue =
  | "ssid-empty"
  | "wpa-length"
  | "wep-length"
  | "password-empty"
  | "contact-empty"
  | "email-invalid"
  | "email-empty";

export interface Payload {
  text: string;
  /** Problems that make the code useless or rejected by phones; the text is still built. */
  issues: PayloadIssue[];
}

/** Backslash-escape \ ; , : " in a WIFI: field (the ZXing format the phone cameras read). */
function wifiEscape(s: string): string {
  return s.replace(/([\\;,:"])/g, "\\$1");
}

/**
 * `WIFI:T:WPA;S:name;P:password;;` — the format iOS and Android cameras join a network from.
 * WPA covers WPA, WPA2 and WPA3 personal; a WPA passphrase is 8-63 characters (IEEE 802.11i),
 * a WEP key 5 or 13 characters, or 10 or 26 hexadecimal digits.
 */
export function buildWifiPayload(input: WifiInput): Payload {
  const security = input.security ?? "WPA";
  const password = security === "nopass" ? "" : (input.password ?? "");
  const issues: PayloadIssue[] = [];
  if (!input.ssid) issues.push("ssid-empty");
  if (security !== "nopass" && !password) issues.push("password-empty");
  else if (security === "WPA") {
    const len = [...password].length;
    if (len < 8 || len > 63) issues.push("wpa-length");
  } else if (security === "WEP") {
    const ok =
      password.length === 5 ||
      password.length === 13 ||
      /^(?:[0-9a-fA-F]{10}|[0-9a-fA-F]{26})$/.test(password);
    if (!ok) issues.push("wep-length");
  }
  let text = `WIFI:T:${security};S:${wifiEscape(input.ssid)};`;
  if (security !== "nopass") text += `P:${wifiEscape(password)};`;
  if (input.hidden) text += "H:true;";
  return { text: `${text};`, issues };
}

export interface ContactInput {
  firstName?: string;
  lastName?: string;
  org?: string;
  title?: string;
  phone?: string;
  email?: string;
  url?: string;
}

/** vCard 3.0 text value: escape \ , ; and line breaks (RFC 2426 §4). */
function vcardEscape(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/([,;])/g, "\\$1")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** A vCard 3.0 that "Add to contacts" on phones understands; empty fields are left out. */
export function buildVcardPayload(input: ContactInput): Payload {
  const f = (s?: string) => (s ?? "").trim();
  const first = f(input.firstName);
  const last = f(input.lastName);
  const lines = ["BEGIN:VCARD", "VERSION:3.0"];
  const full = [first, last].filter(Boolean).join(" ");
  lines.push(`N:${vcardEscape(last)};${vcardEscape(first)};;;`);
  lines.push(`FN:${vcardEscape(full || f(input.org))}`);
  if (f(input.org)) lines.push(`ORG:${vcardEscape(f(input.org))}`);
  if (f(input.title)) lines.push(`TITLE:${vcardEscape(f(input.title))}`);
  if (f(input.phone)) lines.push(`TEL;TYPE=CELL:${f(input.phone).replace(/[^\d+*#,;()\s-]/g, "")}`);
  if (f(input.email)) lines.push(`EMAIL:${vcardEscape(f(input.email))}`);
  if (f(input.url)) lines.push(`URL:${vcardEscape(f(input.url))}`);
  lines.push("END:VCARD");
  const issues: PayloadIssue[] = [];
  if (!full && !f(input.org) && !f(input.phone) && !f(input.email)) issues.push("contact-empty");
  if (f(input.email) && !EMAIL_RE.test(f(input.email))) issues.push("email-invalid");
  return { text: lines.join("\r\n"), issues };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface EmailInput {
  to: string;
  subject?: string;
  body?: string;
}

/** `mailto:` link with the subject and body percent-encoded, line breaks as CRLF (RFC 6068). */
export function buildMailtoPayload(input: EmailInput): Payload {
  const to = input.to.trim();
  const issues: PayloadIssue[] = [];
  if (!to) issues.push("email-empty");
  else if (!EMAIL_RE.test(to)) issues.push("email-invalid");
  const enc = (s: string) => encodeURIComponent(s.replace(/\r\n|\r|\n/g, "\r\n"));
  const params: string[] = [];
  if (input.subject) params.push(`subject=${enc(input.subject)}`);
  if (input.body) params.push(`body=${enc(input.body)}`);
  const addr = encodeURI(to).replace(/[?#&]/g, encodeURIComponent);
  return { text: `mailto:${addr}${params.length ? `?${params.join("&")}` : ""}`, issues };
}

// ---------------------------------------------------------------------------------------------
// Colours and size

/** WCAG 2 relative luminance of `#rgb` or `#rrggbb`; NaN for anything else. */
export function relativeLuminance(hex: string): number {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return Number.NaN;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  const ch = [0, 2, 4].map((i) => {
    const v = Number.parseInt(h.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** WCAG 2 contrast ratio, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Below this ratio a colour pair is flagged as likely to fail some scanners. */
export const QR_MIN_CONTRAST = 4;

export type ColourIssue = "low-contrast" | "inverted";

/**
 * What is wrong with a foreground/background pair for scanning: too little contrast, or a
 * light code on a dark ground (ISO 18004 defines dark modules on a light background; reading
 * the reverse is an optional feature many scanners lack).
 */
export function colourIssues(fg: string, bg: string): ColourIssue[] {
  const out: ColourIssue[] = [];
  if (contrastRatio(fg, bg) < QR_MIN_CONTRAST) out.push("low-contrast");
  if (relativeLuminance(fg) > relativeLuminance(bg)) out.push("inverted");
  return out;
}

/**
 * Side of a centre logo pad as a share of the code: 22 % of the width is under 5 % of the area.
 * With level H and version 2 or higher no block loses more codewords than it can restore (the
 * unit test checks every version).
 */
export const QR_LOGO_SHARE = 0.22;

/** Square logo pad in matrix coordinates: a whole, odd number of modules, centred. */
export function qrLogoPad(size: number): { start: number; width: number } {
  let width = Math.floor(size * QR_LOGO_SHARE);
  if (width % 2 === 0) width += 1;
  return { start: (size - width) / 2, width };
}

/** Quiet zone the standard asks for around a QR code, in modules (ISO 18004 §6.3.8). */
export const QR_QUIET_ZONE = 4;

/** Printed side in millimetres for `modules` per side, a quiet zone and a module size. */
export function printedSideMm(modules: number, quiet: number, moduleMm: number): number {
  return (modules + 2 * quiet) * moduleMm;
}
