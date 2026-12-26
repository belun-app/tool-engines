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

/*
 * JPXDecode (ISO 32000-1, 7.4.9): JPEG 2000 pictures, codestreams of ISO/IEC 15444-1 bare or in
 * a JP2 file.
 *
 * Ported to TypeScript from pdf.js `src/core/jpx.js` and `src/core/arithmetic_decoder.js` at tag
 * v4.1.392 (fcb76a78), https://github.com/mozilla/pdf.js: the last release whose JPEG 2000
 * decoder is written in JavaScript (4.2 replaced it with OpenJPEG built to WebAssembly). Its
 * tiles are joined as `src/core/jpx_stream.js` of that tag joins them. Changes from those files:
 * - types; the log calls are gone; `parseImageProperties` is left out;
 * - the packet iterators are classes, and the code-blocks of a sub-band are grouped by precinct
 *   when they are built, so a packet takes its own without reading all of them (the same order);
 * - limits for data from untrusted files: the picture's size and samples, its components, its
 *   tiles, its resolution levels and its code-blocks, the checks of SIZ and COD the standard
 *   makes (A.5.1, A.6.1), and a code-block decodes no more coding passes than its bit-planes
 *   hold;
 * - data is never read past the tile-part it belongs to: a packet header that runs past it, or
 *   a tile-part longer than the codestream, is damaged data (pdf.js read zero bits there, and a
 *   stream cut inside a packet header never returned); the decoding goes on at the next
 *   tile-part, and the picture is reported as partial (`JpxPicture.partial`);
 * - a JP2 palette (`pclr`), components sampled at less than full size, tiles whose origin is
 *   odd at some resolution (the wavelet assumes even ones), a coding style of its own for a
 *   component (COC, which pdf.js skipped) and the coding styles pdf.js only warned about
 *   (selective arithmetic coding bypass, termination on each coding pass, vertically causal
 *   context) are refused: the picture is skipped instead of drawn wrong;
 * - samples of fewer than 8 bits are scaled to 8 (pdf.js shifts them right by a negative count);
 * - tiles are placed from the picture's own origin (`XOsiz`, `YOsiz`), and a tile no data
 *   reached is left at mid grey, as a tile with no code-blocks decodes, instead of failing, and
 *   bytes after a tile's last packet end its tile-part instead of the codestream;
 * - two slips: the precinct index of the position-first progressions divided x by the
 *   precinct's height and y by its width (the same when precincts are square), and a code-block
 *   above its precinct's first row would have set the column bound instead of the row bound.
 * The decoding itself, and its recovery from damaged data, are pdf.js's. This file stays under
 * the Apache License 2.0; see oss/THIRD_PARTY_NOTICES.md.
 */

/** A decoded picture: `components` samples of 8 bits a pixel, rows top to bottom. */
export interface JpxPicture {
  width: number;
  height: number;
  components: number;
  data: Uint8Array;
  /**
   * The colour space a JP2 file names in its `colr` box by number (sRGB, sYCC, greyscale or
   * CMYK), null for a bare codestream or another kind. A PDF's /ColorSpace comes first.
   */
  colorSpace: "gray" | "rgb" | "cmyk" | null;
  /**
   * The decoding stopped at damaged data (a stream cut short, a marker this decoder does not
   * know, a tile no data reached): what was read is drawn, the rest is mid grey or blurred.
   */
  partial: boolean;
}

/** Pixels of a picture decoded at most (the PDF reader draws no larger image). */
export const JPX_MAX_PIXELS = 50_000_000;
/**
 * Samples (pixels × components) of a picture at most: a tile's components are held at once as
 * 32-bit numbers, 256 MiB at this bound. The largest of the 128 JPEG 2000 pictures of the wild
 * set has 26.3 million.
 */
const MAX_SAMPLES = 1 << 26;
/** Components of a picture at most: a colour space and its alpha leave room to spare. */
const MAX_COMPONENTS = 16;
/**
 * Code-blocks of a picture at most, over its tiles and components: blocks of 32 × 32 over the
 * most samples need about 90,000.
 */
const MAX_CODEBLOCKS = 1 << 20;
/**
 * Resolution levels of a picture at most, over its tiles and components (each with its sub-bands
 * and precincts), as its SIZ and each COD marker give them: the tile-components count once each at
 * SIZ, then once for each level a COD asks. The pictures of the benchmark's wild PDFs need at most
 * 2,520.
 */
const MAX_RESOLUTIONS = 1 << 16;
/** Decomposition levels at most: `1 << levels` stays a positive 32-bit number. */
const MAX_LEVELS = 30;
/** Quality layers at most: the inclusion tree keeps a layer number and its successor in a byte. */
const MAX_LAYERS = 254;

class JpxError extends Error {
  constructor(msg: string) {
    super(`JPX error: ${msg}`);
    this.name = "JpxError";
  }
}

/** A picture this decoder does not draw: unlike damaged data, never decoded as far as it goes. */
class JpxRefusal extends JpxError {}

/* ------------------------------------------------------------------ *
 * The arithmetic decoder (Annex C)
 * ------------------------------------------------------------------ */

// Table C-2, one typed array a column: Qe, the next index after an MPS and after an LPS, and
// whether an LPS switches the MPS sense.
const QE = new Uint16Array([
  0x5601, 0x3401, 0x1801, 0x0ac1, 0x0521, 0x0221, 0x5601, 0x5401, 0x4801, 0x3801, 0x3001, 0x2401,
  0x1c01, 0x1601, 0x5601, 0x5401, 0x5101, 0x4801, 0x3801, 0x3401, 0x3001, 0x2801, 0x2401, 0x2201,
  0x1c01, 0x1801, 0x1601, 0x1401, 0x1201, 0x1101, 0x0ac1, 0x09c1, 0x08a1, 0x0521, 0x0441, 0x02a1,
  0x0221, 0x0141, 0x0111, 0x0085, 0x0049, 0x0025, 0x0015, 0x0009, 0x0005, 0x0001, 0x5601,
]);
const NMPS = new Uint8Array([
  1, 2, 3, 4, 5, 38, 7, 8, 9, 10, 11, 12, 13, 29, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
  27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 45, 46,
]);
const NLPS = new Uint8Array([
  1, 6, 9, 12, 29, 33, 6, 14, 14, 14, 17, 18, 20, 21, 14, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22,
  23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46,
]);
const SWITCH = new Uint8Array([
  1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
]);

/**
 * The QM coder's decoding as JPEG 2000 Part I, Annex C.3 defines it. A byte past the data reads
 * as 0xFF, as the standard asks.
 */
class ArithmeticDecoder {
  private readonly data: Uint8Array;
  private bp: number;
  private readonly dataEnd: number;
  private chigh: number;
  private clow: number;
  private ct = 0;
  private a: number;

  // C.3.5 Initialisation of the decoder (INITDEC)
  constructor(data: Uint8Array, start: number, end: number) {
    this.data = data;
    this.bp = start;
    this.dataEnd = end;

    this.chigh = data[start] ?? 0;
    this.clow = 0;

    this.byteIn();

    this.chigh = ((this.chigh << 7) & 0xffff) | ((this.clow >> 9) & 0x7f);
    this.clow = (this.clow << 7) & 0xffff;
    this.ct -= 7;
    this.a = 0x8000;
  }

  // C.3.4 Compressed data input (BYTEIN)
  private byteIn(): void {
    const data = this.data;
    let bp = this.bp;

    if (data[bp] === 0xff) {
      if ((data[bp + 1] ?? 0) > 0x8f) {
        this.clow += 0xff00;
        this.ct = 8;
      } else {
        bp++;
        this.clow += (data[bp] ?? 0) << 9;
        this.ct = 7;
        this.bp = bp;
      }
    } else {
      bp++;
      this.clow += bp < this.dataEnd ? data[bp] << 8 : 0xff00;
      this.ct = 8;
      this.bp = bp;
    }
    if (this.clow > 0xffff) {
      this.chigh += this.clow >> 16;
      this.clow &= 0xffff;
    }
  }

  // C.3.2 Decoding a decision (DECODE)
  readBit(contexts: Int8Array, pos: number): number {
    // Contexts are packed into 1 byte:
    // highest 7 bits carry cx.index, lowest bit carries cx.mps
    let cxIndex = contexts[pos] >> 1;
    let cxMps = contexts[pos] & 1;
    const qeIcx = QE[cxIndex];
    let d: number;
    let a = this.a - qeIcx;

    if (this.chigh < qeIcx) {
      // exchangeLps
      if (a < qeIcx) {
        a = qeIcx;
        d = cxMps;
        cxIndex = NMPS[cxIndex];
      } else {
        a = qeIcx;
        d = 1 ^ cxMps;
        if (SWITCH[cxIndex] === 1) cxMps = d;
        cxIndex = NLPS[cxIndex];
      }
    } else {
      this.chigh -= qeIcx;
      if ((a & 0x8000) !== 0) {
        this.a = a;
        return cxMps;
      }
      // exchangeMps
      if (a < qeIcx) {
        d = 1 ^ cxMps;
        if (SWITCH[cxIndex] === 1) cxMps = d;
        cxIndex = NLPS[cxIndex];
      } else {
        d = cxMps;
        cxIndex = NMPS[cxIndex];
      }
    }
    this.renormalize(a);
    contexts[pos] = (cxIndex << 1) | cxMps;
    return d;
  }

  // C.3.3 renormD: a shifts left until its bit 15 is set, C with it, a byte read in whenever the
  // bits of the last one are used up. The shifts between two bytes are made at once: C's low half
  // is under 0x10000 (BYTEIN carries the rest into the high half), so its top s bits go into the
  // high half as s single shifts would move them. Apart from `readBit`, which stays small enough
  // to be inlined in the passes.
  private renormalize(from: number): void {
    let shift = Math.clz32(from) - 16;
    this.a = from << shift;
    do {
      if (this.ct === 0) this.byteIn();
      const s = shift < this.ct ? shift : this.ct;
      this.chigh = ((this.chigh << s) & 0xffff) | (this.clow >> (16 - s));
      this.clow = (this.clow << s) & 0xffff;
      this.ct -= s;
      shift -= s;
    } while (shift > 0);
  }
}

/* ------------------------------------------------------------------ *
 * Codestream structures
 * ------------------------------------------------------------------ */

const readUint16 = (data: Uint8Array, offset: number): number =>
  ((data[offset] << 8) | data[offset + 1]) >>> 0;

const readUint32 = (data: Uint8Array, offset: number): number =>
  ((data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]) >>>
  0;

/** ceil(log2(x)), 0 for x ≤ 1, as pdf.js's `core_utils.js` computes it. */
const log2 = (x: number): number => (x > 0 ? Math.ceil(Math.log2(x)) : 0);

type SubbandType = "LL" | "HL" | "LH" | "HH";

// Table E.1
const SubbandsGainLog2: Record<SubbandType, number> = {
  LL: 0,
  LH: 1,
  HL: 1,
  HH: 2,
};

interface Siz {
  Xsiz: number;
  Ysiz: number;
  XOsiz: number;
  YOsiz: number;
  XTsiz: number;
  YTsiz: number;
  XTOsiz: number;
  YTOsiz: number;
  Csiz: number;
}

interface Component {
  precision: number;
  isSigned: boolean;
  XRsiz: number;
  YRsiz: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  width: number;
  height: number;
}

interface Spqcd {
  epsilon: number;
  mu: number;
}

interface Quantization {
  noQuantization: boolean;
  scalarExpounded: boolean;
  guardBits: number;
  SPqcds: Spqcd[];
}

interface CodingStyle {
  entropyCoderWithCustomPrecincts: boolean;
  sopMarkerUsed: boolean;
  ephMarkerUsed: boolean;
  progressionOrder: number;
  layersCount: number;
  multipleComponentTransform: number;
  decompositionLevelsCount: number;
  xcb: number;
  ycb: number;
  selectiveArithmeticCodingBypass: boolean;
  resetContextProbabilities: boolean;
  terminationOnEachCodingPass: boolean;
  verticallyStripe: boolean;
  predictableTermination: boolean;
  segmentationSymbolUsed: boolean;
  reversibleTransformation: number;
  precinctsSizes: Array<{ PPx: number; PPy: number }> | null;
}

/** The header of a tile-part (SOT) with the coding settings in force for its tile. */
interface TilePart {
  index: number;
  length: number;
  dataEnd: number;
  partIndex: number;
  partsCount: number;
  COD: CodingStyle | null;
  COC: Array<CodingStyle | undefined>;
  QCD: Quantization | null;
  QCC: Array<Quantization | undefined>;
}

interface PacketItem {
  data: Uint8Array;
  start: number;
  end: number;
  codingpasses: number;
}

interface Precinct {
  cbxMin: number;
  cbyMin: number;
  cbxMax: number;
  cbyMax: number;
  inclusionTree: InclusionTree | null;
  zeroBitPlanesTree: TagTree | null;
}

interface Codeblock {
  cbx: number;
  cby: number;
  tbx0: number;
  tby0: number;
  tbx1: number;
  tby1: number;
  tbx0_: number;
  tby0_: number;
  tbx1_: number;
  tby1_: number;
  precinctNumber: number;
  subbandType: SubbandType;
  Lblock: number;
  precinct: Precinct;
  included: boolean | undefined;
  zeroBitPlanes: number;
  data: PacketItem[] | undefined;
}

interface PrecinctParameters {
  precinctWidth: number;
  precinctHeight: number;
  numprecinctswide: number;
  numprecinctshigh: number;
  numprecincts: number;
  precinctWidthInSubband: number;
  precinctHeightInSubband: number;
}

interface Resolution {
  trx0: number;
  try0: number;
  trx1: number;
  try1: number;
  resLevel: number;
  precinctParameters: PrecinctParameters;
  subbands: Subband[];
}

interface Subband {
  type: SubbandType;
  tbx0: number;
  tby0: number;
  tbx1: number;
  tby1: number;
  resolution: Resolution;
  codeblocks: Codeblock[];
  /** The code-blocks of each precinct, in the order of `codeblocks`. */
  byPrecinct: Map<number, Codeblock[]>;
}

interface TileComponent {
  tcx0: number;
  tcy0: number;
  tcx1: number;
  tcy1: number;
  width: number;
  height: number;
  codingStyleParameters: CodingStyle | null;
  quantizationParameters: Quantization | null;
  resolutions: Resolution[];
  subbands: Subband[];
}

interface Packet {
  layerNumber: number;
  codeblocks: Codeblock[];
}

interface PacketIterator {
  /** The next packet of the progression; null once every packet of the tile has come. */
  nextPacket(): Packet | null;
}

interface Tile {
  tx0: number;
  ty0: number;
  tx1: number;
  ty1: number;
  width: number;
  height: number;
  components: TileComponent[];
  codingStyleDefaultParameters: CodingStyle | null;
  packetsIterator: PacketIterator | null;
}

interface Context {
  mainHeader: boolean;
  SIZ: Siz | null;
  components: Component[];
  tiles: Tile[];
  QCD: Quantization | null;
  QCC: Array<Quantization | undefined>;
  COD: CodingStyle | null;
  COC: Array<CodingStyle | undefined>;
  currentTile: TilePart | null;
  codeblocks: number;
  /** Damaged data was met: part of the picture is not drawn (`JpxPicture.partial`). */
  damaged: boolean;
}

/** A decoded tile: its place in the reference grid and its interleaved samples. */
interface TileImage {
  left: number;
  top: number;
  width: number;
  height: number;
  items: Uint8ClampedArray;
}

const need = <T>(value: T | null | undefined, what: string): T => {
  if (value === null || value === undefined) throw new JpxError(`missing ${what}`);
  return value;
};

/* ------------------------------------------------------------------ *
 * File and codestream
 * ------------------------------------------------------------------ */

class JpxImage {
  width = 0;
  height = 0;
  componentsCount = 0;
  tiles: TileImage[] | null = null;
  siz: Siz | null = null;
  colorSpace: JpxPicture["colorSpace"] = null;
  partial = false;

  parse(data: Uint8Array): void {
    const head = readUint16(data, 0);
    // No box header, immediate start of codestream (SOC)
    if (head === 0xff4f) {
      this.parseCodestream(data, 0, data.length);
      return;
    }

    const length = data.length;
    let position = 0;
    while (position < length) {
      let headerSize = 8;
      let lbox = readUint32(data, position);
      const tbox = readUint32(data, position + 4);
      position += headerSize;
      if (lbox === 1) {
        // XLBox: read UInt64 according to spec.
        // JavaScript's int precision of 53 bit should be sufficient here.
        lbox = readUint32(data, position) * 4294967296 + readUint32(data, position + 4);
        position += 8;
        headerSize += 8;
      }
      if (lbox === 0) lbox = length - position + headerSize;
      if (lbox < headerSize) throw new JpxError("Invalid box field size");
      const dataLength = lbox - headerSize;
      let jumpDataLength = true;
      switch (tbox) {
        case 0x6a703268: // 'jp2h'
          jumpDataLength = false; // parsing child boxes
          break;
        case 0x6a703263: // 'jp2c'
          this.parseCodestream(data, position, position + dataLength);
          break;
        case 0x70636c72: // 'pclr': the samples are indexes into a palette, not drawn here
          throw new JpxRefusal("palette (pclr) not supported");
        case 0x636f6c72: // 'colr': kept for a PDF image without /ColorSpace
          if (data[position] === 1 && this.colorSpace === null) {
            const enumerated = readUint32(data, position + 3);
            this.colorSpace =
              enumerated === 17
                ? "gray"
                : enumerated === 12
                  ? "cmyk"
                  : enumerated === 16 || enumerated === 18
                    ? "rgb"
                    : null;
          }
          break;
        default:
          break;
      }
      if (jumpDataLength) position += dataLength;
    }
  }

  parseCodestream(data: Uint8Array, start: number, end: number): void {
    const context: Context = {
      mainHeader: false,
      SIZ: null,
      components: [],
      tiles: [],
      QCD: null,
      QCC: [],
      COD: null,
      COC: [],
      currentTile: null,
      codeblocks: 0,
      damaged: false,
    };
    try {
      let position = start;
      while (position + 1 < end) {
        const code = readUint16(data, position);
        position += 2;

        let length = 0;
        switch (code) {
          case 0xff4f: // Start of codestream (SOC)
            context.mainHeader = true;
            break;
          case 0xffd9: // End of codestream (EOC)
            break;
          case 0xff51: {
            // Image and tile size (SIZ)
            length = readUint16(data, position);
            const siz: Siz = {
              Xsiz: readUint32(data, position + 4),
              Ysiz: readUint32(data, position + 8),
              XOsiz: readUint32(data, position + 12),
              YOsiz: readUint32(data, position + 16),
              XTsiz: readUint32(data, position + 20),
              YTsiz: readUint32(data, position + 24),
              XTOsiz: readUint32(data, position + 28),
              YTOsiz: readUint32(data, position + 32),
              Csiz: readUint16(data, position + 36),
            };
            checkSize(siz);
            if (length !== 38 + 3 * siz.Csiz) throw new JpxRefusal("bad SIZ length");
            const components: Component[] = [];
            let j = position + 38;
            for (let i = 0; i < siz.Csiz; i++) {
              // Ssiz: a precision of 1 to 38 bits (A.5.1).
              if ((data[j] & 0x7f) > 37) throw new JpxRefusal("bad sample precision");
              const component = calculateComponentDimensions(
                {
                  precision: (data[j] & 0x7f) + 1,
                  isSigned: !!(data[j] & 0x80),
                  XRsiz: data[j + 1],
                  YRsiz: data[j + 2],
                },
                siz,
              );
              j += 3;
              components.push(component);
            }
            context.SIZ = siz;
            context.components = components;
            calculateTileGrids(context, siz, components);
            context.QCC = [];
            context.COC = [];
            break;
          }
          case 0xff5c: {
            // Quantization default (QCD)
            length = readUint16(data, position);
            const qcd = readQuantization(data, position + 2, position + length);
            const tile = context.currentTile;
            if (context.mainHeader || !tile) {
              context.QCD = qcd;
            } else {
              tile.QCD = qcd;
              tile.QCC = [];
            }
            break;
          }
          case 0xff5d: {
            // Quantization component (QCC)
            length = readUint16(data, position);
            let j = position + 2;
            let cqcc: number;
            if (need(context.SIZ, "SIZ").Csiz < 257) {
              cqcc = data[j++];
            } else {
              cqcc = readUint16(data, j);
              j += 2;
            }
            const qcc = readQuantization(data, j, position + length);
            const tile = context.currentTile;
            if (context.mainHeader || !tile) context.QCC[cqcc] = qcc;
            else tile.QCC[cqcc] = qcc;
            break;
          }
          case 0xff52: {
            // Coding style default (COD)
            length = readUint16(data, position);
            let j = position + 2;
            const scod = data[j++];
            const progressionOrder = data[j++];
            const layersCount = readUint16(data, j);
            j += 2;
            const multipleComponentTransform = data[j++];
            const decompositionLevelsCount = data[j++];
            const xcb = data[j++] + 2;
            const ycb = data[j++] + 2;
            const blockStyle = data[j++];
            const reversibleTransformation = data[j++];
            const cod: CodingStyle = {
              entropyCoderWithCustomPrecincts: !!(scod & 1),
              sopMarkerUsed: !!(scod & 2),
              ephMarkerUsed: !!(scod & 4),
              progressionOrder,
              layersCount,
              multipleComponentTransform,
              decompositionLevelsCount,
              xcb,
              ycb,
              selectiveArithmeticCodingBypass: !!(blockStyle & 1),
              resetContextProbabilities: !!(blockStyle & 2),
              terminationOnEachCodingPass: !!(blockStyle & 4),
              verticallyStripe: !!(blockStyle & 8),
              predictableTermination: !!(blockStyle & 16),
              segmentationSymbolUsed: !!(blockStyle & 32),
              reversibleTransformation,
              precinctsSizes: null,
            };
            checkCoding(cod);
            // Every tile-component at the most levels any COD gives bounds them all.
            const tileComponents = context.tiles.length * need(context.SIZ, "SIZ").Csiz;
            if (tileComponents * (decompositionLevelsCount + 1) > MAX_RESOLUTIONS)
              throw new JpxRefusal("too many resolution levels");
            if (cod.entropyCoderWithCustomPrecincts) {
              const precinctsSizes: Array<{ PPx: number; PPy: number }> = [];
              while (j < length + position) {
                const precinctsSize = data[j++];
                precinctsSizes.push({
                  PPx: precinctsSize & 0xf,
                  PPy: precinctsSize >> 4,
                });
              }
              // One size for each resolution level; only the lowest may be a precinct of 1 (A.6.1).
              if (
                precinctsSizes.length <= decompositionLevelsCount ||
                precinctsSizes.some((s, r) => r > 0 && (s.PPx === 0 || s.PPy === 0))
              )
                throw new JpxRefusal("bad precinct sizes");
              cod.precinctsSizes = precinctsSizes;
            }
            const unsupported: string[] = [];
            if (cod.selectiveArithmeticCodingBypass)
              unsupported.push("selectiveArithmeticCodingBypass");
            if (cod.terminationOnEachCodingPass) unsupported.push("terminationOnEachCodingPass");
            if (cod.verticallyStripe) unsupported.push("verticallyStripe");
            if (unsupported.length > 0)
              throw new JpxRefusal(`Unsupported COD options (${unsupported.join(", ")})`);
            const tile = context.currentTile;
            if (context.mainHeader || !tile) {
              context.COD = cod;
            } else {
              tile.COD = cod;
              tile.COC = [];
            }
            break;
          }
          case 0xff90: {
            // Start of tile-part (SOT)
            length = readUint16(data, position);
            const tile: TilePart = {
              index: readUint16(data, position + 2),
              length: readUint32(data, position + 4),
              dataEnd: 0,
              partIndex: data[position + 8],
              partsCount: data[position + 9],
              COD: null,
              COC: [],
              QCD: null,
              QCC: [],
            };
            // A length of 0 runs the last tile-part to the end of the codestream; a tile-part
            // longer than the codestream is cut short, and ends with it.
            const last = endOfData(data, end);
            tile.dataEnd = tile.length ? tile.length + position - 2 : last;
            if (tile.dataEnd > last) {
              tile.dataEnd = last;
              context.damaged = true;
            }

            context.mainHeader = false;
            if (tile.partIndex === 0) {
              // reset component specific settings
              tile.COD = context.COD;
              tile.COC = context.COC.slice(0); // clone of the global COC
              tile.QCD = context.QCD;
              tile.QCC = context.QCC.slice(0); // clone of the global QCC
            }
            context.currentTile = tile;
            break;
          }
          case 0xff93: {
            // Start of data (SOD)
            const tile = need(context.currentTile, "SOT");
            if (tile.partIndex === 0) {
              initializeTile(context, tile.index);
              buildPackets(context);
            }

            // moving to the end of the data
            length = tile.dataEnd - position;
            if (length < 0) throw new Error("Invalid tile-part length");
            // Damaged packets end their tile-part: the next one is read from its own SOT.
            try {
              parseTilePackets(context, data, position, length);
            } catch (e) {
              if (e instanceof JpxRefusal) throw e;
              context.damaged = true;
            }
            break;
          }
          case 0xff53: // Coding style component (COC)
            throw new JpxRefusal("coding style of a component (COC) not supported");
          case 0xff55: // Tile-part lengths, main header (TLM)
          case 0xff57: // Packet length, main header (PLM)
          case 0xff58: // Packet length, tile-part header (PLT)
          case 0xff64: // Comment (COM)
            length = readUint16(data, position);
            // skipping content
            break;
          default:
            throw new Error(`Unknown codestream code: ${code.toString(16)}`);
        }
        position += length;
      }
    } catch (e) {
      // Damaged data: what was read is decoded, as pdf.js does.
      if (e instanceof JpxRefusal) throw e;
      context.damaged = true;
    }
    const siz = need(context.SIZ, "SIZ");
    this.tiles = transformComponents(context, siz);
    this.partial =
      context.damaged || context.tiles.some((tile) => !tile.codingStyleDefaultParameters);
    this.siz = siz;
    this.width = siz.Xsiz - siz.XOsiz;
    this.height = siz.Ysiz - siz.YOsiz;
    this.componentsCount = siz.Csiz;
  }
}

/** Where tile data ends when its tile-part runs to the end: before the EOC marker if there is one. */
function endOfData(data: Uint8Array, end: number): number {
  return data[end - 2] === 0xff && data[end - 1] === 0xd9 ? end - 2 : end;
}

/** The quantization of a QCD or QCC marker segment, from its Sqcd byte at `j` to `end`. */
function readQuantization(data: Uint8Array, start: number, end: number): Quantization {
  let j = start;
  const sqcd = data[j++];
  let spqcdSize: number;
  let scalarExpounded: boolean;
  switch (sqcd & 0x1f) {
    case 0:
      spqcdSize = 8;
      scalarExpounded = true;
      break;
    case 1:
      spqcdSize = 16;
      scalarExpounded = false;
      break;
    case 2:
      spqcdSize = 16;
      scalarExpounded = true;
      break;
    default:
      throw new Error(`Invalid SQcd value ${sqcd}`);
  }
  const spqcds: Spqcd[] = [];
  while (j < end) {
    if (spqcdSize === 8) {
      spqcds.push({ epsilon: data[j++] >> 3, mu: 0 });
    } else {
      spqcds.push({ epsilon: data[j] >> 3, mu: ((data[j] & 0x7) << 8) | data[j + 1] });
      j += 2;
    }
  }
  return {
    noQuantization: spqcdSize === 8,
    scalarExpounded,
    guardBits: sqcd >> 5,
    SPqcds: spqcds,
  };
}

/**
 * Refuses a picture too large to decode, or one whose tiles cannot be laid out: the first tile
 * must hold the picture's origin (A.5.1), so that no tile is empty or of a negative size.
 */
function checkSize(siz: Siz): void {
  const width = siz.Xsiz - siz.XOsiz;
  const height = siz.Ysiz - siz.YOsiz;
  if (width <= 0 || height <= 0 || width * height > JPX_MAX_PIXELS)
    throw new JpxRefusal(`bad picture size ${width} × ${height}`);
  if (siz.Csiz < 1 || siz.Csiz > MAX_COMPONENTS)
    throw new JpxRefusal(`bad component count ${siz.Csiz}`);
  if (width * height * siz.Csiz > MAX_SAMPLES)
    throw new JpxRefusal(`too many samples (${width} × ${height} × ${siz.Csiz})`);
  if (
    siz.XTsiz < 1 ||
    siz.YTsiz < 1 ||
    siz.XTOsiz > siz.XOsiz ||
    siz.YTOsiz > siz.YOsiz ||
    siz.XTOsiz + siz.XTsiz <= siz.XOsiz ||
    siz.YTOsiz + siz.YTsiz <= siz.YOsiz
  )
    throw new JpxRefusal("bad tile grid");
  const tiles =
    Math.ceil((siz.Xsiz - siz.XTOsiz) / siz.XTsiz) * Math.ceil((siz.Ysiz - siz.YTOsiz) / siz.YTsiz);
  // A tile's index (Isot) is a number of 16 bits below 65535.
  if (tiles > 65535) throw new JpxRefusal(`too many tiles (${tiles})`);
  if (tiles * siz.Csiz > MAX_RESOLUTIONS)
    throw new JpxRefusal(`too many tile-components (${tiles} × ${siz.Csiz})`);
}

/**
 * Refuses a coding style (COD) the standard does not allow (A.6.1) or this decoder cannot follow:
 * code-blocks of 4 to 1024 samples a side and at most 4096 in all, at most `MAX_LEVELS`
 * decomposition levels and 1 to `MAX_LAYERS` quality layers, one of the five progressions.
 */
function checkCoding(cod: CodingStyle): void {
  if (cod.xcb > 10 || cod.ycb > 10 || cod.xcb + cod.ycb > 12)
    throw new JpxRefusal(`bad code-block size 2^${cod.xcb} × 2^${cod.ycb}`);
  if (cod.decompositionLevelsCount > MAX_LEVELS)
    throw new JpxRefusal("too many decomposition levels");
  if (cod.layersCount < 1 || cod.layersCount > MAX_LAYERS)
    throw new JpxRefusal(`bad layer count ${cod.layersCount}`);
  if (cod.progressionOrder > 4)
    throw new JpxRefusal(`unknown progression order ${cod.progressionOrder}`);
}

function calculateComponentDimensions(
  sampling: Pick<Component, "precision" | "isSigned" | "XRsiz" | "YRsiz">,
  siz: Siz,
): Component {
  if (sampling.XRsiz !== 1 || sampling.YRsiz !== 1)
    throw new JpxRefusal("subsampled components not supported");
  // Section B.2 Component mapping
  const x0 = Math.ceil(siz.XOsiz / sampling.XRsiz);
  const x1 = Math.ceil(siz.Xsiz / sampling.XRsiz);
  const y0 = Math.ceil(siz.YOsiz / sampling.YRsiz);
  const y1 = Math.ceil(siz.Ysiz / sampling.YRsiz);
  return { ...sampling, x0, x1, y0, y1, width: x1 - x0, height: y1 - y0 };
}

function calculateTileGrids(context: Context, siz: Siz, components: Component[]): void {
  // Section B.3 Division into tile and tile-components
  const tiles: Tile[] = [];
  const numXtiles = Math.ceil((siz.Xsiz - siz.XTOsiz) / siz.XTsiz);
  const numYtiles = Math.ceil((siz.Ysiz - siz.YTOsiz) / siz.YTsiz);
  for (let q = 0; q < numYtiles; q++) {
    for (let p = 0; p < numXtiles; p++) {
      const tx0 = Math.max(siz.XTOsiz + p * siz.XTsiz, siz.XOsiz);
      const ty0 = Math.max(siz.YTOsiz + q * siz.YTsiz, siz.YOsiz);
      const tx1 = Math.min(siz.XTOsiz + (p + 1) * siz.XTsiz, siz.Xsiz);
      const ty1 = Math.min(siz.YTOsiz + (q + 1) * siz.YTsiz, siz.Ysiz);
      tiles.push({
        tx0,
        ty0,
        tx1,
        ty1,
        width: tx1 - tx0,
        height: ty1 - ty0,
        components: [],
        codingStyleDefaultParameters: null,
        packetsIterator: null,
      });
    }
  }
  context.tiles = tiles;

  for (let i = 0, ii = siz.Csiz; i < ii; i++) {
    const component = components[i];
    for (const tile of tiles) {
      const tcx0 = Math.ceil(tile.tx0 / component.XRsiz);
      const tcy0 = Math.ceil(tile.ty0 / component.YRsiz);
      const tcx1 = Math.ceil(tile.tx1 / component.XRsiz);
      const tcy1 = Math.ceil(tile.ty1 / component.YRsiz);
      tile.components[i] = {
        tcx0,
        tcy0,
        tcx1,
        tcy1,
        width: tcx1 - tcx0,
        height: tcy1 - tcy0,
        codingStyleParameters: null,
        quantizationParameters: null,
        resolutions: [],
        subbands: [],
      };
    }
  }
}

interface BlocksDimensions {
  PPx: number;
  PPy: number;
  xcb_: number;
  ycb_: number;
}

function getBlocksDimensions(codOrCoc: CodingStyle, r: number): BlocksDimensions {
  let PPx = 15;
  let PPy = 15;
  if (codOrCoc.entropyCoderWithCustomPrecincts) {
    const sizes = need(codOrCoc.precinctsSizes?.[r], "precinct size");
    PPx = sizes.PPx;
    PPy = sizes.PPy;
  }
  // calculate codeblock size as described in section B.7
  return {
    PPx,
    PPy,
    xcb_: r > 0 ? Math.min(codOrCoc.xcb, PPx - 1) : Math.min(codOrCoc.xcb, PPx),
    ycb_: r > 0 ? Math.min(codOrCoc.ycb, PPy - 1) : Math.min(codOrCoc.ycb, PPy),
  };
}

function buildPrecincts(
  resolution: Pick<Resolution, "trx0" | "try0" | "trx1" | "try1" | "resLevel">,
  dimensions: BlocksDimensions,
): PrecinctParameters {
  // Section B.6 Division resolution to precincts
  const precinctWidth = 1 << dimensions.PPx;
  const precinctHeight = 1 << dimensions.PPy;
  // Jasper introduces codeblock groups for mapping each subband codeblocks
  // to precincts. Precinct partition divides a resolution according to width
  // and height parameters. The subband that belongs to the resolution level
  // has a different size than the level, unless it is the zero resolution.

  // From Jasper documentation: jpeg2000.pdf, section K: Tier-2 coding:
  // The precinct partitioning for a particular subband is derived from a
  // partitioning of its parent LL band (i.e., the LL band at the next higher
  // resolution level)... The LL band associated with each resolution level is
  // divided into precincts... Each of the resulting precinct regions is then
  // mapped into its child subbands (if any) at the next lower resolution
  // level. This is accomplished by using the coordinate transformation
  // (u, v) = (ceil(x/2), ceil(y/2)) where (x, y) and (u, v) are the
  // coordinates of a point in the LL band and child subband, respectively.
  const isZeroRes = resolution.resLevel === 0;
  const precinctWidthInSubband = 1 << (dimensions.PPx + (isZeroRes ? 0 : -1));
  const precinctHeightInSubband = 1 << (dimensions.PPy + (isZeroRes ? 0 : -1));
  const numprecinctswide =
    resolution.trx1 > resolution.trx0
      ? Math.ceil(resolution.trx1 / precinctWidth) - Math.floor(resolution.trx0 / precinctWidth)
      : 0;
  const numprecinctshigh =
    resolution.try1 > resolution.try0
      ? Math.ceil(resolution.try1 / precinctHeight) - Math.floor(resolution.try0 / precinctHeight)
      : 0;
  const numprecincts = numprecinctswide * numprecinctshigh;

  return {
    precinctWidth,
    precinctHeight,
    numprecinctswide,
    numprecinctshigh,
    numprecincts,
    precinctWidthInSubband,
    precinctHeightInSubband,
  };
}

function buildCodeblocks(context: Context, subband: Subband, dimensions: BlocksDimensions): void {
  // Section B.7 Division sub-band into code-blocks
  const xcb_ = dimensions.xcb_;
  const ycb_ = dimensions.ycb_;
  const codeblockWidth = 1 << xcb_;
  const codeblockHeight = 1 << ycb_;
  const cbx0 = subband.tbx0 >> xcb_;
  const cby0 = subband.tby0 >> ycb_;
  const cbx1 = (subband.tbx1 + codeblockWidth - 1) >> xcb_;
  const cby1 = (subband.tby1 + codeblockHeight - 1) >> ycb_;
  const precinctParameters = subband.resolution.precinctParameters;
  const codeblocks: Codeblock[] = [];
  const precincts: Precinct[] = [];
  const byPrecinct = new Map<number, Codeblock[]>();
  context.codeblocks += Math.max(0, cbx1 - cbx0) * Math.max(0, cby1 - cby0);
  if (context.codeblocks > MAX_CODEBLOCKS) throw new JpxRefusal("too many code-blocks");
  for (let j = cby0; j < cby1; j++) {
    for (let i = cbx0; i < cbx1; i++) {
      const tbx0 = codeblockWidth * i;
      const tby0 = codeblockHeight * j;
      const tbx1 = codeblockWidth * (i + 1);
      const tby1 = codeblockHeight * (j + 1);
      const tbx0_ = Math.max(subband.tbx0, tbx0);
      const tby0_ = Math.max(subband.tby0, tby0);
      const tbx1_ = Math.min(subband.tbx1, tbx1);
      const tby1_ = Math.min(subband.tby1, tby1);
      if (tbx1_ <= tbx0_ || tby1_ <= tby0_) continue;

      // Calculate precinct number for this codeblock, codeblock position
      // should be relative to its subband, use actual dimension and position
      // See comment about codeblock group width and height
      const pi = Math.floor((tbx0_ - subband.tbx0) / precinctParameters.precinctWidthInSubband);
      const pj = Math.floor((tby0_ - subband.tby0) / precinctParameters.precinctHeightInSubband);
      const precinctNumber = pi + pj * precinctParameters.numprecinctswide;

      // building precinct for the sub-band
      let precinct = precincts[precinctNumber];
      if (precinct !== undefined) {
        if (i < precinct.cbxMin) precinct.cbxMin = i;
        else if (i > precinct.cbxMax) precinct.cbxMax = i;
        if (j < precinct.cbyMin) precinct.cbyMin = j;
        else if (j > precinct.cbyMax) precinct.cbyMax = j;
      } else {
        precinct = {
          cbxMin: i,
          cbyMin: j,
          cbxMax: i,
          cbyMax: j,
          inclusionTree: null,
          zeroBitPlanesTree: null,
        };
        precincts[precinctNumber] = precinct;
      }
      const codeblock: Codeblock = {
        cbx: i,
        cby: j,
        tbx0,
        tby0,
        tbx1,
        tby1,
        tbx0_,
        tby0_,
        tbx1_,
        tby1_,
        precinctNumber,
        subbandType: subband.type,
        Lblock: 3,
        precinct,
        included: undefined,
        zeroBitPlanes: 0,
        data: undefined,
      };
      codeblocks.push(codeblock);
      const group = byPrecinct.get(precinctNumber);
      if (group) group.push(codeblock);
      else byPrecinct.set(precinctNumber, [codeblock]);
    }
  }
  subband.codeblocks = codeblocks;
  subband.byPrecinct = byPrecinct;
}

function createPacket(resolution: Resolution, precinctNumber: number, layerNumber: number): Packet {
  const precinctCodeblocks: Codeblock[] = [];
  // Section B.10.8 Order of info in packet
  // sub-bands already ordered in 'LL', 'HL', 'LH', and 'HH' sequence
  for (const subband of resolution.subbands) {
    const group = subband.byPrecinct.get(precinctNumber);
    if (group) for (const codeblock of group) precinctCodeblocks.push(codeblock);
  }
  return { layerNumber, codeblocks: precinctCodeblocks };
}

/* ------------------------------------------------------------------ *
 * Progression orders (B.12.1)
 * ------------------------------------------------------------------ */

function maxDecompositionLevels(tile: Tile, componentsCount: number): number {
  let max = 0;
  for (let q = 0; q < componentsCount; q++)
    max = Math.max(max, codingOf(tile.components[q]).decompositionLevelsCount);
  return max;
}

const codingOf = (component: TileComponent): CodingStyle =>
  need(component.codingStyleParameters, "coding style");

class LayerResolutionComponentPositionIterator implements PacketIterator {
  private l = 0;
  private r = 0;
  private i = 0;
  private k = 0;
  private readonly layersCount: number;
  private readonly maxDecompositionLevelsCount: number;

  constructor(
    private readonly tile: Tile,
    private readonly componentsCount: number,
  ) {
    this.layersCount = need(tile.codingStyleDefaultParameters, "COD").layersCount;
    this.maxDecompositionLevelsCount = maxDecompositionLevels(tile, componentsCount);
  }

  nextPacket(): Packet | null {
    // Section B.12.1.1 Layer-resolution-component-position
    for (; this.l < this.layersCount; this.l++) {
      for (; this.r <= this.maxDecompositionLevelsCount; this.r++) {
        for (; this.i < this.componentsCount; this.i++) {
          const component = this.tile.components[this.i];
          if (this.r > codingOf(component).decompositionLevelsCount) continue;

          const resolution = component.resolutions[this.r];
          const numprecincts = resolution.precinctParameters.numprecincts;
          if (this.k < numprecincts) {
            const packet = createPacket(resolution, this.k, this.l);
            this.k++;
            return packet;
          }
          this.k = 0;
        }
        this.i = 0;
      }
      this.r = 0;
    }
    return null;
  }
}

class ResolutionLayerComponentPositionIterator implements PacketIterator {
  private r = 0;
  private l = 0;
  private i = 0;
  private k = 0;
  private readonly layersCount: number;
  private readonly maxDecompositionLevelsCount: number;

  constructor(
    private readonly tile: Tile,
    private readonly componentsCount: number,
  ) {
    this.layersCount = need(tile.codingStyleDefaultParameters, "COD").layersCount;
    this.maxDecompositionLevelsCount = maxDecompositionLevels(tile, componentsCount);
  }

  nextPacket(): Packet | null {
    // Section B.12.1.2 Resolution-layer-component-position
    for (; this.r <= this.maxDecompositionLevelsCount; this.r++) {
      for (; this.l < this.layersCount; this.l++) {
        for (; this.i < this.componentsCount; this.i++) {
          const component = this.tile.components[this.i];
          if (this.r > codingOf(component).decompositionLevelsCount) continue;

          const resolution = component.resolutions[this.r];
          const numprecincts = resolution.precinctParameters.numprecincts;
          if (this.k < numprecincts) {
            const packet = createPacket(resolution, this.k, this.l);
            this.k++;
            return packet;
          }
          this.k = 0;
        }
        this.i = 0;
      }
      this.l = 0;
    }
    return null;
  }
}

class ResolutionPositionComponentLayerIterator implements PacketIterator {
  private l = 0;
  private r = 0;
  private c = 0;
  private p = 0;
  private readonly layersCount: number;
  private readonly maxDecompositionLevelsCount: number;
  private readonly maxNumPrecinctsInLevel: Int32Array;

  constructor(
    private readonly tile: Tile,
    private readonly componentsCount: number,
  ) {
    this.layersCount = need(tile.codingStyleDefaultParameters, "COD").layersCount;
    this.maxDecompositionLevelsCount = maxDecompositionLevels(tile, componentsCount);
    this.maxNumPrecinctsInLevel = new Int32Array(this.maxDecompositionLevelsCount + 1);
    for (let r = 0; r <= this.maxDecompositionLevelsCount; ++r) {
      let maxNumPrecincts = 0;
      for (let c = 0; c < componentsCount; ++c) {
        const resolutions = tile.components[c].resolutions;
        if (r < resolutions.length) {
          maxNumPrecincts = Math.max(
            maxNumPrecincts,
            resolutions[r].precinctParameters.numprecincts,
          );
        }
      }
      this.maxNumPrecinctsInLevel[r] = maxNumPrecincts;
    }
  }

  nextPacket(): Packet | null {
    // Section B.12.1.3 Resolution-position-component-layer
    for (; this.r <= this.maxDecompositionLevelsCount; this.r++) {
      for (; this.p < this.maxNumPrecinctsInLevel[this.r]; this.p++) {
        for (; this.c < this.componentsCount; this.c++) {
          const component = this.tile.components[this.c];
          if (this.r > codingOf(component).decompositionLevelsCount) continue;
          const resolution = component.resolutions[this.r];
          const numprecincts = resolution.precinctParameters.numprecincts;
          if (this.p >= numprecincts) continue;
          if (this.l < this.layersCount) {
            const packet = createPacket(resolution, this.p, this.l);
            this.l++;
            return packet;
          }
          this.l = 0;
        }
        this.c = 0;
      }
      this.p = 0;
    }
    return null;
  }
}

interface PrecinctSizes {
  width: number;
  height: number;
}

interface ComponentPrecinctSizes {
  resolutions: PrecinctSizes[];
  minWidth: number;
  minHeight: number;
  maxNumWide: number;
  maxNumHigh: number;
}

interface TilePrecinctSizes {
  components: ComponentPrecinctSizes[];
  minWidth: number;
  minHeight: number;
  maxNumWide: number;
  maxNumHigh: number;
}

class PositionComponentResolutionLayerIterator implements PacketIterator {
  private l = 0;
  private r = 0;
  private c = 0;
  private px = 0;
  private py = 0;
  private readonly layersCount: number;
  private readonly precinctsSizes: TilePrecinctSizes;

  constructor(
    private readonly tile: Tile,
    private readonly componentsCount: number,
  ) {
    this.layersCount = need(tile.codingStyleDefaultParameters, "COD").layersCount;
    this.precinctsSizes = getPrecinctSizesInImageScale(tile);
  }

  nextPacket(): Packet | null {
    const precinctsSizes = this.precinctsSizes;
    const precinctsIterationSizes = precinctsSizes;
    // Section B.12.1.4 Position-component-resolution-layer
    for (; this.py < precinctsIterationSizes.maxNumHigh; this.py++) {
      for (; this.px < precinctsIterationSizes.maxNumWide; this.px++) {
        for (; this.c < this.componentsCount; this.c++) {
          const component = this.tile.components[this.c];
          const decompositionLevelsCount = codingOf(component).decompositionLevelsCount;
          for (; this.r <= decompositionLevelsCount; this.r++) {
            const resolution = component.resolutions[this.r];
            const sizeInImageScale = precinctsSizes.components[this.c].resolutions[this.r];
            const k = getPrecinctIndexIfExist(
              this.px,
              this.py,
              sizeInImageScale,
              precinctsIterationSizes,
              resolution,
            );
            if (k === null) continue;
            if (this.l < this.layersCount) {
              const packet = createPacket(resolution, k, this.l);
              this.l++;
              return packet;
            }
            this.l = 0;
          }
          this.r = 0;
        }
        this.c = 0;
      }
      this.px = 0;
    }
    return null;
  }
}

class ComponentPositionResolutionLayerIterator implements PacketIterator {
  private l = 0;
  private r = 0;
  private c = 0;
  private px = 0;
  private py = 0;
  private readonly layersCount: number;
  private readonly precinctsSizes: TilePrecinctSizes;

  constructor(
    private readonly tile: Tile,
    private readonly componentsCount: number,
  ) {
    this.layersCount = need(tile.codingStyleDefaultParameters, "COD").layersCount;
    this.precinctsSizes = getPrecinctSizesInImageScale(tile);
  }

  nextPacket(): Packet | null {
    // Section B.12.1.5 Component-position-resolution-layer
    for (; this.c < this.componentsCount; ++this.c) {
      const component = this.tile.components[this.c];
      const precinctsIterationSizes = this.precinctsSizes.components[this.c];
      const decompositionLevelsCount = codingOf(component).decompositionLevelsCount;
      for (; this.py < precinctsIterationSizes.maxNumHigh; this.py++) {
        for (; this.px < precinctsIterationSizes.maxNumWide; this.px++) {
          for (; this.r <= decompositionLevelsCount; this.r++) {
            const resolution = component.resolutions[this.r];
            const sizeInImageScale = precinctsIterationSizes.resolutions[this.r];
            const k = getPrecinctIndexIfExist(
              this.px,
              this.py,
              sizeInImageScale,
              precinctsIterationSizes,
              resolution,
            );
            if (k === null) continue;
            if (this.l < this.layersCount) {
              const packet = createPacket(resolution, k, this.l);
              this.l++;
              return packet;
            }
            this.l = 0;
          }
          this.r = 0;
        }
        this.px = 0;
      }
      this.py = 0;
    }
    return null;
  }
}

function getPrecinctIndexIfExist(
  pxIndex: number,
  pyIndex: number,
  sizeInImageScale: PrecinctSizes,
  precinctIterationSizes: { minWidth: number; minHeight: number },
  resolution: Resolution,
): number | null {
  const posX = pxIndex * precinctIterationSizes.minWidth;
  const posY = pyIndex * precinctIterationSizes.minHeight;
  if (posX % sizeInImageScale.width !== 0 || posY % sizeInImageScale.height !== 0) return null;
  const startPrecinctRowIndex =
    (posY / sizeInImageScale.height) * resolution.precinctParameters.numprecinctswide;
  return posX / sizeInImageScale.width + startPrecinctRowIndex;
}

function getPrecinctSizesInImageScale(tile: Tile): TilePrecinctSizes {
  const componentsCount = tile.components.length;
  let minWidth = Number.MAX_VALUE;
  let minHeight = Number.MAX_VALUE;
  let maxNumWide = 0;
  let maxNumHigh = 0;
  const sizePerComponent: ComponentPrecinctSizes[] = new Array(componentsCount);
  for (let c = 0; c < componentsCount; c++) {
    const component = tile.components[c];
    const decompositionLevelsCount = codingOf(component).decompositionLevelsCount;
    const sizePerResolution: PrecinctSizes[] = new Array(decompositionLevelsCount + 1);
    let minWidthCurrentComponent = Number.MAX_VALUE;
    let minHeightCurrentComponent = Number.MAX_VALUE;
    let maxNumWideCurrentComponent = 0;
    let maxNumHighCurrentComponent = 0;
    let scale = 1;
    for (let r = decompositionLevelsCount; r >= 0; --r) {
      const resolution = component.resolutions[r];
      const widthCurrentResolution = scale * resolution.precinctParameters.precinctWidth;
      const heightCurrentResolution = scale * resolution.precinctParameters.precinctHeight;
      minWidthCurrentComponent = Math.min(minWidthCurrentComponent, widthCurrentResolution);
      minHeightCurrentComponent = Math.min(minHeightCurrentComponent, heightCurrentResolution);
      maxNumWideCurrentComponent = Math.max(
        maxNumWideCurrentComponent,
        resolution.precinctParameters.numprecinctswide,
      );
      maxNumHighCurrentComponent = Math.max(
        maxNumHighCurrentComponent,
        resolution.precinctParameters.numprecinctshigh,
      );
      sizePerResolution[r] = {
        width: widthCurrentResolution,
        height: heightCurrentResolution,
      };
      scale <<= 1;
    }
    minWidth = Math.min(minWidth, minWidthCurrentComponent);
    minHeight = Math.min(minHeight, minHeightCurrentComponent);
    maxNumWide = Math.max(maxNumWide, maxNumWideCurrentComponent);
    maxNumHigh = Math.max(maxNumHigh, maxNumHighCurrentComponent);
    sizePerComponent[c] = {
      resolutions: sizePerResolution,
      minWidth: minWidthCurrentComponent,
      minHeight: minHeightCurrentComponent,
      maxNumWide: maxNumWideCurrentComponent,
      maxNumHigh: maxNumHighCurrentComponent,
    };
  }
  return {
    components: sizePerComponent,
    minWidth,
    minHeight,
    maxNumWide,
    maxNumHigh,
  };
}

function newSubband(
  type: SubbandType,
  tbx0: number,
  tby0: number,
  tbx1: number,
  tby1: number,
  resolution: Resolution,
): Subband {
  return {
    type,
    tbx0,
    tby0,
    tbx1,
    tby1,
    resolution,
    codeblocks: [],
    byPrecinct: new Map(),
  };
}

function buildPackets(context: Context): void {
  const siz = need(context.SIZ, "SIZ");
  const tileIndex = need(context.currentTile, "SOT").index;
  const tile = need(context.tiles[tileIndex], "tile");
  const componentsCount = siz.Csiz;
  // Creating resolutions and sub-bands for each component
  for (let c = 0; c < componentsCount; c++) {
    const component = tile.components[c];
    const coding = codingOf(component);
    const decompositionLevelsCount = coding.decompositionLevelsCount;
    // Section B.5 Resolution levels and sub-bands
    const resolutions: Resolution[] = [];
    const subbands: Subband[] = [];
    for (let r = 0; r <= decompositionLevelsCount; r++) {
      const blocksDimensions = getBlocksDimensions(coding, r);
      const scale = 1 << (decompositionLevelsCount - r);
      const bounds = {
        trx0: Math.ceil(component.tcx0 / scale),
        try0: Math.ceil(component.tcy0 / scale),
        trx1: Math.ceil(component.tcx1 / scale),
        try1: Math.ceil(component.tcy1 / scale),
        resLevel: r,
      };
      // The wavelet puts a resolution's low-pass samples at its even positions: an odd origin
      // (a picture or tile offset) would need the other phase, which is not implemented.
      if (
        r > 0 &&
        ((bounds.trx0 & 1 && bounds.trx1 > bounds.trx0) ||
          (bounds.try0 & 1 && bounds.try1 > bounds.try0))
      )
        throw new JpxRefusal("odd tile-component origin not supported");
      const resolution: Resolution = {
        ...bounds,
        precinctParameters: buildPrecincts(bounds, blocksDimensions),
        subbands: [],
      };
      resolutions.push(resolution);

      if (r === 0) {
        // one sub-band (LL) with last decomposition
        const subband = newSubband(
          "LL",
          Math.ceil(component.tcx0 / scale),
          Math.ceil(component.tcy0 / scale),
          Math.ceil(component.tcx1 / scale),
          Math.ceil(component.tcy1 / scale),
          resolution,
        );
        buildCodeblocks(context, subband, blocksDimensions);
        subbands.push(subband);
        resolution.subbands = [subband];
      } else {
        const bscale = 1 << (decompositionLevelsCount - r + 1);
        const resolutionSubbands: Subband[] = [];
        // three sub-bands (HL, LH and HH) with rest of decompositions
        const hl = newSubband(
          "HL",
          Math.ceil(component.tcx0 / bscale - 0.5),
          Math.ceil(component.tcy0 / bscale),
          Math.ceil(component.tcx1 / bscale - 0.5),
          Math.ceil(component.tcy1 / bscale),
          resolution,
        );
        const lh = newSubband(
          "LH",
          Math.ceil(component.tcx0 / bscale),
          Math.ceil(component.tcy0 / bscale - 0.5),
          Math.ceil(component.tcx1 / bscale),
          Math.ceil(component.tcy1 / bscale - 0.5),
          resolution,
        );
        const hh = newSubband(
          "HH",
          Math.ceil(component.tcx0 / bscale - 0.5),
          Math.ceil(component.tcy0 / bscale - 0.5),
          Math.ceil(component.tcx1 / bscale - 0.5),
          Math.ceil(component.tcy1 / bscale - 0.5),
          resolution,
        );
        for (const subband of [hl, lh, hh]) {
          buildCodeblocks(context, subband, blocksDimensions);
          subbands.push(subband);
          resolutionSubbands.push(subband);
        }
        resolution.subbands = resolutionSubbands;
      }
    }
    component.resolutions = resolutions;
    component.subbands = subbands;
  }
  // Generate the packets sequence
  const progressionOrder = need(tile.codingStyleDefaultParameters, "COD").progressionOrder;
  switch (progressionOrder) {
    case 0:
      tile.packetsIterator = new LayerResolutionComponentPositionIterator(tile, componentsCount);
      break;
    case 1:
      tile.packetsIterator = new ResolutionLayerComponentPositionIterator(tile, componentsCount);
      break;
    case 2:
      tile.packetsIterator = new ResolutionPositionComponentLayerIterator(tile, componentsCount);
      break;
    case 3:
      tile.packetsIterator = new PositionComponentResolutionLayerIterator(tile, componentsCount);
      break;
    case 4:
      tile.packetsIterator = new ComponentPositionResolutionLayerIterator(tile, componentsCount);
      break;
    default:
      throw new JpxError(`Unsupported progression order ${progressionOrder}`);
  }
}

/**
 * Reads the packets of a tile-part, its `dataLength` bytes from `offset`, and queues each
 * code-block's share of them. Throws on a packet header that runs past the tile-part's data;
 * a code-block's data is cut at the tile-part's end, which makes the picture partial.
 */
function parseTilePackets(
  context: Context,
  data: Uint8Array,
  offset: number,
  dataLength: number,
): number {
  let position = 0;
  let buffer = 0;
  let bufferSize = 0;
  let skipNextBit = false;
  function readBits(count: number): number {
    while (bufferSize < count) {
      if (position >= dataLength) throw new JpxError("packet header past the tile-part's data");
      const b = data[offset + position];
      position++;
      if (skipNextBit) {
        buffer = (buffer << 7) | b;
        bufferSize += 7;
        skipNextBit = false;
      } else {
        buffer = (buffer << 8) | b;
        bufferSize += 8;
      }
      if (b === 0xff) skipNextBit = true;
    }
    bufferSize -= count;
    return (buffer >>> bufferSize) & ((1 << count) - 1);
  }
  function skipMarkerIfEqual(value: number): boolean {
    if (data[offset + position - 1] === 0xff && data[offset + position] === value) {
      skipBytes(1);
      return true;
    }
    if (data[offset + position] === 0xff && data[offset + position + 1] === value) {
      skipBytes(2);
      return true;
    }
    return false;
  }
  function skipBytes(count: number): void {
    position += count;
  }
  function alignToByte(): void {
    bufferSize = 0;
    if (skipNextBit) {
      position++;
      skipNextBit = false;
    }
  }
  function readCodingpasses(): number {
    if (readBits(1) === 0) return 1;
    if (readBits(1) === 0) return 2;
    let value = readBits(2);
    if (value < 3) return value + 3;
    value = readBits(5);
    if (value < 31) return value + 6;
    value = readBits(7);
    return value + 37;
  }
  const tileIndex = need(context.currentTile, "SOT").index;
  const tile = need(context.tiles[tileIndex], "tile");
  const cod = need(context.COD, "COD");
  const sopMarkerUsed = cod.sopMarkerUsed;
  const ephMarkerUsed = cod.ephMarkerUsed;
  const packetsIterator = need(tile.packetsIterator, "packets");
  while (position < dataLength) {
    alignToByte();
    if (sopMarkerUsed && skipMarkerIfEqual(0x91)) {
      // Skip also marker segment length and packet sequence ID
      skipBytes(4);
    }
    const packet = packetsIterator.nextPacket();
    // Bytes after the tile's last packet are no packets.
    if (!packet) break;
    if (!readBits(1)) continue;
    const layerNumber = packet.layerNumber;
    const queue: Array<{ codeblock: Codeblock; codingpasses: number; dataLength: number }> = [];
    for (const codeblock of packet.codeblocks) {
      const precinct = codeblock.precinct;
      const codeblockColumn = codeblock.cbx - precinct.cbxMin;
      const codeblockRow = codeblock.cby - precinct.cbyMin;
      let codeblockIncluded = false;
      let firstTimeInclusion = false;
      if (codeblock.included !== undefined) {
        codeblockIncluded = !!readBits(1);
      } else {
        // reading inclusion tree
        let inclusionTree: InclusionTree;
        if (precinct.inclusionTree !== null) {
          inclusionTree = precinct.inclusionTree;
        } else {
          // building inclusion and zero bit-planes trees
          const width = precinct.cbxMax - precinct.cbxMin + 1;
          const height = precinct.cbyMax - precinct.cbyMin + 1;
          inclusionTree = new InclusionTree(width, height, layerNumber);
          precinct.inclusionTree = inclusionTree;
          precinct.zeroBitPlanesTree = new TagTree(width, height);
          for (let l = 0; l < layerNumber; l++) {
            if (readBits(1) !== 0) throw new JpxError("Invalid tag tree");
          }
        }

        if (inclusionTree.reset(codeblockColumn, codeblockRow, layerNumber)) {
          while (true) {
            if (readBits(1)) {
              const valueReady = !inclusionTree.nextLevel();
              if (valueReady) {
                codeblock.included = true;
                codeblockIncluded = firstTimeInclusion = true;
                break;
              }
            } else {
              inclusionTree.incrementValue(layerNumber);
              break;
            }
          }
        }
      }
      if (!codeblockIncluded) continue;
      if (firstTimeInclusion) {
        const zeroBitPlanesTree = need(precinct.zeroBitPlanesTree, "tag tree");
        zeroBitPlanesTree.reset(codeblockColumn, codeblockRow);
        while (true) {
          if (readBits(1)) {
            const valueReady = !zeroBitPlanesTree.nextLevel();
            if (valueReady) break;
          } else {
            zeroBitPlanesTree.incrementValue();
          }
        }
        codeblock.zeroBitPlanes = zeroBitPlanesTree.value;
      }
      const codingpasses = readCodingpasses();
      while (readBits(1)) codeblock.Lblock++;
      const codingpassesLog2 = log2(codingpasses);
      // rounding down log2
      const bits =
        (codingpasses < 1 << codingpassesLog2 ? codingpassesLog2 - 1 : codingpassesLog2) +
        codeblock.Lblock;
      const codedDataLength = readBits(bits);
      queue.push({ codeblock, codingpasses, dataLength: codedDataLength });
    }
    alignToByte();
    if (ephMarkerUsed) skipMarkerIfEqual(0x92);
    for (const packetItem of queue) {
      const codeblock = packetItem.codeblock;
      if (codeblock.data === undefined) codeblock.data = [];
      const start = Math.min(position, dataLength);
      const end = Math.min(position + packetItem.dataLength, dataLength);
      if (end - start < packetItem.dataLength) context.damaged = true;
      codeblock.data.push({
        data,
        start: offset + start,
        end: offset + end,
        codingpasses: packetItem.codingpasses,
      });
      position += packetItem.dataLength;
    }
  }
  return position;
}

/* ------------------------------------------------------------------ *
 * Coefficients and the wavelet
 * ------------------------------------------------------------------ */

let joined = new Uint8Array(0);

/**
 * The coded bytes of a code-block, its segments one after the other, `totalLength` bytes (zeros
 * after a segment cut short by the end of the codestream). One whole segment is read where it is;
 * several are joined in an array kept for the next block, which only the block being decoded
 * reads.
 */
function blockData(data: PacketItem[], totalLength: number): Uint8Array {
  if (data.length === 1) {
    const only = data[0].data.subarray(data[0].start, data[0].end);
    if (only.length === totalLength) return only;
  }
  if (joined.length < totalLength)
    joined = new Uint8Array(Math.max(totalLength, 2 * joined.length));
  const out = joined.subarray(0, totalLength);
  let position = 0;
  for (const dataItem of data) {
    const chunk = dataItem.data.subarray(dataItem.start, dataItem.end);
    out.set(chunk, position);
    position += chunk.length;
  }
  out.fill(0, position);
  return out;
}

function copyCoefficients(
  coefficients: Float32Array,
  levelWidth: number,
  subband: Subband,
  delta: number,
  mb: number,
  reversible: number,
  segmentationSymbolUsed: boolean,
  resetContextProbabilities: boolean,
): void {
  const x0 = subband.tbx0;
  const y0 = subband.tby0;
  const width = subband.tbx1 - subband.tbx0;
  const codeblocks = subband.codeblocks;
  const right = subband.type.charAt(0) === "H" ? 1 : 0;
  const bottom = subband.type.charAt(1) === "H" ? levelWidth : 0;

  for (const codeblock of codeblocks) {
    const blockWidth = codeblock.tbx1_ - codeblock.tbx0_;
    const blockHeight = codeblock.tby1_ - codeblock.tby0_;
    if (blockWidth === 0 || blockHeight === 0) continue;
    const data = codeblock.data;
    if (data === undefined) continue;

    const bitModel = new BitModel(
      blockWidth,
      blockHeight,
      codeblock.subbandType,
      codeblock.zeroBitPlanes,
    );
    let currentCodingpassType = 2; // first bit plane starts from cleanup

    // collect data
    let totalLength = 0;
    let codingpasses = 0;
    for (const dataItem of data) {
      totalLength += dataItem.end - dataItem.start;
      codingpasses += dataItem.codingpasses;
    }
    // A block holds at most mb - zeroBitPlanes bit-planes: one cleanup pass for the first and
    // three passes for each of the others. Passes beyond them decode nothing.
    codingpasses = Math.min(codingpasses, Math.max(0, 3 * (mb - codeblock.zeroBitPlanes) - 2));
    const encodedData = blockData(data, totalLength);
    // decoding the item
    const decoder = new ArithmeticDecoder(encodedData, 0, totalLength);
    bitModel.setDecoder(decoder);

    for (let j = 0; j < codingpasses; j++) {
      switch (currentCodingpassType) {
        case 0:
          bitModel.runSignificancePropagationPass();
          break;
        case 1:
          bitModel.runMagnitudeRefinementPass();
          break;
        case 2:
          bitModel.runCleanupPass();
          if (segmentationSymbolUsed) bitModel.checkSegmentationSymbol();
          break;
      }

      if (resetContextProbabilities) bitModel.reset();

      currentCodingpassType = (currentCodingpassType + 1) % 3;
    }

    let offset = codeblock.tbx0_ - x0 + (codeblock.tby0_ - y0) * width;
    const sign = bitModel.coefficentsSign;
    const magnitude = bitModel.coefficentsMagnitude;
    const bitsDecoded = bitModel.bitsDecoded;
    const magnitudeCorrection = reversible ? 0 : 0.5;
    let position = 0;
    // Do the interleaving of Section F.3.3 here, so we do not need
    // to copy later. LL level is not interleaved, just copied.
    const interleave = subband.type !== "LL";
    for (let j = 0; j < blockHeight; j++) {
      const row = (offset / width) | 0; // row in the non-interleaved subband
      const levelOffset = 2 * row * (levelWidth - width) + right + bottom;
      for (let k = 0; k < blockWidth; k++) {
        let n = magnitude[position];
        if (n !== 0) {
          n = (n + magnitudeCorrection) * delta;
          if (sign[position] !== 0) n = -n;
          const nb = bitsDecoded[position];
          const pos = interleave ? levelOffset + (offset << 1) : offset;
          coefficients[pos] = reversible && nb >= mb ? n : n * (1 << (mb - nb));
        }
        offset++;
        position++;
      }
      offset += width - blockWidth;
    }
  }
}

interface Plane {
  width: number;
  height: number;
  items: Float32Array;
}

interface TransformedTile {
  left: number;
  top: number;
  width: number;
  height: number;
  items: Float32Array;
}

function transformTile(context: Context, tile: Tile, c: number): TransformedTile {
  const component = tile.components[c];
  const codingStyleParameters = codingOf(component);
  const quantizationParameters = need(component.quantizationParameters, "quantization");
  const decompositionLevelsCount = codingStyleParameters.decompositionLevelsCount;
  const spqcds = quantizationParameters.SPqcds;
  const scalarExpounded = quantizationParameters.scalarExpounded;
  const guardBits = quantizationParameters.guardBits;
  const segmentationSymbolUsed = codingStyleParameters.segmentationSymbolUsed;
  const resetContextProbabilities = codingStyleParameters.resetContextProbabilities;
  const precision = context.components[c].precision;

  const reversible = codingStyleParameters.reversibleTransformation;
  const transform = reversible ? new ReversibleTransform() : new IrreversibleTransform();

  const subbandCoefficients: Plane[] = [];
  let b = 0;
  for (let i = 0; i <= decompositionLevelsCount; i++) {
    const resolution = component.resolutions[i];

    const width = resolution.trx1 - resolution.trx0;
    const height = resolution.try1 - resolution.try0;
    // Allocate space for the whole sublevel.
    const coefficients = new Float32Array(width * height);

    for (const subband of resolution.subbands) {
      let mu: number;
      let epsilon: number;
      if (!scalarExpounded) {
        // formula E-5
        mu = need(spqcds[0], "quantization step").mu;
        epsilon = need(spqcds[0], "quantization step").epsilon + (i > 0 ? 1 - i : 0);
      } else {
        const step = need(spqcds[b], "quantization step");
        mu = step.mu;
        epsilon = step.epsilon;
        b++;
      }

      const gainLog2 = SubbandsGainLog2[subband.type];

      // calculate quantization coefficient (Section E.1.1.1)
      const delta = reversible ? 1 : 2 ** (precision + gainLog2 - epsilon) * (1 + mu / 2048);
      const mb = guardBits + epsilon - 1;

      // In the first resolution level, copyCoefficients will fill the
      // whole array with coefficients. In the succeeding passes,
      // copyCoefficients will consecutively fill in the values that belong
      // to the interleaved positions of the HL, LH, and HH coefficients.
      // The LL coefficients will then be interleaved in Transform.iterate().
      copyCoefficients(
        coefficients,
        width,
        subband,
        delta,
        mb,
        reversible,
        segmentationSymbolUsed,
        resetContextProbabilities,
      );
    }
    subbandCoefficients.push({ width, height, items: coefficients });
  }

  const result = transform.calculate(subbandCoefficients, component.tcx0, component.tcy0);
  return {
    left: component.tcx0,
    top: component.tcy0,
    width: result.width,
    height: result.height,
    items: result.items,
  };
}

function transformComponents(context: Context, siz: Siz): TileImage[] {
  const components = context.components;
  const componentsCount = siz.Csiz;
  const resultImages: TileImage[] = [];
  if (!context.tiles.some((tile) => tile.codingStyleDefaultParameters))
    throw new JpxError("no tile data");
  // Samples of fewer than 8 bits are scaled up to 8; more than 8 are shifted down.
  const shifts = components.map((c) => Math.max(0, c.precision - 8));
  const scales = components.map((c) => (c.precision < 8 ? 255 / ((1 << c.precision) - 1) : 1));
  const offsets = components.map((c, i) => (1 << (c.precision - 1 - shifts[i])) * 2 ** shifts[i]);
  for (const tile of context.tiles) {
    const out = new Uint8ClampedArray(tile.width * tile.height * componentsCount);
    const result: TileImage = {
      left: tile.tx0,
      top: tile.ty0,
      width: tile.width,
      height: tile.height,
      items: out,
    };
    resultImages.push(result);
    // A tile no data reached: every coefficient zero, mid grey.
    if (!tile.components[0]?.codingStyleParameters || !tile.codingStyleDefaultParameters) {
      out.fill(128);
      continue;
    }
    const transformedTiles: TransformedTile[] = [];
    for (let c = 0; c < componentsCount; c++) transformedTiles[c] = transformTile(context, tile, c);

    // Section G.2.2 Inverse multi component transform
    let pos = 0;
    if (tile.codingStyleDefaultParameters.multipleComponentTransform && componentsCount >= 3) {
      const fourComponents = componentsCount === 4;
      const y0items = transformedTiles[0].items;
      const y1items = transformedTiles[1].items;
      const y2items = transformedTiles[2].items;
      const y3items = fourComponents ? transformedTiles[3].items : null;

      // HACK: The multiple component transform formulas below assume that
      // all components have the same precision. With this in mind, we
      // compute shift and offset only once.
      const shift = shifts[0];
      const scale = scales[0];
      const offset = offsets[0] + 0.5;

      const component0 = tile.components[0];
      const alpha01 = componentsCount - 3;
      const jj = y0items.length;
      if (!codingOf(component0).reversibleTransformation) {
        // inverse irreversible multiple component transform
        for (let j = 0; j < jj; j++, pos += alpha01) {
          const y0 = y0items[j] + offset;
          const y1 = y1items[j];
          const y2 = y2items[j];
          out[pos++] = ((y0 + 1.402 * y2) >> shift) * scale;
          out[pos++] = ((y0 - 0.34413 * y1 - 0.71414 * y2) >> shift) * scale;
          out[pos++] = ((y0 + 1.772 * y1) >> shift) * scale;
        }
      } else {
        // inverse reversible multiple component transform
        for (let j = 0; j < jj; j++, pos += alpha01) {
          const y0 = y0items[j] + offset;
          const y1 = y1items[j];
          const y2 = y2items[j];
          const g = y0 - ((y2 + y1) >> 2);

          out[pos++] = ((g + y2) >> shift) * scale;
          out[pos++] = (g >> shift) * scale;
          out[pos++] = ((g + y1) >> shift) * scale;
        }
      }
      if (y3items) {
        for (let j = 0, at = 3; j < jj; j++, at += 4) {
          out[at] = ((y3items[j] + offsets[3] + 0.5) >> shifts[3]) * scales[3];
        }
      }
    } else {
      // no multi-component transform
      for (let c = 0; c < componentsCount; c++) {
        const items = transformedTiles[c].items;
        const shift = shifts[c];
        const scale = scales[c];
        const offset = offsets[c] + 0.5;
        pos = c;
        for (let j = 0, jj = items.length; j < jj; j++) {
          out[pos] = ((items[j] + offset) >> shift) * scale;
          pos += componentsCount;
        }
      }
    }
  }
  return resultImages;
}

function initializeTile(context: Context, tileIndex: number): void {
  const siz = need(context.SIZ, "SIZ");
  const componentsCount = siz.Csiz;
  const tile = need(context.tiles[tileIndex], "tile");
  const current = need(context.currentTile, "SOT");
  for (let c = 0; c < componentsCount; c++) {
    const component = tile.components[c];
    component.quantizationParameters = need(current.QCC[c] ?? current.QCD, "QCD");
    component.codingStyleParameters = need(current.COC[c] ?? current.COD, "COD");
  }
  tile.codingStyleDefaultParameters = need(current.COD, "COD");
}

/* ------------------------------------------------------------------ *
 * Tag trees (B.10.2)
 * ------------------------------------------------------------------ */

interface TagLevel {
  width: number;
  height: number;
  items: Array<number | undefined>;
  index: number;
}

class TagTree {
  private readonly levels: TagLevel[] = [];
  private currentLevel = 0;
  value = 0;

  constructor(treeWidth: number, treeHeight: number) {
    const levelsLength = log2(Math.max(treeWidth, treeHeight)) + 1;
    let width = treeWidth;
    let height = treeHeight;
    for (let i = 0; i < levelsLength; i++) {
      this.levels.push({ width, height, items: [], index: 0 });
      width = Math.ceil(width / 2);
      height = Math.ceil(height / 2);
    }
  }

  reset(column: number, row: number): void {
    let i = column;
    let j = row;
    let currentLevel = 0;
    let value = 0;
    while (currentLevel < this.levels.length) {
      const level = this.levels[currentLevel];
      const index = i + j * level.width;
      const item = level.items[index];
      if (item !== undefined) {
        value = item;
        break;
      }
      level.index = index;
      i >>= 1;
      j >>= 1;
      currentLevel++;
    }
    currentLevel--;
    const level = this.levels[currentLevel];
    level.items[level.index] = value;
    this.currentLevel = currentLevel;
    this.value = 0;
  }

  incrementValue(): void {
    const level = this.levels[this.currentLevel];
    level.items[level.index] = (level.items[level.index] ?? 0) + 1;
  }

  nextLevel(): boolean {
    let currentLevel = this.currentLevel;
    let level = this.levels[currentLevel];
    const value = level.items[level.index] ?? 0;
    currentLevel--;
    if (currentLevel < 0) {
      this.value = value;
      return false;
    }

    this.currentLevel = currentLevel;
    level = this.levels[currentLevel];
    level.items[level.index] = value;
    return true;
  }
}

interface InclusionLevel {
  width: number;
  height: number;
  items: Uint8Array;
  index: number;
}

class InclusionTree {
  private readonly levels: InclusionLevel[] = [];
  private currentLevel = 0;

  constructor(treeWidth: number, treeHeight: number, defaultValue: number) {
    const levelsLength = log2(Math.max(treeWidth, treeHeight)) + 1;
    let width = treeWidth;
    let height = treeHeight;
    for (let i = 0; i < levelsLength; i++) {
      const items = new Uint8Array(width * height).fill(defaultValue);
      this.levels.push({ width, height, items, index: 0 });
      width = Math.ceil(width / 2);
      height = Math.ceil(height / 2);
    }
  }

  reset(column: number, row: number, stopValue: number): boolean {
    let i = column;
    let j = row;
    let currentLevel = 0;
    while (currentLevel < this.levels.length) {
      const level = this.levels[currentLevel];
      const index = i + j * level.width;
      level.index = index;
      const value = level.items[index];

      if (value === 0xff) break;

      if (value > stopValue) {
        this.currentLevel = currentLevel;
        // already know about this one, propagating the value to top levels
        this.propagateValues();
        return false;
      }

      i >>= 1;
      j >>= 1;
      currentLevel++;
    }
    this.currentLevel = currentLevel - 1;
    return true;
  }

  incrementValue(stopValue: number): void {
    const level = this.levels[this.currentLevel];
    level.items[level.index] = stopValue + 1;
    this.propagateValues();
  }

  propagateValues(): void {
    let levelIndex = this.currentLevel;
    let level = this.levels[levelIndex];
    const currentValue = level.items[level.index];
    while (--levelIndex >= 0) {
      level = this.levels[levelIndex];
      level.items[level.index] = currentValue;
    }
  }

  nextLevel(): boolean {
    let currentLevel = this.currentLevel;
    let level = this.levels[currentLevel];
    const value = level.items[level.index];
    level.items[level.index] = 0xff;
    currentLevel--;
    if (currentLevel < 0) return false;

    this.currentLevel = currentLevel;
    level = this.levels[currentLevel];
    level.items[level.index] = value;
    return true;
  }
}

/* ------------------------------------------------------------------ *
 * Coefficient bit modelling (Annex D)
 * ------------------------------------------------------------------ */

const UNIFORM_CONTEXT = 17;
const RUNLENGTH_CONTEXT = 18;

// Table D-1
// The index is binary presentation: 0dddvvhh, ddd - sum of Di (0..4),
// vv - sum of Vi (0..2), and hh - sum of Hi (0..2)
const LLAndLHContextsLabel = new Uint8Array([
  0, 5, 8, 0, 3, 7, 8, 0, 4, 7, 8, 0, 0, 0, 0, 0, 1, 6, 8, 0, 3, 7, 8, 0, 4, 7, 8, 0, 0, 0, 0, 0, 2,
  6, 8, 0, 3, 7, 8, 0, 4, 7, 8, 0, 0, 0, 0, 0, 2, 6, 8, 0, 3, 7, 8, 0, 4, 7, 8, 0, 0, 0, 0, 0, 2, 6,
  8, 0, 3, 7, 8, 0, 4, 7, 8,
]);

const HLContextLabel = new Uint8Array([
  0, 3, 4, 0, 5, 7, 7, 0, 8, 8, 8, 0, 0, 0, 0, 0, 1, 3, 4, 0, 6, 7, 7, 0, 8, 8, 8, 0, 0, 0, 0, 0, 2,
  3, 4, 0, 6, 7, 7, 0, 8, 8, 8, 0, 0, 0, 0, 0, 2, 3, 4, 0, 6, 7, 7, 0, 8, 8, 8, 0, 0, 0, 0, 0, 2, 3,
  4, 0, 6, 7, 7, 0, 8, 8, 8,
]);

const HHContextLabel = new Uint8Array([
  0, 1, 2, 0, 1, 2, 2, 0, 2, 2, 2, 0, 0, 0, 0, 0, 3, 4, 5, 0, 4, 5, 5, 0, 5, 5, 5, 0, 0, 0, 0, 0, 6,
  7, 7, 0, 7, 7, 7, 0, 7, 7, 7, 0, 0, 0, 0, 0, 8, 8, 8, 0, 8, 8, 8, 0, 8, 8, 8, 0, 0, 0, 0, 0, 8, 8,
  8, 0, 8, 8, 8, 0, 8, 8, 8,
]);

/**
 * The state arrays of a code-block, shared by every block decoded after it: a block's
 * coefficients are copied out before the next block is begun.
 */
interface Scratch {
  size: number;
  neighbors: Uint8Array;
  sign: Uint8Array;
  magnitude: Uint32Array;
  flags: Uint8Array;
  bits: Uint8Array;
}

let scratch: Scratch | null = null;

function scratchFor(count: number): Scratch {
  if (scratch && scratch.size >= count) return scratch;
  const size = Math.max(count, 64 * 64);
  scratch = {
    size,
    neighbors: new Uint8Array(size),
    sign: new Uint8Array(size),
    magnitude: new Uint32Array(size),
    flags: new Uint8Array(size),
    bits: new Uint8Array(size),
  };
  return scratch;
}

function zeroed<T extends Uint8Array | Uint16Array | Uint32Array>(array: T, count: number): T {
  return array.subarray(0, count).fill(0) as T;
}

/**
 * The state bits of a coefficient (`BitModel.processingFlags`): decoded in this bit-plane's
 * significance or refinement pass; its first refinement bit still to come; significant, its
 * magnitude not zero (kept with the magnitude, so the passes test one byte).
 */
const PROCESSED = 1;
const FIRST_MAGNITUDE_BIT = 2;
const SIGNIFICANT = 4;
/** The bits pdf.js kept in these flags, without the significance it read from the magnitude. */
const DECODED = PROCESSED | FIRST_MAGNITUDE_BIT;

class BitModel {
  private readonly width: number;
  private readonly height: number;
  private readonly contextLabelTable: Uint8Array;
  private readonly neighborsSignificance: Uint8Array;
  readonly coefficentsSign: Uint8Array;
  readonly coefficentsMagnitude: Uint32Array;
  private readonly processingFlags: Uint8Array;
  readonly bitsDecoded: Uint8Array;
  private decoder: ArithmeticDecoder | null = null;
  private contexts = new Int8Array(19);

  constructor(width: number, height: number, subband: SubbandType, zeroBitPlanes: number) {
    this.width = width;
    this.height = height;

    let contextLabelTable: Uint8Array;
    if (subband === "HH") contextLabelTable = HHContextLabel;
    else if (subband === "HL") contextLabelTable = HLContextLabel;
    else contextLabelTable = LLAndLHContextsLabel;
    this.contextLabelTable = contextLabelTable;

    const coefficientCount = width * height;
    const scratch = scratchFor(coefficientCount);

    // coefficients outside the encoding region treated as insignificant
    // add border state cells for significanceState
    this.neighborsSignificance = zeroed(scratch.neighbors, coefficientCount);
    this.coefficentsSign = zeroed(scratch.sign, coefficientCount);
    // One array type for every block keeps the passes below monomorphic. A block decodes at most
    // mb bit-planes (see copyCoefficients), so a magnitude never needs more bits than pdf.js's
    // narrower arrays held for a small mb, and the values are the same.
    this.coefficentsMagnitude = zeroed(scratch.magnitude, coefficientCount);
    this.processingFlags = zeroed(scratch.flags, coefficientCount);
    this.bitsDecoded = scratch.bits.subarray(0, coefficientCount).fill(zeroBitPlanes);

    this.reset();
  }

  setDecoder(decoder: ArithmeticDecoder): void {
    this.decoder = decoder;
  }

  private get arith(): ArithmeticDecoder {
    return need(this.decoder, "decoder");
  }

  reset(): void {
    // We have 17 contexts that are accessed via context labels,
    // plus the uniform and runlength context.
    this.contexts = new Int8Array(19);

    // Contexts are packed into 1 byte:
    // highest 7 bits carry the index, lowest bit carries mps
    this.contexts[0] = (4 << 1) | 0;
    this.contexts[UNIFORM_CONTEXT] = (46 << 1) | 0;
    this.contexts[RUNLENGTH_CONTEXT] = (3 << 1) | 0;
  }

  setNeighborsSignificance(row: number, column: number, index: number): void {
    const neighborsSignificance = this.neighborsSignificance;
    const width = this.width;
    const height = this.height;
    const left = column > 0;
    const right = column + 1 < width;
    let i: number;

    if (row > 0) {
      i = index - width;
      if (left) neighborsSignificance[i - 1] += 0x10;
      if (right) neighborsSignificance[i + 1] += 0x10;
      neighborsSignificance[i] += 0x04;
    }

    if (row + 1 < height) {
      i = index + width;
      if (left) neighborsSignificance[i - 1] += 0x10;
      if (right) neighborsSignificance[i + 1] += 0x10;
      neighborsSignificance[i] += 0x04;
    }

    if (left) neighborsSignificance[index - 1] += 0x01;
    if (right) neighborsSignificance[index + 1] += 0x01;
    neighborsSignificance[index] |= 0x80;
  }

  runSignificancePropagationPass(): void {
    const decoder = this.arith;
    const width = this.width;
    const height = this.height;
    const coefficentsMagnitude = this.coefficentsMagnitude;
    const coefficentsSign = this.coefficentsSign;
    const neighborsSignificance = this.neighborsSignificance;
    const processingFlags = this.processingFlags;
    const contexts = this.contexts;
    const labels = this.contextLabelTable;
    const bitsDecoded = this.bitsDecoded;

    for (let i0 = 0; i0 < height; i0 += 4) {
      for (let j = 0; j < width; j++) {
        let index = i0 * width + j;
        for (let i1 = 0; i1 < 4; i1++, index += width) {
          const i = i0 + i1;
          if (i >= height) break;
          // clear processed flag first
          const flags = processingFlags[index] & ~PROCESSED;
          const significance = neighborsSignificance[index];
          if ((flags & SIGNIFICANT) !== 0 || significance === 0) {
            processingFlags[index] = flags;
            continue;
          }

          const decision = decoder.readBit(contexts, labels[significance]);
          if (decision) {
            const sign = this.decodeSignBit(decoder, i, j, index);
            coefficentsSign[index] = sign;
            coefficentsMagnitude[index] = 1;
            this.setNeighborsSignificance(i, j, index);
            processingFlags[index] = flags | FIRST_MAGNITUDE_BIT | SIGNIFICANT | PROCESSED;
          } else processingFlags[index] = flags | PROCESSED;
          bitsDecoded[index]++;
        }
      }
    }
  }

  decodeSignBit(decoder: ArithmeticDecoder, row: number, column: number, index: number): number {
    const width = this.width;
    const height = this.height;
    const flags = this.processingFlags;
    const coefficentsSign = this.coefficentsSign;
    let contribution: number;
    let sign0: number;
    let sign1: number;
    let significance1: boolean;
    let decoded: number;

    // calculate horizontal contribution
    significance1 = column > 0 && (flags[index - 1] & SIGNIFICANT) !== 0;
    if (column + 1 < width && (flags[index + 1] & SIGNIFICANT) !== 0) {
      sign1 = coefficentsSign[index + 1];
      if (significance1) {
        sign0 = coefficentsSign[index - 1];
        contribution = 1 - sign1 - sign0;
      } else {
        contribution = 1 - sign1 - sign1;
      }
    } else if (significance1) {
      sign0 = coefficentsSign[index - 1];
      contribution = 1 - sign0 - sign0;
    } else {
      contribution = 0;
    }
    const horizontalContribution = 3 * contribution;

    // calculate vertical contribution and combine with the horizontal
    significance1 = row > 0 && (flags[index - width] & SIGNIFICANT) !== 0;
    if (row + 1 < height && (flags[index + width] & SIGNIFICANT) !== 0) {
      sign1 = coefficentsSign[index + width];
      if (significance1) {
        sign0 = coefficentsSign[index - width];
        contribution = 1 - sign1 - sign0 + horizontalContribution;
      } else {
        contribution = 1 - sign1 - sign1 + horizontalContribution;
      }
    } else if (significance1) {
      sign0 = coefficentsSign[index - width];
      contribution = 1 - sign0 - sign0 + horizontalContribution;
    } else {
      contribution = horizontalContribution;
    }

    if (contribution >= 0) {
      decoded = decoder.readBit(this.contexts, 9 + contribution);
    } else {
      decoded = decoder.readBit(this.contexts, 9 - contribution) ^ 1;
    }
    return decoded;
  }

  runMagnitudeRefinementPass(): void {
    const decoder = this.arith;
    const width = this.width;
    const height = this.height;
    const coefficentsMagnitude = this.coefficentsMagnitude;
    const neighborsSignificance = this.neighborsSignificance;
    const contexts = this.contexts;
    const bitsDecoded = this.bitsDecoded;
    const processingFlags = this.processingFlags;
    const length = width * height;
    const width4 = width * 4;

    for (let index0 = 0, indexNext: number; index0 < length; index0 = indexNext) {
      indexNext = Math.min(length, index0 + width4);
      for (let j = 0; j < width; j++) {
        for (let index = index0 + j; index < indexNext; index += width) {
          // significant but not those that have just become
          const flags = processingFlags[index];
          if ((flags & (SIGNIFICANT | PROCESSED)) !== SIGNIFICANT) continue;

          let contextLabel = 16;
          let next = flags | PROCESSED;
          if ((flags & FIRST_MAGNITUDE_BIT) !== 0) {
            next ^= FIRST_MAGNITUDE_BIT;
            // first refinement
            const significance = neighborsSignificance[index] & 127;
            contextLabel = significance === 0 ? 15 : 14;
          }

          const bit = decoder.readBit(contexts, contextLabel);
          const magnitude = (coefficentsMagnitude[index] << 1) | bit;
          coefficentsMagnitude[index] = magnitude;
          // A magnitude shifted past 32 bits wraps to none in the array, and is no longer
          // significant.
          if (magnitude === 0) next &= ~SIGNIFICANT;
          processingFlags[index] = next;
          bitsDecoded[index]++;
        }
      }
    }
  }

  runCleanupPass(): void {
    const decoder = this.arith;
    const width = this.width;
    const height = this.height;
    const neighborsSignificance = this.neighborsSignificance;
    const coefficentsMagnitude = this.coefficentsMagnitude;
    const coefficentsSign = this.coefficentsSign;
    const contexts = this.contexts;
    const labels = this.contextLabelTable;
    const bitsDecoded = this.bitsDecoded;
    const processingFlags = this.processingFlags;
    const oneRowDown = width;
    const twoRowsDown = width * 2;
    const threeRowsDown = width * 3;
    let iNext: number;
    for (let i0 = 0; i0 < height; i0 = iNext) {
      iNext = Math.min(i0 + 4, height);
      const indexBase = i0 * width;
      const checkAllEmpty = i0 + 3 < height;
      for (let j = 0; j < width; j++) {
        const index0 = indexBase + j;
        // using the property: labels[neighborsSignificance[index]] === 0
        // when neighborsSignificance[index] === 0
        const allEmpty =
          checkAllEmpty &&
          neighborsSignificance[index0] === 0 &&
          neighborsSignificance[index0 + oneRowDown] === 0 &&
          neighborsSignificance[index0 + twoRowsDown] === 0 &&
          neighborsSignificance[index0 + threeRowsDown] === 0 &&
          (processingFlags[index0] & DECODED) === 0 &&
          (processingFlags[index0 + oneRowDown] & DECODED) === 0 &&
          (processingFlags[index0 + twoRowsDown] & DECODED) === 0 &&
          (processingFlags[index0 + threeRowsDown] & DECODED) === 0;
        let i1 = 0;
        let index = index0;
        let i = i0;
        let sign: number;
        if (allEmpty) {
          const hasSignificantCoefficent = decoder.readBit(contexts, RUNLENGTH_CONTEXT);
          if (!hasSignificantCoefficent) {
            bitsDecoded[index0]++;
            bitsDecoded[index0 + oneRowDown]++;
            bitsDecoded[index0 + twoRowsDown]++;
            bitsDecoded[index0 + threeRowsDown]++;
            continue; // next column
          }
          i1 =
            (decoder.readBit(contexts, UNIFORM_CONTEXT) << 1) |
            decoder.readBit(contexts, UNIFORM_CONTEXT);
          if (i1 !== 0) {
            i = i0 + i1;
            index += i1 * width;
          }

          sign = this.decodeSignBit(decoder, i, j, index);
          coefficentsSign[index] = sign;
          coefficentsMagnitude[index] = 1;
          this.setNeighborsSignificance(i, j, index);
          processingFlags[index] |= FIRST_MAGNITUDE_BIT | SIGNIFICANT;

          index = index0;
          for (let i2 = i0; i2 <= i; i2++, index += width) bitsDecoded[index]++;

          i1++;
        }
        for (i = i0 + i1; i < iNext; i++, index += width) {
          const flags = processingFlags[index];
          if ((flags & (SIGNIFICANT | PROCESSED)) !== 0) continue;

          const contextLabel = labels[neighborsSignificance[index]];
          const decision = decoder.readBit(contexts, contextLabel);
          if (decision === 1) {
            sign = this.decodeSignBit(decoder, i, j, index);
            coefficentsSign[index] = sign;
            coefficentsMagnitude[index] = 1;
            this.setNeighborsSignificance(i, j, index);
            processingFlags[index] = flags | FIRST_MAGNITUDE_BIT | SIGNIFICANT;
          }
          bitsDecoded[index]++;
        }
      }
    }
  }

  checkSegmentationSymbol(): void {
    const decoder = this.arith;
    const contexts = this.contexts;
    const symbol =
      (decoder.readBit(contexts, UNIFORM_CONTEXT) << 3) |
      (decoder.readBit(contexts, UNIFORM_CONTEXT) << 2) |
      (decoder.readBit(contexts, UNIFORM_CONTEXT) << 1) |
      decoder.readBit(contexts, UNIFORM_CONTEXT);
    if (symbol !== 0xa) throw new JpxError("Invalid segmentation symbol");
  }
}

/* ------------------------------------------------------------------ *
 * Discrete wavelet transformation (Annex F)
 * ------------------------------------------------------------------ */

abstract class Transform {
  calculate(subbands: Plane[], u0: number, v0: number): Plane {
    let ll = subbands[0];
    for (let i = 1, ii = subbands.length; i < ii; i++) ll = this.iterate(ll, subbands[i], u0, v0);
    return ll;
  }

  extend(buffer: Float32Array, offset: number, size: number): void {
    // Section F.3.7 extending... using max extension of 4
    let i1 = offset - 1;
    let j1 = offset + 1;
    let i2 = offset + size - 2;
    let j2 = offset + size;
    buffer[i1--] = buffer[j1++];
    buffer[j2++] = buffer[i2--];
    buffer[i1--] = buffer[j1++];
    buffer[j2++] = buffer[i2--];
    buffer[i1--] = buffer[j1++];
    buffer[j2++] = buffer[i2--];
    buffer[i1] = buffer[j1];
    buffer[j2] = buffer[i2];
  }

  abstract filter(x: Float32Array, offset: number, length: number): void;

  iterate(ll: Plane, hlLhHh: Plane, u0: number, v0: number): Plane {
    const llWidth = ll.width;
    const llHeight = ll.height;
    const llItems = ll.items;
    const width = hlLhHh.width;
    const height = hlLhHh.height;
    const items = hlLhHh.items;
    let i: number;
    let j: number;
    let k: number;
    let l: number;
    let u: number;
    let v: number;

    // Interleave LL according to Section F.3.3
    for (k = 0, i = 0; i < llHeight; i++) {
      l = i * 2 * width;
      for (j = 0; j < llWidth; j++, k++, l += 2) items[l] = llItems[k];
    }

    const bufferPadding = 4;
    const rowBuffer = new Float32Array(width + 2 * bufferPadding);

    // Section F.3.4 HOR_SR
    if (width === 1) {
      // if width = 1, when u0 even keep items as is, when odd divide by 2
      if ((u0 & 1) !== 0) {
        for (v = 0, k = 0; v < height; v++, k += width) items[k] *= 0.5;
      }
    } else {
      for (v = 0, k = 0; v < height; v++, k += width) {
        rowBuffer.set(items.subarray(k, k + width), bufferPadding);

        this.extend(rowBuffer, bufferPadding, width);
        this.filter(rowBuffer, bufferPadding, width);

        items.set(rowBuffer.subarray(bufferPadding, bufferPadding + width), k);
      }
    }

    // Accesses to the items array can take long, because it may not fit into
    // CPU cache and has to be fetched from main memory. Since subsequent
    // accesses to the items array are not local when reading columns, we
    // have a cache miss every time. To reduce cache misses, get up to
    // 'numBuffers' items at a time and store them into the individual
    // buffers. The colBuffers should be small enough to fit into CPU cache.
    let numBuffers = 16;
    const colBuffers: Float32Array[] = [];
    for (i = 0; i < numBuffers; i++) colBuffers.push(new Float32Array(height + 2 * bufferPadding));
    let b: number;
    let currentBuffer = 0;
    const end = bufferPadding + height;

    // Section F.3.5 VER_SR
    if (height === 1) {
      // if height = 1, when v0 even keep items as is, when odd divide by 2
      if ((v0 & 1) !== 0) {
        for (u = 0; u < width; u++) items[u] *= 0.5;
      }
    } else {
      for (u = 0; u < width; u++) {
        // if we ran out of buffers, copy several image columns at once
        if (currentBuffer === 0) {
          numBuffers = Math.min(width - u, numBuffers);
          for (k = u, l = bufferPadding; l < end; k += width, l++) {
            for (b = 0; b < numBuffers; b++) colBuffers[b][l] = items[k + b];
          }
          currentBuffer = numBuffers;
        }

        currentBuffer--;
        const buffer = colBuffers[currentBuffer];
        this.extend(buffer, bufferPadding, height);
        this.filter(buffer, bufferPadding, height);

        // If this is last buffer in this group of buffers, flush all buffers.
        if (currentBuffer === 0) {
          k = u - numBuffers + 1;
          for (l = bufferPadding; l < end; k += width, l++) {
            for (b = 0; b < numBuffers; b++) items[k + b] = colBuffers[b][l];
          }
        }
      }
    }

    return { width, height, items };
  }
}

// Section 3.8.2 Irreversible 9-7 filter
class IrreversibleTransform extends Transform {
  filter(x: Float32Array, offset: number, length: number): void {
    const len = length >> 1;
    const start = offset | 0;
    let j: number;
    let n: number;
    let current: number;
    let next: number;

    const alpha = -1.586134342059924;
    const beta = -0.052980118572961;
    const gamma = 0.882911075530934;
    const delta = 0.443506852043971;
    const K = 1.230174104914001;
    const K_ = 1 / K;

    // the first stage is combined with the third

    // step 2
    j = start - 3;
    for (n = len + 4; n--; j += 2) x[j] *= K_;

    // step 1 & 3
    j = start - 2;
    current = delta * x[j - 1];
    for (n = len + 3; n--; j += 2) {
      next = delta * x[j + 1];
      x[j] = K * x[j] - current - next;
      if (n--) {
        j += 2;
        current = delta * x[j + 1];
        x[j] = K * x[j] - current - next;
      } else {
        break;
      }
    }

    // step 4
    j = start - 1;
    current = gamma * x[j - 1];
    for (n = len + 2; n--; j += 2) {
      next = gamma * x[j + 1];
      x[j] -= current + next;
      if (n--) {
        j += 2;
        current = gamma * x[j + 1];
        x[j] -= current + next;
      } else {
        break;
      }
    }

    // step 5
    j = start;
    current = beta * x[j - 1];
    for (n = len + 1; n--; j += 2) {
      next = beta * x[j + 1];
      x[j] -= current + next;
      if (n--) {
        j += 2;
        current = beta * x[j + 1];
        x[j] -= current + next;
      } else {
        break;
      }
    }

    // step 6
    if (len !== 0) {
      j = start + 1;
      current = alpha * x[j - 1];
      for (n = len; n--; j += 2) {
        next = alpha * x[j + 1];
        x[j] -= current + next;
        if (n--) {
          j += 2;
          current = alpha * x[j + 1];
          x[j] -= current + next;
        } else {
          break;
        }
      }
    }
  }
}

// Section 3.8.1 Reversible 5-3 filter
class ReversibleTransform extends Transform {
  filter(x: Float32Array, offset: number, length: number): void {
    const len = length >> 1;
    const start = offset | 0;
    let j: number;
    let n: number;

    for (j = start, n = len + 1; n--; j += 2) x[j] -= (x[j - 1] + x[j + 1] + 2) >> 2;

    for (j = start + 1, n = len; n--; j += 2) x[j] += (x[j - 1] + x[j + 1]) >> 1;
  }
}

/* ------------------------------------------------------------------ *
 * Entry point
 * ------------------------------------------------------------------ */

/**
 * Decodes a JPEG 2000 file or codestream (the data of a JPXDecode stream) to 8-bit samples,
 * the components interleaved. Throws on data that cannot be decoded and on pictures this
 * decoder refuses (see the head of this file); damaged tile data decodes as far as it goes.
 */
export function decodeJpx(data: Uint8Array): JpxPicture {
  if (data.length < 2) throw new JpxError("no data");
  const image = new JpxImage();
  image.parse(data);
  const tiles = image.tiles;
  const siz = image.siz;
  if (!tiles || !siz) throw new JpxError("no codestream");

  const { width, height, componentsCount } = image;
  // The tiles joined as pdf.js's JpxStream joins them, placed from the picture's origin.
  let out: Uint8Array;
  if (
    tiles.length === 1 &&
    tiles[0].width === width &&
    tiles[0].height === height &&
    tiles[0].left === siz.XOsiz &&
    tiles[0].top === siz.YOsiz
  ) {
    const items = tiles[0].items;
    out = new Uint8Array(items.buffer, items.byteOffset, items.length);
  } else {
    out = new Uint8Array(width * height * componentsCount);
    const imgRowSize = width * componentsCount;
    for (const tile of tiles) {
      const src = tile.items;
      const tileRowSize = tile.width * componentsCount;
      let srcPosition = 0;
      let dataPosition =
        (width * (tile.top - siz.YOsiz) + (tile.left - siz.XOsiz)) * componentsCount;
      for (let j = 0; j < tile.height; j++) {
        out.set(src.subarray(srcPosition, srcPosition + tileRowSize), dataPosition);
        srcPosition += tileRowSize;
        dataPosition += imgRowSize;
      }
    }
  }
  return {
    width,
    height,
    components: componentsCount,
    data: out,
    colorSpace: image.colorSpace,
    partial: image.partial,
  };
}
