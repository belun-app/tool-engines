/**
 * Client-side PDF compressor.
 *
 * Most of the weight of an oversized PDF is its pictures: camera photos stored as JPEG, and
 * screenshots or scans stored losslessly (Flate). This engine re-encodes both kinds as JPEG at
 * the chosen quality, optionally scaled down to a longest side, and writes the document back
 * with the same object structure: bookmarks, links, form fields, page labels and the title stay
 * where they were, because only the image streams change. While writing it also drops objects
 * nothing refers to (old revisions, cross-reference and object streams) and Flate-compresses
 * streams that were stored uncompressed.
 *
 * Decoding and re-encoding pictures needs a real image codec, so that step is injected as a
 * callback backed by the browser's canvas; Flate goes through the injected (de)compressor, the
 * same split the other PDF engines use. Nothing is uploaded.
 */

import {
  PASSWORD_REQUIRED,
  type PVal,
  type PdfDocument,
  type PdfInflate,
  PdfParser,
  UNREADABLE_PARTS,
  UNSUPPORTED_ENCRYPTION,
  WRONG_PASSWORD,
  decodeStream,
  decodeStreamData,
  dictOf,
  findEncryption,
  indexOfSeq,
  intOf,
  missingPageContent,
  nameOf,
  parseDocument,
  serialize,
} from "./_pdf-lib.js";

export type { PdfInflate } from "./_pdf-lib.js";
export { formatFileSize } from "./_pdf-lib.js";

type PDict = Extract<PVal, { k: "dict" }>;
type PStream = Extract<PVal, { k: "stream" }>;

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

/** Why a file could not be compressed; the page turns the code into words. */
export type CompressError =
  | "empty"
  | "not_pdf"
  | "damaged"
  | "password"
  | "encryption"
  | "no_pages"
  | "failed";

/** The picture handed to the recoder: a JPEG file, or decoded 8-bit pixels. */
export type ImageSource =
  | { kind: "jpeg"; data: Uint8Array; width: number; height: number }
  | { kind: "pixels"; width: number; height: number; channels: 1 | 3; data: Uint8Array };

/** A single re-encoded image, returned by the injected recoder. */
export interface RecodedImage {
  /** Baseline JPEG bytes (3 components). */
  data: Uint8Array;
  width: number;
  height: number;
}

/**
 * Decodes the picture, shrinks it so its longest side is at most `maxDimension` pixels (0 keeps
 * the resolution) and encodes it as a JPEG at `quality` (0–1). Null when it cannot be decoded.
 * Implemented in the mount with canvas.
 */
export type ImageRecoder = (
  source: ImageSource,
  opts: { quality: number; maxDimension: number },
) => Promise<RecodedImage | null>;

/** zlib-wrapped DEFLATE, as /FlateDecode wants it. */
export type PdfDeflate = (data: Uint8Array) => Promise<Uint8Array>;

export interface CompressSettings {
  /** JPEG quality, 0.1–1. Lower is smaller. */
  quality: number;
  /** Longest-side pixel cap for downsampling; 0 keeps the original resolution. */
  maxDimension: number;
}

/** Either fixed settings, or a size the result has to fit in. */
export type CompressOptions = CompressSettings | { targetBytes: number };

export interface CompressProgress {
  /** 1-based attempt; a target size may need several. */
  attempt: number;
  /** The settings of this attempt; null for the attempt that leaves pictures as they are. */
  settings: CompressSettings | null;
  /** Pictures re-encoded so far in this attempt, and how many there are. */
  done: number;
  total: number;
}

export interface CompressDeps {
  inflate: PdfInflate;
  recode: ImageRecoder;
  /** Compresses streams stored without a filter; omit to leave them as they are. */
  deflate?: PdfDeflate;
  onProgress?: (p: CompressProgress) => void;
}

/** Pictures the engine leaves alone, by reason. */
export interface SkippedImages {
  /** CMYK pictures (print files): browsers cannot decode them faithfully. */
  cmyk: number;
  /** Spot colours, colour-key masks, decode arrays, 1-, 2-, 4- or 16-bit or huge pictures. */
  other: number;
  /** JPEG 2000, JBIG2 and CCITT fax pictures: compact formats browsers cannot re-encode here. */
  compact: number;
}

export interface PdfCompressInfo {
  ok: boolean;
  error?: CompressError;
  pageCount: number;
  /** Pictures that can be re-encoded (JPEG and lossless). */
  imageCount: number;
  skipped: SkippedImages;
  /** The file had an owner password only; the copy will open without restrictions. */
  restricted: boolean;
  /** The file carries a digital signature, which any rewrite invalidates. */
  signed: boolean;
}

/**
 * Why the original came back unchanged: nothing to re-encode and nothing to clean up, or a
 * gain under MIN_GAIN_PERCENT, or the file was already within the target size.
 */
export type UnchangedReason = "nothing" | "small_gain" | "under_target";

export interface CompressResult {
  ok: boolean;
  error?: CompressError;
  bytes: Uint8Array;
  originalSize: number;
  compressedSize: number;
  /** Bytes saved, never negative: the original is returned when the rewrite does not pay. */
  savedBytes: number;
  savedPercent: number;
  /** Set when `bytes` is the original file. */
  unchanged?: UnchangedReason;
  imagesRecompressed: number;
  imagesTotal: number;
  skipped: SkippedImages;
  /** The settings that produced `bytes`; null when pictures were not touched. */
  settings: CompressSettings | null;
  /** Present in target mode: the size asked for and whether the result fits. */
  target?: { bytes: number; met: boolean };
  restricted: boolean;
  signed: boolean;
}

/* ------------------------------------------------------------------ *
 * Settings
 * ------------------------------------------------------------------ */

export type LevelId = "light" | "recommended" | "strong";

/** The three one-click levels, mildest first. */
export const LEVELS: ReadonlyArray<{ id: LevelId } & CompressSettings> = [
  { id: "light", quality: 0.8, maxDimension: 2400 },
  { id: "recommended", quality: 0.7, maxDimension: 1600 },
  { id: "strong", quality: 0.5, maxDimension: 1100 },
];

/** Sizes offered for "fit under". 1 MB is taken as 1,000,000 bytes, the smaller reading. */
export const TARGET_SIZES: readonly number[] = [5_000_000, 2_000_000, 1_000_000, 500_000, 200_000];

/** The settings a target-size search walks, from the mildest to the strongest. */
export const TARGET_LADDER: readonly CompressSettings[] = [
  { quality: 0.85, maxDimension: 0 },
  { quality: 0.8, maxDimension: 2400 },
  { quality: 0.7, maxDimension: 2000 },
  { quality: 0.7, maxDimension: 1600 },
  { quality: 0.6, maxDimension: 1400 },
  { quality: 0.5, maxDimension: 1200 },
  { quality: 0.45, maxDimension: 1000 },
  { quality: 0.4, maxDimension: 800 },
  { quality: 0.3, maxDimension: 640 },
  { quality: 0.25, maxDimension: 480 },
];

/** A rewrite that saves less than this share of the file is not worth a lossy copy. */
export const MIN_GAIN_PERCENT = 3;

/** Lossless pictures smaller than this (stream bytes) are left as they are. */
const MIN_LOSSLESS_BYTES = 8192;
/** JPEG pictures smaller than this are thumbnails, not worth the re-encode. */
const MIN_JPEG_BYTES = 3072;
/** Pictures larger than this many pixels are skipped: decoding them could exhaust memory. */
const MAX_PIXELS = 40_000_000;

/** The resolution a picture scaled to `px` on its longest side has across a page `inches` long. */
export function dpiAt(px: number, inches: number): number {
  return Math.round(px / inches);
}

/** Long side of A4 (297 mm) and US Letter (11 in), in inches. */
export const A4_LONG_IN = 297 / 25.4;
export const LETTER_LONG_IN = 11;

/* ------------------------------------------------------------------ *
 * Reading
 * ------------------------------------------------------------------ */

const resolver =
  (objects: Map<number, PVal>) =>
  (v: PVal | undefined): PVal | undefined =>
    v?.k === "ref" ? objects.get(v.n) : v;

function errorCode(message: string | undefined): CompressError {
  if (message === "not a PDF file") return "not_pdf";
  if (message === PASSWORD_REQUIRED || message === WRONG_PASSWORD) return "password";
  if (message === UNSUPPORTED_ENCRYPTION) return "encryption";
  if (message === "no pages found") return "no_pages";
  return "damaged";
}

interface Trailer {
  root: number | null;
  info?: PVal;
  id?: PVal;
}

/** /Root, /Info and /ID of the newest trailer (classic or cross-reference stream). */
function readTrailer(data: Uint8Array, objects: Map<number, PVal>): Trailer {
  const out: Trailer = { root: null };
  const take = (dict: PDict) => {
    const root = dict.v.get("Root");
    if (root?.k === "ref") out.root = root.n;
    if (dict.v.has("Info")) out.info = dict.v.get("Info");
    if (dict.v.has("ID")) out.id = dict.v.get("ID");
  };
  let at = indexOfSeq(data, "trailer", 0);
  while (at >= 0) {
    const parser = new PdfParser(data, at + 7);
    parser.skipWs();
    if (data[parser.pos] === 0x3c && data[parser.pos + 1] === 0x3c) {
      try {
        take(parser.parseDict(0));
      } catch {
        /* a cut trailer is not fatal */
      }
    }
    at = indexOfSeq(data, "trailer", at + 7);
  }
  if (out.root === null) {
    for (const value of objects.values()) {
      if (value.k === "stream" && nameOf(value.d, "Type") === "XRef") take(value.d);
    }
  }
  if (out.root === null || nameOf(dictOf(objects.get(out.root)), "Type") !== "Catalog") {
    out.root = null;
    for (const [num, value] of objects) {
      if (nameOf(dictOf(value), "Type") === "Catalog") {
        out.root = num;
        break;
      }
    }
  }
  return out;
}

/** Signature dictionaries carry /ByteRange: the signed bytes stop matching after any rewrite. */
function isSigned(objects: Map<number, PVal>): boolean {
  for (const value of objects.values()) {
    const d = dictOf(value);
    if (d?.v.has("ByteRange") && d.v.has("Contents")) return true;
  }
  return false;
}

interface Opened {
  doc: PdfDocument;
  trailer: Trailer;
  restricted: boolean;
  signed: boolean;
}

async function openPdf(
  data: Uint8Array,
  inflate: PdfInflate,
): Promise<{ ok: true; value: Opened } | { ok: false; error: CompressError }> {
  if (!data || data.length === 0) return { ok: false, error: "empty" };
  let parsed: Awaited<ReturnType<typeof parseDocument>>;
  try {
    // An empty password opens files that only restrict printing or copying.
    parsed = await parseDocument(data, inflate, { password: "" });
  } catch {
    return { ok: false, error: "damaged" };
  }
  const doc = parsed.doc;
  if (!doc) return { ok: false, error: errorCode(parsed.error) };
  if (missingPageContent(doc)) return { ok: false, error: "damaged" };
  const trailer = readTrailer(data, doc.objects);
  if (trailer.root === null) return { ok: false, error: "damaged" };
  const restricted = findEncryption(data, doc.objects).encrypt !== null;
  return { ok: true, value: { doc, trailer, restricted, signed: isSigned(doc.objects) } };
}

/* ------------------------------------------------------------------ *
 * Pictures
 * ------------------------------------------------------------------ */

type Colour =
  | { kind: "gray" | "rgb" }
  | { kind: "indexed"; base: 1 | 3; hival: number; lookup: PVal | undefined }
  | { kind: "cmyk" }
  | { kind: "other" };

function colourOf(cs: PVal | undefined, objects: Map<number, PVal>, depth = 0): Colour {
  const resolve = resolver(objects);
  const v = resolve(cs);
  if (!v || depth > 4) return { kind: "other" };
  if (v.k === "name") {
    if (["DeviceGray", "G", "CalGray"].includes(v.v)) return { kind: "gray" };
    if (["DeviceRGB", "RGB", "CalRGB"].includes(v.v)) return { kind: "rgb" };
    if (["DeviceCMYK", "CMYK"].includes(v.v)) return { kind: "cmyk" };
    return { kind: "other" };
  }
  if (v.k !== "arr" || v.v.length === 0) return { kind: "other" };
  const family = resolve(v.v[0]);
  if (family?.k !== "name") return { kind: "other" };
  switch (family.v) {
    case "CalGray":
      return { kind: "gray" };
    case "CalRGB":
      return { kind: "rgb" };
    case "ICCBased": {
      const profile = resolve(v.v[1]);
      const n = profile?.k === "stream" ? intOf(profile.d, "N") : null;
      if (n === 1) return { kind: "gray" };
      if (n === 3) return { kind: "rgb" };
      if (n === 4) return { kind: "cmyk" };
      return { kind: "other" };
    }
    case "Indexed":
    case "I": {
      const base = colourOf(v.v[1], objects, depth + 1);
      const hival = resolve(v.v[2]);
      if (base.kind === "cmyk") return { kind: "cmyk" };
      if ((base.kind !== "gray" && base.kind !== "rgb") || hival?.k !== "num") {
        return { kind: "other" };
      }
      return {
        kind: "indexed",
        base: base.kind === "gray" ? 1 : 3,
        hival: Math.max(0, Math.min(255, Math.floor(hival.v))),
        lookup: v.v[3],
      };
    }
    default:
      return { kind: "other" };
  }
}

function filterNames(d: PDict, objects: Map<number, PVal>): string[] {
  const f = resolver(objects)(d.v.get("Filter"));
  if (!f) return [];
  if (f.k === "name") return [f.v];
  if (f.k === "arr") return f.v.flatMap((x) => (x.k === "name" ? [x.v] : []));
  return [];
}

/**
 * Reads the component count from a JPEG's Start-Of-Frame marker. 1 = grayscale, 3 = YCbCr,
 * 4 = CMYK/YCCK (which browsers decode inconsistently). Null when the bytes are not a JPEG.
 */
export function jpegComponents(data: Uint8Array): number | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < data.length) {
    if (data[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = data[i + 1];
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    // Standalone markers carry no length field.
    if (
      marker === 0xd8 ||
      marker === 0xd9 ||
      (marker >= 0xd0 && marker <= 0xd7) ||
      marker === 0x01
    ) {
      i += 2;
      continue;
    }
    const len = (data[i + 2] << 8) | data[i + 3];
    if (len < 2) return null;
    // SOF0..SOF15 hold the frame header; skip DHT (C4), JPG (C8), and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const nfIndex = i + 9; // FF marker len(2) precision(1) height(2) width(2) -> Nf
      return nfIndex < data.length ? data[nfIndex] : null;
    }
    i += 2 + len;
  }
  return null;
}

/** Where a JPEG's EXIF orientation value sits (byte offset and byte order), and its value. */
function findOrientation(data: Uint8Array): { at: number; little: boolean; value: number } | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < data.length) {
    if (data[i] !== 0xff) return null;
    const marker = data[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    // EXIF sits in the APP segments before the frame; stop at the first frame or scan.
    if (marker === 0xda || (marker >= 0xc0 && marker <= 0xcf) || marker === 0xd9) return null;
    const len = (data[i + 2] << 8) | data[i + 3];
    if (len < 2) return null;
    const end = Math.min(data.length, i + 2 + len);
    const exif = i + 4;
    if (
      marker === 0xe1 &&
      end - exif > 14 &&
      String.fromCharCode(...data.subarray(exif, exif + 4)) === "Exif" &&
      data[exif + 4] === 0 &&
      data[exif + 5] === 0
    ) {
      const tiff = exif + 6;
      const little = data[tiff] === 0x49 && data[tiff + 1] === 0x49;
      if (!little && !(data[tiff] === 0x4d && data[tiff + 1] === 0x4d)) return null;
      const u16 = (at: number) =>
        little ? data[at] | (data[at + 1] << 8) : (data[at] << 8) | data[at + 1];
      const u32 = (at: number) =>
        little
          ? (data[at] | (data[at + 1] << 8) | (data[at + 2] << 16) | (data[at + 3] << 24)) >>> 0
          : ((data[at] << 24) | (data[at + 1] << 16) | (data[at + 2] << 8) | data[at + 3]) >>> 0;
      const ifd = tiff + u32(tiff + 4);
      if (ifd + 2 > end) return null;
      const count = u16(ifd);
      for (let k = 0; k < count; k++) {
        const e = ifd + 2 + 12 * k;
        if (e + 12 > end) break;
        // Tag 0x0112 Orientation, type SHORT: the value is the first two bytes of the field.
        if (u16(e) === 0x0112 && u16(e + 2) === 3) return { at: e + 8, little, value: u16(e + 8) };
      }
      return null;
    }
    i += 2 + len;
  }
  return null;
}

/** The EXIF orientation of a JPEG (1 to 8), 1 when it has none. */
export function jpegOrientation(data: Uint8Array): number {
  return findOrientation(data)?.value ?? 1;
}

/**
 * The JPEG with its EXIF orientation set to 1 (a copy; the input when there is nothing to
 * change). PDF viewers draw the stored pixels and ignore the tag, but browsers turn the picture
 * by it when they decode, so a phone photo would come back rotated and stretched into its box.
 */
export function jpegUpright(data: Uint8Array): Uint8Array {
  const o = findOrientation(data);
  if (!o || o.value === 1) return data;
  const out = data.slice();
  out[o.at] = o.little ? 1 : 0;
  out[o.at + 1] = o.little ? 0 : 1;
  return out;
}

/**
 * True when a re-encoded picture keeps the proportions of the original (give or take the
 * rounding of a downscale), so it is not turned by 90 degrees or squeezed.
 */
function sameShape(source: ImageSource, out: RecodedImage): boolean {
  const { width: w, height: h } = source;
  return Math.abs(out.width * h - out.height * w) <= w + h;
}

const LOSSLESS = new Set([
  "FlateDecode",
  "Fl",
  "LZWDecode",
  "LZW",
  "RunLengthDecode",
  "RL",
  "ASCII85Decode",
  "A85",
  "ASCIIHexDecode",
  "AHx",
]);

/** Picture formats left as they are: already compact, and browsers cannot decode them. */
const COMPACT = new Set(["JPXDecode", "JBIG2Decode", "CCITTFaxDecode", "CCF"]);

/** A picture that can be re-encoded. */
interface Candidate {
  num: number;
  stream: PStream;
  load: () => Promise<ImageSource | null>;
}

interface Scan {
  candidates: Candidate[];
  skipped: SkippedImages;
}

/** Unpacks 1/2/4/8-bit palette indices into gray or RGB pixels. */
function expandIndexed(
  data: Uint8Array,
  width: number,
  height: number,
  bpc: number,
  colour: Extract<Colour, { kind: "indexed" }>,
  lookup: Uint8Array,
): Uint8Array | null {
  const rowBytes = Math.ceil((width * bpc) / 8);
  if (data.length < rowBytes * height) return null;
  const ch = colour.base;
  const out = new Uint8Array(width * height * ch);
  const mask = (1 << bpc) - 1;
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    for (let x = 0; x < width; x++) {
      const bit = x * bpc;
      const byte = data[row + (bit >> 3)];
      const index = Math.min(colour.hival, (byte >> (8 - bpc - (bit & 7))) & mask);
      const o = (y * width + x) * ch;
      for (let c = 0; c < ch; c++) out[o + c] = lookup[index * ch + c] ?? 0;
    }
  }
  return out;
}

/** Which pictures can be re-encoded, and how many are left alone and why. */
function scanImages(doc: PdfDocument, inflate: PdfInflate): Scan {
  const { objects } = doc;
  const resolve = resolver(objects);
  const masks = new Set<number>();
  for (const v of objects.values()) {
    if (v.k !== "stream" || nameOf(v.d, "Subtype") !== "Image") continue;
    for (const key of ["SMask", "Mask"]) {
      const m = v.d.v.get(key);
      if (m?.k === "ref") masks.add(m.n);
    }
  }

  const candidates: Candidate[] = [];
  const skipped: SkippedImages = { cmyk: 0, other: 0, compact: 0 };

  for (const [num, v] of objects) {
    if (v.k !== "stream" || nameOf(v.d, "Subtype") !== "Image") continue;
    const d = v.d;
    const imageMask = resolve(d.v.get("ImageMask"));
    if ((imageMask?.k === "bool" && imageMask.v) || masks.has(num)) continue;

    const filters = filterNames(d, objects);
    const jpeg = filters.length === 1 && (filters[0] === "DCTDecode" || filters[0] === "DCT");
    const lossless = filters.every((f) => LOSSLESS.has(f));
    if (!jpeg && !lossless) {
      if (filters.some((f) => COMPACT.has(f))) skipped.compact++;
      continue;
    }
    if (v.raw.length < (jpeg ? MIN_JPEG_BYTES : MIN_LOSSLESS_BYTES)) continue;

    const width = intOf(d, "Width") ?? 0;
    const height = intOf(d, "Height") ?? 0;
    const colour = colourOf(d.v.get("ColorSpace") ?? d.v.get("CS"), objects);
    const smask = dictOf(resolve(d.v.get("SMask")));
    const colourKey = resolve(d.v.get("Mask"))?.k === "arr";

    if (colour.kind === "cmyk" || (jpeg && jpegComponents(v.raw) === 4)) {
      skipped.cmyk++;
      continue;
    }
    const bpc = intOf(d, "BitsPerComponent") ?? 8;
    const reasonable = width > 0 && height > 0 && width * height <= MAX_PIXELS;
    // Lossy colours would break a colour-key mask, a decode array or a pre-multiplied mask.
    if (
      !reasonable ||
      colourKey ||
      d.v.has("Decode") ||
      smask?.v.has("Matte") ||
      (colour.kind === "other" && !(jpeg && !d.v.has("ColorSpace")))
    ) {
      skipped.other++;
      continue;
    }

    if (jpeg) {
      const comps = jpegComponents(v.raw);
      if ((comps !== 1 && comps !== 3) || colour.kind === "indexed") {
        skipped.other++;
        continue;
      }
      candidates.push({
        num,
        stream: v,
        load: async () => ({ kind: "jpeg", data: jpegUpright(v.raw), width, height }),
      });
      continue;
    }

    if (colour.kind === "indexed" ? ![1, 2, 4, 8].includes(bpc) : bpc !== 8) {
      skipped.other++;
      continue;
    }
    candidates.push({
      num,
      stream: v,
      load: async () => {
        const decoded = await decodeStreamData(v, inflate, objects);
        if (!decoded || decoded.rest.length > 0) return null;
        if (colour.kind === "indexed") {
          const table = resolve(colour.lookup);
          const lookup =
            table?.k === "str"
              ? table.v
              : table?.k === "stream"
                ? await decodeStream(table, inflate, objects)
                : null;
          if (!lookup) return null;
          const data = expandIndexed(decoded.data, width, height, bpc, colour, lookup);
          return data ? { kind: "pixels", width, height, channels: colour.base, data } : null;
        }
        const channels = colour.kind === "gray" ? 1 : 3;
        const need = width * height * channels;
        if (decoded.data.length < need) return null;
        return { kind: "pixels", width, height, channels, data: decoded.data.subarray(0, need) };
      },
    });
  }
  return { candidates, skipped };
}

/** Re-encodes every candidate; keeps a new picture only when it is smaller than the old one. */
async function recodeAll(
  scan: Scan,
  settings: CompressSettings,
  deps: CompressDeps,
  attempt: number,
): Promise<Map<number, RecodedImage>> {
  const out = new Map<number, RecodedImage>();
  const total = scan.candidates.length;
  deps.onProgress?.({ attempt, settings, done: 0, total });
  for (const [i, c] of scan.candidates.entries()) {
    let recoded: RecodedImage | null = null;
    try {
      const source = await c.load();
      if (source) recoded = await deps.recode(source, settings);
      if (source && recoded && !sameShape(source, recoded)) recoded = null;
    } catch {
      recoded = null;
    }
    if (recoded && recoded.data.length > 0 && recoded.data.length < c.stream.raw.length) {
      out.set(c.num, recoded);
    }
    deps.onProgress?.({ attempt, settings, done: i + 1, total });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Writing
 * ------------------------------------------------------------------ */

/**
 * Writes the document reachable from the catalog and the info dictionary, with the same
 * structure and renumbered objects, replacing the re-encoded pictures and Flate-compressing
 * streams that had no filter. Objects nothing points at are left out.
 */
async function writePdf(
  opened: Opened,
  replaced: Map<number, RecodedImage>,
  deflate: PdfDeflate | undefined,
  deflated: Map<number, Uint8Array | null>,
): Promise<Uint8Array> {
  const { doc, trailer } = opened;
  const objects: Array<PVal | null> = [];
  const numbers = new Map<number, number>();
  const queue: number[] = [];
  const skipTypes = new Set(["XRef", "ObjStm"]);

  const refTo = (old: number): PVal => {
    const known = numbers.get(old);
    if (known !== undefined) return { k: "ref", n: known };
    const src = doc.objects.get(old);
    if (src === undefined) {
      if (doc.lostObjects) throw new Error(UNREADABLE_PARTS);
      return { k: "null" };
    }
    if (src.k === "stream" && skipTypes.has(nameOf(src.d, "Type") ?? "")) return { k: "null" };
    objects.push(null);
    const n = objects.length;
    numbers.set(old, n);
    queue.push(old);
    return { k: "ref", n };
  };

  const copy = (v: PVal, depth: number): PVal => {
    if (depth > 96) return { k: "null" };
    switch (v.k) {
      case "ref":
        return refTo(v.n);
      case "arr":
        return { k: "arr", v: v.v.map((x) => copy(x, depth + 1)) };
      case "dict": {
        const m = new Map<string, PVal>();
        for (const [key, x] of v.v) m.set(key, copy(x, depth + 1));
        return { k: "dict", v: m };
      }
      case "stream": {
        const m = new Map<string, PVal>();
        for (const [key, x] of v.d.v) {
          // serialize writes the real /Length; a referenced length object would be dead weight.
          if (key !== "Length") m.set(key, copy(x, depth + 1));
        }
        return { k: "stream", d: { k: "dict", v: m }, raw: v.raw };
      }
      default:
        return v;
    }
  };

  if (trailer.root === null) throw new Error("no catalog");
  refTo(trailer.root); // the catalog becomes object 1, which serialize's trailer names
  let info: PVal | undefined;
  if (trailer.info?.k === "ref") {
    const target = dictOf(doc.objects.get(trailer.info.n));
    if (target) info = refTo(trailer.info.n);
  } else if (trailer.info?.k === "dict") {
    objects.push(null);
    info = { k: "ref", n: objects.length };
    objects[objects.length - 1] = copy(trailer.info, 0);
  }

  const streams: Array<{ old: number; at: number }> = [];
  while (queue.length > 0) {
    const old = queue.shift() as number;
    const at = (numbers.get(old) as number) - 1;
    const src = doc.objects.get(old) as PVal;
    const value = copy(src, 0);
    objects[at] = value;
    if (value.k !== "stream") continue;

    const recoded = replaced.get(old);
    if (recoded) {
      const d = value.d.v;
      d.set("Width", { k: "num", v: recoded.width });
      d.set("Height", { k: "num", v: recoded.height });
      d.set("BitsPerComponent", { k: "num", v: 8 });
      d.set("ColorSpace", { k: "name", v: "DeviceRGB" });
      d.set("Filter", { k: "name", v: "DCTDecode" });
      for (const key of ["DecodeParms", "DP", "CS", "Length"]) d.delete(key);
      objects[at] = { k: "stream", d: value.d, raw: recoded.data };
    } else {
      streams.push({ old, at });
    }
  }

  // Streams stored without any filter (content written by hand, XMP left aside) get Flate.
  if (deflate) {
    for (const { old, at } of streams) {
      const value = objects[at];
      if (value?.k !== "stream") continue;
      const d = value.d.v;
      if (d.has("Filter") || d.has("F") || value.raw.length < 64) continue;
      if (nameOf(value.d, "Type") === "Metadata") continue;
      let packed = deflated.get(old);
      if (packed === undefined) {
        try {
          const out = await deflate(value.raw);
          packed = out.length + 20 < value.raw.length ? out : null;
        } catch {
          packed = null;
        }
        deflated.set(old, packed);
      }
      if (!packed) continue;
      d.set("Filter", { k: "name", v: "FlateDecode" });
      d.delete("DecodeParms");
      d.delete("DP");
      objects[at] = { k: "stream", d: value.d, raw: packed };
    }
  }

  const id = trailer.id?.k === "arr" ? trailer.id : undefined;
  return serialize(objects, { ...(info ? { info } : {}), ...(id ? { id } : {}) });
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

const noSkips = (): SkippedImages => ({ cmyk: 0, other: 0, compact: 0 });

/** Reads a PDF and reports its page count and the pictures that can be re-encoded. */
export async function readCompressInfo(
  data: Uint8Array,
  inflate: PdfInflate,
): Promise<PdfCompressInfo> {
  const base = {
    pageCount: 0,
    imageCount: 0,
    skipped: noSkips(),
    restricted: false,
    signed: false,
  };
  const opened = await openPdf(data, inflate);
  if (!opened.ok) return { ok: false, error: opened.error, ...base };
  const { doc, restricted, signed } = opened.value;
  const scan = scanImages(doc, inflate);
  return {
    ok: true,
    pageCount: doc.pages.length,
    imageCount: scan.candidates.length,
    skipped: scan.skipped,
    restricted,
    signed,
  };
}

function clampSettings(s: CompressSettings): CompressSettings {
  const quality = Number.isFinite(s.quality) ? Math.min(1, Math.max(0.1, s.quality)) : 0.7;
  const maxDimension = Number.isFinite(s.maxDimension)
    ? Math.max(0, Math.round(s.maxDimension))
    : 0;
  return { quality, maxDimension };
}

/**
 * Compresses a PDF. With fixed settings it re-encodes the pictures once; with `targetBytes` it
 * first tries a lossless rewrite, then walks TARGET_LADDER (binary search) for the mildest
 * settings that fit, and returns the strongest result with `target.met = false` when none does.
 * The original file comes back unchanged when the rewrite would save under MIN_GAIN_PERCENT.
 */
export async function compressPdf(
  data: Uint8Array,
  options: CompressOptions,
  deps: CompressDeps,
): Promise<CompressResult> {
  const originalSize = data?.length ?? 0;
  const fail = (error: CompressError, extra: Partial<CompressResult> = {}): CompressResult => ({
    ok: false,
    error,
    bytes: new Uint8Array(0),
    originalSize,
    compressedSize: 0,
    savedBytes: 0,
    savedPercent: 0,
    imagesRecompressed: 0,
    imagesTotal: 0,
    skipped: noSkips(),
    settings: null,
    restricted: false,
    signed: false,
    ...extra,
  });

  const opened = await openPdf(data, deps.inflate);
  if (!opened.ok) return fail(opened.error);
  const { restricted, signed } = opened.value;
  const scan = scanImages(opened.value.doc, deps.inflate);
  const common = { imagesTotal: scan.candidates.length, skipped: scan.skipped, restricted, signed };

  const deflated = new Map<number, Uint8Array | null>();
  let attempt = 0;
  const run = async (settings: CompressSettings | null) => {
    attempt++;
    const replaced = settings
      ? await recodeAll(scan, settings, deps, attempt)
      : new Map<number, RecodedImage>();
    if (!settings) deps.onProgress?.({ attempt, settings, done: 0, total: 0 });
    const bytes = await writePdf(opened.value, replaced, deps.deflate, deflated);
    return { bytes, settings, recompressed: replaced.size };
  };

  const finish = (
    out: { bytes: Uint8Array; settings: CompressSettings | null; recompressed: number },
    target?: number,
  ): CompressResult => {
    const savedPercentRaw = originalSize > 0 ? (1 - out.bytes.length / originalSize) * 100 : 0;
    const fits = target === undefined || out.bytes.length <= target;
    // A copy that fits a target is worth it even for a small gain.
    const worth =
      out.bytes.length < originalSize &&
      (savedPercentRaw >= MIN_GAIN_PERCENT || (target !== undefined && fits));
    const bytes = worth ? out.bytes : data;
    const savedBytes = originalSize - bytes.length;
    const why: UnchangedReason = out.recompressed > 0 ? "small_gain" : "nothing";
    return {
      ok: true,
      bytes,
      originalSize,
      compressedSize: bytes.length,
      savedBytes,
      savedPercent: originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0,
      ...(worth ? {} : { unchanged: why }),
      imagesRecompressed: worth ? out.recompressed : 0,
      settings: worth ? out.settings : null,
      ...(target !== undefined ? { target: { bytes: target, met: bytes.length <= target } } : {}),
      ...common,
    };
  };

  try {
    if ("targetBytes" in options) {
      const target = Math.max(1, Math.floor(options.targetBytes));
      if (originalSize <= target) {
        return {
          ...finish({ bytes: data, settings: null, recompressed: 0 }, target),
          unchanged: "under_target",
        };
      }
      const lossless = await run(null);
      if (lossless.bytes.length <= target || scan.candidates.length === 0) {
        return finish(lossless, target);
      }
      const last = TARGET_LADDER.length - 1;
      const strongest = await run(TARGET_LADDER[last]);
      if (strongest.bytes.length > target) return finish(strongest, target);
      // The mildest rung that fits: sizes fall along the ladder.
      let best = strongest;
      let lo = 0;
      let hi = last - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const tried = await run(TARGET_LADDER[mid]);
        if (tried.bytes.length <= target) {
          best = tried;
          hi = mid - 1;
        } else {
          lo = mid + 1;
        }
      }
      return finish(best, target);
    }
    const settings = clampSettings(options);
    return finish(await run(scan.candidates.length > 0 ? settings : null));
  } catch (e) {
    const damaged = e instanceof Error && e.message === UNREADABLE_PARTS;
    return fail(damaged ? "damaged" : "failed", common);
  }
}
