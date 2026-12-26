/**
 * Removes metadata from JPEG, PNG and WebP files without touching the compressed image data.
 *
 * Each format is a chain of labelled blocks (JPEG marker segments, PNG chunks, RIFF chunks in
 * WebP). The engine keeps the blocks a viewer needs to draw the picture the same way (image
 * data, colour profile, transparency, animation, the orientation flag) and drops the rest:
 * EXIF with GPS, XMP, IPTC, comments, C2PA Content Credentials, multi-picture data, vendor
 * blocks and anything stored after the end of the image (extra pictures, Motion Photo video).
 * Before removal it reads the values a person would not want to share, so the caller can show
 * them.
 */

import { buildZipParts } from "../_zip.js";
import { pngChunk } from "./_png-encoder.js";

export type StrippableFormat = "jpeg" | "png" | "webp";

export interface MetadataField {
  /**
   * Machine key: "gps" | "location" | "artist" | "owner" | "copyright" | "serial" |
   * "lensSerial" | "dateTimeOriginal" | "make" | "model" | "lens" | "software" | "description" |
   * "title" | "comment" | "keywords" | "uniqueId" | "dateTime" | "pngText" | "pngTextCompressed".
   */
  key: string;
  /** Dates are "YYYY-MM-DD HH:MM:SS" when the file had a readable date; text is cut at 300 characters. */
  value: string;
  /** Keyword of a PNG text chunk ("Author", "date:create", …) for the pngText keys. */
  name?: string;
}

export interface StripResult {
  ok: boolean;
  /** Machine-readable reason when not ok: "empty" | "unsupported" | "corrupt". */
  error: string;
  /** What an unsupported file looks like: "heic" | "avif" | "gif" | "tiff" | "bmp" | "". */
  detected: string;
  format: StrippableFormat | null;
  /** File with metadata removed; null when not ok. Image data is untouched (lossless). */
  cleaned: Uint8Array | null;
  originalBytes: number;
  cleanedBytes: number;
  /**
   * Machine keys of removed blocks, in file order: "exif" | "xmp" | "iptc" | "comment" | "c2pa" |
   * "mpf" | "thumbnail" | "vendor" | "text" | "time" | "trailer".
   */
  removed: string[];
  /** Bytes removed per key of `removed`. */
  removedBytes: Record<string, number>;
  /**
   * Blocks deliberately kept, each harmless and needed to show the picture as before:
   * "jfif" | "icc" | "adobe" | "orientation" | "color" | "transparency" | "density" | "animation".
   */
  kept: string[];
  hadGps: boolean;
  /** Decimal degrees of the GPS position (south and west negative), when the file had one. */
  gps: { lat: number; lon: number } | null;
  /** Values read from the removed metadata, most sensitive first. */
  fields: MetadataField[];
}

/** How many files the page cleans in one go (their clean copies are held in memory). */
export const MAX_BATCH_FILES = 50;

const MAX_VALUE = 300;

const FIELD_ORDER = [
  "gps",
  "location",
  "artist",
  "owner",
  "copyright",
  "serial",
  "lensSerial",
  "dateTimeOriginal",
  "make",
  "model",
  "lens",
  "software",
  "description",
  "title",
  "comment",
  "keywords",
  "uniqueId",
  "dateTime",
  "pngText",
  "pngTextCompressed",
];

/** Collects what one file reveals; the first source of a key wins (EXIF, then IPTC, then XMP). */
class Findings {
  fields: MetadataField[] = [];
  hadGps = false;
  gps: { lat: number; lon: number } | null = null;
  orientation = 1;

  add(key: string, raw: string, name?: string): void {
    const value = clip(raw);
    if (!value) return;
    if (name !== undefined) {
      this.fields.push({ key, value, name });
      return;
    }
    // The same field from another block (EXIF, IPTC, XMP): add the value only when it says
    // something new, so "Jane Doe" in EXIF and "Jane Doe" in XMP show once.
    const existing = this.fields.find((f) => f.key === key);
    if (!existing) {
      this.fields.push({ key, value });
      return;
    }
    if (key === "gps") return;
    const known = existing.value.toLowerCase();
    if (known.includes(value.toLowerCase()) || value.toLowerCase().includes(known)) return;
    existing.value = clip(`${existing.value} · ${value}`);
  }

  setGps(lat: number, lon: number): void {
    this.hadGps = true;
    if (this.gps) return;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    this.gps = { lat, lon };
    const fmt = (v: number, pos: string, neg: string) =>
      `${Math.abs(v).toFixed(6)}° ${v < 0 ? neg : pos}`;
    this.add("gps", `${fmt(lat, "N", "S")}, ${fmt(lon, "E", "W")}`);
  }

  sorted(): MetadataField[] {
    const rank = (k: string) => {
      const i = FIELD_ORDER.indexOf(k);
      return i < 0 ? FIELD_ORDER.length : i;
    };
    return this.fields
      .map((f, i) => ({ f, i }))
      .sort((a, b) => rank(a.f.key) - rank(b.f.key) || a.i - b.i)
      .map((x) => x.f);
  }
}

class Report {
  removed: string[] = [];
  removedBytes: Record<string, number> = {};
  kept: string[] = [];

  drop(key: string, bytes: number): void {
    if (!this.removed.includes(key)) this.removed.push(key);
    this.removedBytes[key] = (this.removedBytes[key] ?? 0) + bytes;
  }

  keep(key: string): void {
    if (!this.kept.includes(key)) this.kept.push(key);
  }
}

function failure(error: string, originalBytes: number, detected = ""): StripResult {
  return {
    ok: false,
    error,
    detected,
    format: null,
    cleaned: null,
    originalBytes,
    cleanedBytes: 0,
    removed: [],
    removedBytes: {},
    kept: [],
    hadGps: false,
    gps: null,
    fields: [],
  };
}

function success(
  format: StrippableFormat,
  parts: Uint8Array[],
  originalBytes: number,
  report: Report,
  found: Findings,
): StripResult {
  const cleaned = assemble(parts);
  return {
    ok: true,
    error: "",
    detected: "",
    format,
    cleaned,
    originalBytes,
    cleanedBytes: cleaned.length,
    removed: report.removed,
    removedBytes: report.removedBytes,
    kept: report.kept,
    hadGps: found.hadGps,
    gps: found.gps,
    fields: found.sorted(),
  };
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = start; i < start + length && i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

const utf8Decoder = new TextDecoder("utf-8");

/** UTF-8 when the bytes are valid UTF-8 (phones and editors write it), Latin-1 otherwise. */
function decodeText(bytes: Uint8Array): string {
  const text = utf8Decoder.decode(bytes);
  return text.includes("\ufffd") ? ascii(bytes, 0, bytes.length) : text;
}

function clip(raw: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes
  const value = raw.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
  // A writer that could not encode the text leaves only question marks: nothing to show.
  if (/^[?\s]*$/.test(value)) return "";
  return value.length > MAX_VALUE ? `${value.slice(0, MAX_VALUE)}…` : value;
}

/** "2026:05:01 12:34:56" (EXIF), "2026-05-01T12:34:56+02:00" (XMP) → "2026-05-01 12:34:56". */
export function normaliseDate(raw: string): string {
  const m = /^(\d{4})[:-](\d{2})[:-](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(raw.trim());
  if (!m || m[1] === "0000") return raw.trim();
  const time = m[4] ? ` ${m[4]}:${m[5]}:${m[6] ?? "00"}` : "";
  return `${m[1]}-${m[2]}-${m[3]}${time}`;
}

// ---------------------------------------------------------------------------------------------
// EXIF (TIFF structure, CIPA DC-008)

const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

/** Text tags of IFD0 and the Exif IFD, by the field key they fill. */
const IFD0_TEXT: [number, string][] = [
  [0x010f, "make"],
  [0x0110, "model"],
  [0x0131, "software"],
  [0x0132, "dateTime"],
  [0x013b, "artist"],
  [0x8298, "copyright"],
  [0x010e, "description"],
];
const IFD0_XP: [number, string][] = [
  [0x9c9d, "artist"],
  [0x9c9b, "title"],
  [0x9c9f, "description"],
  [0x9c9c, "comment"],
  [0x9c9e, "keywords"],
];
const EXIF_TEXT: [number, string][] = [
  [0x9003, "dateTimeOriginal"],
  [0xa430, "owner"],
  [0xa431, "serial"],
  [0xa435, "lensSerial"],
  [0xa420, "uniqueId"],
];

/** Read a TIFF/EXIF block into `found`. Malformed blocks yield whatever was read before the fault. */
function readExif(tiff: Uint8Array, found: Findings): void {
  try {
    if (tiff.length < 8) return;
    const order = ascii(tiff, 0, 2);
    if (order !== "II" && order !== "MM") return;
    const little = order === "II";
    const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
    if (view.getUint16(2, little) !== 42) return;
    const u16 = (at: number) => view.getUint16(at, little);
    const u32 = (at: number) => view.getUint32(at, little);

    interface Entry {
      type: number;
      count: number;
      at: number;
    }
    const readIfd = (offset: number): Map<number, Entry> => {
      const map = new Map<number, Entry>();
      if (offset < 8 || offset + 2 > tiff.length) return map;
      const count = u16(offset);
      for (let i = 0; i < count; i++) {
        const at = offset + 2 + i * 12;
        if (at + 12 > tiff.length) break;
        map.set(u16(at), { type: u16(at + 2), count: u32(at + 4), at: at + 8 });
      }
      return map;
    };
    /** Raw bytes of an entry's values, or null when they point outside the block. */
    const bytesOf = (e: Entry | undefined): Uint8Array | null => {
      if (!e) return null;
      const size = TYPE_SIZE[e.type] ?? 0;
      const length = size * e.count;
      if (!size || length > tiff.length) return null;
      const start = length <= 4 ? e.at : u32(e.at);
      if (start + length > tiff.length) return null;
      return tiff.subarray(start, start + length);
    };
    const text = (e: Entry | undefined): string => {
      if (!e || e.type !== 2) return "";
      const raw = bytesOf(e);
      if (!raw) return "";
      const nul = raw.indexOf(0);
      return decodeText(nul < 0 ? raw : raw.subarray(0, nul));
    };
    /** Windows XP* tags: UCS-2 little-endian in a BYTE array. */
    const xpText = (e: Entry | undefined): string => {
      const raw = e && e.type === 1 ? bytesOf(e) : null;
      if (!raw) return "";
      let s = "";
      for (let i = 0; i + 1 < raw.length; i += 2) {
        const c = raw[i] | (raw[i + 1] << 8);
        if (c === 0) break;
        s += String.fromCharCode(c);
      }
      return s;
    };
    /** UserComment: 8-byte character code, then the text. */
    const userComment = (e: Entry | undefined): string => {
      const raw = e && e.type === 7 ? bytesOf(e) : null;
      if (!raw || raw.length <= 8) return "";
      const code = ascii(raw, 0, 8).replace(/\0+$/, "");
      const body = raw.subarray(8);
      if (code === "UNICODE") {
        let s = "";
        for (let i = 0; i + 1 < body.length; i += 2) {
          const c = little ? body[i] | (body[i + 1] << 8) : (body[i] << 8) | body[i + 1];
          if (c === 0) break;
          s += String.fromCharCode(c);
        }
        return s;
      }
      if (code === "ASCII" || code === "") {
        const nul = body.indexOf(0);
        return decodeText(nul < 0 ? body : body.subarray(0, nul)).trim();
      }
      return "";
    };
    const rationals = (e: Entry | undefined): number[] => {
      const raw = e && (e.type === 5 || e.type === 10) ? bytesOf(e) : null;
      if (!raw) return [];
      const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      const out: number[] = [];
      for (let i = 0; i + 8 <= raw.length; i += 8) {
        const den = v.getUint32(i + 4, little);
        out.push(den === 0 ? 0 : v.getUint32(i, little) / den);
      }
      return out;
    };

    const ifd0 = readIfd(u32(4));
    for (const [tag, key] of IFD0_TEXT) {
      const value = text(ifd0.get(tag));
      found.add(key, key === "dateTime" ? normaliseDate(value) : value);
    }
    for (const [tag, key] of IFD0_XP) found.add(key, xpText(ifd0.get(tag)));

    const orientation = ifd0.get(0x0112);
    if (orientation && orientation.type === 3) found.orientation = u16(orientation.at);

    const exifPointer = ifd0.get(0x8769);
    if (exifPointer) {
      const exif = readIfd(u32(exifPointer.at));
      for (const [tag, key] of EXIF_TEXT) {
        const value = text(exif.get(tag));
        found.add(key, key === "dateTimeOriginal" ? normaliseDate(value) : value);
      }
      const lens = [text(exif.get(0xa433)), text(exif.get(0xa434))].filter(Boolean);
      // "Canon" + "Canon EF 50mm" reads better without the repeated maker name.
      if (lens.length === 2 && lens[1].toLowerCase().startsWith(lens[0].toLowerCase())) {
        lens.shift();
      }
      found.add("lens", lens.join(" "));
      found.add("comment", userComment(exif.get(0x9286)));
    }

    const gpsPointer = ifd0.get(0x8825);
    if (gpsPointer) {
      const gps = readIfd(u32(gpsPointer.at));
      if (gps.size > 0) found.hadGps = true;
      const lat = rationals(gps.get(0x0002));
      const lon = rationals(gps.get(0x0004));
      if (lat.length > 0 && lon.length > 0) {
        const deg = (p: number[]) => p[0] + (p[1] ?? 0) / 60 + (p[2] ?? 0) / 3600;
        const latSign = text(gps.get(0x0001)).toUpperCase() === "S" ? -1 : 1;
        const lonSign = text(gps.get(0x0003)).toUpperCase() === "W" ? -1 : 1;
        found.setGps(latSign * deg(lat), lonSign * deg(lon));
      }
    }
  } catch {
    // Malformed EXIF: keep whatever was read before the fault.
  }
}

/** A 26-byte little-endian TIFF block holding only the Orientation tag. */
function orientationTiff(orientation: number): Uint8Array {
  const tiff = new Uint8Array(26);
  const view = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49]); // "II"
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true); // IFD0 offset
  view.setUint16(8, 1, true); // one entry
  view.setUint16(10, 0x0112, true); // Orientation
  view.setUint16(12, 3, true); // SHORT
  view.setUint32(14, 1, true);
  view.setUint16(18, orientation, true);
  view.setUint32(22, 0, true); // no next IFD
  return tiff;
}

/** APP1 segment: "Exif\0\0" and the orientation-only TIFF (36 bytes in all). */
function orientationSegment(orientation: number): Uint8Array {
  const tiff = orientationTiff(orientation);
  const segment = new Uint8Array(4 + 6 + tiff.length);
  segment.set([0xff, 0xe1, 0, 6 + tiff.length + 2, 0x45, 0x78, 0x69, 0x66, 0, 0]);
  segment.set(tiff, 10);
  return segment;
}

// ---------------------------------------------------------------------------------------------
// XMP and IPTC

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const lower = e.toLowerCase();
    if (lower === "amp") return "&";
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "quot") return '"';
    if (lower === "apos") return "'";
    const code = lower.startsWith("#x")
      ? Number.parseInt(lower.slice(2), 16)
      : Number(lower.slice(1));
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
  });
}

/** Value of an XMP property written as an attribute or an element (list items joined). */
function xmpValue(xml: string, qname: string): string {
  const name = qname.replace(".", "\\.");
  const attr = new RegExp(`[\\s<]${name}\\s*=\\s*"([^"]*)"`).exec(xml);
  if (attr) return decodeEntities(attr[1]).trim();
  const element = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  if (!element) return "";
  const inner = element[1];
  const items = [...inner.matchAll(/<rdf:li(?:\s[^>]*)?>([\s\S]*?)<\/rdf:li>/g)].map((m) =>
    decodeEntities(m[1].replace(/<[^>]*>/g, "")).trim(),
  );
  if (items.length > 0) return [...new Set(items.filter(Boolean))].join(", ");
  return decodeEntities(inner.replace(/<[^>]*>/g, "")).trim();
}

/** XMP GPS coordinate "DDD,MM.mmmmK" or "DDD,MM,SSK" → signed degrees. */
function xmpCoordinate(raw: string): number {
  const m = /^(\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?(?:,(\d+(?:\.\d+)?))?\s*([NSEW])$/i.exec(
    raw.trim(),
  );
  if (!m) return Number.NaN;
  const deg = Number(m[1]) + Number(m[2] ?? 0) / 60 + Number(m[3] ?? 0) / 3600;
  return /[SW]/i.test(m[4]) ? -deg : deg;
}

function readXmp(xml: string, found: Findings): void {
  const pairs: [string, string][] = [
    ["dc:creator", "artist"],
    ["dc:rights", "copyright"],
    ["dc:description", "description"],
    ["dc:title", "title"],
    ["dc:subject", "keywords"],
    ["xmp:CreatorTool", "software"],
    ["exifEX:BodySerialNumber", "serial"],
    ["aux:SerialNumber", "serial"],
    ["exifEX:LensModel", "lens"],
    ["aux:Lens", "lens"],
    ["exifEX:LensSerialNumber", "lensSerial"],
    ["aux:LensSerialNumber", "lensSerial"],
    ["exifEX:CameraOwnerName", "owner"],
    ["tiff:Make", "make"],
    ["tiff:Model", "model"],
  ];
  for (const [qname, key] of pairs) found.add(key, xmpValue(xml, qname));
  const taken =
    xmpValue(xml, "exif:DateTimeOriginal") ||
    xmpValue(xml, "photoshop:DateCreated") ||
    xmpValue(xml, "xmp:CreateDate");
  found.add("dateTimeOriginal", normaliseDate(taken));
  const place = [
    "Iptc4xmpCore:Location",
    "photoshop:City",
    "photoshop:State",
    "photoshop:Country",
  ].map((q) => xmpValue(xml, q));
  found.add("location", [...new Set(place.filter(Boolean))].join(", "));
  const lat = xmpValue(xml, "exif:GPSLatitude");
  const lon = xmpValue(xml, "exif:GPSLongitude");
  if (lat || lon) found.setGps(xmpCoordinate(lat), xmpCoordinate(lon));
}

/** IPTC-IIM datasets inside a Photoshop image-resource block (8BIM resource 0x0404). */
function readPhotoshop(irb: Uint8Array, found: Findings): void {
  try {
    let p = 0;
    while (p + 12 <= irb.length && ascii(irb, p, 4) === "8BIM") {
      const id = (irb[p + 4] << 8) | irb[p + 5];
      const nameLength = irb[p + 6];
      let q = p + 6 + 1 + nameLength;
      if ((1 + nameLength) % 2 === 1) q += 1;
      if (q + 4 > irb.length) return;
      const size = ((irb[q] << 24) | (irb[q + 1] << 16) | (irb[q + 2] << 8) | irb[q + 3]) >>> 0;
      const start = q + 4;
      const end = Math.min(irb.length, start + size);
      if (id === 0x0404) readIptc(irb.subarray(start, end), found);
      p = start + size + (size % 2);
    }
  } catch {
    // Malformed resource block: keep what was read.
  }
}

function readIptc(data: Uint8Array, found: Findings): void {
  const byDataset = new Map<number, string[]>();
  let p = 0;
  while (p + 5 <= data.length && data[p] === 0x1c) {
    const record = data[p + 1];
    const dataset = data[p + 2];
    const size = (data[p + 3] << 8) | data[p + 4];
    if (size & 0x8000) return; // extended length: never used for the text fields read here
    const value = decodeText(data.subarray(p + 5, p + 5 + size)).trim();
    if (record === 2 && value) {
      byDataset.set(dataset, [...(byDataset.get(dataset) ?? []), value]);
    }
    p += 5 + size;
  }
  const one = (n: number) => (byDataset.get(n) ?? []).join(", ");
  found.add("artist", one(80));
  found.add("copyright", one(116));
  found.add("description", one(120));
  found.add("title", one(5));
  found.add("keywords", one(25));
  const place = [92, 90, 95, 101].map(one).filter(Boolean);
  found.add("location", [...new Set(place)].join(", "));
  const date = one(55);
  if (/^\d{8}$/.test(date)) {
    const time = /^(\d{2})(\d{2})(\d{2})/.exec(one(60));
    const d = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
    found.add("dateTimeOriginal", time ? `${d} ${time[1]}:${time[2]}:${time[3]}` : d);
  }
}

// ---------------------------------------------------------------------------------------------
// Containers

function assemble(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * What to do with a JPEG APPn or COM segment: the key it is kept or removed under.
 * Reads the values of removed metadata into `found` on the way.
 */
function jpegSegmentPolicy(
  marker: number,
  payload: Uint8Array,
  found: Findings,
): { keep: boolean; key: string } {
  const head = ascii(payload, 0, 35);
  switch (marker) {
    case 0xe0:
      if (head.startsWith("JFIF\0")) return { keep: true, key: "jfif" };
      if (head.startsWith("JFXX\0")) return { keep: false, key: "thumbnail" };
      return { keep: false, key: "vendor" };
    case 0xe1:
      if (head.startsWith("Exif\0")) {
        readExif(payload.subarray(6), found);
        return { keep: false, key: "exif" };
      }
      if (head.startsWith("http://ns.adobe.com/xap/1.0/\0")) {
        readXmp(decodeText(payload.subarray(29)), found);
        return { keep: false, key: "xmp" };
      }
      if (head.startsWith("http://ns.adobe.com/xmp/extension/\0")) {
        return { keep: false, key: "xmp" };
      }
      return { keep: false, key: "vendor" };
    case 0xe2:
      if (head.startsWith("ICC_PROFILE\0")) return { keep: true, key: "icc" };
      if (head.startsWith("MPF\0")) return { keep: false, key: "mpf" };
      return { keep: false, key: "vendor" };
    case 0xeb:
      // JUMBF boxes ("JP" common identifier); C2PA manifests label theirs "c2pa".
      return { keep: false, key: ascii(payload, 0, 96).includes("c2pa") ? "c2pa" : "vendor" };
    case 0xed:
      if (head.startsWith("Photoshop 3.0\0")) {
        readPhotoshop(payload.subarray(14), found);
        return { keep: false, key: "iptc" };
      }
      return { keep: false, key: "vendor" };
    case 0xee:
      // Adobe's colour-transform marker tells decoders how CMYK / YCCK data is stored.
      if (head.startsWith("Adobe")) return { keep: true, key: "adobe" };
      return { keep: false, key: "vendor" };
    case 0xfe:
      found.add("comment", decodeText(payload));
      return { keep: false, key: "comment" };
    default:
      return { keep: false, key: "vendor" };
  }
}

const isMetadataMarker = (m: number) => (m >= 0xe0 && m <= 0xef) || m === 0xfe;

function stripJpeg(bytes: Uint8Array, keepOrientation: boolean): StripResult {
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  const report = new Report();
  const found = new Findings();
  let end = bytes.length; // where the image ends; anything after it is a trailer
  let offset = 2;
  let jfifIndex = -1;

  const segment = (at: number, marker: number, length: number) => {
    const seg = bytes.subarray(at, at + 2 + length);
    if (!isMetadataMarker(marker)) {
      parts.push(seg);
      return;
    }
    const policy = jpegSegmentPolicy(marker, bytes.subarray(at + 4, at + 2 + length), found);
    if (policy.keep) {
      if (policy.key === "jfif" && jfifIndex < 0) jfifIndex = parts.length;
      report.keep(policy.key);
      parts.push(seg);
    } else {
      report.drop(policy.key, seg.length);
    }
  };

  // Header: marker segments up to the first scan.
  let scanFrom = -1;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) return failure("corrupt", bytes.length);
    if (offset + 1 >= bytes.length) return failure("corrupt", bytes.length);
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      // Fill byte: 0xFF padding is allowed between segments.
      parts.push(bytes.subarray(offset, offset + 1));
      offset += 1;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(bytes.subarray(offset, offset + 2));
      end = offset + 2;
      break;
    }
    if (offset + 4 > bytes.length) return failure("corrupt", bytes.length);
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2 || offset + 2 + length > bytes.length) return failure("corrupt", bytes.length);
    segment(offset, marker, length);
    offset += 2 + length;
    if (marker === 0xda) {
      scanFrom = offset;
      break;
    }
  }

  // Scans: entropy-coded data, tables between progressive scans, then EOI.
  if (scanFrom >= 0) {
    let p = scanFrom;
    let dataFrom = scanFrom;
    end = bytes.length;
    for (;;) {
      const i = bytes.indexOf(0xff, p);
      if (i < 0 || i + 1 >= bytes.length) {
        // No end-of-image marker: a cut-off file. Keep the rest as it is.
        parts.push(bytes.subarray(dataFrom));
        break;
      }
      const m = bytes[i + 1];
      if (m === 0x00 || m === 0xff || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
        p = i + 1 + (m === 0xff ? 0 : 1);
        continue;
      }
      parts.push(bytes.subarray(dataFrom, i));
      if (m === 0xd9) {
        parts.push(bytes.subarray(i, i + 2));
        end = i + 2;
        break;
      }
      const length = i + 4 <= bytes.length ? (bytes[i + 2] << 8) | bytes[i + 3] : 0;
      if (length < 2 || i + 2 + length > bytes.length) {
        parts.push(bytes.subarray(i));
        break;
      }
      segment(i, m, length);
      p = i + 2 + length;
      dataFrom = p;
    }
  }

  if (end < bytes.length) report.drop("trailer", bytes.length - end);

  if (keepOrientation && found.orientation > 1 && found.orientation <= 8) {
    // A 36-byte EXIF holding only the orientation flag, so photos shot in portrait still
    // display upright. It goes right after the JFIF header, or right after SOI.
    parts.splice(jfifIndex >= 0 ? jfifIndex + 1 : 1, 0, orientationSegment(found.orientation));
    report.keep("orientation");
  }

  return success("jpeg", parts, bytes.length, report, found);
}

/** PNG chunks kept, by the reason they are kept. Critical chunks are always kept. */
const PNG_KEEP: Record<string, string> = {
  iCCP: "icc",
  sRGB: "color",
  gAMA: "color",
  cHRM: "color",
  cICP: "color",
  mDCV: "color",
  mDCv: "color",
  cLLI: "color",
  cLLi: "color",
  sBIT: "color",
  bKGD: "color",
  hIST: "color",
  sPLT: "color",
  tRNS: "transparency",
  pHYs: "density",
  acTL: "animation",
  fcTL: "animation",
  fdAT: "animation",
};

const latin1Decoder = (bytes: Uint8Array) => ascii(bytes, 0, bytes.length);

/** Read a PNG text chunk into `found`; returns the removal key ("text" or "xmp"). */
function readPngText(type: string, data: Uint8Array, found: Findings): string {
  const nul = data.indexOf(0);
  if (nul < 0) return "text";
  const keyword = latin1Decoder(data.subarray(0, nul));
  let value = "";
  let compressed = false;
  if (type === "tEXt") {
    value = latin1Decoder(data.subarray(nul + 1));
  } else if (type === "zTXt") {
    compressed = true;
  } else {
    // iTXt: compression flag, method, language tag \0, translated keyword \0, UTF-8 text.
    compressed = data[nul + 1] === 1;
    const lang = data.indexOf(0, nul + 3);
    const translated = lang < 0 ? -1 : data.indexOf(0, lang + 1);
    if (!compressed && translated >= 0) value = decodeText(data.subarray(translated + 1));
  }
  if (keyword === "XML:com.adobe.xmp") {
    if (value) readXmp(value, found);
    return "xmp";
  }
  if (compressed) {
    found.add("pngTextCompressed", "…", keyword);
    return "text";
  }
  const mapped: Record<string, string> = {
    Author: "artist",
    Copyright: "copyright",
    Description: "description",
    Title: "title",
    Software: "software",
    Comment: "comment",
  };
  if (mapped[keyword]) found.add(mapped[keyword], value);
  else found.add("pngText", value, keyword);
  return "text";
}

function stripPng(bytes: Uint8Array, keepOrientation: boolean): StripResult {
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  const report = new Report();
  const found = new Findings();
  let offset = 8;
  let ended = false;

  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) return failure("corrupt", bytes.length);
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset);
    const length = view.getUint32(0);
    const type = ascii(bytes, offset + 4, 4);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > bytes.length) return failure("corrupt", bytes.length);
    const chunk = bytes.subarray(offset, chunkEnd);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const critical = type.charCodeAt(0) >= 0x41 && type.charCodeAt(0) <= 0x5a;

    if (critical) {
      parts.push(chunk);
    } else if (PNG_KEEP[type]) {
      report.keep(PNG_KEEP[type]);
      parts.push(chunk);
    } else if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
      report.drop(readPngText(type, data, found), chunk.length);
    } else if (type === "eXIf") {
      readExif(data, found);
      report.drop("exif", chunk.length);
      if (keepOrientation && found.orientation > 1 && found.orientation <= 8) {
        parts.push(pngChunk("eXIf", orientationTiff(found.orientation)));
        report.keep("orientation");
      }
    } else if (type === "tIME") {
      report.drop("time", chunk.length);
    } else if (type === "caBX") {
      report.drop("c2pa", chunk.length);
    } else {
      report.drop("vendor", chunk.length);
    }

    offset = chunkEnd;
    if (type === "IEND") {
      ended = true;
      break;
    }
  }
  if (!ended) return failure("corrupt", bytes.length);
  if (offset < bytes.length) report.drop("trailer", bytes.length - offset);
  return success("png", parts, bytes.length, report, found);
}

const WEBP_KEEP: Record<string, string> = {
  ICCP: "icc",
  ANIM: "animation",
  ANMF: "animation",
  ALPH: "transparency",
};

function riffChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + (data.length & 1));
  for (let i = 0; i < 4; i++) out[i] = type.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

function stripWebp(bytes: Uint8Array, keepOrientation: boolean): StripResult {
  const report = new Report();
  const found = new Findings();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffEnd = Math.min(bytes.length, 8 + view.getUint32(4, true));
  const parts: Uint8Array[] = [];
  let vp8xIndex = -1;
  let hasImage = false;
  let exifIndex = -1;
  let offset = 12;

  while (offset + 8 <= riffEnd) {
    const type = ascii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const chunkEnd = offset + 8 + size + (size & 1);
    if (offset + 8 + size > riffEnd) return failure("corrupt", bytes.length);
    const chunk = bytes.subarray(offset, Math.min(chunkEnd, riffEnd));
    const data = bytes.subarray(offset + 8, offset + 8 + size);

    if (type === "VP8X") {
      vp8xIndex = parts.length;
      parts.push(chunk.slice());
    } else if (type === "VP8 " || type === "VP8L") {
      hasImage = true;
      parts.push(chunk);
    } else if (WEBP_KEEP[type]) {
      if (type === "ANMF") hasImage = true;
      report.keep(WEBP_KEEP[type]);
      parts.push(chunk);
    } else if (type === "EXIF") {
      // Some writers keep the JPEG "Exif\0\0" prefix in front of the TIFF block.
      readExif(ascii(data, 0, 6) === "Exif\0\0" ? data.subarray(6) : data, found);
      report.drop("exif", chunk.length);
      exifIndex = parts.length;
    } else if (type === "XMP ") {
      readXmp(decodeText(data), found);
      report.drop("xmp", chunk.length);
    } else if (type === "C2PA") {
      report.drop("c2pa", chunk.length);
    } else {
      report.drop("vendor", chunk.length);
    }
    offset = chunkEnd;
  }
  if (!hasImage) return failure("corrupt", bytes.length);
  if (vp8xIndex >= 0 && parts[vp8xIndex][8] & 0x10) report.keep("transparency");

  let flags = vp8xIndex >= 0 ? parts[vp8xIndex][8] & ~0x0c : 0; // clear EXIF and XMP flags
  if (keepOrientation && found.orientation > 1 && found.orientation <= 8 && vp8xIndex >= 0) {
    parts.splice(
      exifIndex >= 0 ? exifIndex : parts.length,
      0,
      riffChunk("EXIF", orientationTiff(found.orientation)),
    );
    flags |= 0x08;
    report.keep("orientation");
  }
  if (vp8xIndex >= 0) parts[vp8xIndex][8] = flags;

  const body = assemble(parts);
  const head = new Uint8Array(12);
  head.set(bytes.subarray(0, 12));
  new DataView(head.buffer).setUint32(4, 4 + body.length, true);
  if (riffEnd < bytes.length) report.drop("trailer", bytes.length - riffEnd);
  return success("webp", [head, body], bytes.length, report, found);
}

/** What kind of picture an unsupported file is, for a helpful message. */
function detect(bytes: Uint8Array): string {
  const head = ascii(bytes, 0, 32);
  if (head.slice(4, 8) === "ftyp") {
    const size = Math.min(bytes.length, new DataView(bytes.buffer, bytes.byteOffset).getUint32(0));
    const brands: string[] = [];
    for (let at = 8; at + 4 <= size; at += 4) {
      if (at !== 12) brands.push(ascii(bytes, at, 4));
    }
    if (brands.some((b) => b === "avif" || b === "avis")) return "avif";
    if (brands.some((b) => /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(b))) return "heic";
    return "";
  }
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return "gif";
  if (head.startsWith("II*\0") || head.startsWith("MM\0*")) return "tiff";
  if (head.startsWith("BM")) return "bmp";
  return "";
}

/**
 * Remove metadata from a JPEG, PNG or WebP file without re-encoding the image data, and report
 * what the file revealed, what was removed and what was kept.
 */
export function stripMetadata(
  bytes: Uint8Array,
  options?: { keepOrientation?: boolean },
): StripResult {
  if (bytes.length === 0) return failure("empty", 0);
  const keepOrientation = options?.keepOrientation ?? true;

  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return stripJpeg(bytes, keepOrientation);
  }
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length > 8 && pngSignature.every((b, i) => bytes[i] === b)) {
    return stripPng(bytes, keepOrientation);
  }
  if (bytes.length >= 20 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    return stripWebp(bytes, keepOrientation);
  }
  return failure("unsupported", bytes.length, detect(bytes));
}

export function getCleanFilename(originalName: string): string {
  const dot = originalName.lastIndexOf(".");
  if (dot <= 0) return `${originalName || "image"}-clean`;
  return `${originalName.slice(0, dot)}-clean${originalName.slice(dot)}`;
}

/**
 * The clean copies as one ZIP archive (stored, not recompressed: photos do not shrink), each
 * named by {@link getCleanFilename}; equal names get " (2)", " (3)". Returned as chunks for a Blob.
 */
export function zipCleanFiles(files: { name: string; bytes: Uint8Array }[]): Uint8Array[] {
  return buildZipParts(files.map((f) => ({ name: getCleanFilename(f.name), data: f.bytes })));
}
