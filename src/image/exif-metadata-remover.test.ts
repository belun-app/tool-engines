import { describe, expect, it } from "vitest";
import {
  getCleanFilename,
  normaliseDate,
  stripMetadata,
  zipCleanFiles,
} from "./exif-metadata-remover.js";

const enc = (s: string) => [...s].map((c) => c.charCodeAt(0));
const utf8 = (s: string) => [...new TextEncoder().encode(s)];
const latin1 = (b: Uint8Array | null) => (b ? Buffer.from(b).toString("latin1") : "");

/** A JPEG marker segment: FF marker, 2-byte big-endian length (payload + 2), payload. */
function seg(marker: number, payload: number[]): number[] {
  const len = payload.length + 2;
  return [0xff, marker, len >> 8, len & 0xff, ...payload];
}

/**
 * Hand-laid-out TIFF block (208 bytes):
 *   0   header, IFD0 at 8
 *   8   IFD0: Make -> 62, Orientation = 6, ExifIFD -> 68, GPS IFD -> 106
 *   62  "Canon\0"
 *   68  Exif IFD: DateTimeOriginal -> 86
 *   86  "2024:05:01 12:34:56\0"
 *   106 GPS IFD: LatRef "N", Lat -> 160, LonRef "W", Lon -> 184
 *   160 lat 50/1, 30/1, 3600/100  = 50 + 0.5 + 0.01   = 50.510000
 *   184 lon 0/1, 7/1, 30/1        = 0 + 0.116667 + 0.008333 = 0.125000
 */
function buildTiff(little: boolean, orientation = 6): Uint8Array {
  const buf = new Uint8Array(208);
  const v = new DataView(buf.buffer);
  const w16 = (o: number, x: number) => v.setUint16(o, x, little);
  const w32 = (o: number, x: number) => v.setUint32(o, x, little);
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    w16(at, tag);
    w16(at + 2, type);
    w32(at + 4, count);
    if (type === 3) w16(at + 8, value);
    else w32(at + 8, value);
  };
  buf.set(enc(little ? "II" : "MM"), 0);
  w16(2, 42);
  w32(4, 8);
  w16(8, 4);
  entry(10, 0x010f, 2, 6, 62);
  entry(22, 0x0112, 3, 1, orientation);
  entry(34, 0x8769, 4, 1, 68);
  entry(46, 0x8825, 4, 1, 106);
  w32(58, 0);
  buf.set(enc("Canon\0"), 62);
  w16(68, 1);
  entry(70, 0x9003, 2, 20, 86);
  w32(82, 0);
  buf.set(enc("2024:05:01 12:34:56\0"), 86);
  w16(106, 4);
  entry(108, 0x0001, 2, 2, 0);
  buf.set(enc("N\0"), 116);
  entry(120, 0x0002, 5, 3, 160);
  entry(132, 0x0003, 2, 2, 0);
  buf.set(enc("W\0"), 140);
  entry(144, 0x0004, 5, 3, 184);
  w32(156, 0);
  const rationals = (at: number, pairs: number[]) => {
    pairs.forEach((x, i) => w32(at + i * 4, x));
  };
  rationals(160, [50, 1, 30, 1, 3600, 100]);
  rationals(184, [0, 1, 7, 1, 30, 1]);
  return buf;
}

/**
 * A little-endian TIFF block from a list of entries, laid out in order: IFD0 (with an Exif IFD
 * pointer when `exif` has entries), then the Exif IFD, then every value longer than 4 bytes.
 */
function tiffWith(
  ifd0: { tag: number; type: number; data: number[] }[],
  exif: { tag: number; type: number; data: number[] }[] = [],
): Uint8Array {
  const sizes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];
  const all0 = exif.length ? [...ifd0, { tag: 0x8769, type: 4, data: [] as number[] }] : ifd0;
  const ifd0Size = 2 + all0.length * 12 + 4;
  const exifAt = 8 + ifd0Size;
  const exifSize = exif.length ? 2 + exif.length * 12 + 4 : 0;
  let dataAt = exifAt + exifSize;
  const out: number[] = new Array(dataAt).fill(0);
  const v = (at: number, n: number, bytes: number) => {
    for (let i = 0; i < bytes; i++) out[at + i] = (n >>> (8 * i)) & 0xff;
  };
  out.splice(0, 4, ...enc("II"), 42, 0);
  v(4, 8, 4);
  const writeIfd = (at: number, list: typeof ifd0, exifPointer: boolean) => {
    v(at, list.length, 2);
    list.forEach((e, i) => {
      const p = at + 2 + i * 12;
      v(p, e.tag, 2);
      v(p + 2, e.type, 2);
      if (exifPointer && e.tag === 0x8769) {
        v(p + 4, 1, 4);
        v(p + 8, exifAt, 4);
        return;
      }
      v(p + 4, e.data.length / sizes[e.type], 4);
      if (e.data.length <= 4) {
        e.data.forEach((b, j) => {
          out[p + 8 + j] = b;
        });
      } else {
        v(p + 8, dataAt, 4);
        out.push(...e.data);
        dataAt += e.data.length;
      }
    });
  };
  writeIfd(8, all0, true);
  if (exif.length) writeIfd(exifAt, exif, false);
  return Uint8Array.from(out);
}

const asciiEntry = (tag: number, s: string | number[]) => ({
  tag,
  type: 2,
  data: [...(typeof s === "string" ? enc(s) : s), 0],
});

const SOI = [0xff, 0xd8];
const APP0 = seg(0xe0, [...enc("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const DQT = seg(0xdb, [0, 1, 2, 3]);
const SOS_AND_DATA = [...seg(0xda, [1, 2, 3]), 0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9];
const ICC = seg(0xe2, [...enc("ICC_PROFILE\0"), 1, 1, 9, 9, 9]);
const ADOBE = seg(0xee, [...enc("Adobe"), 0, 100, 0, 0, 0, 0, 1]);

function jpegWithEverything(tiff = buildTiff(true)): Uint8Array {
  return Uint8Array.from([
    ...SOI,
    ...APP0,
    ...seg(0xe1, [...enc("Exif\0\0"), ...tiff]),
    ...seg(0xe1, enc("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>")),
    ...seg(0xed, [...enc("Photoshop 3.0\0"), 1, 2]),
    ...seg(0xfe, enc("made with love")),
    ...DQT,
    ...SOS_AND_DATA,
  ]);
}

const jpegAround = (metadata: number[]) =>
  Uint8Array.from([...SOI, ...APP0, ...metadata, ...DQT, ...SOS_AND_DATA]);

describe("stripMetadata — JPEG", () => {
  it("removes EXIF, XMP, IPTC and comments and reports what it saw", () => {
    const r = stripMetadata(jpegWithEverything(), { keepOrientation: false });
    expect(r.ok).toBe(true);
    expect(r.format).toBe("jpeg");
    expect(r.removed).toEqual(["exif", "xmp", "iptc", "comment"]);
    expect(r.removedBytes).toEqual({ exif: 4 + 6 + 208, xmp: 4 + 41, iptc: 4 + 16, comment: 18 });
    expect(r.kept).toEqual(["jfif"]);
    expect(r.hadGps).toBe(true);
    expect(r.gps?.lat).toBeCloseTo(50.51, 6);
    expect(r.gps?.lon).toBeCloseTo(-0.125, 6);
    expect(r.fields).toEqual([
      { key: "gps", value: "50.510000° N, 0.125000° W" },
      { key: "dateTimeOriginal", value: "2024-05-01 12:34:56" },
      { key: "make", value: "Canon" },
      { key: "comment", value: "made with love" },
    ]);
    // Only SOI, APP0, DQT and the untouched scan remain.
    expect([...(r.cleaned ?? [])]).toEqual([...SOI, ...APP0, ...DQT, ...SOS_AND_DATA]);
    expect(r.cleanedBytes).toBe(r.cleaned?.length);
    expect(r.originalBytes).toBe(jpegWithEverything().length);
  });

  it("parses big-endian (MM) EXIF the same way", () => {
    const r = stripMetadata(jpegWithEverything(buildTiff(false)), { keepOrientation: false });
    expect(r.fields.map((f) => f.value)).toEqual([
      "50.510000° N, 0.125000° W",
      "2024-05-01 12:34:56",
      "Canon",
      "made with love",
    ]);
  });

  it("re-inserts a minimal 36-byte orientation EXIF by default", () => {
    const input = jpegWithEverything();
    const r = stripMetadata(input);
    const out = r.cleaned as Uint8Array;
    const at = SOI.length + APP0.length; // right after APP0
    // FF E1, length 0x0022 (34), "Exif\0\0", "II"
    expect([...out.subarray(at, at + 12)]).toEqual([
      0xff,
      0xe1,
      0x00,
      0x22,
      ...enc("Exif\0\0"),
      ...enc("II"),
    ]);
    // Orientation value (SHORT, little-endian) at TIFF offset 18.
    const tiff = at + 4 + 6;
    expect(out[tiff + 10] | (out[tiff + 11] << 8)).toBe(0x0112);
    expect(out[tiff + 18] | (out[tiff + 19] << 8)).toBe(6);
    expect(r.cleanedBytes).toBe(SOI.length + APP0.length + 36 + DQT.length + SOS_AND_DATA.length);
    expect(r.kept).toEqual(["jfif", "orientation"]);
    // And the result itself is a valid input whose only metadata is that EXIF.
    expect(stripMetadata(out, { keepOrientation: false }).removed).toEqual(["exif"]);
  });

  it("puts the orientation EXIF right after SOI when there is no JFIF header", () => {
    const input = Uint8Array.from([
      ...SOI,
      ...seg(0xe1, [...enc("Exif\0\0"), ...buildTiff(true, 8)]),
      ...DQT,
      ...SOS_AND_DATA,
    ]);
    const out = stripMetadata(input).cleaned as Uint8Array;
    expect([...out.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xe1]);
    expect(out[2 + 10 + 18]).toBe(8);
  });

  it("does not re-insert orientation when it is already upright (1)", () => {
    const r = stripMetadata(jpegWithEverything(buildTiff(true, 1)));
    expect(r.cleanedBytes).toBe(SOI.length + APP0.length + DQT.length + SOS_AND_DATA.length);
    expect(r.kept).not.toContain("orientation");
  });

  it("removes C2PA manifests, multi-picture data, vendor blocks and data after the image end", () => {
    const c2pa = seg(0xeb, [...enc("JP"), 0, 1, 0, 0, 0, 1, ...enc("jumbjumdc2pa author=Jane")]);
    const mpf = seg(0xe2, [...enc("MPF\0"), ...enc("MM"), 0, 42, 9, 9]);
    const app12 = seg(0xec, enc("Ducky secret"));
    const flir = seg(0xe1, enc("FLIR\0thermal"));
    const ricoh = seg(0xe5, enc("RMETA"));
    const trailer = [...enc("MOTION-PHOTO-VIDEO"), 0xff, 0xd8, 0xff, 0xe1, 0, 4, 1, 2];
    const input = Uint8Array.from([
      ...SOI,
      ...APP0,
      ...ICC,
      ...c2pa,
      ...mpf,
      ...app12,
      ...flir,
      ...ricoh,
      ...ADOBE,
      ...DQT,
      ...SOS_AND_DATA,
      ...trailer,
    ]);
    const r = stripMetadata(input);
    expect(r.ok).toBe(true);
    expect(r.removed).toEqual(["c2pa", "mpf", "vendor", "trailer"]);
    expect(r.removedBytes).toEqual({
      c2pa: c2pa.length,
      mpf: mpf.length,
      vendor: app12.length + flir.length + ricoh.length,
      trailer: trailer.length,
    });
    expect(r.kept).toEqual(["jfif", "icc", "adobe"]);
    expect([...(r.cleaned ?? [])]).toEqual([
      ...SOI,
      ...APP0,
      ...ICC,
      ...ADOBE,
      ...DQT,
      ...SOS_AND_DATA,
    ]);
    const text = latin1(r.cleaned);
    for (const secret of ["c2pa", "MPF", "Ducky", "FLIR", "RMETA", "MOTION"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("finds the real end of the image past stuffed bytes, restart markers and later scans", () => {
    const dht = seg(0xc4, [0, 1, 2]);
    const progressive = [
      ...seg(0xda, [1, 2, 3]),
      0x11,
      0xff,
      0x00,
      0x22,
      0xff,
      0xd0,
      0x33,
      0xff,
      0xff,
      0xd7,
      0x44,
      ...dht,
      ...seg(0xfe, enc("between scans")),
      ...seg(0xda, [4, 5, 6]),
      0x55,
      0xff,
      0x00,
      0xff,
      0xd9,
    ];
    const input = Uint8Array.from([...SOI, ...APP0, ...DQT, ...progressive, ...enc("TAIL")]);
    const r = stripMetadata(input);
    expect(r.removed).toEqual(["comment", "trailer"]);
    expect(r.removedBytes.trailer).toBe(4);
    const kept = progressive.filter((_, i) => {
      const start = progressive.indexOf(0xfe) - 1;
      return i < start || i >= start + 4 + "between scans".length;
    });
    expect([...(r.cleaned ?? [])]).toEqual([...SOI, ...APP0, ...DQT, ...kept]);
  });

  it("keeps a cut-off file without an end marker as it is after the scan header", () => {
    const input = Uint8Array.from([...SOI, ...APP0, ...DQT, ...seg(0xda, [1]), 9, 8, 7, 0xff]);
    const r = stripMetadata(input);
    expect(r.ok).toBe(true);
    expect(r.removed).toEqual([]);
    expect([...(r.cleaned ?? [])]).toEqual([...input]);
  });

  it("removes a JFXX thumbnail and APP13 blocks that are not Photoshop resources", () => {
    const jfxx = seg(0xe0, [...enc("JFXX\0"), 0x13, 1, 2, 3]);
    const adobeCm = seg(0xed, enc("Adobe_CM"));
    const r = stripMetadata(jpegAround([...jfxx, ...adobeCm]));
    expect(r.removed).toEqual(["thumbnail", "vendor"]);
    expect([...(r.cleaned ?? [])]).toEqual([...SOI, ...APP0, ...DQT, ...SOS_AND_DATA]);
  });

  it("passes 0xFF fill bytes through", () => {
    const input = Uint8Array.from([...SOI, 0xff, ...DQT, ...SOS_AND_DATA]);
    expect([...(stripMetadata(input).cleaned ?? [])]).toEqual([...input]);
  });

  it("survives malformed EXIF by stripping it without fields", () => {
    const badTiff = Uint8Array.from([...enc("II"), 42, 0, 0xff, 0xff, 0, 0]); // IFD0 past the end
    const r = stripMetadata(
      Uint8Array.from([...SOI, ...seg(0xe1, [...enc("Exif\0\0"), ...badTiff]), ...SOS_AND_DATA]),
    );
    expect(r.ok).toBe(true);
    expect(r.removed).toEqual(["exif"]);
    expect(r.fields).toEqual([]);
    expect(r.hadGps).toBe(false);
    expect(r.gps).toBeNull();
  });

  it("flags truncated or garbled segment structure as corrupt", () => {
    // Segment claims 0x0100 bytes but the file ends.
    const truncated = Uint8Array.from([...SOI, 0xff, 0xe0, 0x01, 0x00, 1, 2, 3]);
    expect(stripMetadata(truncated)).toMatchObject({ ok: false, error: "corrupt", cleaned: null });
    // A non-0xFF byte where a marker should be.
    expect(stripMetadata(Uint8Array.from([...SOI, 0x00, 0x01, 0x02])).error).toBe("corrupt");
    // A length below 2 is impossible.
    expect(stripMetadata(Uint8Array.from([...SOI, 0xff, 0xe0, 0x00, 0x01])).error).toBe("corrupt");
  });

  it("cleans a 16 MB scan with stuffed bytes and keeps it byte for byte", () => {
    const data = new Uint8Array(16 * 1024 * 1024);
    for (let i = 0; i < data.length; i++) data[i] = i % 97 === 0 ? 0xff : (i * 7) & 0x7f;
    for (let i = 0; i < data.length; i++) if (data[i] === 0xff) data[i + 1] = 0x00;
    const head = Uint8Array.from([
      ...SOI,
      ...seg(0xe1, [...enc("Exif\0\0"), ...buildTiff(true, 1)]),
    ]);
    const scan = Uint8Array.from([...DQT, ...seg(0xda, [1, 2, 3])]);
    const input = new Uint8Array(head.length + scan.length + data.length + 2);
    input.set(head);
    input.set(scan, head.length);
    input.set(data, head.length + scan.length);
    input.set([0xff, 0xd9], input.length - 2);
    const r = stripMetadata(input);
    expect(r.removed).toEqual(["exif"]);
    expect(r.cleanedBytes).toBe(input.length - (head.length - 2));
    expect(
      Buffer.compare(
        Buffer.from(r.cleaned as Uint8Array).subarray(2),
        Buffer.from(input.subarray(head.length)),
      ),
    ).toBe(0);
  });
});

describe("stripMetadata — what the photo reveals", () => {
  it("reads author, copyright, description, lens, serial numbers and owner from EXIF", () => {
    const tiff = tiffWith(
      [
        asciiEntry(0x010f, "Apple"),
        asciiEntry(0x0110, "iPhone 15"),
        asciiEntry(0x010e, utf8("Дача, июль")),
        asciiEntry(0x0132, "2026:05:02 08:00:00"),
        asciiEntry(0x013b, utf8("Иван Петров")),
        asciiEntry(0x8298, "(c) 2026 Ivan"),
      ],
      [
        asciiEntry(0xa430, "Ivan P."),
        asciiEntry(0xa431, "F2LZK1ABCD"),
        asciiEntry(0xa433, "Apple"),
        asciiEntry(0xa434, "iPhone 15 back camera 6.86mm f/1.78"),
        asciiEntry(0xa435, "LS-0042"),
      ],
    );
    const r = stripMetadata(jpegAround(seg(0xe1, [...enc("Exif\0\0"), ...tiff])));
    expect(r.fields).toEqual([
      { key: "artist", value: "Иван Петров" },
      { key: "owner", value: "Ivan P." },
      { key: "copyright", value: "(c) 2026 Ivan" },
      { key: "serial", value: "F2LZK1ABCD" },
      { key: "lensSerial", value: "LS-0042" },
      { key: "make", value: "Apple" },
      { key: "model", value: "iPhone 15" },
      { key: "lens", value: "Apple iPhone 15 back camera 6.86mm f/1.78" },
      { key: "description", value: "Дача, июль" },
      { key: "dateTime", value: "2026-05-02 08:00:00" },
    ]);
  });

  it("reads Windows XP tags and the user comment", () => {
    const ucs2 = (s: string) =>
      [...s].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8]);
    const tiff = tiffWith(
      [
        { tag: 0x9c9d, type: 1, data: [...ucs2("Мария"), 0, 0] },
        { tag: 0x9c9e, type: 1, data: [...ucs2("дом;сад"), 0, 0] },
      ],
      [{ tag: 0x9286, type: 7, data: [...enc("ASCII\0\0\0"), ...enc("Home: 5 Lenina St")] }],
    );
    const r = stripMetadata(jpegAround(seg(0xe1, [...enc("Exif\0\0"), ...tiff])));
    expect(r.fields).toEqual([
      { key: "artist", value: "Мария" },
      { key: "comment", value: "Home: 5 Lenina St" },
      { key: "keywords", value: "дом;сад" },
    ]);
  });

  it("reads creator, rights, place and GPS from XMP", () => {
    const xmp = [
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description',
      ' xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"',
      ' photoshop:City="Warszawa" photoshop:Country="Polska"',
      ' exif:GPSLatitude="52,13.7980N" exif:GPSLongitude="21,0.7360E"',
      ' xmp:CreatorTool="Adobe Lightroom 7.2" xmp:CreateDate="2026-03-08T10:15:00+01:00">',
      "<dc:creator><rdf:Seq><rdf:li>Anna Kowalska</rdf:li></rdf:Seq></dc:creator>",
      '<dc:rights><rdf:Alt><rdf:li xml:lang="x-default">© Anna &amp; Co</rdf:li></rdf:Alt></dc:rights>',
      "</rdf:Description></rdf:RDF></x:xmpmeta>",
    ].join("");
    const r = stripMetadata(
      jpegAround(seg(0xe1, [...enc("http://ns.adobe.com/xap/1.0/\0"), ...utf8(xmp)])),
    );
    expect(r.removed).toEqual(["xmp"]);
    expect(r.hadGps).toBe(true);
    expect(r.gps?.lat).toBeCloseTo(52.22997, 5);
    expect(r.gps?.lon).toBeCloseTo(21.01227, 5);
    expect(r.fields).toEqual([
      { key: "gps", value: "52.229967° N, 21.012267° E" },
      { key: "location", value: "Warszawa, Polska" },
      { key: "artist", value: "Anna Kowalska" },
      { key: "copyright", value: "© Anna & Co" },
      { key: "dateTimeOriginal", value: "2026-03-08 10:15:00" },
      { key: "software", value: "Adobe Lightroom 7.2" },
    ]);
  });

  it("reads by-line, caption and place from IPTC inside a Photoshop block", () => {
    const dataset = (n: number, s: string) => {
      const b = utf8(s);
      return [0x1c, 2, n, b.length >> 8, b.length & 0xff, ...b];
    };
    const iptc = [
      ...dataset(80, "Олег Смирнов"),
      ...dataset(120, "Свадьба"),
      ...dataset(90, "Казань"),
      ...dataset(101, "Россия"),
      ...dataset(55, "20260704"),
      ...dataset(60, "183000+0300"),
    ];
    const resource = [
      ...enc("8BIM"),
      0x04,
      0x04,
      0,
      0,
      (iptc.length >>> 24) & 0xff,
      (iptc.length >> 16) & 0xff,
      (iptc.length >> 8) & 0xff,
      iptc.length & 0xff,
      ...iptc,
      ...(iptc.length % 2 ? [0] : []),
    ];
    const r = stripMetadata(jpegAround(seg(0xed, [...enc("Photoshop 3.0\0"), ...resource])));
    expect(r.removed).toEqual(["iptc"]);
    expect(r.fields).toEqual([
      { key: "location", value: "Казань, Россия" },
      { key: "artist", value: "Олег Смирнов" },
      { key: "dateTimeOriginal", value: "2026-07-04 18:30:00" },
      { key: "description", value: "Свадьба" },
    ]);
  });

  it("shows a value repeated in EXIF and XMP once and joins values that differ", () => {
    const tiff = tiffWith([asciiEntry(0x013b, "Jane Doe"), asciiEntry(0x8298, "Jane")]);
    const xmp = '<rdf:Description dc:creator="jane doe" xmp:CreatorTool="Photos 9"/>';
    const xmp2 = "<dc:rights><rdf:Alt><rdf:li>CC BY 4.0</rdf:li></rdf:Alt></dc:rights>";
    const r = stripMetadata(
      jpegAround([
        ...seg(0xe1, [...enc("Exif\0\0"), ...tiff]),
        ...seg(0xe1, [...enc("http://ns.adobe.com/xap/1.0/\0"), ...enc(xmp + xmp2)]),
      ]),
    );
    expect(r.fields).toEqual([
      { key: "artist", value: "Jane Doe" },
      { key: "copyright", value: "Jane · CC BY 4.0" },
      { key: "software", value: "Photos 9" },
    ]);
  });

  it("skips text a writer replaced with question marks and cuts very long values", () => {
    const tiff = tiffWith([asciiEntry(0x013b, "???? ??????"), asciiEntry(0x010e, "x".repeat(500))]);
    const r = stripMetadata(jpegAround(seg(0xe1, [...enc("Exif\0\0"), ...tiff])));
    expect(r.fields).toEqual([{ key: "description", value: `${"x".repeat(300)}…` }]);
  });
});

describe("stripMetadata — PNG", () => {
  const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const chunk = (type: string, data: number[]) => {
    const n = data.length;
    return [
      n >>> 24,
      (n >> 16) & 0xff,
      (n >> 8) & 0xff,
      n & 0xff,
      ...enc(type),
      ...data,
      0,
      0,
      0,
      0,
    ];
  };
  const IHDR = chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  const IDAT = chunk("IDAT", [1, 2, 3, 4]);
  const IEND = chunk("IEND", []);

  it("drops text, time and eXIf chunks and anything after IEND", () => {
    const input = Uint8Array.from([
      ...SIG,
      ...IHDR,
      ...chunk("tEXt", enc("Author\0Me")),
      ...chunk("iTXt", enc("k\0\0\0\0\0v")),
      ...chunk("tIME", [7, 0xe8, 1, 1, 0, 0, 0]),
      ...chunk("eXIf", [...buildTiff(false, 1)]),
      ...IDAT,
      ...IEND,
      9,
      9,
      9,
    ]);
    const r = stripMetadata(input);
    expect(r.ok).toBe(true);
    expect(r.format).toBe("png");
    expect(r.removed).toEqual(["text", "time", "exif", "trailer"]);
    expect(r.removedBytes.trailer).toBe(3);
    expect(r.hadGps).toBe(true);
    expect(r.fields.find((f) => f.key === "make")).toEqual({ key: "make", value: "Canon" });
    expect([...(r.cleaned ?? [])]).toEqual([...SIG, ...IHDR, ...IDAT, ...IEND]);
  });

  it("shows the values of text chunks by keyword", () => {
    const input = Uint8Array.from([
      ...SIG,
      ...IHDR,
      ...chunk("tEXt", enc("Author\0John Secret")),
      ...chunk("tEXt", enc("date:create\x002026-05-01T12:00:00+00:00")),
      ...chunk("iTXt", [...enc("Comment\0\0\0ru\0\0"), ...utf8("Секретный комментарий")]),
      ...chunk("zTXt", [...enc("Software\0\0"), 0x78, 0x9c, 1, 2]),
      ...IDAT,
      ...IEND,
    ]);
    const r = stripMetadata(input);
    expect(r.fields).toEqual([
      { key: "artist", value: "John Secret" },
      { key: "comment", value: "Секретный комментарий" },
      { key: "pngText", value: "2026-05-01T12:00:00+00:00", name: "date:create" },
      { key: "pngTextCompressed", value: "…", name: "Software" },
    ]);
  });

  it("removes C2PA and private chunks, keeps colour, transparency, density and animation", () => {
    const keep = [
      ...chunk("iCCP", [...enc("p\0\0"), 1, 2]),
      ...chunk("gAMA", [0, 0, 0xb1, 0x8f]),
      ...chunk("pHYs", [0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1]),
      ...chunk("acTL", [0, 0, 0, 1, 0, 0, 0, 0]),
    ];
    const input = Uint8Array.from([
      ...SIG,
      ...IHDR,
      ...keep,
      ...chunk("caBX", enc("jumbc2pa")),
      ...chunk("prVW", [1, 2, 3]),
      ...chunk("tRNS", [0, 0]),
      ...IDAT,
      ...IEND,
    ]);
    const r = stripMetadata(input);
    expect(r.removed).toEqual(["c2pa", "vendor"]);
    expect(r.kept).toEqual(["icc", "color", "density", "animation", "transparency"]);
    expect([...(r.cleaned ?? [])]).toEqual([
      ...SIG,
      ...IHDR,
      ...keep,
      ...chunk("tRNS", [0, 0]),
      ...IDAT,
      ...IEND,
    ]);
  });

  it("keeps a rotated PNG upright with an orientation-only eXIf chunk", () => {
    const input = Uint8Array.from([
      ...SIG,
      ...IHDR,
      ...chunk("eXIf", [...buildTiff(true, 6)]),
      ...IDAT,
      ...IEND,
    ]);
    const r = stripMetadata(input);
    expect(r.kept).toEqual(["orientation"]);
    const out = r.cleaned as Uint8Array;
    const at = SIG.length + IHDR.length;
    expect(latin1(out.subarray(at + 4, at + 8))).toBe("eXIf");
    expect(out[at + 3]).toBe(26);
    expect(out[at + 8 + 18]).toBe(6);
    // A proper CRC, so strict decoders accept the chunk.
    expect(out.subarray(at + 34, at + 38).some((b) => b !== 0)).toBe(true);
  });

  it("returns a clean PNG unchanged", () => {
    const input = Uint8Array.from([...SIG, ...IHDR, ...IDAT, ...IEND]);
    const r = stripMetadata(input);
    expect(r.removed).toEqual([]);
    expect(r.cleanedBytes).toBe(input.length);
  });

  it("flags a chunk running past the end, or a missing IEND, as corrupt", () => {
    const input = Uint8Array.from([...SIG, 0, 0, 1, 0, ...enc("IDAT"), 1, 2]);
    expect(stripMetadata(input).error).toBe("corrupt");
    expect(stripMetadata(Uint8Array.from([...SIG, ...IHDR, ...IDAT])).error).toBe("corrupt");
  });
});

describe("stripMetadata — WebP", () => {
  const riff = (type: string, data: number[]) => {
    const n = data.length;
    return [
      ...enc(type),
      n & 0xff,
      (n >> 8) & 0xff,
      (n >> 16) & 0xff,
      n >>> 24,
      ...data,
      ...(n & 1 ? [0] : []),
    ];
  };
  const webp = (chunks: number[], tail: number[] = []) => {
    const n = 4 + chunks.length;
    return Uint8Array.from([
      ...enc("RIFF"),
      n & 0xff,
      (n >> 8) & 0xff,
      (n >> 16) & 0xff,
      n >>> 24,
      ...enc("WEBP"),
      ...chunks,
      ...tail,
    ]);
  };
  // VP8X with ICC (0x20), alpha (0x10), EXIF (0x08) and XMP (0x04) flags; canvas 1 × 1.
  const vp8x = (flags: number) => riff("VP8X", [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const ICCP = riff("ICCP", [1, 2, 3, 4]);
  const ALPH = riff("ALPH", [0, 9, 9]);
  const VP8 = riff("VP8 ", [1, 2, 3, 4, 5, 6]);

  it("removes EXIF, XMP, C2PA and unknown chunks and fixes the header flags and size", () => {
    const input = webp(
      [
        ...vp8x(0x3c),
        ...ICCP,
        ...ALPH,
        ...VP8,
        ...riff("EXIF", [...buildTiff(true, 1)]),
        ...riff("XMP ", utf8('<rdf:Description dc:creator="Pavel"/>')),
        ...riff("C2PA", enc("manifest")),
        ...riff("ABCD", [7]),
      ],
      enc("junk"),
    );
    const r = stripMetadata(input);
    expect(r.ok).toBe(true);
    expect(r.format).toBe("webp");
    expect(r.removed).toEqual(["exif", "xmp", "c2pa", "vendor", "trailer"]);
    expect(r.kept).toEqual(["icc", "transparency"]);
    expect(r.fields.map((f) => f.key)).toEqual(["gps", "artist", "dateTimeOriginal", "make"]);
    expect([...(r.cleaned ?? [])]).toEqual([...webp([...vp8x(0x30), ...ICCP, ...ALPH, ...VP8])]);
  });

  it("keeps the orientation as a small EXIF chunk with its flag", () => {
    const input = webp([
      ...vp8x(0x08),
      ...VP8,
      ...riff("EXIF", [...enc("Exif\0\0"), ...buildTiff(false, 3)]),
    ]);
    const r = stripMetadata(input);
    expect(r.kept).toEqual(["orientation"]);
    const out = r.cleaned as Uint8Array;
    expect(out[20]).toBe(0x08);
    const exifAt = 12 + 18 + VP8.length;
    expect(latin1(out.subarray(exifAt, exifAt + 4))).toBe("EXIF");
    expect(out[exifAt + 8 + 18]).toBe(3);
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
  });

  it("flags a WebP without image data as corrupt", () => {
    expect(stripMetadata(webp([...vp8x(0), ...ICCP])).error).toBe("corrupt");
  });
});

describe("stripMetadata — other inputs", () => {
  it("rejects empty input", () => {
    expect(stripMetadata(new Uint8Array())).toMatchObject({
      ok: false,
      error: "empty",
      originalBytes: 0,
    });
  });

  it("names the format of files it cannot clean", () => {
    const ftyp = (major: string, compat: string[]) => {
      const body = [...enc(major), 0, 0, 0, 0, ...compat.flatMap(enc)];
      return Uint8Array.from([0, 0, 0, 8 + body.length, ...enc("ftyp"), ...body, 0, 0, 0, 0]);
    };
    expect(stripMetadata(ftyp("heic", ["mif1", "heic"])).detected).toBe("heic");
    expect(stripMetadata(ftyp("mif1", ["mif1", "avif"])).detected).toBe("avif");
    expect(stripMetadata(Uint8Array.from(enc("GIF89a....."))).detected).toBe("gif");
    expect(stripMetadata(Uint8Array.from(enc("BM6.........."))).detected).toBe("bmp");
    expect(stripMetadata(Uint8Array.from(enc("II*\0........"))).detected).toBe("tiff");
    const heic = stripMetadata(ftyp("heic", []));
    expect(heic).toMatchObject({ ok: false, error: "unsupported", cleaned: null });
  });

  it("rejects a JPEG signature with nothing after it", () => {
    expect(stripMetadata(Uint8Array.from([0xff, 0xd8, 0xff]))).toMatchObject({
      error: "unsupported",
      detected: "",
    });
  });
});

describe("normaliseDate", () => {
  it("turns EXIF and XMP dates into one readable form", () => {
    expect(normaliseDate("2024:05:01 12:34:56")).toBe("2024-05-01 12:34:56");
    expect(normaliseDate("2026-03-08T10:15+01:00")).toBe("2026-03-08 10:15:00");
    expect(normaliseDate("2026-03-08")).toBe("2026-03-08");
    expect(normaliseDate("0000:00:00 00:00:00")).toBe("0000:00:00 00:00:00");
    expect(normaliseDate("yesterday")).toBe("yesterday");
  });
});

describe("getCleanFilename", () => {
  it("inserts -clean before the extension", () => {
    expect(getCleanFilename("IMG_0001.JPG")).toBe("IMG_0001-clean.JPG");
    expect(getCleanFilename("my.photo.png")).toBe("my.photo-clean.png");
  });

  it("handles names without a usable extension", () => {
    expect(getCleanFilename("photo")).toBe("photo-clean");
    expect(getCleanFilename(".hidden")).toBe(".hidden-clean");
    expect(getCleanFilename("")).toBe("image-clean");
  });
});

/** The names and sizes of a ZIP's central directory, in its order. */
function centralDirectory(zip: Uint8Array): { name: string; size: number }[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  expect(end).toBeGreaterThanOrEqual(0);
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  const out: { name: string; size: number }[] = [];
  for (let n = 0; n < count; n++) {
    expect(view.getUint32(p, true)).toBe(0x02014b50);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLen));
    out.push({ name, size: view.getUint32(p + 24, true) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe("zipCleanFiles", () => {
  it("bundles clean copies under their clean names without overwriting equal names", () => {
    const parts = zipCleanFiles([
      { name: "IMG_1.jpg", bytes: Uint8Array.from([1, 2, 3]) },
      { name: "img_1.jpg", bytes: Uint8Array.from([4]) },
      { name: "Фото.png", bytes: Uint8Array.from([5, 6]) },
    ]);
    const zip = new Uint8Array(Buffer.concat(parts));
    const listing = centralDirectory(zip);
    expect(listing.map((i) => i.name)).toEqual([
      "IMG_1-clean.jpg",
      "img_1-clean (2).jpg",
      "Фото-clean.png",
    ]);
    expect(listing.reduce((sum, i) => sum + i.size, 0)).toBe(6);
  });
});
