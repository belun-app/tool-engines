/* Copyright 2012 Mozilla Foundation
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
/* Copyright 1996-2003 Glyph & Cog, LLC
 *
 * The CCITT stream implementation contained in this file is a JavaScript port
 * of XPDF's implementation, made available under the Apache 2.0 open source
 * license.
 */

/*
 * CCITTFaxDecode (ISO 32000-1, 7.4.6): Group 3 one- and two-dimensional and Group 4 fax data.
 *
 * Ported to TypeScript from pdf.js `src/core/ccitt.js` at tag v5.4.530 (50cc4ada),
 * https://github.com/mozilla/pdf.js. Changes from that file: types; the byte source is an
 * array; the log calls are gone; the code tables are written with a repeat helper (the same
 * entries); `readNextChar` is split into `readRow`, its decoding half, and `writeRow`, which
 * writes a row from its runs at once instead of a byte a call (the same bytes, about three
 * times faster); a width limit, a row limit and the white rows that pad a short image
 * (`decodeCcitt`). The decoding itself and its recovery from bad codes are pdf.js's. This file
 * stays under the Apache License 2.0; see oss/THIRD_PARTY_NOTICES.md.
 */

/** The /DecodeParms of a CCITTFaxDecode filter, with the defaults of the PDF specification. */
export interface CcittOptions {
  /** < 0: Group 4; 0: Group 3 one-dimensional; > 0: Group 3 mixed one- and two-dimensional. */
  k: number;
  endOfLine: boolean;
  encodedByteAlign: boolean;
  columns: number;
  rows: number;
  endOfBlock: boolean;
  blackIs1: boolean;
}

export const CCITT_DEFAULTS: CcittOptions = {
  k: 0,
  endOfLine: false,
  encodedByteAlign: false,
  columns: 1728,
  rows: 0,
  endOfBlock: true,
  blackIs1: false,
};

const ccittEOL = -2;
const ccittEOF = -1;
const twoDimPass = 0;
const twoDimHoriz = 1;
const twoDimVert0 = 2;
const twoDimVertR1 = 3;
const twoDimVertL1 = 4;
const twoDimVertR2 = 5;
const twoDimVertL2 = 6;
const twoDimVertR3 = 7;
const twoDimVertL3 = 8;

/** [code length in bits, value]; [-1, -1] marks no code. */
type Entry = readonly [number, number];

/** `n` copies of one entry: the tables list every completion of a short code. */
const rep = (n: number, entry: Entry): Entry[] => Array.from({ length: n }, () => entry);
const NONE: Entry = [-1, -1];

const twoDimTable: readonly Entry[] = [
  ...rep(2, NONE), // 000000x
  [7, twoDimVertL3], // 0000010
  [7, twoDimVertR3], // 0000011
  ...rep(2, [6, twoDimVertL2]), // 000010x
  ...rep(2, [6, twoDimVertR2]), // 000011x
  ...rep(8, [4, twoDimPass]), // 0001xxx
  ...rep(16, [3, twoDimHoriz]), // 001xxxx
  ...rep(16, [3, twoDimVertL1]), // 010xxxx
  ...rep(16, [3, twoDimVertR1]), // 011xxxx
  ...rep(64, [1, twoDimVert0]), // 1xxxxxx
];

const whiteTable1: readonly Entry[] = [
  NONE, // 00000
  [12, ccittEOL], // 00001
  ...rep(2, NONE), // 0001x
  ...rep(4, NONE), // 001xx
  ...rep(4, NONE), // 010xx
  ...rep(4, NONE), // 011xx
  ...rep(2, [11, 1792]), // 1000x
  [12, 1984], // 10010
  [12, 2048], // 10011
  [12, 2112], // 10100
  [12, 2176], // 10101
  [12, 2240], // 10110
  [12, 2304], // 10111
  ...rep(2, [11, 1856]), // 1100x
  ...rep(2, [11, 1920]), // 1101x
  [12, 2368], // 11100
  [12, 2432], // 11101
  [12, 2496], // 11110
  [12, 2560], // 11111
];

const whiteTable2: readonly Entry[] = [
  ...rep(4, NONE), // 0000000xx
  ...rep(2, [8, 29]), // 00000010x
  ...rep(2, [8, 30]), // 00000011x
  ...rep(2, [8, 45]), // 00000100x
  ...rep(2, [8, 46]), // 00000101x
  ...rep(4, [7, 22]), // 0000011xx
  ...rep(4, [7, 23]), // 0000100xx
  ...rep(2, [8, 47]), // 00001010x
  ...rep(2, [8, 48]), // 00001011x
  ...rep(8, [6, 13]), // 000011xxx
  ...rep(4, [7, 20]), // 0001000xx
  ...rep(2, [8, 33]), // 00010010x
  ...rep(2, [8, 34]), // 00010011x
  ...rep(2, [8, 35]), // 00010100x
  ...rep(2, [8, 36]), // 00010101x
  ...rep(2, [8, 37]), // 00010110x
  ...rep(2, [8, 38]), // 00010111x
  ...rep(4, [7, 19]), // 0001100xx
  ...rep(2, [8, 31]), // 00011010x
  ...rep(2, [8, 32]), // 00011011x
  ...rep(8, [6, 1]), // 000111xxx
  ...rep(8, [6, 12]), // 001000xxx
  ...rep(2, [8, 53]), // 00100100x
  ...rep(2, [8, 54]), // 00100101x
  ...rep(4, [7, 26]), // 0010011xx
  ...rep(2, [8, 39]), // 00101000x
  ...rep(2, [8, 40]), // 00101001x
  ...rep(2, [8, 41]), // 00101010x
  ...rep(2, [8, 42]), // 00101011x
  ...rep(2, [8, 43]), // 00101100x
  ...rep(2, [8, 44]), // 00101101x
  ...rep(4, [7, 21]), // 0010111xx
  ...rep(4, [7, 28]), // 0011000xx
  ...rep(2, [8, 61]), // 00110010x
  ...rep(2, [8, 62]), // 00110011x
  ...rep(2, [8, 63]), // 00110100x
  ...rep(2, [8, 0]), // 00110101x
  ...rep(2, [8, 320]), // 00110110x
  ...rep(2, [8, 384]), // 00110111x
  ...rep(16, [5, 10]), // 00111xxxx
  ...rep(16, [5, 11]), // 01000xxxx
  ...rep(4, [7, 27]), // 0100100xx
  ...rep(2, [8, 59]), // 01001010x
  ...rep(2, [8, 60]), // 01001011x
  [9, 1472], // 010011000
  [9, 1536], // 010011001
  [9, 1600], // 010011010
  [9, 1728], // 010011011
  ...rep(4, [7, 18]), // 0100111xx
  ...rep(4, [7, 24]), // 0101000xx
  ...rep(2, [8, 49]), // 01010010x
  ...rep(2, [8, 50]), // 01010011x
  ...rep(2, [8, 51]), // 01010100x
  ...rep(2, [8, 52]), // 01010101x
  ...rep(4, [7, 25]), // 0101011xx
  ...rep(2, [8, 55]), // 01011000x
  ...rep(2, [8, 56]), // 01011001x
  ...rep(2, [8, 57]), // 01011010x
  ...rep(2, [8, 58]), // 01011011x
  ...rep(8, [6, 192]), // 010111xxx
  ...rep(8, [6, 1664]), // 011000xxx
  ...rep(2, [8, 448]), // 01100100x
  ...rep(2, [8, 512]), // 01100101x
  [9, 704], // 011001100
  [9, 768], // 011001101
  ...rep(2, [8, 640]), // 01100111x
  ...rep(2, [8, 576]), // 01101000x
  [9, 832], // 011010010
  [9, 896], // 011010011
  [9, 960], // 011010100
  [9, 1024], // 011010101
  [9, 1088], // 011010110
  [9, 1152], // 011010111
  [9, 1216], // 011011000
  [9, 1280], // 011011001
  [9, 1344], // 011011010
  [9, 1408], // 011011011
  ...rep(4, [7, 256]), // 0110111xx
  ...rep(32, [4, 2]), // 0111xxxxx
  ...rep(32, [4, 3]), // 1000xxxxx
  ...rep(16, [5, 128]), // 10010xxxx
  ...rep(16, [5, 8]), // 10011xxxx
  ...rep(16, [5, 9]), // 10100xxxx
  ...rep(8, [6, 16]), // 101010xxx
  ...rep(8, [6, 17]), // 101011xxx
  ...rep(32, [4, 4]), // 1011xxxxx
  ...rep(32, [4, 5]), // 1100xxxxx
  ...rep(8, [6, 14]), // 110100xxx
  ...rep(8, [6, 15]), // 110101xxx
  ...rep(16, [5, 64]), // 11011xxxx
  ...rep(32, [4, 6]), // 1110xxxxx
  ...rep(32, [4, 7]), // 1111xxxxx
];

const blackTable1: readonly Entry[] = [
  ...rep(2, NONE), // 000000000000x
  ...rep(2, [12, ccittEOL]), // 000000000001x
  ...rep(4, NONE), // 00000000001xx
  ...rep(4, NONE), // 00000000010xx
  ...rep(4, NONE), // 00000000011xx
  ...rep(4, NONE), // 00000000100xx
  ...rep(4, NONE), // 00000000101xx
  ...rep(4, NONE), // 00000000110xx
  ...rep(4, NONE), // 00000000111xx
  ...rep(4, [11, 1792]), // 00000001000xx
  ...rep(2, [12, 1984]), // 000000010010x
  ...rep(2, [12, 2048]), // 000000010011x
  ...rep(2, [12, 2112]), // 000000010100x
  ...rep(2, [12, 2176]), // 000000010101x
  ...rep(2, [12, 2240]), // 000000010110x
  ...rep(2, [12, 2304]), // 000000010111x
  ...rep(4, [11, 1856]), // 00000001100xx
  ...rep(4, [11, 1920]), // 00000001101xx
  ...rep(2, [12, 2368]), // 000000011100x
  ...rep(2, [12, 2432]), // 000000011101x
  ...rep(2, [12, 2496]), // 000000011110x
  ...rep(2, [12, 2560]), // 000000011111x
  ...rep(8, [10, 18]), // 0000001000xxx
  ...rep(2, [12, 52]), // 000000100100x
  [13, 640], // 0000001001010
  [13, 704], // 0000001001011
  [13, 768], // 0000001001100
  [13, 832], // 0000001001101
  ...rep(2, [12, 55]), // 000000100111x
  ...rep(2, [12, 56]), // 000000101000x
  [13, 1280], // 0000001010010
  [13, 1344], // 0000001010011
  [13, 1408], // 0000001010100
  [13, 1472], // 0000001010101
  ...rep(2, [12, 59]), // 000000101011x
  ...rep(2, [12, 60]), // 000000101100x
  [13, 1536], // 0000001011010
  [13, 1600], // 0000001011011
  ...rep(4, [11, 24]), // 00000010111xx
  ...rep(4, [11, 25]), // 00000011000xx
  [13, 1664], // 0000001100100
  [13, 1728], // 0000001100101
  ...rep(2, [12, 320]), // 000000110011x
  ...rep(2, [12, 384]), // 000000110100x
  ...rep(2, [12, 448]), // 000000110101x
  [13, 512], // 0000001101100
  [13, 576], // 0000001101101
  ...rep(2, [12, 53]), // 000000110111x
  ...rep(2, [12, 54]), // 000000111000x
  [13, 896], // 0000001110010
  [13, 960], // 0000001110011
  [13, 1024], // 0000001110100
  [13, 1088], // 0000001110101
  [13, 1152], // 0000001110110
  [13, 1216], // 0000001110111
  ...rep(8, [10, 64]), // 0000001111xxx
];

const blackTable2: readonly Entry[] = [
  ...rep(16, [8, 13]), // 00000100xxxx
  ...rep(2, [11, 23]), // 00000101000x
  [12, 50], // 000001010010
  [12, 51], // 000001010011
  [12, 44], // 000001010100
  [12, 45], // 000001010101
  [12, 46], // 000001010110
  [12, 47], // 000001010111
  [12, 57], // 000001011000
  [12, 58], // 000001011001
  [12, 61], // 000001011010
  [12, 256], // 000001011011
  ...rep(4, [10, 16]), // 0000010111xx
  ...rep(4, [10, 17]), // 0000011000xx
  [12, 48], // 000001100100
  [12, 49], // 000001100101
  [12, 62], // 000001100110
  [12, 63], // 000001100111
  [12, 30], // 000001101000
  [12, 31], // 000001101001
  [12, 32], // 000001101010
  [12, 33], // 000001101011
  [12, 40], // 000001101100
  [12, 41], // 000001101101
  ...rep(2, [11, 22]), // 00000110111x
  ...rep(16, [8, 14]), // 00000111xxxx
  ...rep(32, [7, 10]), // 0000100xxxxx
  ...rep(32, [7, 11]), // 0000101xxxxx
  ...rep(8, [9, 15]), // 000011000xxx
  [12, 128], // 000011001000
  [12, 192], // 000011001001
  [12, 26], // 000011001010
  [12, 27], // 000011001011
  [12, 28], // 000011001100
  [12, 29], // 000011001101
  ...rep(2, [11, 19]), // 00001100111x
  ...rep(2, [11, 20]), // 00001101000x
  [12, 34], // 000011010010
  [12, 35], // 000011010011
  [12, 36], // 000011010100
  [12, 37], // 000011010101
  [12, 38], // 000011010110
  [12, 39], // 000011010111
  ...rep(2, [11, 21]), // 00001101100x
  [12, 42], // 000011011010
  [12, 43], // 000011011011
  ...rep(4, [10, 0]), // 0000110111xx
  ...rep(32, [7, 12]), // 0000111xxxxx
];

const blackTable3: readonly Entry[] = [
  ...rep(4, NONE), // 0000xx
  [6, 9], // 000100
  [6, 8], // 000101
  ...rep(2, [5, 7]), // 00011x
  ...rep(4, [4, 6]), // 0010xx
  ...rep(4, [4, 5]), // 0011xx
  ...rep(8, [3, 1]), // 010xxx
  ...rep(8, [3, 4]), // 011xxx
  ...rep(16, [2, 3]), // 10xxxx
  ...rep(16, [2, 2]), // 11xxxx
];

/** Sets bits `from` to `to` (exclusive) of the row at `out[at]` to 0: a black run. */
function clearBits(out: Uint8Array, at: number, from: number, to: number): void {
  let x = from;
  for (; x < to && x & 7; x++) out[at + (x >> 3)] &= ~(0x80 >> (x & 7));
  const whole = to & ~7;
  if (x < whole) {
    out.fill(0, at + (x >> 3), at + (whole >> 3));
    x = whole;
  }
  for (; x < to; x++) out[at + (x >> 3)] &= ~(0x80 >> (x & 7));
}

/** The decoder of pdf.js: `readRow` decodes a row, `writeRow` writes it out. */
class CcittFaxDecoder {
  private readonly data: Uint8Array;
  private pos = 0;
  private eof = false;
  private readonly encoding: number;
  private readonly eoline: boolean;
  private readonly byteAlign: boolean;
  readonly columns: number;
  private readonly rows: number;
  private readonly eoblock: boolean;
  private readonly black: boolean;
  private readonly codingLine: Uint32Array;
  private readonly refLine: Uint32Array;
  private codingPos = 0;
  private row = 0;
  private nextLine2D: boolean;
  private inputBits = 0;
  private inputBuf = 0;
  private rowsDone = false;
  private err = false;

  constructor(data: Uint8Array, options: CcittOptions) {
    this.data = data;
    this.encoding = options.k;
    this.eoline = options.endOfLine;
    this.byteAlign = options.encodedByteAlign;
    this.columns = options.columns;
    this.rows = options.rows;
    this.eoblock = options.endOfBlock;
    this.black = options.blackIs1;

    this.codingLine = new Uint32Array(this.columns + 1);
    this.refLine = new Uint32Array(this.columns + 2);
    this.codingLine[0] = this.columns;
    this.nextLine2D = this.encoding < 0;

    let code1 = this.lookBits(12);
    while (code1 === 0) {
      this.eatBits(1);
      code1 = this.lookBits(12);
    }
    if (code1 === 1) this.eatBits(12);
    if (this.encoding > 0) {
      this.nextLine2D = !this.lookBits(1);
      this.eatBits(1);
    }
  }

  private next(): number {
    return this.pos < this.data.length ? this.data[this.pos++] : -1;
  }

  /**
   * Decodes the next row into `codingLine`, the ends of its runs (white first); false at the
   * end of the data. This is the first half of pdf.js's `readNextChar`.
   */
  readRow(): boolean {
    if (this.rowsDone) this.eof = true;
    if (this.eof) return false;
    const refLine = this.refLine;
    const codingLine = this.codingLine;
    const columns = this.columns;

    let refPos: number;
    let blackPixels: number;
    let i: number;

    this.err = false;

    let code1: number;
    let code2: number;
    let code3: number;
    if (this.nextLine2D) {
      for (i = 0; codingLine[i] < columns; ++i) refLine[i] = codingLine[i];
      refLine[i++] = columns;
      refLine[i] = columns;
      codingLine[0] = 0;
      this.codingPos = 0;
      refPos = 0;
      blackPixels = 0;

      while (codingLine[this.codingPos] < columns) {
        code1 = this.getTwoDimCode();
        switch (code1) {
          case twoDimPass:
            this.addPixels(refLine[refPos + 1], blackPixels);
            if (refLine[refPos + 1] < columns) refPos += 2;
            break;
          case twoDimHoriz:
            code1 = code2 = 0;
            if (blackPixels) {
              do {
                code1 += code3 = this.getBlackCode();
              } while (code3 >= 64);
              do {
                code2 += code3 = this.getWhiteCode();
              } while (code3 >= 64);
            } else {
              do {
                code1 += code3 = this.getWhiteCode();
              } while (code3 >= 64);
              do {
                code2 += code3 = this.getBlackCode();
              } while (code3 >= 64);
            }
            this.addPixels(codingLine[this.codingPos] + code1, blackPixels);
            if (codingLine[this.codingPos] < columns) {
              this.addPixels(codingLine[this.codingPos] + code2, blackPixels ^ 1);
            }
            while (refLine[refPos] <= codingLine[this.codingPos] && refLine[refPos] < columns) {
              refPos += 2;
            }
            break;
          case twoDimVertR3:
          case twoDimVertR2:
          case twoDimVertR1:
          case twoDimVert0: {
            const shift =
              code1 === twoDimVertR3
                ? 3
                : code1 === twoDimVertR2
                  ? 2
                  : code1 === twoDimVertR1
                    ? 1
                    : 0;
            this.addPixels(refLine[refPos] + shift, blackPixels);
            blackPixels ^= 1;
            if (codingLine[this.codingPos] < columns) {
              ++refPos;
              while (refLine[refPos] <= codingLine[this.codingPos] && refLine[refPos] < columns) {
                refPos += 2;
              }
            }
            break;
          }
          case twoDimVertL3:
          case twoDimVertL2:
          case twoDimVertL1: {
            const shift = code1 === twoDimVertL3 ? 3 : code1 === twoDimVertL2 ? 2 : 1;
            this.addPixelsNeg(refLine[refPos] - shift, blackPixels);
            blackPixels ^= 1;
            if (codingLine[this.codingPos] < columns) {
              if (refPos > 0) --refPos;
              else ++refPos;
              while (refLine[refPos] <= codingLine[this.codingPos] && refLine[refPos] < columns) {
                refPos += 2;
              }
            }
            break;
          }
          case ccittEOF:
            this.addPixels(columns, 0);
            this.eof = true;
            break;
          default:
            // A bad two-dimensional code: the rest of the row is white.
            this.addPixels(columns, 0);
            this.err = true;
        }
      }
    } else {
      codingLine[0] = 0;
      this.codingPos = 0;
      blackPixels = 0;
      while (codingLine[this.codingPos] < columns) {
        code1 = 0;
        if (blackPixels) {
          do {
            code1 += code3 = this.getBlackCode();
          } while (code3 >= 64);
        } else {
          do {
            code1 += code3 = this.getWhiteCode();
          } while (code3 >= 64);
        }
        this.addPixels(codingLine[this.codingPos] + code1, blackPixels);
        blackPixels ^= 1;
      }
    }

    let gotEOL = false;

    if (this.byteAlign) this.inputBits &= ~7;

    if (!this.eoblock && this.row === this.rows - 1) {
      this.rowsDone = true;
    } else {
      code1 = this.lookBits(12);
      if (this.eoline) {
        while (code1 !== ccittEOF && code1 !== 1) {
          this.eatBits(1);
          code1 = this.lookBits(12);
        }
      } else {
        while (code1 === 0) {
          this.eatBits(1);
          code1 = this.lookBits(12);
        }
      }
      if (code1 === 1) {
        this.eatBits(12);
        gotEOL = true;
      } else if (code1 === ccittEOF) {
        this.eof = true;
      }
    }

    if (!this.eof && this.encoding > 0 && !this.rowsDone) {
      this.nextLine2D = !this.lookBits(1);
      this.eatBits(1);
    }

    if (this.eoblock && gotEOL && this.byteAlign) {
      code1 = this.lookBits(12);
      if (code1 === 1) {
        this.eatBits(12);
        if (this.encoding > 0) {
          this.lookBits(1);
          this.eatBits(1);
        }
        if (this.encoding >= 0) {
          for (i = 0; i < 4; ++i) {
            // The return-to-control codes; a bad one is passed over, as pdf.js does.
            this.lookBits(12);
            this.eatBits(12);
            if (this.encoding > 0) {
              this.lookBits(1);
              this.eatBits(1);
            }
          }
        }
        this.eof = true;
      }
    } else if (this.err && this.eoline) {
      for (;;) {
        code1 = this.lookBits(13);
        if (code1 === ccittEOF) {
          this.eof = true;
          return false;
        }
        if (code1 >> 1 === 1) break;
        this.eatBits(1);
      }
      this.eatBits(12);
      if (this.encoding > 0) {
        this.eatBits(1);
        this.nextLine2D = !(code1 & 1);
      }
    }

    this.row++;
    return true;
  }

  /**
   * Writes the row last read at `out[at]`: one bit a pixel, 1 for white unless /BlackIs1, the
   * bits past the last column 0 before that switch. pdf.js's `readNextChar` gives the same bytes
   * one at a time from the same runs.
   */
  writeRow(out: Uint8Array, at: number): void {
    const codingLine = this.codingLine;
    const columns = this.columns;
    const rowBytes = (columns + 7) >> 3;
    out.fill(0xff, at, at + rowBytes);
    let start = 0;
    for (let i = 0; ; i++) {
      const end = Math.min(codingLine[i], columns);
      if (i & 1) clearBits(out, at, start, end);
      if (end >= columns) break;
      start = end;
    }
    if (columns & 7) out[at + rowBytes - 1] &= 0xff00 >> (columns & 7);
    if (this.black) for (let k = at; k < at + rowBytes; k++) out[k] ^= 0xff;
  }

  private addPixels(end: number, blackPixels: number): void {
    const codingLine = this.codingLine;
    let codingPos = this.codingPos;
    let a1 = end;
    if (a1 > codingLine[codingPos]) {
      if (a1 > this.columns) {
        this.err = true;
        a1 = this.columns;
      }
      if ((codingPos & 1) ^ blackPixels) ++codingPos;
      codingLine[codingPos] = a1;
    }
    this.codingPos = codingPos;
  }

  private addPixelsNeg(end: number, blackPixels: number): void {
    const codingLine = this.codingLine;
    let codingPos = this.codingPos;
    let a1 = end;
    if (a1 > codingLine[codingPos]) {
      if (a1 > this.columns) {
        this.err = true;
        a1 = this.columns;
      }
      if ((codingPos & 1) ^ blackPixels) ++codingPos;
      codingLine[codingPos] = a1;
    } else if (a1 < codingLine[codingPos]) {
      if (a1 < 0) {
        this.err = true;
        a1 = 0;
      }
      while (codingPos > 0 && a1 < codingLine[codingPos - 1]) --codingPos;
      codingLine[codingPos] = a1;
    }
    this.codingPos = codingPos;
  }

  /**
   * Looks a code up bit by bit, from `start` to `end` bits, for data that may end without an
   * end-of-block code. Returns [found, value, read]; `read` is false when the data ran out.
   */
  private findTableCode(
    start: number,
    end: number,
    table: readonly Entry[],
    limit = 0,
  ): [boolean, number, boolean] {
    for (let i = start; i <= end; ++i) {
      let code = this.lookBits(i);
      if (code === ccittEOF) return [true, 1, false];
      if (i < end) code <<= end - i;
      if (!limit || code >= limit) {
        const p = table[code - limit];
        if (p[0] === i) {
          this.eatBits(i);
          return [true, p[1], true];
        }
      }
    }
    return [false, 0, false];
  }

  private getTwoDimCode(): number {
    if (this.eoblock) {
      const p = twoDimTable[this.lookBits(7)];
      if (p && p[0] > 0) {
        this.eatBits(p[0]);
        return p[1];
      }
    } else {
      const result = this.findTableCode(1, 7, twoDimTable);
      if (result[0] && result[2]) return result[1];
    }
    return ccittEOF;
  }

  private getWhiteCode(): number {
    if (this.eoblock) {
      const code = this.lookBits(12);
      if (code === ccittEOF) return 1;
      const p = code >> 5 === 0 ? whiteTable1[code] : whiteTable2[code >> 3];
      if (p[0] > 0) {
        this.eatBits(p[0]);
        return p[1];
      }
    } else {
      let result = this.findTableCode(1, 9, whiteTable2);
      if (result[0]) return result[1];
      result = this.findTableCode(11, 12, whiteTable1);
      if (result[0]) return result[1];
    }
    // A bad white code: one bit is dropped and one white pixel counted.
    this.eatBits(1);
    return 1;
  }

  private getBlackCode(): number {
    if (this.eoblock) {
      const code = this.lookBits(13);
      if (code === ccittEOF) return 1;
      let p: Entry;
      if (code >> 7 === 0) p = blackTable1[code];
      else if (code >> 9 === 0 && code >> 7 !== 0) p = blackTable2[(code >> 1) - 64];
      else p = blackTable3[code >> 7];
      if (p[0] > 0) {
        this.eatBits(p[0]);
        return p[1];
      }
    } else {
      let result = this.findTableCode(2, 6, blackTable3);
      if (result[0]) return result[1];
      result = this.findTableCode(7, 12, blackTable2, 64);
      if (result[0]) return result[1];
      result = this.findTableCode(10, 13, blackTable1);
      if (result[0]) return result[1];
    }
    this.eatBits(1);
    return 1;
  }

  private lookBits(n: number): number {
    while (this.inputBits < n) {
      const c = this.next();
      if (c === -1) {
        if (this.inputBits === 0) return ccittEOF;
        return (this.inputBuf << (n - this.inputBits)) & (0xffff >> (16 - n));
      }
      this.inputBuf = (this.inputBuf << 8) | c;
      this.inputBits += 8;
    }
    return (this.inputBuf >> (this.inputBits - n)) & (0xffff >> (16 - n));
  }

  private eatBits(n: number): void {
    this.inputBits -= n;
    if (this.inputBits < 0) this.inputBits = 0;
  }
}

/** Widest line accepted: two line buffers of this many 32-bit entries are allocated. */
export const CCITT_MAX_COLUMNS = 1 << 18;

/** Output at most: 64 MB, a page of 23,000 by 23,000 pixels. */
const MAX_OUTPUT_BYTES = 1 << 26;

/**
 * Decodes CCITT fax data to packed rows of one bit a pixel, `ceil(columns / 8)` bytes a row,
 * 1 for white unless /BlackIs1 is true (the PDF reading of a /DeviceGray sample). With `maxRows`
 * above 0 (the image's /Height) exactly that many rows come out: data past them is not read and
 * rows the data does not hold are white. Without it the output stops at 64 MB. Throws on
 * columns that are not a whole number from 1 to `CCITT_MAX_COLUMNS`, and on `maxRows` rows over
 * 64 MB.
 */
export function decodeCcitt(
  data: Uint8Array,
  options: Partial<CcittOptions> = {},
  maxRows = 0,
): Uint8Array {
  const opts: CcittOptions = { ...CCITT_DEFAULTS, ...options };
  // As pdf.js reads `Columns || 1728`: zero is the default width.
  if (opts.columns === 0) opts.columns = CCITT_DEFAULTS.columns;
  if (!Number.isInteger(opts.columns) || opts.columns < 1 || opts.columns > CCITT_MAX_COLUMNS)
    throw new Error("bad CCITTFaxDecode columns");
  const decoder = new CcittFaxDecoder(data, opts);
  const rowBytes = (opts.columns + 7) >> 3;

  if (maxRows > 0) {
    if (maxRows * rowBytes > MAX_OUTPUT_BYTES) throw new Error("CCITTFaxDecode image too large");
    const out = new Uint8Array(maxRows * rowBytes).fill(opts.blackIs1 ? 0 : 0xff);
    for (let row = 0; row < maxRows && decoder.readRow(); row++)
      decoder.writeRow(out, row * rowBytes);
    return out;
  }

  const most = Math.floor(MAX_OUTPUT_BYTES / rowBytes) * rowBytes;
  let out = new Uint8Array(Math.min(most, 256 * rowBytes));
  let length = 0;
  while (length < most && decoder.readRow()) {
    if (length === out.length) {
      const grown = new Uint8Array(Math.min(most, length * 2));
      grown.set(out);
      out = grown;
    }
    decoder.writeRow(out, length);
    length += rowBytes;
  }
  return out.slice(0, length);
}
