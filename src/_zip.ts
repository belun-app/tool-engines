/**
 * ZIP writer (stored / uncompressed). It sits at the root of the package because both
 * the PDF core and the image tools bundle many output files into one download, and
 * neither should have to pull in the other's parser just to get a valid archive.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** One step of the CRC-32 register (also the key schedule of traditional ZIP encryption). */
export function crc32Byte(crc: number, byte: number): number {
  return (CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)) >>> 0;
}

/** Standard CRC-32 (IEEE 802.3), as stored in every ZIP header. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

export interface ZipEntry {
  name: string;
  /** The file's bytes, uncompressed. */
  data: Uint8Array;
  /**
   * `data` already compressed with raw DEFLATE (method 8). Omitted: the entry is stored
   * as is (method 0), which is what every caller that only bundles output files wants.
   */
  deflated?: Uint8Array;
  /** CRC-32 of `data`, when the caller already has it. */
  crc?: number;
  /** MS-DOS time word (2-second resolution). Omitted: 00:00:00. */
  dosTime?: number;
  /** MS-DOS date word. Omitted: 1980-01-01. */
  dosDate?: number;
}

/**
 * A relative, forward-slash path that cannot escape the folder it is extracted into:
 * backslashes become "/", a drive letter ("C:") and leading slashes are dropped, "." and ".."
 * segments and empty segments are removed, and control characters are stripped. A name with
 * nothing left becomes "file".
 */
export function safeZipPath(name: string): string {
  const segments = String(name)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this strips
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\\/g, "/")
    .replace(/^[A-Za-z]:/, "")
    .split("/")
    .filter((s) => s !== "" && s !== "." && s !== "..");
  return segments.length ? segments.join("/") : "file";
}

/**
 * Entry names as they will be written: each made safe with {@link safeZipPath}, then a later
 * entry whose path equals an earlier one (ignoring case, as Windows and macOS do on extract)
 * gets " (2)", " (3)", … before its extension, so no file overwrites another.
 */
export function zipEntryNames(names: string[]): string[] {
  const taken = new Set<string>();
  return names.map((raw) => {
    const path = safeZipPath(raw);
    let candidate = path;
    if (taken.has(candidate.toLowerCase())) {
      const slash = path.lastIndexOf("/");
      const dot = path.lastIndexOf(".");
      // "a.txt" -> "a" + ".txt"; ".rels" and "dir.v2/readme" have no extension to keep.
      const cut = dot > slash + 1 ? dot : path.length;
      for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
        candidate = `${path.slice(0, cut)} (${n})${path.slice(cut)}`;
      }
    }
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}

/** What a local header and a central-directory record say about one entry. */
export interface ZipHeader {
  /** UTF-8 name bytes, already made safe and unique. */
  nameBytes: Uint8Array;
  /** 0 = stored, 8 = deflate. */
  method: number;
  crc: number;
  /** Bytes of the entry's body in the archive. */
  packedSize: number;
  /** Uncompressed size. */
  size: number;
  dosTime: number;
  dosDate: number;
}

const u16 = (n: number) => Uint8Array.from([n & 0xff, (n >>> 8) & 0xff]);
const u32 = (n: number) =>
  Uint8Array.from([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);

function join(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Local file header (30 bytes + name); the entry's body follows it. */
export function zipLocalHeader(h: ZipHeader): Uint8Array {
  return join([
    u32(0x04034b50),
    u16(20), // version needed
    u16(0x0800), // UTF-8 filename flag
    u16(h.method),
    u16(h.dosTime),
    u16(h.dosDate),
    u32(h.crc),
    u32(h.packedSize),
    u32(h.size),
    u16(h.nameBytes.length),
    u16(0),
    h.nameBytes,
  ]);
}

/** Central-directory record (46 bytes + name) for an entry whose local header is at `offset`. */
export function zipCentralRecord(h: ZipHeader, offset: number): Uint8Array {
  return join([
    u32(0x02014b50),
    u16(20),
    u16(20),
    u16(0x0800),
    u16(h.method),
    u16(h.dosTime),
    u16(h.dosDate),
    u32(h.crc),
    u32(h.packedSize),
    u32(h.size),
    u16(h.nameBytes.length),
    u16(0),
    u16(0),
    u16(0),
    u16(0),
    u32(0),
    u32(offset),
    h.nameBytes,
  ]);
}

/** End-of-central-directory record (22 bytes, no comment). */
export function zipEndRecord(
  count: number,
  centralSize: number,
  centralOffset: number,
): Uint8Array {
  return join([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(count),
    u16(count),
    u32(centralSize),
    u32(centralOffset),
    u16(0),
  ]);
}

/**
 * Packs entries into a valid ZIP. An entry is stored (no compression) unless it carries
 * `deflated` bytes. Names are written through {@link zipEntryNames}: unsafe paths ("../x",
 * "/etc/x", "C:\x") are made relative and duplicates are numbered, so extracting the
 * archive never writes outside its folder or replaces one entry with another.
 *
 * Returns the archive as a list of chunks in order (file data is not copied), so a caller
 * can hand them to a Blob without holding the whole archive twice. {@link buildZip}
 * joins them into one array.
 */
export function buildZipParts(entries: ZipEntry[]): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  const names = zipEntryNames(entries.map((e) => e.name));
  for (const [index, entry] of entries.entries()) {
    const body = entry.deflated ?? entry.data;
    const header: ZipHeader = {
      nameBytes: utf8(names[index]),
      method: entry.deflated ? 8 : 0,
      crc: entry.crc ?? crc32(entry.data),
      packedSize: body.length,
      size: entry.data.length,
      dosTime: entry.dosTime ?? 0,
      dosDate: entry.dosDate ?? 0x21,
    };
    chunks.push(zipLocalHeader(header), body);
    central.push(zipCentralRecord(header, offset));
    offset += 30 + header.nameBytes.length + body.length;
  }

  let centralSize = 0;
  for (const part of central) centralSize += part.length;
  return [...chunks, ...central, zipEndRecord(entries.length, centralSize, offset)];
}

/** {@link buildZipParts} joined into a single array. */
export function buildZip(entries: ZipEntry[]): Uint8Array {
  return join(buildZipParts(entries));
}
