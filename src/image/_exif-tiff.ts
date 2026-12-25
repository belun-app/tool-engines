/**
 * Carries a photo's EXIF block (a TIFF structure, CIPA DC-008 / TIFF 6.0) over to a
 * converted file: reads the few fields worth showing, rewrites the ones the conversion
 * made wrong, can cut out the GPS directory, and wraps the result for JPG (APP1), PNG
 * (eXIf) and WebP (EXIF chunk in an extended VP8X file).
 *
 * Nothing here moves data inside the TIFF: entries are edited in place, so every offset
 * a maker note or a sub-directory holds stays valid. Malformed input yields null, never
 * an exception — the caller then simply writes the file without metadata.
 */

import { pngChunk } from "./_png-encoder.js";

const TAG_ORIENTATION = 0x0112;
const TAG_MAKE = 0x010f;
const TAG_MODEL = 0x0110;
const TAG_DATETIME = 0x0132;
const TAG_EXIF_IFD = 0x8769;
const TAG_GPS_IFD = 0x8825;
const TAG_INTEROP_IFD = 0xa005;
const TAG_DATETIME_ORIGINAL = 0x9003;
const TAG_OFFSET_TIME_ORIGINAL = 0x9011;
const TAG_PIXEL_X = 0xa002;
const TAG_PIXEL_Y = 0xa003;
const TAG_GPS_LATITUDE = 0x0002;

/** Bytes per value of each TIFF field type (1 BYTE … 12 DOUBLE, 13 IFD). */
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

/** Largest TIFF block that still fits one JPEG APP1 segment after "Exif\0\0". */
export const MAX_JPEG_EXIF = 65535 - 2 - 6;

interface Tiff {
  bytes: Uint8Array;
  view: DataView;
  little: boolean;
}

function open(bytes: Uint8Array): Tiff | null {
  if (bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = view.getUint16(0);
  const little = order === 0x4949;
  if (!little && order !== 0x4d4d) return null;
  if (view.getUint16(2, little) !== 42) return null;
  return { bytes, view, little };
}

const u16 = (t: Tiff, at: number) => t.view.getUint16(at, t.little);
const u32 = (t: Tiff, at: number) => t.view.getUint32(at, t.little);

/** Position of the entry count of the directory at `offset`, or -1 if it does not fit. */
function ifdAt(t: Tiff, offset: number): number {
  if (offset < 8 || offset + 2 > t.bytes.length) return -1;
  if (offset + 2 + u16(t, offset) * 12 + 4 > t.bytes.length) return -1;
  return offset;
}

function entries(t: Tiff, ifd: number): number[] {
  const out: number[] = [];
  const count = u16(t, ifd);
  for (let i = 0; i < count; i++) out.push(ifd + 2 + i * 12);
  return out;
}

function find(t: Tiff, ifd: number, tag: number): number {
  if (ifd < 0) return -1;
  for (const entry of entries(t, ifd)) if (u16(t, entry) === tag) return entry;
  return -1;
}

/** Where an entry's values live and how many bytes they take; null if out of bounds. */
function valueRange(t: Tiff, entry: number): { start: number; length: number } | null {
  const type = u16(t, entry + 2);
  const size = TYPE_SIZE[type] ?? 0;
  if (!size) return null;
  const length = size * u32(t, entry + 4);
  const start = length <= 4 ? entry + 8 : u32(t, entry + 8);
  if (start + length > t.bytes.length) return null;
  return { start, length };
}

function ascii(t: Tiff, entry: number): string {
  if (entry < 0 || u16(t, entry + 2) !== 2) return "";
  const range = valueRange(t, entry);
  if (!range) return "";
  let s = "";
  for (let i = 0; i < range.length; i++) {
    const c = t.bytes[range.start + i];
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s.trim();
}

function subIfd(t: Tiff, ifd: number, tag: number): number {
  const entry = find(t, ifd, tag);
  if (entry < 0) return -1;
  return ifdAt(t, u32(t, entry + 8));
}

export interface ExifSummary {
  make: string;
  model: string;
  /** "YYYY:MM:DD HH:MM:SS" as the camera wrote it (DateTimeOriginal, else DateTime). */
  taken: string;
  /** "+03:00" and the like, when the camera recorded the time zone. */
  offset: string;
  /** The block has a GPS directory with a latitude in it. */
  hasLocation: boolean;
  /** EXIF Orientation, 1 when absent. */
  orientation: number;
}

/** The fields the converter shows for a photo; null when the block is not TIFF. */
export function readExifSummary(tiffBytes: Uint8Array): ExifSummary | null {
  const t = open(tiffBytes);
  if (!t) return null;
  const ifd0 = ifdAt(t, u32(t, 4));
  if (ifd0 < 0) return null;
  const exif = subIfd(t, ifd0, TAG_EXIF_IFD);
  const gps = subIfd(t, ifd0, TAG_GPS_IFD);
  const orientationEntry = find(t, ifd0, TAG_ORIENTATION);
  const original = ascii(t, find(t, exif, TAG_DATETIME_ORIGINAL));
  return {
    make: ascii(t, find(t, ifd0, TAG_MAKE)),
    model: ascii(t, find(t, ifd0, TAG_MODEL)),
    taken: original || ascii(t, find(t, ifd0, TAG_DATETIME)),
    offset: original ? ascii(t, find(t, exif, TAG_OFFSET_TIME_ORIGINAL)) : "",
    hasLocation: find(t, gps, TAG_GPS_LATITUDE) >= 0,
    orientation: orientationEntry >= 0 ? u16(t, orientationEntry + 8) : 1,
  };
}

function writeNumber(t: Tiff, entry: number, value: number): void {
  const type = u16(t, entry + 2);
  if (u32(t, entry + 4) !== 1) return;
  if (type === 3 && value <= 0xffff) t.view.setUint16(entry + 8, value, t.little);
  else if (type === 4) t.view.setUint32(entry + 8, value, t.little);
}

/** One past the last byte any directory in the block refers to. */
function referencedEnd(t: Tiff, dirs: number[]): number {
  let end = 8;
  for (const ifd of dirs) {
    if (ifd < 0) continue;
    end = Math.max(end, ifd + 2 + u16(t, ifd) * 12 + 4);
    for (const entry of entries(t, ifd)) {
      const range = valueRange(t, entry);
      if (range) end = Math.max(end, range.start + range.length);
    }
  }
  return end;
}

export interface PrepareExifOptions {
  /** Keep the GPS directory (location, altitude, heading). */
  keepLocation: boolean;
  /** Size of the converted picture, written to PixelXDimension / PixelYDimension. */
  width: number;
  height: number;
}

/**
 * A copy of the EXIF block fit for the converted picture:
 * - Orientation becomes 1 (normal), because the pixels are already turned upright;
 *   keeping the camera's value would make viewers rotate the photo a second time;
 * - PixelXDimension / PixelYDimension get the output size;
 * - the IFD1 thumbnail is dropped (it shows the photo before rotation and resizing);
 * - unless `keepLocation`, the GPS directory is unlinked and its bytes zeroed;
 * - anything past the last referenced byte (the dropped thumbnail, usually) is cut off.
 * Returns null when the block is not a readable TIFF.
 */
export function prepareExif(tiffBytes: Uint8Array, options: PrepareExifOptions): Uint8Array | null {
  const t = open(tiffBytes.slice());
  if (!t) return null;
  const ifd0 = ifdAt(t, u32(t, 4));
  if (ifd0 < 0) return null;

  const orientation = find(t, ifd0, TAG_ORIENTATION);
  if (orientation >= 0) writeNumber(t, orientation, 1);

  const exif = subIfd(t, ifd0, TAG_EXIF_IFD);
  const pixelX = find(t, exif, TAG_PIXEL_X);
  const pixelY = find(t, exif, TAG_PIXEL_Y);
  if (pixelX >= 0) writeNumber(t, pixelX, options.width);
  if (pixelY >= 0) writeNumber(t, pixelY, options.height);
  const interop = subIfd(t, exif, TAG_INTEROP_IFD);

  // Unlink IFD1: the pointer after IFD0's last entry.
  t.view.setUint32(ifd0 + 2 + u16(t, ifd0) * 12, 0, t.little);

  const gpsEntry = find(t, ifd0, TAG_GPS_IFD);
  const gps = subIfd(t, ifd0, TAG_GPS_IFD);
  if (!options.keepLocation && gpsEntry >= 0) {
    if (gps >= 0) {
      for (const entry of entries(t, gps)) {
        const range = valueRange(t, entry);
        if (range && range.start >= 8) t.bytes.fill(0, range.start, range.start + range.length);
      }
      t.bytes.fill(0, gps, gps + 2 + u16(t, gps) * 12 + 4);
    }
    // Remove the GPSInfo entry from IFD0: later entries (and the next-IFD pointer) move
    // up by one slot, and the freed slot at the end is zeroed.
    const count = u16(t, ifd0);
    const tail = ifd0 + 2 + count * 12 + 4;
    t.bytes.copyWithin(gpsEntry, gpsEntry + 12, tail);
    t.bytes.fill(0, tail - 12, tail);
    t.view.setUint16(ifd0, count - 1, t.little);
  }

  const kept = [ifd0, exif, interop];
  if (options.keepLocation) kept.push(gps);
  const end = referencedEnd(t, kept);
  return t.bytes.slice(0, Math.min(end, t.bytes.length));
}

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"

/** Payload of a JPEG APP1 segment ("Exif\0\0" + TIFF); null when it would not fit. */
export function jpegExifPayload(tiffBytes: Uint8Array): Uint8Array | null {
  if (tiffBytes.length > MAX_JPEG_EXIF) return null;
  const out = new Uint8Array(6 + tiffBytes.length);
  out.set(EXIF_HEADER);
  out.set(tiffBytes, 6);
  return out;
}

/** PNG eXIf chunk (PNG 3rd edition): the bare TIFF block, written before IDAT. */
export function pngExifChunk(tiffBytes: Uint8Array): Uint8Array {
  return pngChunk("eXIf", tiffBytes);
}

const fourCC = (b: Uint8Array, at: number) =>
  String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

function riffChunk(type: string, data: Uint8Array): Uint8Array {
  const padded = data.length + (data.length & 1);
  const out = new Uint8Array(8 + padded);
  out.set(latin1(type));
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

/**
 * Adds an EXIF chunk to a WebP file (Google's WebP container spec). A simple file (one
 * VP8 or VP8L chunk, which is what a canvas writes) becomes an extended one: a VP8X
 * header with the EXIF flag goes first and the EXIF chunk last. Returns null when the
 * input is not a WebP file this function understands.
 */
export function webpWithExif(webp: Uint8Array, tiffBytes: Uint8Array): Uint8Array | null {
  if (webp.length < 20 || fourCC(webp, 0) !== "RIFF" || fourCC(webp, 8) !== "WEBP") return null;
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const chunks: { type: string; start: number; end: number }[] = [];
  let p = 12;
  while (p + 8 <= webp.length) {
    const size = view.getUint32(p + 4, true);
    const end = p + 8 + size + (size & 1);
    if (p + 8 + size > webp.length) return null;
    chunks.push({ type: fourCC(webp, p), start: p, end: Math.min(end, webp.length) });
    p = end;
  }
  if (chunks.length === 0) return null;

  const parts: Uint8Array[] = [];
  const first = chunks[0];
  if (first.type === "VP8X") {
    const vp8x = webp.slice(first.start, first.end);
    vp8x[8] |= 0x08; // EXIF flag
    parts.push(vp8x);
    for (const c of chunks.slice(1))
      if (c.type !== "EXIF") parts.push(webp.subarray(c.start, c.end));
  } else {
    let width = 0;
    let height = 0;
    let alpha = false;
    const d = first.start + 8;
    if (first.type === "VP8 " && d + 10 <= webp.length) {
      // Key frame header: 3-byte frame tag, start code 9D 01 2A, then 14-bit sizes.
      if (webp[d + 3] !== 0x9d || webp[d + 4] !== 0x01 || webp[d + 5] !== 0x2a) return null;
      width = view.getUint16(d + 6, true) & 0x3fff;
      height = view.getUint16(d + 8, true) & 0x3fff;
    } else if (first.type === "VP8L" && d + 5 <= webp.length) {
      if (webp[d] !== 0x2f) return null;
      const bits = view.getUint32(d + 1, true);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
      alpha = ((bits >>> 28) & 1) === 1;
    } else {
      return null;
    }
    if (!width || !height) return null;
    const header = new Uint8Array(10);
    header[0] = 0x08 | (alpha ? 0x10 : 0);
    const w = width - 1;
    const h = height - 1;
    header.set([w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff], 4);
    header.set([h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff], 7);
    parts.push(riffChunk("VP8X", header));
    for (const c of chunks) parts.push(webp.subarray(c.start, c.end));
  }
  parts.push(riffChunk("EXIF", tiffBytes));

  const bodyLength = parts.reduce((n, part) => n + part.length, 0);
  const out = new Uint8Array(12 + bodyLength);
  out.set(latin1("RIFF"));
  new DataView(out.buffer).setUint32(4, 4 + bodyLength, true);
  out.set(latin1("WEBP"), 8);
  let at = 12;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * "2024:05:12 14:03:27" → MS-DOS date and time words for a ZIP entry, so files unpacked
 * from the archive carry the moment the photo was taken. Null for anything unparsable.
 */
export function exifDateToDos(taken: string): { dosDate: number; dosTime: number } | null {
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(taken);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number);
  if (year < 1980 || year > 2107 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  return {
    dosDate: ((year - 1980) << 9) | (month << 5) | day,
    dosTime: (hour << 11) | (minute << 5) | (second >> 1),
  };
}
