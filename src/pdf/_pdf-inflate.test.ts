/**
 * The JavaScript inflater against Node's zlib: whole streams of every block type, and streams
 * zlib refuses (cut short, no last block, no checksum) inflated as far as they go.
 */
import { constants, deflateRawSync, deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { inflateKept } from "./_pdf-inflate.js";
import { convertPdf } from "./pdf-to-word.js";

/** Deterministic bytes: words from a small vocabulary (compressible) or plain noise. */
function sample(size: number, noise: boolean): Uint8Array {
  let seed = 4242;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed >> 8;
  };
  return Uint8Array.from({ length: size }, () => (noise ? rnd() & 0xff : 0x61 + (rnd() % 7)));
}

const zlib = (d: Uint8Array, options: Parameters<typeof deflateSync>[1] = {}) =>
  new Uint8Array(deflateSync(d, options));

describe("inflateKept", () => {
  it("inflates whole streams of stored, fixed and dynamic blocks as zlib does", () => {
    for (const noise of [false, true])
      for (const size of [0, 1, 300, 70_000])
        for (const level of [0, 1, 6, 9]) {
          const data = sample(size, noise);
          const packed = zlib(data, { level });
          const want = new Uint8Array(inflateSync(packed));
          const got = inflateKept(packed);
          if (size === 0) expect(got).toBeNull();
          else expect(got, `${noise} ${size} ${level}`).toEqual(want);
        }
    // Fixed codes only: the default strategy picks them for short data.
    const short = Uint8Array.from(Buffer.from("abcabcabcabcabc"));
    const fixed = zlib(short, { strategy: constants.Z_FIXED });
    expect((fixed[2] >> 1) & 3).toBe(1);
    expect(inflateKept(fixed)).toEqual(short);
  });

  it("keeps everything before a missing last block, as other PDF readers do", () => {
    const data = sample(50_000, false);
    // A stream flushed but never finished: no last block, no checksum.
    const open = zlib(data, { finishFlush: constants.Z_SYNC_FLUSH });
    expect(() => inflateSync(open)).toThrow();
    expect(inflateKept(open)).toEqual(data);
  });

  it("keeps the bytes decoded before the data breaks off", () => {
    const data = sample(200_000, true);
    const packed = zlib(data, { level: 0 });
    const cut = packed.subarray(0, 120_000);
    const got = inflateKept(cut);
    expect(got).not.toBeNull();
    expect(got?.length).toBeGreaterThan(100_000);
    expect(got).toEqual(data.subarray(0, got?.length));

    const words = sample(200_000, false);
    const dynamic = zlib(words, { level: 9 });
    const half = inflateKept(dynamic.subarray(0, dynamic.length >> 1));
    expect(half?.length).toBeGreaterThan(5_000);
    expect(half).toEqual(words.subarray(0, half?.length));
  });

  it("ignores a wrong checksum and junk after the last block", () => {
    const data = sample(5_000, false);
    const packed = zlib(data);
    const bad = Uint8Array.from(packed);
    bad[bad.length - 1] ^= 0xff;
    expect(() => inflateSync(bad)).toThrow();
    expect(inflateKept(bad)).toEqual(data);
    const junk = Uint8Array.from([...packed, 0x41, 0x42, 0x43, 0x0d, 0x0a]);
    expect(inflateKept(junk)).toEqual(data);
  });

  it("refuses data that is not zlib or breaks DEFLATE's rules", () => {
    const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
    expect(inflateKept(latin1("not zlib at all"))).toBeNull();
    // Raw DEFLATE has no zlib header.
    expect(inflateKept(new Uint8Array(deflateRawSync(sample(100, false))))).toBeNull();
    // Block type 3 right after the header.
    expect(inflateKept(Uint8Array.of(0x78, 0x9c, 0x07, 0x00))).toBeNull();
    // A stored block whose length check fails.
    expect(
      inflateKept(Uint8Array.of(0x78, 0x9c, 0x01, 0x05, 0x00, 0x00, 0x00, 1, 2, 3)),
    ).toBeNull();
    // Fixed codes: a copy of length 3 from distance 1 before any byte was written.
    const far = Uint8Array.of(0x78, 0x9c, 0x03, 0x02, 0x00, 0x00);
    expect(() => inflateSync(far)).toThrow(/distance/);
    expect(inflateKept(far)).toBeNull();
    // One literal, then the same copy from distance 2.
    const literal = Uint8Array.of(0x78, 0x9c, 0x4b, 0x04, 0x42, 0x00, 0x00);
    expect(() => inflateSync(literal)).toThrow(/distance/);
    expect(inflateKept(literal)).toBeNull();
  });

  it("returns the bytes without a copy once they fill half the buffer", () => {
    // Words inflate to about three times their data: more than half of the buffer, which starts
    // at four times the input, so the bytes are a view of it.
    const words = sample(1 << 16, false);
    const cut = zlib(words).subarray(0, -4);
    const grown = inflateKept(cut);
    expect(grown).toEqual(words);
    expect(grown?.buffer.byteLength).toBeGreaterThan(words.length);
    // Noise inflates to about its own size: a copy, the buffer of four times the input let go.
    const noise = sample(4000, true);
    const small = inflateKept(zlib(noise).subarray(0, -4));
    expect(small).toEqual(noise);
    expect(small?.buffer.byteLength).toBe(noise.length);
  });
});

describe("a picture cut short in a PDF", () => {
  const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
  const text = (b: Uint8Array) => Buffer.from(b).toString("latin1");
  const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
  // A grey picture of 40 by 40 of noise: its zlib data holds its rows in step with its bytes.
  const PIXELS = sample(1600, true);
  const PACKED = zlib(PIXELS, { level: 0 });

  function pdfOf(data: Uint8Array): Uint8Array {
    const page =
      "BT /F1 12 Tf 1 0 0 1 72 700 Tm (A picture.) Tj ET\nq 200 0 0 200 100 300 cm /Im0 Do Q\n";
    const objects: Record<number, string> = {
      1: "<< /Type /Catalog /Pages 2 0 R >>",
      2: "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 600 800] >>",
      3: "<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> /XObject << /Im0 6 0 R >> >> >>",
      4: `<< /Length ${page.length} >>\nstream\n${page}\nendstream`,
      5: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      6: `<< /Type /XObject /Subtype /Image /Width 40 /Height 40 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>\nstream\n${text(data)}\nendstream`,
    };
    let out = "%PDF-1.4\n";
    for (const [n, body] of Object.entries(objects)) out += `${n} 0 obj\n${body}\nendobj\n`;
    return latin1(`${out}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);
  }

  async function statsOf(share: number) {
    const data = share === 1 ? PACKED : PACKED.subarray(0, Math.round(PACKED.length * share));
    const result = await convertPdf(pdfOf(data), inflate);
    if (!result.ok) throw new Error(String(result.error));
    const { images, skippedImages, partialImages } = result.stats;
    return { images, skippedImages, partialImages };
  }

  it("is drawn with the rows that are there and counted; with under half of them, skipped", async () => {
    expect(await statsOf(1)).toEqual({ images: 1, skippedImages: 0, partialImages: 0 });
    expect(await statsOf(0.7)).toEqual({ images: 1, skippedImages: 0, partialImages: 1 });
    expect(await statsOf(0.3)).toEqual({ images: 0, skippedImages: 1, partialImages: 0 });
  });
});
