import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { crc32 } from "../_zip.js";
import {
  type FontMetrics,
  buildPictureSvg,
  layoutPicture,
  pixelSize,
  reflectionMatrix,
  setPngDpi,
} from "./_text-picture.js";

const metrics = (lines: Array<[number, number]>): FontMetrics => ({
  capHeight: 0.7,
  ascent: 0.75,
  descent: 0.2,
  lines: lines.map(([left, right]) => ({ left, right })),
});

const apply = (m: number[], x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

describe("reflectionMatrix", () => {
  it("maps the top-left corner of the box to the right corner of the box", () => {
    expect(apply(reflectionMatrix("none", 100, 40), 0, 0)).toEqual([0, 0]);
    expect(apply(reflectionMatrix("mirror", 100, 40), 0, 0)).toEqual([100, 0]);
    expect(apply(reflectionMatrix("vertical", 100, 40), 0, 0)).toEqual([0, 40]);
    expect(apply(reflectionMatrix("rotate", 100, 40), 0, 0)).toEqual([100, 40]);
  });

  it("is its own inverse", () => {
    for (const r of ["mirror", "vertical", "rotate", "none"] as const) {
      const m = reflectionMatrix(r, 100, 40);
      expect(apply(m, ...apply(m, 13, 7))).toEqual([13, 7]);
    }
  });
});

describe("layoutPicture", () => {
  it("makes a capital letter exactly as tall as asked", () => {
    const l = layoutPicture(metrics([[0, 2]]), 14);
    expect(l.fontMm).toBeCloseTo(20);
    // 2 em of ink plus a margin of 12 % of the letter height on both sides
    expect(l.widthMm).toBeCloseTo(40 + 2 * 14 * 0.12);
    expect(l.heightMm).toBeCloseTo(0.95 * 20 + 2 * 14 * 0.12);
  });

  it("centres the shorter line and steps the baselines", () => {
    const l = layoutPicture(
      metrics([
        [0, 2],
        [0, 1],
      ]),
      14,
    );
    expect(l.lines[1].x - l.lines[0].x).toBeCloseTo(10);
    expect(l.lines[1].y - l.lines[0].y).toBeCloseTo(25);
  });

  it("starts at the ink, not at the origin of the glyph", () => {
    const l = layoutPicture(metrics([[0.1, 1.1]]), 14);
    expect(l.lines[0].x + 0.1 * l.fontMm).toBeCloseTo(14 * 0.12);
    expect(l.widthMm).toBeCloseTo(20 + 2 * 14 * 0.12);
  });

  it("survives an empty text", () => {
    const l = layoutPicture(metrics([]), 14);
    expect(l.widthMm).toBeGreaterThan(0);
    expect(l.heightMm).toBeGreaterThan(0);
  });
});

describe("pixelSize", () => {
  it("is 300 dpi for an ordinary size", () => {
    expect(pixelSize(25.4, 50.8)).toEqual({ width: 300, height: 600, dpi: 300 });
  });

  it("lowers the density instead of exceeding the canvas limits", () => {
    const long = pixelSize(5000, 20);
    expect(long.width).toBeLessThanOrEqual(8192);
    expect(long.dpi).toBeLessThan(300);
    const big = pixelSize(1000, 1000);
    expect(big.width * big.height).toBeLessThanOrEqual(16_000_000);
  });

  it("never returns zero", () => {
    expect(pixelSize(5000, 0.01).height).toBeGreaterThanOrEqual(1);
  });
});

describe("buildPictureSvg", () => {
  const style = { fontFamily: "Arial", bold: true, color: "#ff0000", background: null };
  const layout = layoutPicture(metrics([[0, 2]]), 14);

  it("has a physical size and a real reflection", () => {
    const svg = buildPictureSvg(["Щука"], layout, "mirror", style);
    expect(svg).toContain('width="43.36mm"');
    expect(svg).toContain("matrix(-1 0 0 1 43.36 0)");
    expect(svg).toContain(">Щука</text>");
    expect(svg).toContain('font-weight="700"');
    expect(svg).not.toContain("<rect");
  });

  it("escapes markup and drops characters XML cannot hold", () => {
    const svg = buildPictureSvg([`a<b>&"c${String.fromCharCode(1)}`], layout, "none", {
      ...style,
      fontFamily: '"x"',
      background: "#ffffff",
    });
    expect(svg).toContain("a&lt;b&gt;&amp;&quot;c</text>");
    expect(svg).toContain('font-family="&quot;x&quot;"');
    expect(svg).toContain('<rect width="43.36"');
  });
});

describe("setPngDpi", () => {
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(
      [...type].map((c) => c.charCodeAt(0)),
      4,
    );
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]);
  const png = (...extra: Uint8Array[]): Uint8Array =>
    new Uint8Array([
      ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      ...chunk("IHDR", ihdr),
      ...extra.flatMap((e) => [...e]),
      ...chunk("IDAT", new Uint8Array(deflateSync(new Uint8Array([0, 0])))),
      ...chunk("IEND", new Uint8Array()),
    ]);
  const types = (bytes: Uint8Array): string[] => {
    const out: string[] = [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let p = 8; p < bytes.length; p += 12 + view.getUint32(p)) {
      const end = p + 8 + view.getUint32(p);
      out.push(String.fromCharCode(...bytes.subarray(p + 4, p + 8)));
      expect(view.getUint32(end)).toBe(crc32(bytes.subarray(p + 4, end)));
    }
    return out;
  };

  it("inserts pHYs with pixels per metre after IHDR and valid checksums", () => {
    const out = setPngDpi(png(), 300);
    expect(types(out)).toEqual(["IHDR", "pHYs", "IDAT", "IEND"]);
    const view = new DataView(out.buffer);
    expect(view.getUint32(33 + 8)).toBe(11811);
    expect(view.getUint32(33 + 12)).toBe(11811);
    expect(out[33 + 16]).toBe(1);
  });

  it("replaces an existing density chunk", () => {
    const old = chunk("pHYs", new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 1]));
    expect(types(setPngDpi(png(old), 150))).toEqual(["IHDR", "pHYs", "IDAT", "IEND"]);
  });

  it("leaves other files alone", () => {
    const jpeg = new Uint8Array(40).fill(0xff);
    expect(setPngDpi(jpeg, 300)).toBe(jpeg);
  });
});
