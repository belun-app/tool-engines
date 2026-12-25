/**
 * The JPEG encoder, read back by a small baseline decoder written here, and the rule that sends
 * a decoded picture to the Word file as JPEG or as PNG.
 */
import { deflateSync, inflateRawSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { encodeJpeg } from "./_jpeg-encoder.js";
import { JPEG_QUALITY, PHOTO_RULE, isPhoto } from "./_pdf-convert.js";
import { convertPdf } from "./pdf-to-word.js";

/* ------------------------------------------------------------------ a baseline decoder */

interface Decoded {
  width: number;
  height: number;
  components: number;
  /** RGBA, or grey repeated in R, G and B. */
  data: Uint8Array;
}

/** Baseline, Huffman, one sample a pixel per component (what the encoder writes). */
function decodeJpeg(bytes: Uint8Array): Decoded {
  const u16 = (p: number) => (bytes[p] << 8) | bytes[p + 1];
  const qt: Int32Array[] = [];
  const dc: Map<number, number>[] = [];
  const ac: Map<number, number>[] = [];
  let width = 0;
  let height = 0;
  const comps: { id: number; q: number; dc: number; ac: number }[] = [];
  let p = 2;
  expect(u16(0)).toBe(0xffd8);
  for (;;) {
    const marker = u16(p);
    const len = u16(p + 2);
    const body = p + 4;
    if (marker === 0xffdb) {
      for (let q = body; q < p + 2 + len; q += 65) {
        const table = new Int32Array(64);
        for (let i = 0; i < 64; i++) table[i] = bytes[q + 1 + i];
        qt[bytes[q] & 15] = table;
      }
    } else if (marker === 0xffc4) {
      for (let q = body; q < p + 2 + len; ) {
        const cls = bytes[q] >> 4;
        const id = bytes[q] & 15;
        const counts = bytes.subarray(q + 1, q + 17);
        const map = new Map<number, number>();
        let code = 0;
        let v = q + 17;
        for (let l = 1; l <= 16; l++) {
          for (let k = 0; k < counts[l - 1]; k++) map.set((l << 16) | code++, bytes[v++]);
          code <<= 1;
        }
        (cls === 0 ? dc : ac)[id] = map;
        q = v;
      }
    } else if (marker === 0xffc0) {
      height = u16(body + 1);
      width = u16(body + 3);
      for (let c = 0; c < bytes[body + 5]; c++) {
        const at = body + 6 + 3 * c;
        expect(bytes[at + 1]).toBe(0x11);
        comps.push({ id: bytes[at], q: bytes[at + 2], dc: 0, ac: 0 });
      }
    } else if (marker === 0xffda) {
      for (let c = 0; c < bytes[body]; c++) {
        comps[c].dc = bytes[body + 2 + 2 * c] >> 4;
        comps[c].ac = bytes[body + 2 + 2 * c] & 15;
      }
      p += 2 + len;
      break;
    }
    p += 2 + len;
  }
  // Entropy-coded data, stuffing removed.
  const scan: number[] = [];
  for (; !(bytes[p] === 0xff && bytes[p + 1] === 0xd9); p++) {
    scan.push(bytes[p]);
    if (bytes[p] === 0xff) {
      expect(bytes[p + 1]).toBe(0);
      p++;
    }
  }
  expect(p).toBe(bytes.length - 2);
  let bit = 0;
  const read = () => (scan[bit >> 3] >> (7 - (bit++ & 7))) & 1;
  const huff = (map: Map<number, number>) => {
    let code = 0;
    for (let l = 1; l <= 16; l++) {
      code = (code << 1) | read();
      const v = map.get((l << 16) | code);
      if (v !== undefined) return v;
    }
    throw new Error("bad code");
  };
  const extend = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | read();
    return n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v;
  };
  const zig = [
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
    13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59,
    52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
  ];
  const planes = comps.map(() => new Float64Array(width * height));
  const pred = comps.map(() => 0);
  const coef = new Float64Array(64);
  const c8 = (u: number) => (u === 0 ? Math.SQRT1_2 : 1);
  for (let by = 0; by < height; by += 8)
    for (let bx = 0; bx < width; bx += 8)
      for (const [ci, comp] of comps.entries()) {
        coef.fill(0);
        const q = qt[comp.q];
        pred[ci] += extend(huff(dc[comp.dc]));
        coef[0] = pred[ci] * q[0];
        for (let k = 1; k < 64; ) {
          const rs = huff(ac[comp.ac]);
          if (rs === 0) break;
          if (rs === 0xf0) {
            k += 16;
            continue;
          }
          k += rs >> 4;
          coef[zig[k]] = extend(rs & 15) * q[k];
          k++;
        }
        for (let y = 0; y < 8; y++)
          for (let x = 0; x < 8; x++) {
            let s = 0;
            for (let v = 0; v < 8; v++)
              for (let u = 0; u < 8; u++)
                s +=
                  c8(u) *
                  c8(v) *
                  coef[v * 8 + u] *
                  Math.cos(((2 * x + 1) * u * Math.PI) / 16) *
                  Math.cos(((2 * y + 1) * v * Math.PI) / 16);
            if (by + y < height && bx + x < width)
              planes[ci][(by + y) * width + bx + x] = s / 4 + 128;
          }
      }
  const data = new Uint8Array(width * height * 4);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (let i = 0; i < width * height; i++) {
    const Y = planes[0][i];
    const cb = comps.length === 3 ? planes[1][i] - 128 : 0;
    const cr = comps.length === 3 ? planes[2][i] - 128 : 0;
    data[i * 4] = clamp(Y + 1.402 * cr);
    data[i * 4 + 1] = clamp(Y - 0.344136 * cb - 0.714136 * cr);
    data[i * 4 + 2] = clamp(Y + 1.772 * cb);
    data[i * 4 + 3] = 255;
  }
  return { width, height, components: comps.length, data };
}

/* ------------------------------------------------------------------ pictures */

/** A smooth picture with grain, like a photograph; grey when `grey`. */
function photo(width: number, height: number, grey = false, seed = 7): Uint8Array {
  let s = seed;
  const rnd = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return (s >> 16) & 0xff;
  };
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const n = (rnd() & 7) - 4;
      const r = 128 + 90 * Math.sin(x / 9) * Math.cos(y / 13) + n;
      const g = 110 + 70 * Math.cos((x + y) / 17) + n;
      const b = 60 + 50 * Math.sin(y / 7) + n;
      data[i] = Math.round(r);
      data[i + 1] = grey ? data[i] : Math.round(g);
      data[i + 2] = grey ? data[i] : Math.round(b);
      data[i + 3] = 255;
    }
  return data;
}

/** A drawing: three flat colours in bands and a diagonal line. */
function drawing(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const c = Math.abs(x - y) < 2 ? [0, 0, 0] : x < width / 3 ? [255, 255, 255] : [30, 90, 200];
      data.set([...c, 255], i);
    }
  return data;
}

function psnr(a: Uint8Array, b: Uint8Array): number {
  let se = 0;
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    if (i % 4 === 3) continue;
    se += (a[i] - b[i]) ** 2;
    n++;
  }
  return 10 * Math.log10((255 * 255) / (se / n));
}

/* ------------------------------------------------------------------ tests */

describe("encodeJpeg", () => {
  it("writes a baseline JPEG that reads back as the picture, odd sizes included", () => {
    for (const [w, h] of [
      [64, 48],
      [37, 21],
      [1, 1],
      [9, 130],
    ]) {
      const data = photo(w, h);
      const jpeg = encodeJpeg({ width: w, height: h, data }, JPEG_QUALITY);
      const back = decodeJpeg(jpeg);
      expect([back.width, back.height, back.components]).toEqual([w, h, 3]);
      expect(psnr(back.data, data), `${w}x${h}`).toBeGreaterThan(36);
    }
  });

  it("writes a grey picture with one component", () => {
    const data = photo(40, 40, true);
    const jpeg = encodeJpeg({ width: 40, height: 40, data }, JPEG_QUALITY);
    const back = decodeJpeg(jpeg);
    expect(back.components).toBe(1);
    expect(psnr(back.data, data)).toBeGreaterThan(36);
    expect(jpeg.length).toBeLessThan(
      encodeJpeg({ width: 40, height: 40, data: photo(40, 40) }, 90).length,
    );
  });

  it("trades size for fidelity with the quality", () => {
    const data = photo(96, 96);
    const sizes = [30, 60, 90, 98].map((q) => encodeJpeg({ width: 96, height: 96, data }, q));
    for (let i = 1; i < sizes.length; i++)
      expect(sizes[i].length).toBeGreaterThan(sizes[i - 1].length);
    const fidelity = sizes.map((j) => psnr(decodeJpeg(j).data, data));
    for (let i = 1; i < fidelity.length; i++) expect(fidelity[i]).toBeGreaterThan(fidelity[i - 1]);
  });

  it("stuffs every 0xFF of the coded data and survives values of every size", () => {
    // Black and white checks make the largest coefficients and many 0xFF bytes.
    const data = new Uint8Array(32 * 32 * 4);
    for (let i = 0; i < 32 * 32; i++) {
      const v = ((i % 32) + Math.floor(i / 32)) % 2 ? 255 : 0;
      data.set([v, 255 - v, v, 255], i * 4);
    }
    const back = decodeJpeg(encodeJpeg({ width: 32, height: 32, data }, 95));
    expect(psnr(back.data, data)).toBeGreaterThan(20);
  });
});

describe("isPhoto", () => {
  const w = 96;
  const h = 64;

  it("takes a grainy continuous-tone picture for a photograph", () => {
    expect(isPhoto({ width: w, height: h, data: photo(w, h) })).toBe(true);
    expect(isPhoto({ width: w, height: h, data: photo(w, h, true) })).toBe(true);
  });

  it("keeps drawings, few colours, transparency and small pictures out", () => {
    expect(isPhoto({ width: w, height: h, data: drawing(w, h) })).toBe(false);
    // The photograph posterised to 4 levels a channel: 64 colours at most.
    const posterised = photo(w, h).map((v, i) => (i % 4 === 3 ? v : v & 0xc0));
    expect(isPhoto({ width: w, height: h, data: posterised })).toBe(false);
    const masked = photo(w, h);
    masked[3] = 254;
    expect(isPhoto({ width: w, height: h, data: masked })).toBe(false);
    const side = Math.floor(Math.sqrt(PHOTO_RULE.minPixels)) - 1;
    expect(isPhoto({ width: side, height: side, data: photo(side, side) })).toBe(false);
  });

  it("leaves a photograph wider than a JPEG holds to PNG", () => {
    const width = PHOTO_RULE.maxSide + 1;
    expect(isPhoto({ width, height: 2, data: photo(width, 2) })).toBe(false);
    expect(isPhoto({ width: width - 1, height: 2, data: photo(width - 1, 2) })).toBe(true);
  });

  it("calls a colour scale a drawing: its rows repeat", () => {
    const width = 600;
    const row = photo(width, 1);
    const words = new Uint32Array(row.buffer);
    expect(new Set(words).size).toBeGreaterThan(PHOTO_RULE.maxColours);
    const data = new Uint8Array(width * h * 4);
    for (let y = 0; y < h; y++) data.set(row, y * width * 4);
    expect(isPhoto({ width, height: h, data })).toBe(false);
    // Rows that differ by their grain make a photograph.
    for (let y = 1; y < h; y++) data.set(photo(width, 1, false, 100 + y), y * width * 4);
    expect(isPhoto({ width, height: h, data })).toBe(true);
  });

  it("calls a photograph pasted on a large flat background a drawing", () => {
    // Two thirds of the rows white: most pixels equal their left neighbour.
    const data = photo(w, h);
    data.fill(255, 0, w * Math.ceil((h * 2) / 3) * 4);
    expect(isPhoto({ width: w, height: h, data })).toBe(false);
  });
});

describe("pictures in the Word file", () => {
  const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
  const deflate = async (d: Uint8Array) => new Uint8Array(deflateSync(d));
  const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
  const text = (b: Uint8Array) => Buffer.from(b).toString("latin1");

  function media(zip: Uint8Array): Map<string, Uint8Array> {
    const files = new Map<string, Uint8Array>();
    const v = new DataView(zip.buffer, zip.byteOffset);
    for (let at = 0; v.getUint32(at, true) === 0x04034b50; ) {
      const method = v.getUint16(at + 8, true);
      const size = v.getUint32(at + 18, true);
      const nameLen = v.getUint16(at + 26, true);
      const start = at + 30 + nameLen;
      const name = text(zip.subarray(at + 30, start));
      const body = zip.slice(start, start + size);
      files.set(name, method === 8 ? new Uint8Array(inflateRawSync(body)) : body);
      at = start + size;
    }
    return files;
  }

  /** A page with one RGB picture of `width` × `height` (Flate), drawn 300 pt wide. */
  function pdfWith(rgba: Uint8Array, width: number, height: number, smask = false): Uint8Array {
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) rgb.set(rgba.subarray(i * 4, i * 4 + 3), i * 3);
    const packed = new Uint8Array(deflateSync(rgb));
    const alpha = new Uint8Array(deflateSync(new Uint8Array(width * height).fill(128)));
    const content =
      "BT /F1 12 Tf 72 760 Td (A page with a picture.) Tj ET\nq 300 0 0 200 72 500 cm /Im0 Do Q\n";
    const objects: Record<number, string> = {
      1: "<< /Type /Catalog /Pages 2 0 R >>",
      2: "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 595 842] >>",
      3: "<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> /XObject << /Im0 6 0 R >> >> >>",
      4: `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      5: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      6: `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${packed.length}${smask ? " /SMask 7 0 R" : ""} >>\nstream\n${text(packed)}\nendstream`,
      7: `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${alpha.length} >>\nstream\n${text(alpha)}\nendstream`,
    };
    let out = "%PDF-1.4\n";
    for (const [n, body] of Object.entries(objects)) out += `${n} 0 obj\n${body}\nendobj\n`;
    return latin1(`${out}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);
  }

  async function pictures(pdf: Uint8Array) {
    const result = await convertPdf(pdf, inflate, { deflate });
    if (!result.ok) throw new Error(String(result.error));
    const files = media(result.docx);
    const types = text(files.get("[Content_Types].xml") ?? new Uint8Array(0));
    return { names: [...files.keys()].filter((n) => n.startsWith("word/media/")), files, types };
  }

  it("writes a photograph decoded to pixels as JPEG, a drawing and a masked picture as PNG", async () => {
    const shot = await pictures(pdfWith(photo(120, 80), 120, 80));
    expect(shot.names).toEqual(["word/media/image1.jpeg"]);
    expect(shot.types).toContain('Extension="jpeg" ContentType="image/jpeg"');
    const jpeg = shot.files.get("word/media/image1.jpeg") ?? new Uint8Array(0);
    expect(psnr(decodeJpeg(jpeg).data, photo(120, 80))).toBeGreaterThan(36);

    expect((await pictures(pdfWith(drawing(120, 80), 120, 80))).names).toEqual([
      "word/media/image1.png",
    ]);
    expect((await pictures(pdfWith(photo(120, 80), 120, 80, true))).names).toEqual([
      "word/media/image1.png",
    ]);
  });
});
