import { describe, expect, it } from "vitest";
import {
  QR_MAX_BYTES,
  type QrEcLevel,
  alignmentPositions,
  buildMailtoPayload,
  buildVcardPayload,
  buildWifiPayload,
  colourIssues,
  contrastRatio,
  generateQrCode,
  printedSideMm,
  qrCapacity,
  qrLogoPad,
  rsEncode,
} from "./qr-code-generator.js";

/*
 * The engine is checked by an independent mini-decoder written from ISO/IEC 18004:
 * function-pattern map, format info, zig-zag codeword placement, the 8 data masks,
 * block de-interleaving, a Reed–Solomon syndrome check and byte-mode parsing, for all
 * 40 versions and the four error correction levels.
 * If the engine's output decodes here, a real scanner reads it too.
 */

// ---- GF(256), primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d) ----
const EXP = new Array<number>(512);
const LOG = new Array<number>(256).fill(0);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

// ISO 18004 table 9, typed separately from the engine: [EC codewords per block, blocks].
// Data codewords per block follow from the module count of the test's own function map.
const T9: Record<string, Array<[number, number]>> = {
  L: [
    [7, 1],
    [10, 1],
    [15, 1],
    [20, 1],
    [26, 1],
    [18, 2],
    [20, 2],
    [24, 2],
    [30, 2],
    [18, 4],
    [20, 4],
    [24, 4],
    [26, 4],
    [30, 4],
    [22, 6],
    [24, 6],
    [28, 6],
    [30, 6],
    [28, 7],
    [28, 8],
    [28, 8],
    [28, 9],
    [30, 9],
    [30, 10],
    [26, 12],
    [28, 12],
    [30, 12],
    [30, 13],
    [30, 14],
    [30, 15],
    [30, 16],
    [30, 17],
    [30, 18],
    [30, 19],
    [30, 19],
    [30, 20],
    [30, 21],
    [30, 22],
    [30, 24],
    [30, 25],
  ],
  M: [
    [10, 1],
    [16, 1],
    [26, 1],
    [18, 2],
    [24, 2],
    [16, 4],
    [18, 4],
    [22, 4],
    [22, 5],
    [26, 5],
    [30, 5],
    [22, 8],
    [22, 9],
    [24, 9],
    [24, 10],
    [28, 10],
    [28, 11],
    [26, 13],
    [26, 14],
    [26, 16],
    [26, 17],
    [28, 17],
    [28, 18],
    [28, 20],
    [28, 21],
    [28, 23],
    [28, 25],
    [28, 26],
    [28, 28],
    [28, 29],
    [28, 31],
    [28, 33],
    [28, 35],
    [28, 37],
    [28, 38],
    [28, 40],
    [28, 43],
    [28, 45],
    [28, 47],
    [28, 49],
  ],
  Q: [
    [13, 1],
    [22, 1],
    [18, 2],
    [26, 2],
    [18, 4],
    [24, 4],
    [18, 6],
    [22, 6],
    [20, 8],
    [24, 8],
    [28, 8],
    [26, 10],
    [24, 12],
    [20, 16],
    [30, 12],
    [24, 17],
    [28, 16],
    [28, 18],
    [26, 21],
    [30, 20],
    [28, 23],
    [30, 23],
    [30, 25],
    [30, 27],
    [30, 29],
    [28, 34],
    [30, 34],
    [30, 35],
    [30, 38],
    [30, 40],
    [30, 43],
    [30, 45],
    [30, 48],
    [30, 51],
    [30, 53],
    [30, 56],
    [30, 59],
    [30, 62],
    [30, 65],
    [30, 68],
  ],
  H: [
    [17, 1],
    [28, 1],
    [22, 2],
    [16, 4],
    [22, 4],
    [28, 4],
    [26, 5],
    [26, 6],
    [24, 8],
    [28, 8],
    [24, 11],
    [28, 11],
    [22, 16],
    [24, 16],
    [24, 18],
    [30, 16],
    [28, 19],
    [28, 21],
    [26, 25],
    [28, 25],
    [30, 25],
    [24, 34],
    [30, 30],
    [30, 32],
    [30, 35],
    [30, 37],
    [30, 40],
    [30, 42],
    [30, 45],
    [30, 48],
    [30, 51],
    [30, 54],
    [30, 57],
    [30, 60],
    [30, 63],
    [30, 66],
    [30, 70],
    [30, 74],
    [30, 77],
    [30, 81],
  ],
};
const LEVEL_OF_BITS = ["M", "L", "H", "Q"]; // format bits 00, 01, 10, 11

/** Alignment centres, the older closed form (ISO 18004 annex E). */
function alignAt(version: number): number[] {
  if (version === 1) return [];
  const n = Math.floor(version / 7) + 2;
  const size = 17 + 4 * version;
  const step = version === 32 ? 26 : Math.floor((version * 4 + n * 2 + 1) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let pos = size - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
  return out;
}

function functionMap(size: number, version: number): boolean[][] {
  const f = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (r: number, c: number) => {
    if (r >= 0 && c >= 0 && r < size && c < size) f[r][c] = true;
  };
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) mark(r, c); // finder + separator + format
  for (let r = 0; r < 9; r++) for (let c = size - 8; c < size; c++) mark(r, c);
  for (let r = size - 8; r < size; r++) for (let c = 0; c < 9; c++) mark(r, c);
  for (let i = 0; i < size; i++) {
    mark(6, i);
    mark(i, 6);
  }
  const pos = alignAt(version);
  const n = pos.length;
  for (let a = 0; a < n; a++) {
    for (let b = 0; b < n; b++) {
      if ((a === 0 && b === 0) || (a === 0 && b === n - 1) || (a === n - 1 && b === 0)) continue;
      for (let dr = -2; dr <= 2; dr++)
        for (let dc = -2; dc <= 2; dc++) mark(pos[a] + dr, pos[b] + dc);
    }
  }
  if (version >= 7) {
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 3; j++) {
        mark(i, size - 11 + j);
        mark(size - 11 + j, i);
      }
    }
  }
  return f;
}

/** Mask condition with x = column, y = row (ISO 18004 table 10). */
function maskHit(mask: number, y: number, x: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

function bchFormat(data5: number): number {
  let rem = data5;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data5 << 10) | rem) ^ 0x5412;
}

function readFormat(m: boolean[][]): { copy1: number; copy2: number } {
  const size = m.length;
  const bit = (r: number, c: number) => (m[r][c] ? 1 : 0);
  let copy1 = 0;
  for (let i = 0; i <= 5; i++) copy1 |= bit(i, 8) << i;
  copy1 |= bit(7, 8) << 6;
  copy1 |= bit(8, 8) << 7;
  copy1 |= bit(8, 7) << 8;
  for (let i = 9; i < 15; i++) copy1 |= bit(8, 14 - i) << i;
  let copy2 = 0;
  for (let i = 0; i < 8; i++) copy2 |= bit(8, size - 1 - i) << i;
  for (let i = 8; i < 15; i++) copy2 |= bit(size - 15 + i, 8) << i;
  return { copy1, copy2 };
}

/**
 * Decode a byte-mode QR matrix of any version and level; throws on any structural error, and
 * on a Reed–Solomon checksum error unless `checkRs` is false.
 */
function decodeFull(m: boolean[][], checkRs = true): { text: string; level: string; mask: number } {
  const size = m.length;
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 40)
    throw new Error(`bad size ${size}`);

  const fmt = readFormat(m).copy1;
  const data5 = (fmt ^ 0x5412) >>> 10;
  if (bchFormat(data5) !== fmt) throw new Error("format BCH mismatch");
  const level = LEVEL_OF_BITS[data5 >>> 3];
  const mask = data5 & 7;

  const fn = functionMap(size, version);
  const bits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = upward ? size - 1 - vert : vert;
        if (fn[y][x]) continue;
        bits.push((m[y][x] ? 1 : 0) ^ (maskHit(mask, y, x) ? 1 : 0));
      }
    }
  }

  const [ec, nBlocks] = T9[level][version - 1];
  const raw = Math.floor(bits.length / 8);
  const shortLen = Math.floor(raw / nBlocks) - ec;
  const nShort = nBlocks - (raw % nBlocks);
  const blocks = Array.from({ length: nBlocks }, (_, b) => shortLen + (b < nShort ? 0 : 1));
  const codewords: number[] = [];
  for (let i = 0; i < raw; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    codewords.push(b);
  }

  // de-interleave
  const dataBlocks = blocks.map(() => [] as number[]);
  const ecBlocks = blocks.map(() => [] as number[]);
  let p = 0;
  for (let i = 0; i < Math.max(...blocks); i++) {
    for (let b = 0; b < blocks.length; b++) if (i < blocks[b]) dataBlocks[b].push(codewords[p++]);
  }
  for (let i = 0; i < ec; i++)
    for (let b = 0; b < blocks.length; b++) ecBlocks[b].push(codewords[p++]);

  // RS syndromes S_i = C(α^i), i = 0..ec-1, must all vanish
  for (let b = 0; checkRs && b < blocks.length; b++) {
    const cw = [...dataBlocks[b], ...ecBlocks[b]];
    for (let i = 0; i < ec; i++) {
      let s = 0;
      for (const c of cw) s = mul(s, EXP[i]) ^ c;
      if (s !== 0) throw new Error(`RS syndrome ${i} of block ${b} is ${s}`);
    }
  }

  const stream = dataBlocks
    .flat()
    .flatMap((byte) => [7, 6, 5, 4, 3, 2, 1, 0].map((k) => (byte >> k) & 1));
  let q = 0;
  const read = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | stream[q++];
    return v;
  };
  const mode = read(4);
  if (mode !== 0b0100) throw new Error(`expected byte mode, got ${mode}`);
  const count = read(version <= 9 ? 8 : 16);
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) out[i] = read(8);
  return { text: new TextDecoder("utf-8", { fatal: true }).decode(out), level, mask };
}

const decode = (m: boolean[][], checkRs = true) => decodeFull(m, checkRs).text;

/** Codeword blocks (data + EC) of a matrix, read with the mask and level of its format info. */
function blocksOf(m: boolean[][], fmtFrom: boolean[][] = m): { blocks: number[][]; ec: number } {
  const size = m.length;
  const version = (size - 17) / 4;
  const data5 = (readFormat(fmtFrom).copy1 ^ 0x5412) >>> 10;
  const level = LEVEL_OF_BITS[data5 >>> 3];
  const mask = data5 & 7;
  const fn = functionMap(size, version);
  const bits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = upward ? size - 1 - vert : vert;
        if (!fn[y][x]) bits.push((m[y][x] ? 1 : 0) ^ (maskHit(mask, y, x) ? 1 : 0));
      }
    }
  }
  const [ec, n] = T9[level][version - 1];
  const raw = Math.floor(bits.length / 8);
  const shortLen = Math.floor(raw / n) - ec;
  const nShort = n - (raw % n);
  const lens = Array.from({ length: n }, (_, b) => shortLen + (b < nShort ? 0 : 1));
  const cw: number[] = [];
  for (let i = 0; i < raw; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    cw.push(b);
  }
  const blocks = lens.map(() => [] as number[]);
  let p = 0;
  for (let i = 0; i < Math.max(...lens); i++)
    for (let b = 0; b < n; b++) if (i < lens[b]) blocks[b].push(cw[p++]);
  for (let i = 0; i < ec; i++) for (let b = 0; b < n; b++) blocks[b].push(cw[p++]);
  return { blocks, ec };
}

const utf8Length = (s: string) => new TextEncoder().encode(s).length;
const LEVELS: QrEcLevel[] = ["L", "M", "Q", "H"];

describe("generateQrCode — result shape", () => {
  it("returns an empty, error-free result for empty text", () => {
    const r = generateQrCode("");
    expect(r).toMatchObject({ matrix: [], version: 0, size: 0, error: null, errorCode: null });
  });

  it("picks the smallest version that fits (byte mode, level M capacities)", () => {
    expect(generateQrCode("a".repeat(14))).toMatchObject({ version: 1, size: 21 });
    expect(generateQrCode("a".repeat(15))).toMatchObject({ version: 2, size: 25 });
    expect(generateQrCode("a".repeat(106))).toMatchObject({ version: 6, size: 41 });
    expect(generateQrCode("a".repeat(213))).toMatchObject({ version: 10, size: 57 });
    // Cyrillic is 2 UTF-8 bytes per letter: 7 letters = 14 bytes -> v1, 8 -> v2
    expect(generateQrCode("абвгдеж").version).toBe(1);
    expect(generateQrCode("абвгдежз").version).toBe(2);
  });

  // Regression: everything over 213 bytes was refused (the encoder stopped at v10-M)
  it("takes texts past 213 bytes, up to version 40", () => {
    const r = generateQrCode("a".repeat(214));
    expect(r.error).toBeNull();
    expect(r.version).toBe(11);
    expect(decode(r.matrix)).toBe("a".repeat(214));
    const ru = "я".repeat(107); // 214 bytes
    expect(decode(generateQrCode(ru).matrix)).toBe(ru);
  });

  it("decodes a 245-character Google Maps link", () => {
    const url = `https://www.google.com/maps/place/Pa%C5%82ac+Kultury+i+Nauki/@52.2317641,21.0056748,17z/data=!3m1!4b1!4m6!3m5!1s0x471ecc8c92692e49:0xc2e97ae5311f2dc2!8m2!3d52.2317641!4d21.0058497!16zL20vMDE2NjRq?entry=ttu&g_ep=EgoyMDI0${"x".repeat(10)}`;
    const r = generateQrCode(url);
    expect(r.error).toBeNull();
    expect(decode(r.matrix)).toBe(url);
  });

  // Regression: the message named characters and a wrong limit for non-Latin text
  it("reports the byte count and the level's limit when the text is too long", () => {
    const r = generateQrCode("a".repeat(2332));
    expect(r).toMatchObject({ errorCode: "too-long", bytes: 2332, maxBytes: 2331, matrix: [] });
    expect(r.error).toMatch(/2332 bytes.*2331 bytes/);
    const ru = generateQrCode("я".repeat(1166)); // 2332 bytes
    expect(ru).toMatchObject({ errorCode: "too-long", bytes: 2332 });
    expect(generateQrCode("a".repeat(2953), { ecLevel: "L" }).error).toBeNull();
    expect(generateQrCode("a".repeat(2954), { ecLevel: "L" }).errorCode).toBe("too-long");
    expect(QR_MAX_BYTES).toBe(2953);
  });

  it("minVersion keeps a short text out of version 1", () => {
    const r = generateQrCode("hi", { minVersion: 2, ecLevel: "H" });
    expect([r.version, r.ecLevel]).toEqual([2, "H"]);
    expect(decode(r.matrix)).toBe("hi");
    expect(generateQrCode("hi", { minVersion: 99 }).version).toBe(40);
  });

  it("reports bytes and capacity of a code", () => {
    const r = generateQrCode("Привет", { boost: false });
    expect(r).toMatchObject({ bytes: 12, capacity: 14, version: 1, ecLevel: "M" });
  });

  it("draws the three finder patterns and timing patterns", () => {
    const { matrix: m, size } = generateQrCode("finder check");
    const finder = (r0: number, c0: number) => {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const dark =
            r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
          expect(m[r0 + r][c0 + c]).toBe(dark);
        }
      }
    };
    finder(0, 0);
    finder(0, size - 7);
    finder(size - 7, 0);
    for (let i = 8; i < size - 8; i++) {
      expect(m[6][i]).toBe(i % 2 === 0);
      expect(m[i][6]).toBe(i % 2 === 0);
    }
    // the always-dark module next to the bottom-left finder
    expect(m[size - 8][8]).toBe(true);
  });
});

describe("capacities match ISO/IEC 18004 table 7 (byte mode)", () => {
  const table: Record<number, number[]> = {
    1: [17, 14, 11, 7],
    2: [32, 26, 20, 14],
    5: [106, 84, 60, 44],
    10: [271, 213, 151, 119],
    20: [858, 666, 482, 382],
    40: [2953, 2331, 1663, 1273],
  };
  for (const [v, caps] of Object.entries(table)) {
    it(`version ${v}`, () => {
      expect(LEVELS.map((l) => qrCapacity(Number(v), l))).toEqual(caps);
    });
  }

  it("alignment positions agree with the annex E closed form and known rows", () => {
    for (let v = 1; v <= 40; v++) expect(alignmentPositions(v)).toEqual(alignAt(v));
    expect(alignmentPositions(7)).toEqual([6, 22, 38]);
    expect(alignmentPositions(32)).toEqual([6, 34, 60, 86, 112, 138]);
    expect(alignmentPositions(40)).toEqual([6, 30, 58, 86, 114, 142, 170]);
  });
});

describe("generateQrCode — data placement decodes back to the input", () => {
  const samples = [
    "a",
    "Hello, World!",
    "https://belun.app/",
    "Привет, мир! 👋",
    "WIFI:T:WPA;S:MyNet;P:secret;;",
    "line one\nline two\r\nline three",
    "x".repeat(14),
    "y".repeat(15),
    "v".repeat(107),
    "t".repeat(213),
    "Привет, мир! ".repeat(8),
  ];
  for (const text of samples) {
    it(`round-trips ${utf8Length(text)} bytes: ${JSON.stringify(text.slice(0, 24))}`, () => {
      const r = generateQrCode(text);
      expect(r.error).toBeNull();
      // placement, masking, format, byte-mode encoding and every RS block are verified
      expect(decode(r.matrix)).toBe(text);
    });
  }

  it("round-trips a full code of every version 1-40 at every level", () => {
    for (let v = 1; v <= 40; v++) {
      for (const level of LEVELS) {
        const cap = qrCapacity(v, level);
        const text = "Qz9".repeat(Math.ceil(cap / 3)).slice(0, cap);
        const r = generateQrCode(text, { ecLevel: level, boost: false });
        expect([r.version, r.ecLevel, r.size]).toEqual([v, level, 17 + 4 * v]);
        const d = decodeFull(r.matrix);
        expect(d.text).toBe(text);
        expect(d.level).toBe(level);
        expect(d.mask).toBe(r.mask);
      }
    }
  }, 60_000);

  it("one byte over a version's capacity moves to the next version", () => {
    for (const v of [1, 9, 10, 26, 39]) {
      for (const level of LEVELS) {
        const r = generateQrCode("k".repeat(qrCapacity(v, level) + 1), {
          ecLevel: level,
          boost: false,
        });
        expect(r.version).toBe(v + 1);
      }
    }
  });
});

describe("generateQrCode — error correction level", () => {
  it("writes the requested level into the format information", () => {
    for (const level of LEVELS) {
      const r = generateQrCode("https://example.com/menu", { ecLevel: level, boost: false });
      expect(decodeFull(r.matrix).level).toBe(level);
    }
  });

  it("raises the level for free while the version stays the same", () => {
    // 10 bytes fit v1 at L, M and Q (11): the boost goes to Q, not H (7)
    const r = generateQrCode("0123456789", { ecLevel: "L" });
    expect([r.version, r.ecLevel]).toEqual([1, "Q"]);
    expect(decodeFull(r.matrix).level).toBe("Q");
    // never lowers a requested level
    expect(generateQrCode("0123456789", { ecLevel: "H" }).ecLevel).toBe("H");
  });

  it("a stronger level makes a bigger code for the same text", () => {
    const text = "https://belun.app/utility/qr-code-generator/";
    const sizes = LEVELS.map((l) => generateQrCode(text, { ecLevel: l, boost: false }).size);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(sizes[3]).toBeGreaterThan(sizes[0]);
  });
});

describe("generateQrCode — spec details", () => {
  // Regression: rsEncode used to walk the generator polynomial low-to-high as if it were high-to-low, so every EC codeword was wrong
  it("emits valid Reed–Solomon error-correction codewords", () => {
    expect(decode(generateQrCode("Hello, World!").matrix, true)).toBe("Hello, World!");
  });

  it("matches the ISO/IEC 18004 'HELLO WORLD' 1-M reference EC codewords", () => {
    // annex I example: alphanumeric "HELLO WORLD", version 1-M
    const data = Uint8Array.from([
      32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17,
    ]);
    expect([...rsEncode(data, 10)]).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  it("writes both version-information blocks (ISO 18004 annex D)", () => {
    const expected: Record<number, number> = {
      7: 0x07c94,
      8: 0x085bc,
      9: 0x09a99,
      10: 0x0a4d3,
      21: 0x15683,
      40: 0x28c69,
    };
    for (const [vs, info] of Object.entries(expected)) {
      const v = Number(vs);
      const {
        matrix: m,
        version,
        size,
      } = generateQrCode("a".repeat(qrCapacity(v, "M")), {
        boost: false,
      });
      expect(version).toBe(v);
      let topRight = 0;
      let bottomLeft = 0;
      for (let i = 0; i < 18; i++) {
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        topRight |= (m[b][a] ? 1 : 0) << i;
        bottomLeft |= (m[a][b] ? 1 : 0) << i;
      }
      expect(topRight).toBe(info);
      expect(bottomLeft).toBe(info);
    }
  });

  it("draws the alignment pattern centred at (6, 22) on version 7", () => {
    const { matrix: m } = generateQrCode("v".repeat(107));
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
        expect(m[6 + dr][22 + dc]).toBe(dark);
      }
    }
  });

  // Regression: the bottom-left copy of the format information used to hold bits 0–6 instead of bits 8–14 (ISO 18004 fig. 25)
  it("writes both copies of the format information identically", () => {
    for (const level of LEVELS) {
      const { copy1, copy2 } = readFormat(
        generateQrCode("format copies", { ecLevel: level }).matrix,
      );
      expect(copy2).toBe(copy1);
    }
  });

  it("encodes a lone surrogate as U+FFFD instead of corrupting the bytes", () => {
    expect(decode(generateQrCode("a\ud800b").matrix)).toBe("a\ufffdb");
  });

  it("builds a version 40 code quickly enough for live typing", () => {
    const t = performance.now();
    generateQrCode("a".repeat(2900), { ecLevel: "L" });
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe("centre logo", () => {
  // A logo pad blanks the centre. Reed-Solomon restores up to ec/2 wrong codewords per block,
  // so every block must stay within that, with the pad drawn in the background colour.
  it("at level H, version 2-40, no block loses more codewords than it can restore", () => {
    for (let v = 2; v <= 40; v++) {
      const cap = qrCapacity(v, "H");
      const text = "Logo".repeat(Math.ceil(cap / 4)).slice(0, cap);
      const { matrix, size } = generateQrCode(text, { ecLevel: "H", minVersion: 2 });
      expect(size).toBe(17 + 4 * v);
      const pad = qrLogoPad(size);
      const covered = matrix.map((row, r) =>
        row.map((dark, c) => {
          const inside =
            r >= pad.start &&
            r < pad.start + pad.width &&
            c >= pad.start &&
            c < pad.start + pad.width;
          return inside ? false : dark;
        }),
      );
      const before = blocksOf(matrix);
      const after = blocksOf(covered, matrix);
      before.blocks.forEach((blk, b) => {
        const wrong = blk.filter((x, i) => x !== after.blocks[b][i]).length;
        expect(wrong, `version ${v}, block ${b}`).toBeLessThanOrEqual(Math.floor(before.ec / 2));
      });
    }
  });

  it("the pad is an odd number of modules, centred, about 22% of the side", () => {
    expect(qrLogoPad(25)).toEqual({ start: 10, width: 5 });
    expect(qrLogoPad(177)).toEqual({ start: 69, width: 39 });
  });
});

describe("payloads", () => {
  it("Wi-Fi: escapes the special characters of the WIFI: format", () => {
    expect(
      buildWifiPayload({ ssid: 'Cafe;"5G"', password: "a:b,c\\d;e1", security: "WPA" }),
    ).toEqual({
      text: 'WIFI:T:WPA;S:Cafe\\;\\"5G\\";P:a\\:b\\,c\\\\d\\;e1;;',
      issues: [],
    });
  });

  it("Wi-Fi: open network has no password field, hidden adds H:true", () => {
    expect(
      buildWifiPayload({ ssid: "Guest", password: "ignored", security: "nopass", hidden: true })
        .text,
    ).toBe("WIFI:T:nopass;S:Guest;H:true;;");
  });

  it("Wi-Fi: flags an empty name and a WPA password outside 8-63 characters", () => {
    expect(buildWifiPayload({ ssid: "", password: "12345678" }).issues).toEqual(["ssid-empty"]);
    expect(buildWifiPayload({ ssid: "Home", password: "1234567" }).issues).toEqual(["wpa-length"]);
    expect(buildWifiPayload({ ssid: "Home", password: "x".repeat(64) }).issues).toEqual([
      "wpa-length",
    ]);
    expect(buildWifiPayload({ ssid: "Home", password: "" }).issues).toEqual(["password-empty"]);
    expect(buildWifiPayload({ ssid: "Home", password: "abcde", security: "WEP" }).issues).toEqual(
      [],
    );
    expect(buildWifiPayload({ ssid: "Home", password: "abcdef", security: "WEP" }).issues).toEqual([
      "wep-length",
    ]);
  });

  it("vCard 3.0: escapes values, leaves out empty fields, CRLF lines", () => {
    const { text, issues } = buildVcardPayload({
      firstName: "Anna",
      lastName: "Kowalska",
      org: "Smith, Jones; Co",
      phone: "+48 600 100 200",
      email: "anna@example.com",
    });
    expect(issues).toEqual([]);
    expect(text.split("\r\n")).toEqual([
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:Kowalska;Anna;;;",
      "FN:Anna Kowalska",
      "ORG:Smith\\, Jones\\; Co",
      "TEL;TYPE=CELL:+48 600 100 200",
      "EMAIL:anna@example.com",
      "END:VCARD",
    ]);
    // a full contact still fits and survives the encoder with Cyrillic text
    const ru = buildVcardPayload({
      firstName: "Иван",
      lastName: "Петров",
      phone: "+7 900 000-00-00",
    });
    expect(decode(generateQrCode(ru.text).matrix)).toBe(ru.text);
  });

  it("vCard: flags a card with no name, company, phone or e-mail, and a bad e-mail", () => {
    expect(buildVcardPayload({ title: "CEO" }).issues).toEqual(["contact-empty"]);
    expect(buildVcardPayload({ firstName: "A", email: "nope" }).issues).toEqual(["email-invalid"]);
  });

  it("mailto: percent-encodes subject and body, CRLF line breaks", () => {
    expect(
      buildMailtoPayload({
        to: "hi@example.com",
        subject: "Order #12 & more",
        body: "Line 1\nLine 2",
      }),
    ).toEqual({
      text: "mailto:hi@example.com?subject=Order%20%2312%20%26%20more&body=Line%201%0D%0ALine%202",
      issues: [],
    });
    expect(buildMailtoPayload({ to: "" }).issues).toEqual(["email-empty"]);
    expect(buildMailtoPayload({ to: "x@y" }).issues).toEqual(["email-invalid"]);
  });
});

describe("colours and size", () => {
  it("contrast ratio follows WCAG 2", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#fff", "#fff")).toBeCloseTo(1, 5);
    expect(contrastRatio("#777777", "#888888")).toBeLessThan(1.5);
  });

  // Regression: unreadable colour pairs generated silently
  it("flags unreadable pairs and passes dark on light", () => {
    expect(colourIssues("#ffff00", "#ffffff")).toContain("low-contrast");
    expect(colourIssues("#777777", "#888888")).toContain("low-contrast");
    expect(colourIssues("#ffffff", "#ffffff")).toContain("low-contrast");
    expect(colourIssues("#ffffff", "#000000")).toEqual(["inverted"]);
    expect(colourIssues("#000000", "#ffffff")).toEqual([]);
    expect(colourIssues("#1e3a8a", "#fef3c7")).toEqual([]);
  });

  it("printed side counts the quiet zone on both sides", () => {
    // GS1 UK: a 29-module code at 0.396 mm is about 14.6 mm with its 4-module quiet zone
    expect(printedSideMm(29, 4, 0.396)).toBeCloseTo(14.65, 2);
  });
});
