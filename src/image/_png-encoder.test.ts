import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { crc32 } from "../_zip.js";
import { PngRowFilter, pngChunk, pngEnd, pngHeader, pngIccChunk } from "./_png-encoder.js";

interface Chunk {
  type: string;
  data: Uint8Array;
}

function chunks(png: Uint8Array): Chunk[] {
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const out: Chunk[] = [];
  for (let p = 8; p < png.length; ) {
    const len = view.getUint32(p);
    const type = String.fromCharCode(...png.subarray(p + 4, p + 8));
    expect(view.getUint32(p + 8 + len)).toBe(crc32(png.subarray(p + 4, p + 8 + len)));
    out.push({ type, data: png.subarray(p + 8, p + 8 + len) });
    p += 12 + len;
  }
  return out;
}

/** Undoes PNG filtering (ISO/IEC 15948 §9), independently of the encoder. */
function unfilter(raw: Uint8Array, width: number, height: number, bpp: number): Uint8Array {
  const len = width * bpp;
  const out = new Uint8Array(len * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (len + 1)];
    for (let i = 0; i < len; i++) {
      const x = raw[y * (len + 1) + 1 + i];
      const a = i >= bpp ? out[y * len + i - bpp] : 0;
      const b = y ? out[(y - 1) * len + i] : 0;
      const c = i >= bpp && y ? out[(y - 1) * len + i - bpp] : 0;
      let pred = 0;
      if (f === 1) pred = a;
      else if (f === 2) pred = b;
      else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else expect(f).toBe(0);
      out[y * len + i] = (x + pred) & 255;
    }
  }
  return out;
}

function picture(w: number, h: number, alpha: boolean): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const x = i % w;
    const y = Math.floor(i / w);
    // Gradients (Sub/Up/Paeth win), noise (None wins) and flat runs, row by row.
    const noise = (Math.imul(i + 1, 2654435761) >>> 24) & 255;
    out[i * 4] = y % 3 === 0 ? noise : x * 4;
    out[i * 4 + 1] = y * 5;
    out[i * 4 + 2] = (x * y) & 255;
    out[i * 4 + 3] = alpha ? (x * 9) & 255 : 255;
  }
  return out;
}

function writePng(rgba: Uint8ClampedArray, w: number, h: number, alpha: boolean, strip: number) {
  const filter = new PngRowFilter(w, alpha);
  const parts: Uint8Array[] = [];
  for (let y = 0; y < h; y += strip) {
    const rows = Math.min(strip, h - y);
    parts.push(filter.filterRows(rgba.subarray(y * w * 4, (y + rows) * w * 4), rows));
  }
  const idat = deflateSync(Buffer.concat(parts));
  return new Uint8Array(
    Buffer.concat([
      pngHeader(w, h, alpha),
      pngChunk("IDAT", idat.subarray(0, 50)),
      pngChunk("IDAT", idat.subarray(50)),
      pngEnd(),
    ]),
  );
}

describe("PNG writer", () => {
  for (const alpha of [false, true]) {
    it(`round-trips ${alpha ? "RGBA" : "RGB"} pixels exactly, fed in strips`, () => {
      const [w, h] = [29, 21];
      const rgba = picture(w, h, alpha);
      const png = writePng(rgba, w, h, alpha, 4);
      const list = chunks(png);
      expect(list.map((c) => c.type)).toEqual(["IHDR", "IDAT", "IDAT", "IEND"]);
      const ihdr = new DataView(list[0].data.buffer, list[0].data.byteOffset, 13);
      expect([ihdr.getUint32(0), ihdr.getUint32(4)]).toEqual([w, h]);
      expect([...list[0].data.subarray(8)]).toEqual([8, alpha ? 6 : 2, 0, 0, 0]);
      const raw = inflateSync(Buffer.concat([list[1].data, list[2].data]));
      const bpp = alpha ? 4 : 3;
      const pixels = unfilter(new Uint8Array(raw), w, h, bpp);
      for (let i = 0; i < w * h; i++) {
        for (let c = 0; c < bpp; c++) {
          if (pixels[i * bpp + c] !== rgba[i * 4 + c]) throw new Error(`pixel ${i} channel ${c}`);
        }
      }
      // Strip height must not change the output, and filters really vary by row.
      expect(writePng(rgba, w, h, alpha, h)).toEqual(png);
      const filters = new Set(Array.from({ length: h }, (_, y) => raw[y * (w * bpp + 1)]));
      expect(filters.size).toBeGreaterThan(1);
    });
  }

  it("picks the filter with the smallest sum of absolute values", () => {
    // A horizontal ramp: Sub turns every byte after the first pixel into 1.
    const w = 16;
    const rgba = new Uint8ClampedArray(w * 4);
    for (let x = 0; x < w; x++) rgba.set([x, x, x, 255], x * 4);
    expect(new PngRowFilter(w, false).filterRows(rgba, 1)[0]).toBe(1);
  });

  it("wraps a compressed ICC profile in iCCP", () => {
    const profile = new Uint8Array(300).map((_, i) => i & 255);
    const chunk = pngIccChunk(deflateSync(profile));
    const list = chunks(Buffer.concat([pngHeader(1, 1, false), chunk]));
    expect(list[1].type).toBe("iCCP");
    const data = list[1].data;
    const name = "ICC Profile";
    expect(String.fromCharCode(...data.subarray(0, name.length))).toBe(name);
    expect([data[name.length], data[name.length + 1]]).toEqual([0, 0]);
    expect(new Uint8Array(inflateSync(data.subarray(name.length + 2)))).toEqual(profile);
  });
});
