/**
 * HEIC / HEIF reader and decoder.
 *
 * Browsers that can decode HEIC at all (Safari, and Chromium builds on systems that
 * expose an HEVC image decoder) hand the whole job to `createImageBitmap`. Everywhere
 * else — Chrome, Edge and Firefox on Windows and Linux — `decodeHeic` does it here: it
 * walks the ISO base media file format boxes (ISO/IEC 14496-12) and the HEIF item
 * structures (ISO/IEC 23008-12), decodes every HEVC tile with the decoder in `_hevc.ts`,
 * assembles the grid, converts YCbCr to RGB and applies the crop, rotation and mirror
 * the container asks for. `parseHeic` alone reports what the container holds.
 *
 * No DOM — the mount owns canvases and files.
 */

import { type HevcColour, HevcError, decodeHevcPicture } from "./_hevc.js";

const utf8 = new TextDecoder();

interface Box {
  type: string;
  /** First byte of the box header. */
  start: number;
  /** One past the last byte of the box. */
  end: number;
  /** First byte after the header, i.e. where the payload starts. */
  payload: number;
}

function fourCC(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
}

function readBoxes(bytes: Uint8Array, view: DataView, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let p = start;
  while (p + 8 <= end) {
    let size = view.getUint32(p);
    const type = fourCC(bytes, p + 4);
    let payload = p + 8;
    if (size === 1) {
      if (p + 16 > end) break;
      // 64-bit size. Files this large never reach a browser tab, but the field is legal.
      size = view.getUint32(p + 8) * 2 ** 32 + view.getUint32(p + 12);
      payload = p + 16;
    } else if (size === 0) {
      // "Box runs to the end of the file" — only valid for the last top-level box.
      size = end - p;
    }
    // A box that claims more bytes than are left means a truncated or malformed file.
    // Dropping it is deliberate: parsing its remains yields plausible-looking garbage.
    if (size < payload - p || p + size > end) break;
    boxes.push({ type, start: p, end: p + size, payload });
    p += size;
  }
  return boxes;
}

const find = (boxes: Box[], type: string): Box | undefined => boxes.find((b) => b.type === type);

/** Reads a big-endian unsigned integer of 0, 1, 2, 4, or 8 bytes. */
function uint(view: DataView, at: number, size: number): number {
  switch (size) {
    case 0:
      return 0;
    case 1:
      return view.getUint8(at);
    case 2:
      return view.getUint16(at);
    case 4:
      return view.getUint32(at);
    case 8:
      return view.getUint32(at) * 2 ** 32 + view.getUint32(at + 4);
    default:
      return 0;
  }
}

/** Null-terminated UTF-8 string starting at `at`, bounded by `end`. */
function cString(bytes: Uint8Array, at: number, end: number): { text: string; next: number } {
  let p = at;
  while (p < end && bytes[p] !== 0) p++;
  return { text: utf8.decode(bytes.subarray(at, p)), next: Math.min(p + 1, end) };
}

export interface HeifItem {
  id: number;
  /** Four-character item type: "hvc1", "av01", "grid", "Exif", "jpeg", "mime", … */
  type: string;
  /** Item name from `infe`, usually empty on camera files. */
  name: string;
  /** Absolute file offset of the item's bytes, or an offset into `idat` when `inIdat`. */
  offset: number;
  length: number;
  /** Every extent of the item; HEIF allows an item to be split, `offset` is the first. */
  extents: { offset: number; length: number }[];
  /** HEIF construction method 1 — the bytes live in the `idat` box, not in `mdat`. */
  inIdat: boolean;
  /** Pixel size from `ispe`; 0 when the item has no spatial extent. */
  width: number;
  height: number;
  /** Clockwise degrees a viewer must apply, derived from `irot`. */
  rotation: number;
  /** -1 none; 0 top↔bottom, 1 left↔right, the way libheif (and so most viewers) read `imir`. */
  mirrorAxis: -1 | 0 | 1;
  /** Bits per channel from `pixi`; 0 when absent. */
  bitDepth: number;
  /** Alpha / depth auxiliary planes are flagged by an `auxC` URN. */
  auxType: string;
  /** Hidden items are previews and auxiliary planes, not the picture itself. */
  hidden: boolean;
  /** Absolute byte range of the `hvcC` decoder configuration, for HEVC items. */
  hvcC: { offset: number; length: number } | null;
  /** Colour description from an `nclx` colour box. */
  nclx: HevcColour | null;
  /** Absolute byte range of an ICC profile from a `prof` / `rICC` colour box. */
  icc: { offset: number; length: number } | null;
  /** Clean aperture (`clap`): the crop a viewer applies, in pixels. */
  clap: { width: number; height: number; horizOffset: number; vertOffset: number } | null;
}

export interface EmbeddedJpeg {
  offset: number;
  length: number;
  width: number;
  height: number;
  /** "item" — a real `jpeg` item; "exif" — the thumbnail inside the EXIF IFD1. */
  source: "item" | "exif";
}

export interface HeicInfo {
  /** Major brand from `ftyp`: "heic", "heix", "mif1", "avif", … */
  brand: string;
  compatibleBrands: string[];
  /** True when the primary item is a still image this reader understood. */
  isHeif: boolean;
  codec: "hevc" | "av1" | "jpeg" | "unknown";
  primaryItemId: number;
  /** Display size in pixels, after the grid is assembled but before rotation. */
  width: number;
  height: number;
  /** Clockwise degrees a viewer must apply to the primary item. */
  rotation: number;
  mirrored: boolean;
  /** iPhone photos are stored as a grid of small HEVC tiles rather than one frame. */
  tiled: boolean;
  tileRows: number;
  tileColumns: number;
  /** Side of one tile in pixels, 0 when not tiled. */
  tileWidth: number;
  tileHeight: number;
  /** Item ids of the grid tiles, row by row; empty when not tiled. */
  tileIds: number[];
  bitDepth: number;
  /** Coded picture items that are not previews or auxiliary planes. */
  imageCount: number;
  hasAlpha: boolean;
  hasDepth: boolean;
  hasExif: boolean;
  hasXmp: boolean;
  /** A `moov` box means the file also carries a video track. */
  hasVideoTrack: boolean;
  /** Best JPEG that can be pulled out with no HEVC decoder, if there is one. */
  embeddedJpeg: EmbeddedJpeg | null;
  items: HeifItem[];
}

/** Brands that mark a file as HEIF-structured still imagery. */
const HEIF_BRANDS = new Set([
  "heic",
  "heix",
  "heim",
  "heis",
  "hevc",
  "hevx",
  "hevm",
  "hevs",
  "mif1",
  "msf1",
  "miaf",
  "mif2",
  "avif",
  "avis",
  "heif",
]);

const CODED_IMAGE_TYPES = new Set(["hvc1", "hev1", "av01", "jpeg", "j2ki", "vvc1"]);

/** Largest `ispe` extent treated as real; anything above it is a misparse. */
const MAX_SANE_SIDE = 65535;

const saneSide = (value: number) => (value > 0 && value <= MAX_SANE_SIDE ? value : 0);

const ALPHA_URN = "urn:mpeg:mpegB:cicp:systems:auxiliary:alpha";
const DEPTH_URN = "urn:mpeg:mpegB:cicp:systems:auxiliary:depth";

interface Property {
  type: string;
  payload: number;
  end: number;
}

/**
 * Parses the HEIF container. Returns `null` for anything that is not an ISO base media
 * file — a JPEG renamed to `.heic`, a truncated download, a zip. Callers treat `null`
 * as "not a HEIC" and `isHeif: false` as "ISO container, but not still imagery".
 */
export function parseHeic(data: Uint8Array): HeicInfo | null {
  // A box can be well framed yet too short for the fields it should hold (a pitm with no
  // item_ID at the very end of the file); the DataView read then throws a RangeError.
  // Keep whatever was read up to that point instead of throwing at the caller.
  const partial: { info: HeicInfo | null } = { info: null };
  try {
    return parseHeicUnchecked(data, partial);
  } catch {
    return partial.info;
  }
}

function parseHeicUnchecked(data: Uint8Array, partial: { info: HeicInfo | null }): HeicInfo | null {
  if (data.length < 16) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  const top = readBoxes(data, view, 0, data.length);
  const ftyp = find(top, "ftyp");
  // `ftyp` is mandatory and must come first; `styp` appears in segmented files.
  if (!ftyp || ftyp.start !== 0) return null;

  const brand = fourCC(data, ftyp.payload);
  const compatibleBrands: string[] = [];
  for (let p = ftyp.payload + 8; p + 4 <= ftyp.end; p += 4) {
    const cc = fourCC(data, p);
    if (/^[\x20-\x7e]{4}$/.test(cc)) compatibleBrands.push(cc);
  }

  const info: HeicInfo = {
    brand,
    compatibleBrands,
    isHeif: false,
    codec: "unknown",
    primaryItemId: 0,
    width: 0,
    height: 0,
    rotation: 0,
    mirrored: false,
    tiled: false,
    tileRows: 0,
    tileColumns: 0,
    tileWidth: 0,
    tileHeight: 0,
    tileIds: [],
    bitDepth: 0,
    imageCount: 0,
    hasAlpha: false,
    hasDepth: false,
    hasExif: false,
    hasXmp: false,
    hasVideoTrack: Boolean(find(top, "moov")),
    embeddedJpeg: null,
    items: [],
  };
  partial.info = info;

  const meta = find(top, "meta");
  if (!meta) return info;
  // `meta` is a FullBox: four bytes of version and flags before the children.
  const metaBoxes = readBoxes(data, view, meta.payload + 4, meta.end);
  const idat = find(metaBoxes, "idat");

  // ---- pitm: which item is the picture -------------------------------------------
  const pitm = find(metaBoxes, "pitm");
  if (pitm) {
    const version = view.getUint8(pitm.payload);
    info.primaryItemId =
      version === 0 ? view.getUint16(pitm.payload + 4) : view.getUint32(pitm.payload + 4);
  }

  // ---- iinf / infe: the item table ------------------------------------------------
  const declared = new Map<number, { type: string; name: string; hidden: boolean }>();
  const iinf = find(metaBoxes, "iinf");
  if (iinf) {
    const version = view.getUint8(iinf.payload);
    let p = iinf.payload + 4;
    if (version === 0) {
      p += 2;
    } else {
      p += 4;
    }
    for (const infe of readBoxes(data, view, p, iinf.end)) {
      if (infe.type !== "infe") continue;
      const v = view.getUint8(infe.payload);
      const flags = uint(view, infe.payload + 1, 1) * 65536 + view.getUint16(infe.payload + 2);
      let q = infe.payload + 4;
      if (v < 2) continue; // Version 0/1 use `item_type`-less entries; no camera writes these.
      const id = v === 2 ? view.getUint16(q) : view.getUint32(q);
      q += v === 2 ? 2 : 4;
      q += 2; // item_protection_index
      const type = fourCC(data, q);
      q += 4;
      const { text: name } = cString(data, q, infe.end);
      // Flag bit 0 marks an item that must not be displayed on its own.
      declared.set(id, { type, name, hidden: (flags & 1) === 1 });
    }
  }

  // ---- iloc: where each item's bytes are ------------------------------------------
  const located = new Map<
    number,
    {
      offset: number;
      length: number;
      inIdat: boolean;
      extents: { offset: number; length: number }[];
    }
  >();
  const iloc = find(metaBoxes, "iloc");
  if (iloc) {
    const version = view.getUint8(iloc.payload);
    let p = iloc.payload + 4;
    const sizes = view.getUint8(p);
    const offsetSize = sizes >> 4;
    const lengthSize = sizes & 0x0f;
    const sizes2 = view.getUint8(p + 1);
    const baseOffsetSize = sizes2 >> 4;
    const indexSize = version === 1 || version === 2 ? sizes2 & 0x0f : 0;
    p += 2;
    const count = version < 2 ? view.getUint16(p) : view.getUint32(p);
    p += version < 2 ? 2 : 4;

    for (let i = 0; i < count && p < iloc.end; i++) {
      const id = version < 2 ? view.getUint16(p) : view.getUint32(p);
      p += version < 2 ? 2 : 4;
      let construction = 0;
      if (version === 1 || version === 2) {
        construction = view.getUint16(p) & 0x0f;
        p += 2;
      }
      p += 2; // data_reference_index — nonzero means the bytes live in another file.
      const baseOffset = uint(view, p, baseOffsetSize);
      p += baseOffsetSize;
      const extentCount = view.getUint16(p);
      p += 2;
      // Only the first extent is recorded: HEIF still items are contiguous in practice,
      // and a multi-extent item cannot be handed to the browser as one slice anyway.
      let offset = 0;
      let length = 0;
      const extents: { offset: number; length: number }[] = [];
      for (let e = 0; e < extentCount; e++) {
        p += indexSize;
        const extOffset = uint(view, p, offsetSize);
        p += offsetSize;
        const extLength = uint(view, p, lengthSize);
        p += lengthSize;
        extents.push({ offset: baseOffset + extOffset, length: extLength });
        if (e === 0) {
          offset = baseOffset + extOffset;
          length = extLength;
        } else {
          length += extLength;
        }
      }
      located.set(id, { offset, length, inIdat: construction === 1, extents });
    }
  }

  // ---- iprp / ipco + ipma: properties per item ------------------------------------
  const properties: Property[] = [];
  const associations = new Map<number, number[]>();
  const iprp = find(metaBoxes, "iprp");
  if (iprp) {
    const iprpBoxes = readBoxes(data, view, iprp.payload, iprp.end);
    const ipco = find(iprpBoxes, "ipco");
    if (ipco) {
      for (const box of readBoxes(data, view, ipco.payload, ipco.end)) {
        properties.push({ type: box.type, payload: box.payload, end: box.end });
      }
    }
    for (const ipma of iprpBoxes) {
      if (ipma.type !== "ipma") continue;
      const version = view.getUint8(ipma.payload);
      const flags = view.getUint16(ipma.payload + 2);
      const wideIndex = (flags & 1) === 1;
      let p = ipma.payload + 4;
      const entries = view.getUint32(p);
      p += 4;
      for (let i = 0; i < entries && p < ipma.end; i++) {
        const id = version < 1 ? view.getUint16(p) : view.getUint32(p);
        p += version < 1 ? 2 : 4;
        const n = view.getUint8(p);
        p += 1;
        const list = associations.get(id) ?? [];
        for (let a = 0; a < n && p < ipma.end; a++) {
          if (wideIndex) {
            list.push(view.getUint16(p) & 0x7fff);
            p += 2;
          } else {
            list.push(view.getUint8(p) & 0x7f);
            p += 1;
          }
        }
        associations.set(id, list);
      }
    }
  }

  // ---- iref: grid membership and thumbnail links -----------------------------------
  const gridChildren = new Map<number, number[]>();
  const iref = find(metaBoxes, "iref");
  if (iref) {
    const version = view.getUint8(iref.payload);
    const wide = version !== 0;
    for (const ref of readBoxes(data, view, iref.payload + 4, iref.end)) {
      let p = ref.payload;
      const from = wide ? view.getUint32(p) : view.getUint16(p);
      p += wide ? 4 : 2;
      const count = view.getUint16(p);
      p += 2;
      const to: number[] = [];
      for (let i = 0; i < count && p < ref.end; i++) {
        to.push(wide ? view.getUint32(p) : view.getUint16(p));
        p += wide ? 4 : 2;
      }
      if (ref.type === "dimg") gridChildren.set(from, to);
    }
  }

  // ---- assemble the item list ------------------------------------------------------
  const ids = new Set<number>([...declared.keys(), ...located.keys()]);
  for (const id of [...ids].sort((a, b) => a - b)) {
    const decl = declared.get(id);
    const loc = located.get(id);
    const item: HeifItem = {
      id,
      type: decl?.type ?? "",
      name: decl?.name ?? "",
      offset: loc?.offset ?? 0,
      length: loc?.length ?? 0,
      inIdat: loc?.inIdat ?? false,
      extents: loc?.extents ?? [],
      width: 0,
      height: 0,
      rotation: 0,
      mirrorAxis: -1,
      bitDepth: 0,
      auxType: "",
      hidden: decl?.hidden ?? false,
      hvcC: null,
      nclx: null,
      icc: null,
      clap: null,
    };

    for (const index of associations.get(id) ?? []) {
      const prop = properties[index - 1];
      if (!prop) continue;
      switch (prop.type) {
        case "ispe":
          if (prop.payload + 12 > prop.end) break;
          item.width = saneSide(view.getUint32(prop.payload + 4));
          item.height = saneSide(view.getUint32(prop.payload + 8));
          break;
        case "irot":
          // `irot` counts anti-clockwise quarter turns; viewers think in clockwise.
          if (prop.payload >= prop.end) break;
          item.rotation = (360 - (view.getUint8(prop.payload) & 0x03) * 90) % 360;
          break;
        case "imir":
          if (prop.payload >= prop.end) break;
          item.mirrorAxis = (view.getUint8(prop.payload) & 0x01) === 0 ? 0 : 1;
          break;
        case "pixi":
          if (prop.payload + 6 > prop.end) break;
          if (view.getUint8(prop.payload + 4) > 0) {
            item.bitDepth = view.getUint8(prop.payload + 5);
          }
          break;
        case "auxC":
          if (prop.payload + 4 >= prop.end) break;
          item.auxType = cString(data, prop.payload + 4, prop.end).text;
          break;
        case "hvcC":
          item.hvcC = { offset: prop.payload, length: prop.end - prop.payload };
          break;
        case "colr": {
          if (prop.payload + 4 > prop.end) break;
          const kind = fourCC(data, prop.payload);
          if (kind === "nclx" && prop.payload + 11 <= prop.end) {
            item.nclx = {
              primaries: view.getUint16(prop.payload + 4),
              transfer: view.getUint16(prop.payload + 6),
              matrix: view.getUint16(prop.payload + 8),
              fullRange: (view.getUint8(prop.payload + 10) & 0x80) !== 0,
            };
          } else if (kind === "prof" || kind === "rICC") {
            item.icc = { offset: prop.payload + 4, length: prop.end - prop.payload - 4 };
          }
          break;
        }
        case "clap": {
          if (prop.payload + 32 > prop.end) break;
          const frac = (at: number, signed: boolean) => {
            const n = signed ? view.getInt32(at) : view.getUint32(at);
            const d = view.getUint32(at + 4);
            return d ? n / d : 0;
          };
          item.clap = {
            width: frac(prop.payload, false),
            height: frac(prop.payload + 8, false),
            horizOffset: frac(prop.payload + 16, true),
            vertOffset: frac(prop.payload + 24, true),
          };
          break;
        }
        default:
          break;
      }
    }

    if (item.auxType.startsWith(ALPHA_URN)) info.hasAlpha = true;
    if (item.auxType.startsWith(DEPTH_URN)) info.hasDepth = true;
    if (item.type === "Exif") info.hasExif = true;
    if (item.type === "mime" && item.name.toLowerCase().includes("xmp")) info.hasXmp = true;
    // A `grid` counts as one picture: its tiles are hidden items, not separate frames.
    const displayable = CODED_IMAGE_TYPES.has(item.type) || item.type === "grid";
    if (displayable && !item.hidden && !item.auxType) info.imageCount++;

    info.items.push(item);
  }

  // XMP is usually an unnamed `mime` item; fall back to the content type in the payload.
  if (!info.hasXmp) {
    info.hasXmp = info.items.some((i) => i.type === "mime");
  }

  const primary = info.items.find((i) => i.id === info.primaryItemId) ?? info.items[0];
  if (!primary) return info;

  info.isHeif = HEIF_BRANDS.has(brand) || compatibleBrands.some((b) => HEIF_BRANDS.has(b));
  info.rotation = primary.rotation;
  info.mirrored = primary.mirrorAxis >= 0;
  info.width = primary.width;
  info.height = primary.height;
  info.bitDepth = primary.bitDepth;

  if (primary.type === "grid") {
    info.tiled = true;
    const grid = readGrid(data, view, primary, idat);
    if (grid) {
      info.tileRows = grid.rows;
      info.tileColumns = grid.columns;
      if (saneSide(grid.width)) info.width = grid.width;
      if (saneSide(grid.height)) info.height = grid.height;
    }
    const tiles = gridChildren.get(primary.id) ?? [];
    info.tileIds = tiles;
    const firstTile = info.items.find((i) => i.id === tiles[0]);
    if (firstTile) {
      info.tileWidth = firstTile.width;
      info.tileHeight = firstTile.height;
      if (!info.bitDepth) info.bitDepth = firstTile.bitDepth;
    }
    info.codec = codecOf(firstTile?.type ?? "");
  } else {
    info.codec = codecOf(primary.type);
  }

  info.embeddedJpeg = pickEmbeddedJpeg(data, view, info);
  return info;
}

function codecOf(itemType: string): HeicInfo["codec"] {
  if (itemType === "hvc1" || itemType === "hev1") return "hevc";
  if (itemType === "av01") return "av1";
  if (itemType === "jpeg") return "jpeg";
  return "unknown";
}

/**
 * The `grid` item's own bytes describe the mosaic: how many rows and columns of tiles,
 * and the size of the assembled picture. iPhone photos put these few bytes in `idat`.
 */
function readGrid(
  data: Uint8Array,
  view: DataView,
  item: HeifItem,
  idat: Box | undefined,
): { rows: number; columns: number; width: number; height: number } | null {
  const base = item.inIdat ? (idat ? idat.payload : -1) : 0;
  if (base < 0) return null;
  const at = base + item.offset;
  if (at + 8 > data.length) return null;
  const flags = view.getUint8(at + 1);
  const rows = view.getUint8(at + 2) + 1;
  const columns = view.getUint8(at + 3) + 1;
  const wide = (flags & 1) === 1;
  if (wide && at + 12 > data.length) return null;
  const width = wide ? view.getUint32(at + 4) : view.getUint16(at + 4);
  const height = wide ? view.getUint32(at + 8) : view.getUint16(at + 6);
  return { rows, columns, width, height };
}

const JPEG_SOI = 0xffd8;

/**
 * Finds a JPEG inside the container, largest first. Two places are worth looking:
 * a real `jpeg` item (some Android phones and most converters write a full-size one),
 * and the IFD1 thumbnail inside the EXIF block (Apple writes a small one). Neither
 * needs an HEVC decoder, which makes them the only usable fallback on a browser that
 * cannot open HEIC at all.
 */
function pickEmbeddedJpeg(data: Uint8Array, view: DataView, info: HeicInfo): EmbeddedJpeg | null {
  const candidates: EmbeddedJpeg[] = [];

  for (const item of info.items) {
    if (item.type !== "jpeg" || item.inIdat) continue;
    if (item.offset + 2 > data.length || item.length < 4) continue;
    if (view.getUint16(item.offset) !== JPEG_SOI) continue;
    candidates.push({
      offset: item.offset,
      length: Math.min(item.length, data.length - item.offset),
      width: item.width,
      height: item.height,
      source: "item",
    });
  }

  const exifItem = info.items.find((i) => i.type === "Exif" && !i.inIdat);
  if (exifItem) {
    const thumb = readExifThumbnail(data, view, exifItem.offset, exifItem.offset + exifItem.length);
    if (thumb) candidates.push(thumb);
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.width * b.height - a.width * a.height || b.length - a.length);
  return candidates[0];
}

/**
 * Walks the TIFF structure of an HEIF `Exif` item down to IFD1 and returns the
 * JPEGInterchangeFormat thumbnail if there is one.
 */
function readExifThumbnail(
  data: Uint8Array,
  view: DataView,
  start: number,
  end: number,
): EmbeddedJpeg | null {
  if (start + 8 > end || end > data.length) return null;
  // The item begins with a 4-byte offset to the TIFF header, almost always zero.
  const tiff = start + 4 + view.getUint32(start);
  if (tiff + 8 > end) return null;

  const byteOrder = view.getUint16(tiff);
  const little = byteOrder === 0x4949;
  if (!little && byteOrder !== 0x4d4d) return null;
  const u16 = (at: number) => view.getUint16(at, little);
  const u32 = (at: number) => view.getUint32(at, little);
  if (u16(tiff + 2) !== 0x002a) return null;

  const ifd0 = tiff + u32(tiff + 4);
  if (ifd0 + 2 > end) return null;
  const entries0 = u16(ifd0);
  const nextPtr = ifd0 + 2 + entries0 * 12;
  if (nextPtr + 4 > end) return null;
  const nextOffset = u32(nextPtr);
  if (nextOffset === 0) return null;

  const ifd1 = tiff + nextOffset;
  if (ifd1 + 2 > end) return null;
  const entries1 = u16(ifd1);

  let offset = 0;
  let length = 0;
  let width = 0;
  let height = 0;
  for (let i = 0; i < entries1; i++) {
    const entry = ifd1 + 2 + i * 12;
    if (entry + 12 > end) break;
    const tag = u16(entry);
    const value = u32(entry + 8);
    if (tag === 0x0201) offset = tiff + value;
    else if (tag === 0x0202) length = value;
    else if (tag === 0x0100) width = value;
    else if (tag === 0x0101) height = value;
  }

  if (!offset || !length || offset + 2 > end) return null;
  if (view.getUint16(offset) !== JPEG_SOI) return null;
  return {
    offset,
    length: Math.min(length, data.length - offset),
    width,
    height,
    source: "exif",
  };
}

/** Slices out the embedded JPEG located by `parseHeic`. */
export function extractEmbeddedJpeg(data: Uint8Array, info: HeicInfo): Uint8Array | null {
  const jpeg = info.embeddedJpeg;
  if (!jpeg) return null;
  return data.subarray(jpeg.offset, jpeg.offset + jpeg.length);
}

/**
 * The EXIF block of the photo as a bare TIFF structure (a copy), or null when the file has
 * none. The HEIF `Exif` item starts with a 4-byte offset from its end to the TIFF header,
 * which skips the "Exif\0\0" some writers put in front (ISO/IEC 23008-12, A.2.1).
 */
export function extractExifTiff(data: Uint8Array, info: HeicInfo): Uint8Array | null {
  const item = info.items.find((i) => i.type === "Exif" && !i.inIdat);
  if (!item) return null;
  // An extent length of 0 means "to the end of the file".
  const extents = (
    item.extents.length ? item.extents : [{ offset: item.offset, length: item.length }]
  ).map((e) => ({ offset: e.offset, length: e.length || data.length - e.offset }));
  const total = extents.reduce((n, e) => n + e.length, 0);
  if (total < 12 || extents.some((e) => e.length <= 0 || e.offset + e.length > data.length)) {
    return null;
  }
  const block = new Uint8Array(total);
  let at = 0;
  for (const e of extents) {
    block.set(data.subarray(e.offset, e.offset + e.length), at);
    at += e.length;
  }
  const skip = 4 + new DataView(block.buffer).getUint32(0);
  if (skip + 8 > block.length) return null;
  const tiff = block.slice(skip);
  const order = (tiff[0] << 8) | tiff[1];
  return order === 0x4949 || order === 0x4d4d ? tiff : null;
}

/** File extensions the HEIF family travels under, lower-case, with the dot. */
export const HEIC_EXTENSIONS = [".heic", ".heif", ".heics", ".heifs", ".hif", ".avci"] as const;

/** Value for the `accept` attribute of the file input. */
export const HEIC_ACCEPT = ".heic,.heif,.hif,.avci,image/heic,image/heif,image/heic-sequence";

/**
 * Whether a picked file looks like HEIC. The MIME type is unreliable: Windows reports
 * an empty string for `.heic` unless the HEIF Image Extension is installed, and some
 * Android file pickers report `application/octet-stream`, so the extension decides.
 */
export function isHeicFile(name: string, mimeType = ""): boolean {
  const lower = name.toLowerCase();
  if (HEIC_EXTENSIONS.some((ext) => lower.endsWith(ext))) return true;
  const type = mimeType.toLowerCase();
  return type === "image/heic" || type === "image/heif" || type.startsWith("image/heic-sequence");
}

export type HeicOutputFormat = "jpeg" | "png" | "webp";

export interface HeicFormatOption {
  value: HeicOutputFormat;
  label: string;
  mime: string;
  ext: string;
  supportsQuality: boolean;
}

export const HEIC_FORMATS: HeicFormatOption[] = [
  { value: "jpeg", label: "JPG", mime: "image/jpeg", ext: "jpg", supportsQuality: true },
  { value: "png", label: "PNG", mime: "image/png", ext: "png", supportsQuality: false },
  { value: "webp", label: "WebP", mime: "image/webp", ext: "webp", supportsQuality: true },
];

/** The Quality slider for JPG and WebP, in percent. */
export const HEIC_QUALITY = { min: 40, max: 100, initial: 90 } as const;

export function heicFormat(value: string): HeicFormatOption {
  return HEIC_FORMATS.find((f) => f.value === value) ?? HEIC_FORMATS[0];
}

/** `IMG_4312.HEIC` + `jpg` → `IMG_4312.jpg`; `suffix` disambiguates name collisions. */
export function heicOutputName(originalName: string, ext: string, suffix = ""): string {
  const base = originalName.replace(/\.[^./\\]+$/, "").replace(/[/\\]/g, "-") || "image";
  return `${base}${suffix ? `-${suffix}` : ""}.${ext}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Megapixels to one decimal, the unit camera specs are quoted in. */
export function megapixels(width: number, height: number): number {
  return Math.round((width * height) / 100000) / 10;
}

/** Longest side a canvas is allowed to reach. */
export const MAX_CANVAS_SIDE = 8192;

/**
 * Fallback pixel budget for one canvas, used only when the browser refuses to back a
 * full-size canvas (it then produces a blank bitmap instead of throwing). Older iOS
 * Safari capped canvases near this size. JPG and PNG never go through one big canvas.
 */
export const MAX_CANVAS_PIXELS = 16_777_216;

export function fitWithin(
  width: number,
  height: number,
  maxSide = MAX_CANVAS_SIDE,
  maxPixels = MAX_CANVAS_PIXELS,
): { width: number; height: number; scaled: boolean } {
  if (width <= 0 || height <= 0) return { width, height, scaled: false };
  const sideRatio = Math.min(1, maxSide / Math.max(width, height));
  const areaRatio = Math.min(1, Math.sqrt(maxPixels / (width * height)));
  const ratio = Math.min(sideRatio, areaRatio);
  if (ratio >= 1) return { width, height, scaled: false };
  let w = Math.max(1, Math.round(width * ratio));
  let h = Math.max(1, Math.round(height * ratio));
  // Rounding both sides up can overshoot the budget (8064×6048 -> 4730×3547 is 94 px over);
  // flooring both stays within it, since (width·ratio)·(height·ratio) <= maxPixels.
  if (w * h > maxPixels || Math.max(w, h) > maxSide) {
    w = Math.max(1, Math.floor(width * ratio));
    h = Math.max(1, Math.floor(height * ratio));
  }
  return { width: w, height: h, scaled: true };
}

export { buildZip, type ZipEntry } from "../_zip.js";

// ------------------------------------------------------------------ decoding

export { HevcError } from "./_hevc.js";
export {
  type ExifSummary,
  MAX_JPEG_EXIF,
  exifDateToDos,
  jpegExifPayload,
  pngExifChunk,
  prepareExif,
  readExifSummary,
  webpWithExif,
} from "./_exif-tiff.js";
export { JpegEncoder, type JpegEncoderOptions } from "./_jpeg-encoder.js";
export { PngRowFilter, pngChunk, pngEnd, pngHeader, pngIccChunk } from "./_png-encoder.js";

/** Called after each coded picture: `done` of `total` grid tiles (1 of 1 when not tiled). */
export type HeicProgress = (done: number, total: number) => void;

export interface HeicImage {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel, cropped, rotated and mirrored the way the file asks. */
  rgba: Uint8ClampedArray;
  /** ICC profile the RGB values are in (Display P3 on iPhones), when the file has one. */
  icc: Uint8Array | null;
}

interface YuvImage {
  width: number;
  height: number;
  chromaFormat: number;
  bitDepthY: number;
  bitDepthC: number;
  y: Uint16Array;
  cb: Uint16Array | null;
  cr: Uint16Array | null;
}

/** The item's bytes, joining its extents when there are several. */
function itemData(data: Uint8Array, item: HeifItem): Uint8Array {
  if (item.inIdat)
    throw new HevcError("Image data stored inside the metadata is not supported", "unsupported");
  const extents = item.extents.length
    ? item.extents
    : [{ offset: item.offset, length: item.length }];
  const parts = extents.map(({ offset, length }) => {
    // An extent length of 0 means "to the end of the file".
    const end = length === 0 ? data.length : offset + length;
    if (offset > data.length || end > data.length) throw new HevcError("Image data is truncated");
    return data.subarray(offset, end);
  });
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function decodeItem(data: Uint8Array, item: HeifItem) {
  if (item.type !== "hvc1" && item.type !== "hev1") {
    throw new HevcError(`Image items of type "${item.type}" are not supported`, "unsupported");
  }
  if (!item.hvcC) throw new HevcError("The image has no HEVC decoder configuration");
  const config = data.subarray(item.hvcC.offset, item.hvcC.offset + item.hvcC.length);
  return decodeHevcPicture(config, itemData(data, item));
}

/**
 * Converts YCbCr to RGBA (ITU-T H.273 matrix coefficients), upsampling 4:2:0 chroma
 * bilinearly with chroma samples centred between luma samples.
 */
export function yuvToRgba(img: YuvImage, colour: HevcColour | null): Uint8ClampedArray {
  const { width, height } = img;
  const out = new Uint8ClampedArray(width * height * 4);
  const matrix = colour?.matrix ?? 2;
  // With neither an `nclx` box nor a VUI video signal type, HEVC infers
  // video_full_range_flag = 0 (H.265 E.3.1), and libheif decodes such files as limited range.
  const full = colour?.fullRange ?? false;
  const maxY = (1 << img.bitDepthY) - 1;
  const maxC = (1 << img.bitDepthC) - 1;
  // Normalise to 0…1 luma and −0.5…0.5 chroma.
  const yScale = full ? 1 / maxY : 1 / (219 << (img.bitDepthY - 8));
  const yOff = full ? 0 : 16 << (img.bitDepthY - 8);
  const cScale = full ? 1 / maxC : 1 / (224 << (img.bitDepthC - 8));
  const cOff = 1 << (img.bitDepthC - 1);
  let kr = 0.299;
  let kb = 0.114;
  if (matrix === 1) {
    kr = 0.2126;
    kb = 0.0722;
  } else if (matrix === 4) {
    kr = 0.3;
    kb = 0.11;
  } else if (matrix === 7) {
    kr = 0.212;
    kb = 0.087;
  } else if (matrix === 9 || matrix === 10) {
    kr = 0.2627;
    kb = 0.0593;
  }
  const kg = 1 - kr - kb;
  const crR = 2 * (1 - kr) * 255;
  const cbB = 2 * (1 - kb) * 255;
  const cbG = ((2 * kb * (1 - kb)) / kg) * 255;
  const crG = ((2 * kr * (1 - kr)) / kg) * 255;
  const cw = (width + 1) >> 1;
  const chh = (height + 1) >> 1;
  const { y, cb, cr } = img;
  const yLut = new Float32Array(maxY + 1);
  for (let v = 0; v <= maxY; v++) yLut[v] = (v - yOff) * yScale * 255; // Uint8ClampedArray rounds on store
  // Chroma rows interpolated vertically (weights 3:1, ×4), then horizontally (×16).
  const uRow = new Float32Array(cw);
  const vRow = new Float32Array(cw);
  const k = cScale / 16;
  const identity = matrix === 0;
  for (let j = 0; j < height; j++) {
    if (cb && cr) {
      // Chroma sample c sits at luma position 2c + 0.5: luma row j is nearest to j >> 1.
      const near = Math.min(chh - 1, j >> 1);
      const far = j & 1 ? Math.min(chh - 1, near + 1) : Math.max(0, near - 1);
      const a = near * cw;
      const b = far * cw;
      for (let i = 0; i < cw; i++) {
        uRow[i] = 3 * cb[a + i] + cb[b + i] - 4 * cOff;
        vRow[i] = 3 * cr[a + i] + cr[b + i] - 4 * cOff;
      }
    }
    let o = j * width * 4;
    const yRow = j * width;
    for (let i = 0; i < width; i++, o += 4) {
      const base = yLut[y[yRow + i]];
      if (!cb || !cr) {
        out[o] = base;
        out[o + 1] = base;
        out[o + 2] = base;
        out[o + 3] = 255;
        continue;
      }
      const near = i >> 1;
      const far = i & 1 ? (near + 1 < cw ? near + 1 : near) : near > 0 ? near - 1 : 0;
      const u = (3 * uRow[near] + uRow[far]) * k;
      const v = (3 * vRow[near] + vRow[far]) * k;
      if (identity) {
        out[o] = (v + 0.5) * 255;
        out[o + 1] = base;
        out[o + 2] = (u + 0.5) * 255;
      } else {
        out[o] = base + crR * v;
        out[o + 1] = base - cbG * u - crG * v;
        out[o + 2] = base + cbB * u;
      }
      out[o + 3] = 255;
    }
  }
  return out;
}

/**
 * Applies the HEIF transformative properties in the order the format fixes: clean
 * aperture crop, then rotation (`rotation` is clockwise degrees), then mirror.
 */
export function transformRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  crop: { left: number; top: number; width: number; height: number } | null,
  rotation: number,
  mirrorAxis: -1 | 0 | 1,
): { rgba: Uint8ClampedArray; width: number; height: number } {
  if (!crop && rotation === 0 && mirrorAxis < 0) return { rgba, width, height };
  const cl = crop ? Math.max(0, Math.min(width - 1, crop.left)) : 0;
  const ct = crop ? Math.max(0, Math.min(height - 1, crop.top)) : 0;
  const w = crop ? Math.max(1, Math.min(width - cl, crop.width)) : width;
  const h = crop ? Math.max(1, Math.min(height - ct, crop.height)) : height;
  const quarter = rotation === 90 || rotation === 270;
  const outW = quarter ? h : w;
  const outH = quarter ? w : h;
  const src = new Uint32Array(rgba.buffer, rgba.byteOffset, width * height);
  const outBytes = new Uint8ClampedArray(outW * outH * 4);
  const dst = new Uint32Array(outBytes.buffer);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let dx: number;
      let dy: number;
      if (rotation === 90) {
        dx = h - 1 - y;
        dy = x;
      } else if (rotation === 180) {
        dx = w - 1 - x;
        dy = h - 1 - y;
      } else if (rotation === 270) {
        dx = y;
        dy = w - 1 - x;
      } else {
        dx = x;
        dy = y;
      }
      // libheif, the reference implementation, reads imir 0 as top↔bottom.
      if (mirrorAxis === 0) dy = outH - 1 - dy;
      else if (mirrorAxis === 1) dx = outW - 1 - dx;
      dst[dy * outW + dx] = src[(ct + y) * width + cl + x];
    }
  }
  return { rgba: outBytes, width: outW, height: outH };
}

/**
 * Decodes the primary image of a HEIC file to RGBA without any browser codec. Throws
 * `HevcError` with a readable reason when the file uses something outside the decoder's
 * scope (AV1, 4:2:2 or 4:4:4 chroma, image data inside the metadata) or is damaged.
 */
export function decodeHeic(
  data: Uint8Array,
  parsed?: HeicInfo | null,
  onProgress?: HeicProgress,
): HeicImage {
  const info = parsed ?? parseHeic(data);
  if (!info || !info.isHeif) throw new HevcError("Not a HEIC file");
  const primary = info.items.find((i) => i.id === info.primaryItemId) ?? info.items[0];
  if (!primary) throw new HevcError("The file has no image");
  if (info.codec === "av1")
    throw new HevcError("AV1-coded HEIF (AVIF) is not supported here", "unsupported");
  if (info.codec !== "hevc") throw new HevcError("The image is not HEVC-coded", "unsupported");

  let yuv: YuvImage;
  let colour: HevcColour | null = primary.nclx;
  let icc = primary.icc;
  if (primary.type === "grid") {
    const tiles: HeifItem[] = [];
    for (const id of info.tileIds) {
      const tile = info.items.find((i) => i.id === id);
      if (tile) tiles.push(tile);
    }
    const rows = info.tileRows;
    const cols = info.tileColumns;
    if (!rows || tiles.length !== rows * cols || tiles.length !== info.tileIds.length) {
      throw new HevcError("The tile grid is incomplete");
    }
    const width = info.width;
    const height = info.height;
    const first = decodeItem(data, tiles[0]);
    const tileW = first.width;
    const tileH = first.height;
    if (tileW * cols < width || tileH * rows < height) {
      throw new HevcError("The tiles do not cover the image");
    }
    colour ??= tiles[0].nclx ?? first.colour;
    icc ??= tiles[0].icc;
    const chroma = first.chromaFormat;
    const cw = (width + 1) >> 1;
    const chh = (height + 1) >> 1;
    const grid: YuvImage = {
      width,
      height,
      chromaFormat: chroma,
      bitDepthY: first.bitDepthY,
      bitDepthC: first.bitDepthC,
      y: new Uint16Array(width * height),
      cb: chroma ? new Uint16Array(cw * chh) : null,
      cr: chroma ? new Uint16Array(cw * chh) : null,
    };
    for (let t = 0; t < tiles.length; t++) {
      const tile = t === 0 ? first : decodeItem(data, tiles[t]);
      onProgress?.(t + 1, tiles.length);
      if (
        tile.width !== tileW ||
        tile.height !== tileH ||
        tile.chromaFormat !== chroma ||
        tile.bitDepthY !== first.bitDepthY ||
        tile.bitDepthC !== first.bitDepthC
      ) {
        throw new HevcError("Grid tiles differ in size or format");
      }
      const x0 = (t % cols) * tileW;
      const y0 = Math.floor(t / cols) * tileH;
      const copyW = Math.min(tileW, width - x0);
      const copyH = Math.min(tileH, height - y0);
      if (copyW <= 0 || copyH <= 0) continue;
      for (let j = 0; j < copyH; j++) {
        grid.y.set(tile.y.subarray(j * tileW, j * tileW + copyW), (y0 + j) * width + x0);
      }
      if (tile.cb && tile.cr && grid.cb && grid.cr) {
        const tcw = (tileW + 1) >> 1;
        const ccw = (copyW + 1) >> 1;
        for (let j = 0; j < (copyH + 1) >> 1; j++) {
          const src = j * tcw;
          const dst = ((y0 >> 1) + j) * cw + (x0 >> 1);
          grid.cb.set(tile.cb.subarray(src, src + ccw), dst);
          grid.cr.set(tile.cr.subarray(src, src + ccw), dst);
        }
      }
    }
    yuv = grid;
  } else {
    const pic = decodeItem(data, primary);
    onProgress?.(1, 1);
    colour ??= pic.colour;
    yuv = pic;
  }

  const rgba = yuvToRgba(yuv, colour);
  let crop: { left: number; top: number; width: number; height: number } | null = null;
  if (primary.clap) {
    const cw = Math.round(primary.clap.width);
    const ch = Math.round(primary.clap.height);
    if (cw > 0 && ch > 0 && (cw < yuv.width || ch < yuv.height)) {
      crop = {
        left: Math.round(primary.clap.horizOffset + (yuv.width - cw) / 2),
        top: Math.round(primary.clap.vertOffset + (yuv.height - ch) / 2),
        width: cw,
        height: ch,
      };
    }
  }
  const shown = transformRgba(
    rgba,
    yuv.width,
    yuv.height,
    crop,
    primary.rotation,
    primary.mirrorAxis,
  );
  return {
    width: shown.width,
    height: shown.height,
    rgba: shown.rgba,
    icc: icc ? data.slice(icc.offset, icc.offset + icc.length) : null,
  };
}

/**
 * Box-filter downscale of RGBA so the longest side is at most `maxSide` — for list
 * thumbnails of pictures decoded here, without a canvas the size of the photo.
 */
export function downscaleRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maxSide: number,
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const ratio = Math.min(1, maxSide / Math.max(width, height));
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor((y * height) / h);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * height) / h));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor((x * width) / w);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * width) / w));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        let p = (sy * width + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx++, p += 4) {
          r += rgba[p];
          g += rgba[p + 1];
          b += rgba[p + 2];
          a += rgba[p + 3];
        }
      }
      const n = (sy1 - sy0) * (sx1 - sx0);
      const o = (y * w + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = a / n;
    }
  }
  return { rgba: out, width: w, height: h };
}
