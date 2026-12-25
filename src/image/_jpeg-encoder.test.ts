import { describe, expect, it } from "vitest";
import { JPEG_HUFFMAN_TABLES, JpegEncoder, jpegQuantTable } from "./_jpeg-encoder.js";

function join(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
  13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52,
  45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

interface Decoded {
  width: number;
  height: number;
  rgb: Float64Array;
  icc: Uint8Array | null;
  quant: Uint8Array[];
  markers: number[];
}

/**
 * A small baseline JPEG decoder written from T.81, independent of the encoder: it reads
 * every table from the file, so a wrong header or Huffman code shows up as bad pixels.
 */
function decodeJpeg(data: Uint8Array, fancy = true): Decoded {
  let p = 2;
  expect((data[0] << 8) | data[1]).toBe(0xffd8);
  const quant: Uint8Array[] = [];
  const huff = new Map<number, Map<string, number>>();
  const markers: number[] = [];
  const iccParts: Uint8Array[] = [];
  let width = 0;
  let height = 0;
  let comps: { id: number; h: number; v: number; tq: number; td: number; ta: number }[] = [];
  while (p < data.length) {
    expect(data[p]).toBe(0xff);
    const marker = data[p + 1];
    markers.push(marker);
    const len = (data[p + 2] << 8) | data[p + 3];
    const seg = data.subarray(p + 4, p + 2 + len);
    if (marker === 0xdb) {
      for (let q = 0; q < seg.length; q += 65) {
        const table = new Uint8Array(64);
        for (let i = 0; i < 64; i++) table[ZIGZAG[i]] = seg[q + 1 + i];
        quant[seg[q] & 15] = table;
      }
    } else if (marker === 0xe2) {
      expect(new TextDecoder().decode(seg.subarray(0, 11))).toBe("ICC_PROFILE");
      iccParts[seg[12] - 1] = seg.subarray(14);
    } else if (marker === 0xc0) {
      height = (seg[1] << 8) | seg[2];
      width = (seg[3] << 8) | seg[4];
      comps = [];
      for (let i = 0; i < seg[5]; i++) {
        const b = seg.subarray(6 + i * 3);
        comps.push({ id: b[0], h: b[1] >> 4, v: b[1] & 15, tq: b[2], td: 0, ta: 0 });
      }
    } else if (marker === 0xc4) {
      let q = 0;
      while (q < seg.length) {
        const id = seg[q];
        const counts = seg.subarray(q + 1, q + 17);
        const map = new Map<string, number>();
        let code = 0;
        let k = q + 17;
        for (let l = 1; l <= 16; l++) {
          for (let i = 0; i < counts[l - 1]; i++) {
            map.set(code.toString(2).padStart(l, "0"), seg[k++]);
            code++;
          }
          code <<= 1;
        }
        huff.set(id, map);
        q = k;
      }
    } else if (marker === 0xda) {
      for (let i = 0; i < seg[0]; i++) {
        const c = comps.find((x) => x.id === seg[1 + i * 2]);
        if (!c) throw new Error("scan names an unknown component");
        c.td = seg[2 + i * 2] >> 4;
        c.ta = seg[2 + i * 2] & 15;
      }
      p += 2 + len;
      break;
    }
    p += 2 + len;
  }
  // Entropy-coded data up to EOI, unstuffed.
  const end = data.length - 2;
  expect((data[end] << 8) | data[end + 1]).toBe(0xffd9);
  let bitPos = 0;
  const bytes: number[] = [];
  for (let i = p; i < end; i++) {
    bytes.push(data[i]);
    if (data[i] === 0xff) {
      expect(data[i + 1]).toBe(0);
      i++;
    }
  }
  const bit = () => {
    const b = bytes[bitPos >> 3];
    if (b === undefined) throw new Error("ran out of entropy-coded data");
    return (b >> (7 - (bitPos++ & 7))) & 1;
  };
  const symbol = (map: Map<string, number> | undefined) => {
    if (!map) throw new Error("missing Huffman table");
    let s = "";
    while (s.length <= 16) {
      s += bit();
      const v = map.get(s);
      if (v !== undefined) return v;
    }
    throw new Error("bad Huffman code");
  };
  const receive = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | bit();
    return n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v;
  };
  const hMax = Math.max(...comps.map((c) => c.h));
  const vMax = Math.max(...comps.map((c) => c.v));
  const mcuW = 8 * hMax;
  const mcuH = 8 * vMax;
  const mcusX = Math.ceil(width / mcuW);
  const mcusY = Math.ceil(height / mcuH);
  const planes = comps.map((c) => ({
    w: mcusX * c.h * 8,
    data: new Float64Array(mcusX * c.h * 8 * mcusY * c.v * 8),
  }));
  const pred = comps.map(() => 0);
  const coef = new Float64Array(64);
  const cos = (x: number, u: number) => Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  for (let my = 0; my < mcusY; my++) {
    for (let mx = 0; mx < mcusX; mx++) {
      comps.forEach((c, ci) => {
        for (let by = 0; by < c.v; by++) {
          for (let bx = 0; bx < c.h; bx++) {
            coef.fill(0);
            const t = symbol(huff.get(c.td));
            pred[ci] += receive(t);
            coef[0] = pred[ci];
            for (let k = 1; k < 64; ) {
              const rs = symbol(huff.get(0x10 | c.ta));
              const r = rs >> 4;
              const s = rs & 15;
              if (s === 0) {
                if (r === 15) {
                  k += 16;
                  continue;
                }
                break;
              }
              k += r;
              coef[ZIGZAG[k]] = receive(s);
              k++;
            }
            const q = quant[c.tq];
            const plane = planes[ci];
            for (let y = 0; y < 8; y++) {
              for (let x = 0; x < 8; x++) {
                let sum = 0;
                for (let v = 0; v < 8; v++) {
                  for (let u = 0; u < 8; u++) {
                    const f = coef[v * 8 + u];
                    if (!f) continue;
                    const cu = u ? 1 : Math.SQRT1_2;
                    const cv = v ? 1 : Math.SQRT1_2;
                    sum += cu * cv * f * q[v * 8 + u] * cos(x, u) * cos(y, v);
                  }
                }
                const px = (mx * c.h + bx) * 8 + x;
                const py = (my * c.v + by) * 8 + y;
                plane.data[py * plane.w + px] = sum / 4 + 128;
              }
            }
          }
        }
      });
    }
  }
  const rgb = new Float64Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Chroma is upsampled bilinearly between sample centres, as libjpeg's "fancy"
      // upsampling does; nearest-neighbour would add error the encoder did not make.
      const at = (c: number) => {
        if (!fancy) {
          const sx = Math.floor((x * comps[c].h) / hMax);
          const sy = Math.floor((y * comps[c].v) / vMax);
          return planes[c].data[sy * planes[c].w + sx];
        }
        const fx = ((x + 0.5) * comps[c].h) / hMax - 0.5;
        const fy = ((y + 0.5) * comps[c].v) / vMax - 0.5;
        const cw = Math.ceil((width * comps[c].h) / hMax);
        const chh = Math.ceil((height * comps[c].v) / vMax);
        const x0 = Math.max(0, Math.floor(fx));
        const y0 = Math.max(0, Math.floor(fy));
        const x1 = Math.min(cw - 1, x0 + 1);
        const y1 = Math.min(chh - 1, y0 + 1);
        const ax = Math.min(1, Math.max(0, fx - x0));
        const ay = Math.min(1, Math.max(0, fy - y0));
        const d = planes[c].data;
        const w = planes[c].w;
        const top = d[y0 * w + x0] * (1 - ax) + d[y0 * w + x1] * ax;
        const bottom = d[y1 * w + x0] * (1 - ax) + d[y1 * w + x1] * ax;
        return top * (1 - ay) + bottom * ay;
      };
      const Y = at(0);
      const cb = at(1) - 128;
      const cr = at(2) - 128;
      const o = (y * width + x) * 3;
      // Rounded and clamped to 0–255, as a real decoder outputs it.
      const px = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
      rgb[o] = px(Y + 1.402 * cr);
      rgb[o + 1] = px(Y - 0.344136 * cb - 0.714136 * cr);
      rgb[o + 2] = px(Y + 1.772 * cb);
    }
  }
  const icc = iccParts.length ? join(iccParts) : null;
  return { width, height, rgb, icc, quant, markers };
}

/** A smooth test picture: gradients plus a soft disc, nothing a 4:2:0 JPEG struggles with. */
function picture(w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const d = Math.hypot(x - w / 3, y - h / 2) / Math.max(w, h);
      out[o] = (255 * x) / w;
      out[o + 1] = (255 * y) / h;
      out[o + 2] = 255 * Math.max(0, 1 - 2 * d);
      out[o + 3] = 255;
    }
  }
  return out;
}

function encode(rgba: Uint8ClampedArray, w: number, h: number, strip: number, quality = 92) {
  const enc = new JpegEncoder(w, h, { quality });
  for (let y = 0; y < h; y += strip) {
    const rows = Math.min(strip, h - y);
    enc.writeRows(rgba.subarray(y * w * 4, (y + rows) * w * 4), rows);
  }
  return join(enc.finish());
}

function error(rgba: Uint8ClampedArray, decoded: Decoded) {
  let sum = 0;
  let max = 0;
  const n = decoded.width * decoded.height;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(rgba[i * 4 + c] - decoded.rgb[i * 3 + c]);
      sum += d;
      max = Math.max(max, d);
    }
  }
  return { mean: sum / (n * 3), max };
}

describe("JpegEncoder", () => {
  it("writes a baseline 4:2:0 JPEG that decodes back to the picture", () => {
    const rgba = picture(64, 48);
    const decoded = decodeJpeg(encode(rgba, 64, 48, 16));
    expect([decoded.width, decoded.height]).toEqual([64, 48]);
    expect(decoded.markers).toEqual([0xe0, 0xdb, 0xc0, 0xc4, 0xda]);
    const { mean, max } = error(rgba, decoded);
    expect(mean).toBeLessThan(2);
    expect(max).toBeLessThan(24);
  });

  it("handles sizes that are not multiples of 16, fed in odd strips", () => {
    for (const [w, h] of [
      [1, 1],
      [37, 23],
      [17, 33],
    ]) {
      const rgba = picture(w, h);
      const a = encode(rgba, w, h, 7);
      const decoded = decodeJpeg(a);
      expect([decoded.width, decoded.height]).toEqual([w, h]);
      expect(error(rgba, decoded).mean).toBeLessThan(3);
      // The strip height must not change a single byte.
      expect(encode(rgba, w, h, h)).toEqual(a);
      expect(encode(rgba, w, h, 1)).toEqual(a);
    }
  });

  it("keeps sharp colour edges close at high quality", () => {
    const w = 48;
    const h = 32;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const x = i % w;
      const y = Math.floor(i / w);
      const red = (x >> 3) % 2 === (y >> 3) % 2;
      rgba.set(red ? [220, 30, 40, 255] : [20, 200, 230, 255], i * 4);
    }
    // Nearest-neighbour chroma: the 8 × 8 squares line up with the chroma grid, so even
    // 4:2:0 keeps them clean when nothing blends across the edges.
    const decoded = decodeJpeg(encode(rgba, w, h, 16, 100), false);
    expect(error(rgba, decoded).mean).toBeLessThan(1.5);
  });

  it("scales quantisation the IJG way", () => {
    const base = Array.from({ length: 64 }, (_, i) => 10 + i);
    expect([...jpegQuantTable(base, 50)]).toEqual(base);
    expect([...jpegQuantTable(base, 100)]).toEqual(new Array(64).fill(1));
    expect(jpegQuantTable(base, 25)[0]).toBe(20);
    expect(jpegQuantTable(base, 1)[63]).toBe(255);
    expect(jpegQuantTable(base, 75)[0]).toBe(5);
    const decoded = decodeJpeg(encode(picture(16, 16), 16, 16, 16, 50));
    expect(decoded.quant[0][0]).toBe(16);
    expect(decoded.quant[1][0]).toBe(17);
  });

  it("uses complete Annex K Huffman tables", () => {
    for (const { bits, values } of Object.values(JPEG_HUFFMAN_TABLES)) {
      expect(bits.reduce((a, b) => a + b, 0)).toBe(values.length);
      expect(new Set(values).size).toBe(values.length);
    }
    expect(JPEG_HUFFMAN_TABLES.acLuma.values.length).toBe(162);
    expect(JPEG_HUFFMAN_TABLES.acChroma.values.length).toBe(162);
  });

  it("embeds an ICC profile in numbered APP2 segments", () => {
    const icc = new Uint8Array(70_000).map((_, i) => (i * 31) & 255);
    const enc = new JpegEncoder(8, 8, { quality: 80, icc });
    enc.writeRows(picture(8, 8), 8);
    const decoded = decodeJpeg(join(enc.finish()));
    expect(decoded.markers.filter((m) => m === 0xe2)).toHaveLength(2);
    expect(decoded.icc).toEqual(icc);
  });

  it("writes an EXIF APP1 segment right after APP0, and skips one too long for a segment", () => {
    const exif = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 42, 0, 8, 0, 0, 0]);
    const enc = new JpegEncoder(8, 8, { quality: 80, exif });
    enc.writeRows(picture(8, 8), 8);
    const bytes = join(enc.finish());
    const decoded = decodeJpeg(bytes);
    expect(decoded.markers.slice(0, 2)).toEqual([0xe0, 0xe1]);
    // SOI (2) + APP0 (18): the APP1 marker, its length, then the payload unchanged.
    expect([bytes[20], bytes[21]]).toEqual([0xff, 0xe1]);
    expect((bytes[22] << 8) | bytes[23]).toBe(2 + exif.length);
    expect([...bytes.subarray(24, 24 + exif.length)]).toEqual([...exif]);

    const huge = new JpegEncoder(8, 8, { quality: 80, exif: new Uint8Array(65534) });
    huge.writeRows(picture(8, 8), 8);
    expect(decodeJpeg(join(huge.finish())).markers).not.toContain(0xe1);
  });

  it("refuses an unfinished picture and impossible sizes", () => {
    const enc = new JpegEncoder(8, 8, { quality: 80 });
    enc.writeRows(picture(8, 4), 4);
    expect(() => enc.finish()).toThrow(/4 of 8 rows/);
    expect(() => new JpegEncoder(0, 8, { quality: 80 })).toThrow(RangeError);
    expect(() => new JpegEncoder(70_000, 8, { quality: 80 })).toThrow(RangeError);
  });
});
