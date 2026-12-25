import { describe, expect, it } from "vitest";
import {
  MAX_JPEG_EXIF,
  exifDateToDos,
  jpegExifPayload,
  pngExifChunk,
  prepareExif,
  readExifSummary,
  webpWithExif,
} from "./_exif-tiff.js";

// A small TIFF builder: directories are laid out one after another, each followed by
// the values that do not fit in its entries, then the IFD1 thumbnail at the very end.

type Value = { type: number; count: number; data: number[] } | { ifd: string };
interface Dir {
  name: string;
  entries: [number, Value][];
}

const LAT_MARK = 0x5a5a1234; // a numerator nobody else uses, to find GPS bytes
const THUMB = [0xff, 0xd8, 0xff, 0xdb, 1, 2, 3, 4, 5, 6, 7, 8, 0xff, 0xd9];

function buildTiff(little: boolean, opts: { gps?: boolean; thumb?: boolean } = {}) {
  const { gps = true, thumb = true } = opts;
  const w16 = (n: number) => (little ? [n & 0xff, n >> 8] : [n >> 8, n & 0xff]);
  const w32 = (n: number) => {
    const b = [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
    return little ? b.reverse() : b;
  };
  const asciiV = (s: string): Value => ({
    type: 2,
    count: s.length + 1,
    data: [...s].map((c) => c.charCodeAt(0)).concat(0),
  });
  const shortV = (n: number): Value => ({ type: 3, count: 1, data: w16(n) });
  const longV = (n: number): Value => ({ type: 4, count: 1, data: w32(n) });
  const rationals = (pairs: [number, number][]): Value => ({
    type: 5,
    count: pairs.length,
    data: pairs.flatMap(([a, b]) => [...w32(a), ...w32(b)]),
  });

  const dirs: Dir[] = [
    {
      name: "ifd0",
      entries: [
        [0x010f, asciiV("Apple")],
        [0x0110, asciiV("iPhone 15 Pro")],
        [0x0112, shortV(6)],
        [0x8769, { ifd: "exif" }],
        ...(gps ? ([[0x8825, { ifd: "gps" }]] as [number, Value][]) : []),
        [0x0131, asciiV("17.5")],
      ],
    },
    {
      name: "exif",
      entries: [
        [0x9003, asciiV("2024:05:12 14:03:27")],
        [0x9011, asciiV("+03:00")],
        [0xa002, longV(4032)],
        [0xa003, shortV(3024)],
      ],
    },
  ];
  if (gps) {
    dirs.push({
      name: "gps",
      entries: [
        [0x0001, { type: 2, count: 2, data: [0x4e, 0] }],
        [
          0x0002,
          rationals([
            [LAT_MARK, 1],
            [13, 1],
            [5, 1],
          ]),
        ],
      ],
    });
  }
  if (thumb) {
    dirs.push({
      name: "ifd1",
      entries: [
        [0x0201, { type: 4, count: 1, data: [] }],
        [0x0202, longV(THUMB.length)],
      ],
    });
  }

  // Pass 1: offsets.
  const at: Record<string, number> = {};
  let p = 8;
  for (const d of dirs) {
    at[d.name] = p;
    p += 2 + d.entries.length * 12 + 4;
    for (const [, v] of d.entries) {
      if ("ifd" in v) continue;
      if (v.data.length > 4) p += v.data.length + (v.data.length & 1);
    }
  }
  const thumbAt = p;

  // Pass 2: bytes.
  const out: number[] = [...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...w16(42), ...w32(8)];
  for (const d of dirs) {
    const extra: number[] = [];
    let extraAt = at[d.name] + 2 + d.entries.length * 12 + 4;
    out.push(...w16(d.entries.length));
    for (const [tag, v] of d.entries) {
      out.push(...w16(tag));
      if ("ifd" in v) {
        out.push(...w16(4), ...w32(1), ...w32(at[v.ifd]));
        continue;
      }
      const data = tag === 0x0201 && d.name === "ifd1" ? w32(thumbAt) : v.data;
      out.push(...w16(v.type), ...w32(v.count));
      if (data.length <= 4) {
        out.push(...data, ...new Array(4 - data.length).fill(0));
      } else {
        out.push(...w32(extraAt));
        extra.push(...data);
        if (data.length & 1) extra.push(0);
        extraAt += data.length + (data.length & 1);
      }
    }
    out.push(...w32(d.name === "ifd0" && thumb ? at.ifd1 : 0));
    out.push(...extra);
  }
  if (thumb) out.push(...THUMB);
  return { bytes: new Uint8Array(out), at, thumbAt };
}

function contains(hay: Uint8Array, needle: number[]): boolean {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

const markLE = [0x34, 0x12, 0x5a, 0x5a];
const markBE = [0x5a, 0x5a, 0x12, 0x34];

describe("readExifSummary", () => {
  for (const little of [true, false]) {
    it(`reads camera, date, zone, location and orientation (${little ? "II" : "MM"})`, () => {
      const { bytes } = buildTiff(little);
      expect(readExifSummary(bytes)).toEqual({
        make: "Apple",
        model: "iPhone 15 Pro",
        taken: "2024:05:12 14:03:27",
        offset: "+03:00",
        hasLocation: true,
        orientation: 6,
      });
    });
  }

  it("reports no location when there is no GPS directory", () => {
    const { bytes } = buildTiff(true, { gps: false });
    expect(readExifSummary(bytes)?.hasLocation).toBe(false);
  });

  it("returns null for bytes that are not TIFF, and never throws on truncation", () => {
    expect(readExifSummary(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toBeNull();
    const { bytes } = buildTiff(true);
    for (let n = 0; n < bytes.length; n += 7) {
      expect(() => readExifSummary(bytes.subarray(0, n))).not.toThrow();
    }
  });
});

describe("prepareExif", () => {
  for (const little of [true, false]) {
    const mark = little ? markLE : markBE;
    it(`drops location, resets orientation, fixes size, cuts the thumbnail (${little ? "II" : "MM"})`, () => {
      const { bytes, thumbAt } = buildTiff(little);
      expect(contains(bytes, mark)).toBe(true);
      const out = prepareExif(bytes, { keepLocation: false, width: 3024, height: 4032 });
      expect(out).not.toBeNull();
      if (!out) return;
      const summary = readExifSummary(out);
      expect(summary).toMatchObject({
        make: "Apple",
        model: "iPhone 15 Pro",
        taken: "2024:05:12 14:03:27",
        hasLocation: false,
        orientation: 1,
      });
      // The latitude value is gone from the bytes, not only unlinked.
      expect(contains(out, mark)).toBe(false);
      // The thumbnail at the end is cut off.
      expect(out.length).toBeLessThanOrEqual(thumbAt);
      expect(contains(out, THUMB)).toBe(false);
      // The input is left untouched.
      expect(readExifSummary(bytes)?.orientation).toBe(6);

      const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
      const ifd0 = view.getUint32(4, little);
      const count = view.getUint16(ifd0, little);
      expect(count).toBe(5); // six entries less GPSInfo
      const tags = Array.from({ length: count }, (_, i) =>
        view.getUint16(ifd0 + 2 + i * 12, little),
      );
      expect(tags).toEqual([0x010f, 0x0110, 0x0112, 0x8769, 0x0131]);
      // Next-IFD pointer after the last entry: no IFD1.
      expect(view.getUint32(ifd0 + 2 + count * 12, little)).toBe(0);

      // PixelXDimension (LONG) and PixelYDimension (SHORT) carry the output size.
      const exifEntry = ifd0 + 2 + 3 * 12;
      const exif = view.getUint32(exifEntry + 8, little);
      const exifCount = view.getUint16(exif, little);
      const values: Record<number, number> = {};
      for (let i = 0; i < exifCount; i++) {
        const e = exif + 2 + i * 12;
        const type = view.getUint16(e + 2, little);
        values[view.getUint16(e, little)] =
          type === 3 ? view.getUint16(e + 8, little) : view.getUint32(e + 8, little);
      }
      expect(values[0xa002]).toBe(3024);
      expect(values[0xa003]).toBe(4032);
    });
  }

  it("keeps the GPS directory when asked to", () => {
    const { bytes } = buildTiff(true);
    const out = prepareExif(bytes, { keepLocation: true, width: 10, height: 10 });
    expect(out && readExifSummary(out)?.hasLocation).toBe(true);
    expect(out && contains(out, markLE)).toBe(true);
    expect(out && readExifSummary(out)?.orientation).toBe(1);
  });

  it("works on a block without GPS or thumbnail", () => {
    const { bytes } = buildTiff(false, { gps: false, thumb: false });
    const out = prepareExif(bytes, { keepLocation: false, width: 1, height: 1 });
    expect(out && readExifSummary(out)?.model).toBe("iPhone 15 Pro");
    // Only the pad byte after the last odd-length value may go.
    expect(out?.length).toBeGreaterThanOrEqual(bytes.length - 1);
  });

  it("returns null instead of throwing on junk", () => {
    expect(prepareExif(new Uint8Array(4), { keepLocation: false, width: 1, height: 1 })).toBeNull();
    const { bytes } = buildTiff(true);
    for (let n = 0; n < bytes.length; n += 5) {
      expect(() =>
        prepareExif(bytes.subarray(0, n), { keepLocation: false, width: 1, height: 1 }),
      ).not.toThrow();
    }
  });
});

describe("wrappers", () => {
  it("jpegExifPayload prefixes Exif\\0\\0 and refuses blocks over one segment", () => {
    const tiff = buildTiff(true).bytes;
    const payload = jpegExifPayload(tiff);
    expect(payload && [...payload.subarray(0, 6)]).toEqual([0x45, 0x78, 0x69, 0x66, 0, 0]);
    expect(payload?.length).toBe(tiff.length + 6);
    expect(jpegExifPayload(new Uint8Array(MAX_JPEG_EXIF))).not.toBeNull();
    expect(jpegExifPayload(new Uint8Array(MAX_JPEG_EXIF + 1))).toBeNull();
  });

  it("pngExifChunk writes an eXIf chunk with the bare TIFF", () => {
    const tiff = buildTiff(true).bytes;
    const chunk = pngExifChunk(tiff);
    expect(String.fromCharCode(...chunk.subarray(4, 8))).toBe("eXIf");
    expect(new DataView(chunk.buffer).getUint32(0)).toBe(tiff.length);
    expect([...chunk.subarray(8, 12)]).toEqual([0x49, 0x49, 42, 0]);
  });
});

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const le32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
function riff(chunks: number[][]): Uint8Array {
  const body = chunks.flat();
  return new Uint8Array([...ascii("RIFF"), ...le32(body.length + 4), ...ascii("WEBP"), ...body]);
}
function chunk(type: string, data: number[]): number[] {
  return [...ascii(type), ...le32(data.length), ...data, ...(data.length & 1 ? [0] : [])];
}
function readChunks(webp: Uint8Array) {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const out: { type: string; data: Uint8Array }[] = [];
  let p = 12;
  while (p + 8 <= webp.length) {
    const size = view.getUint32(p + 4, true);
    out.push({
      type: String.fromCharCode(...webp.subarray(p, p + 4)),
      data: webp.subarray(p + 8, p + 8 + size),
    });
    p += 8 + size + (size & 1);
  }
  expect(p).toBe(webp.length);
  expect(view.getUint32(4, true)).toBe(webp.length - 8);
  return out;
}

describe("webpWithExif", () => {
  const tiff = new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0]); // odd length

  it("turns a lossy VP8 file into VP8X + VP8 + EXIF", () => {
    // Key frame of 300 × 200: frame tag, start code, 14-bit width and height.
    const vp8 = [0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, ...[300 & 0xff, 300 >> 8], 200, 0, 7, 7];
    const out = webpWithExif(riff([chunk("VP8 ", vp8)]), tiff);
    expect(out).not.toBeNull();
    if (!out) return;
    const chunks = readChunks(out);
    expect(chunks.map((c) => c.type)).toEqual(["VP8X", "VP8 ", "EXIF"]);
    const x = chunks[0].data;
    expect(x[0]).toBe(0x08);
    expect(x[4] | (x[5] << 8) | (x[6] << 16)).toBe(299);
    expect(x[7] | (x[8] << 8) | (x[9] << 16)).toBe(199);
    expect([...chunks[2].data]).toEqual([...tiff]);
  });

  it("sets the alpha flag for a lossless VP8L file that uses alpha", () => {
    const w = 64 - 1;
    const h = 48 - 1;
    const bits = w | (h << 14) | (1 << 28);
    const out = webpWithExif(riff([chunk("VP8L", [0x2f, ...le32(bits), 0, 0])]), tiff);
    const chunks = out ? readChunks(out) : [];
    expect(chunks.map((c) => c.type)).toEqual(["VP8X", "VP8L", "EXIF"]);
    const x = chunks[0].data;
    expect(x[0]).toBe(0x18);
    expect(x[4] | (x[5] << 8)).toBe(63);
    expect(x[7] | (x[8] << 8)).toBe(47);
  });

  it("adds the flag to an existing VP8X file and replaces an old EXIF chunk", () => {
    const vp8x = [0x10, 0, 0, 0, 9, 0, 0, 9, 0, 0];
    const src = riff([chunk("VP8X", vp8x), chunk("VP8 ", [1, 2]), chunk("EXIF", [9, 9])]);
    const out = webpWithExif(src, tiff);
    const chunks = out ? readChunks(out) : [];
    expect(chunks.map((c) => c.type)).toEqual(["VP8X", "VP8 ", "EXIF"]);
    expect(chunks[0].data[0]).toBe(0x18);
    expect([...chunks[2].data]).toEqual([...tiff]);
  });

  it("returns null for anything that is not WebP", () => {
    expect(webpWithExif(new Uint8Array(30), tiff)).toBeNull();
    expect(webpWithExif(riff([chunk("VP8 ", [0, 0, 0, 1, 2, 3, 0, 0, 0, 0])]), tiff)).toBeNull();
    // A chunk that claims more bytes than the file has.
    const bad = riff([chunk("VP8 ", [0, 0])]);
    new DataView(bad.buffer).setUint32(16, 999, true);
    expect(webpWithExif(bad, tiff)).toBeNull();
  });
});

describe("exifDateToDos", () => {
  it("packs date and time into MS-DOS words", () => {
    const dos = exifDateToDos("2024:05:12 14:03:27");
    expect(dos).toEqual({
      dosDate: ((2024 - 1980) << 9) | (5 << 5) | 12,
      dosTime: (14 << 11) | (3 << 5) | 13,
    });
  });

  it("rejects empty, blank and impossible dates", () => {
    expect(exifDateToDos("")).toBeNull();
    expect(exifDateToDos("    :  :     :  :  ")).toBeNull();
    expect(exifDateToDos("0000:00:00 00:00:00")).toBeNull();
    expect(exifDateToDos("2024:13:01 10:00:00")).toBeNull();
    expect(exifDateToDos("2024:05:12 24:00:00")).toBeNull();
  });
});
