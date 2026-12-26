import { describe, expect, it } from "vitest";
import {
  NAME_MAX_LENGTH,
  PHOTO_MAX_SIDE,
  SIGNATURE_FONTS,
  SignaturePad,
  type SignatureStroke,
  checkSignatureName,
  clampPoint,
  cleanStroke,
  extractInk,
  fitWithin,
  padBox,
  signatureBounds,
  signatureFileName,
  signatureStats,
  strokeToPathData,
  strokesToSvg,
  typedLayout,
} from "./online-signature.js";

// Pointer capture and canvas painting are in the mount; geometry and SVG export are here.

const stroke = (points: [number, number][], width = 2, color = "#000"): SignatureStroke => ({
  points: points.map(([x, y]) => ({ x, y })),
  color,
  width,
});

describe("cleanStroke", () => {
  it("drops non-finite points and points closer than minDistance", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 0.5, y: 0 }, // 0.5 < 0.6 from the previous kept point
      { x: 1, y: 0 },
      { x: Number.NaN, y: 1 },
      { x: 1, y: Number.POSITIVE_INFINITY },
    ];
    expect(cleanStroke(pts)).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ]);
  });

  it("returns [] for non-arrays", () => {
    expect(cleanStroke(null as unknown as [])).toEqual([]);
  });
});

describe("strokeToPathData", () => {
  it("returns an empty path for no points", () => {
    expect(strokeToPathData([])).toBe("");
  });

  it("draws a dot for a single point as a tiny line", () => {
    expect(strokeToPathData([{ x: 1, y: 2 }])).toBe("M 1 2 L 1.01 2");
  });

  it("draws a straight line for two points", () => {
    expect(
      strokeToPathData([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ]),
    ).toBe("M 0 0 L 10 0");
  });

  it("joins three+ points with quadratic curves through midpoints", () => {
    // control (10,0), end at midpoint of (10,0)-(10,10) = (10,5), then line to (10,10)
    expect(
      strokeToPathData(
        stroke([
          [0, 0],
          [10, 0],
          [10, 10],
        ]).points,
      ),
    ).toBe("M 0 0 Q 10 0 10 5 L 10 10");
  });

  it("rounds to the requested precision", () => {
    expect(
      strokeToPathData(
        [
          { x: 1.23456, y: 0 },
          { x: 2, y: 2.98765 },
        ],
        2,
      ),
    ).toBe("M 1.23 0 L 2 2.99");
  });
});

describe("signatureBounds", () => {
  it("grows the box by half the pen width plus padding", () => {
    // points (10,10)-(20,30), half width 2 -> (8,8)-(22,32)
    expect(
      signatureBounds([
        stroke(
          [
            [10, 10],
            [20, 30],
          ],
          4,
        ),
      ]),
    ).toEqual({
      x: 8,
      y: 8,
      width: 14,
      height: 24,
      empty: false,
    });
    expect(
      signatureBounds(
        [
          stroke(
            [
              [10, 10],
              [20, 30],
            ],
            4,
          ),
        ],
        1,
      ),
    ).toEqual({
      x: 7,
      y: 7,
      width: 16,
      height: 26,
      empty: false,
    });
  });

  it("reports empty when there is no finite point", () => {
    expect(signatureBounds([])).toMatchObject({ empty: true, width: 0, height: 0 });
    expect(signatureBounds([stroke([[Number.NaN, 1]])]).empty).toBe(true);
  });

  it("never returns a zero-size box for a single zero-width dot", () => {
    expect(signatureBounds([stroke([[5, 5]], 0)])).toMatchObject({ width: 1, height: 1 });
  });
});

describe("signatureStats", () => {
  it("counts drawn strokes and finite points", () => {
    expect(
      signatureStats([
        stroke([]),
        stroke([
          [1, 1],
          [2, 2],
        ]),
        stroke([[Number.NaN, 0]]),
      ]),
    ).toEqual({ strokes: 1, points: 2, empty: false });
    expect(signatureStats([])).toEqual({ strokes: 0, points: 0, empty: true });
  });
});

describe("strokesToSvg", () => {
  it("exports the whole canvas by default without a background", () => {
    const svg = strokesToSvg(
      [
        stroke(
          [
            [0, 0],
            [10, 0],
          ],
          3,
          "#123456",
        ),
      ],
      300,
      150,
    );
    expect(svg).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150" viewBox="0 0 300 150">' +
        '<path d="M 0 0 L 10 0" fill="none" stroke="#123456" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
        "</svg>",
    );
  });

  it("trims to the ink with padding and draws a background rect", () => {
    // ink (10,10)-(20,30) width 4 -> (8,8)-(22,32), padding 8 -> x=0 y=0 w=30 h=40
    const svg = strokesToSvg(
      [
        stroke(
          [
            [10, 10],
            [20, 30],
          ],
          4,
        ),
      ],
      300,
      150,
      {
        trim: true,
        background: "#fff",
      },
    );
    expect(svg).toContain('viewBox="0 0 30 40"');
    expect(svg).toContain('<rect x="0" y="0" width="30" height="40" fill="#fff"/>');
  });

  it("escapes attribute values", () => {
    const svg = strokesToSvg([stroke([[0, 0]], 1, '"><script>')], 10, 10, {
      background: "a&b",
    });
    expect(svg).not.toContain("<script>");
    expect(svg).toContain('stroke="&quot;&gt;&lt;script&gt;"');
    expect(svg).toContain('fill="a&amp;b"');
  });

  it("falls back to the full canvas when trimming an empty signature", () => {
    expect(strokesToSvg([], 200, 100, { trim: true })).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"></svg>',
    );
  });

  it("omits the rect for a transparent background and clamps bad widths", () => {
    const svg = strokesToSvg(
      [
        stroke(
          [
            [0, 0],
            [1, 1],
          ],
          Number.NaN,
        ),
      ],
      10,
      10,
      {
        background: "transparent",
      },
    );
    expect(svg).not.toContain("<rect");
    expect(svg).toContain('stroke-width="1"');
  });
});

describe("signatureFileName", () => {
  it("uses the ISO date and a lower-case extension without a dot", () => {
    expect(signatureFileName(".PNG", "2026-08-06T10:00:00.000Z")).toBe("signature-2026-08-06.png");
    expect(signatureFileName("svg", "2026-01-02")).toBe("signature-2026-01-02.svg");
    expect(signatureFileName("", "2026-01-02")).toBe("signature-2026-01-02.png");
  });
});

const pen = { color: "#111827", width: 4 };

describe("SignaturePad", () => {
  it("records nothing outside the area: a stroke dragged out and back stays inside", () => {
    const pad = new SignaturePad(300, 100);
    pad.down({ x: 50, y: 50 }, pen);
    pad.move({ x: 60, y: 80 });
    pad.move({ x: 70, y: 160 }); // below the box
    pad.move({ x: 90, y: 300 });
    pad.move({ x: 120, y: 90 }); // back inside
    pad.move({ x: 140, y: 60 });
    pad.up();
    const ys = pad.strokes.flatMap((s) => s.points.map((p) => p.y));
    expect(Math.max(...ys)).toBeLessThanOrEqual(100);
    const b = signatureBounds(pad.strokes, 0);
    expect(b.y + b.height).toBeLessThanOrEqual(100 + pen.width / 2);
    // the part before leaving ends on the edge; the part after re-entry is a new stroke
    expect(pad.strokes).toHaveLength(2);
    expect(pad.strokes[0].points.at(-1)).toEqual({ x: 70, y: 100 });
    expect(pad.strokes[1].points[0]).toEqual({ x: 120, y: 90 });
  });

  it("undo removes every stroke of the last pen-down", () => {
    const pad = new SignaturePad(300, 100);
    pad.down({ x: 10, y: 10 }, pen);
    pad.move({ x: 40, y: 10 });
    pad.up();
    pad.down({ x: 50, y: 50 }, pen);
    pad.move({ x: 50, y: 150 });
    pad.move({ x: 60, y: 50 });
    pad.move({ x: 80, y: 50 });
    pad.up();
    expect(pad.strokes).toHaveLength(3);
    pad.undo();
    expect(pad.strokes).toHaveLength(1);
    pad.undo();
    expect(pad.strokes).toHaveLength(0);
    pad.undo();
    expect(pad.strokes).toHaveLength(0);
  });

  it("starts a stroke only when the pen enters the area", () => {
    const pad = new SignaturePad(100, 100);
    pad.down({ x: -10, y: 50 }, pen);
    expect(pad.strokes).toHaveLength(0);
    expect(pad.move({ x: -5, y: 50 })).toBe(false);
    expect(pad.move({ x: 5, y: 50 })).toBe(true);
    expect(pad.strokes).toHaveLength(1);
  });

  it("keeps a single tap as a dot and ignores moves without a pen", () => {
    const pad = new SignaturePad(100, 100);
    expect(pad.move({ x: 5, y: 5 })).toBe(false);
    pad.down({ x: 20, y: 20 }, pen);
    pad.up();
    expect(pad.strokes).toHaveLength(1);
    expect(pad.strokes[0].points).toEqual([{ x: 20, y: 20 }]);
  });

  it("scales the drawing to fit a resized area", () => {
    const pad = new SignaturePad(600, 200);
    pad.down({ x: 600, y: 200 }, pen);
    pad.move({ x: 300, y: 100 });
    pad.up();
    pad.resize(300, 150); // k = min(0.5, 0.75)
    expect(pad.strokes[0].points[0]).toEqual({ x: 300, y: 100 });
    expect(pad.strokes[0].width).toBe(2);
    expect(pad.size).toEqual({ width: 300, height: 150 });
  });
});

describe("clampPoint", () => {
  it("moves outside points onto the nearest edge", () => {
    expect(clampPoint({ x: -4, y: 120 }, 100, 80)).toEqual({ x: 0, y: 80 });
    expect(clampPoint({ x: 40, y: 30 }, 100, 80)).toEqual({ x: 40, y: 30 });
  });
});

describe("checkSignatureName", () => {
  it("trims and collapses spaces", () => {
    expect(checkSignatureName("  Anna \t  Smith ")).toEqual({ ok: true, text: "Anna Smith" });
  });

  it("accepts Russian names with ё and Latin accents", () => {
    expect(checkSignatureName("Пётр Иванов").ok).toBe(true);
    expect(checkSignatureName("Zoë Müller-Lüdenscheidt").ok).toBe(true);
  });

  it("reports an empty name", () => {
    expect(checkSignatureName("   ")).toMatchObject({ ok: false, reason: "empty" });
  });

  it("reports a name longer than the limit in characters, not UTF-16 units", () => {
    const long = "я".repeat(NAME_MAX_LENGTH + 1);
    expect(checkSignatureName(long)).toMatchObject({
      ok: false,
      reason: "too-long",
      length: NAME_MAX_LENGTH + 1,
    });
    expect(checkSignatureName("я".repeat(NAME_MAX_LENGTH)).ok).toBe(true);
  });

  it("lists each letter the handwriting fonts cannot draw once", () => {
    expect(checkSignatureName("Łukasz Łoś 王😀")).toEqual({
      ok: false,
      reason: "unsupported",
      text: "Łukasz Łoś 王😀",
      chars: ["Ł", "ś", "王", "😀"],
    });
  });

  it("has four fonts, each with a latin and a cyrillic file", () => {
    expect(SIGNATURE_FONTS).toHaveLength(4);
    for (const f of SIGNATURE_FONTS) {
      expect(f.latin).toMatch(/-latin\.woff2$/);
      expect(f.cyrillic).toMatch(/-cyrillic\.woff2$/);
    }
  });
});

describe("typedLayout", () => {
  it("fits the whole ink box, swashes left of the origin included", () => {
    expect(typedLayout({ left: 10, right: 200, ascent: 60, descent: 20 }, 12)).toEqual({
      width: 234,
      height: 104,
      x: 22,
      y: 72,
    });
  });

  it("survives missing metrics", () => {
    const r = typedLayout({ left: Number.NaN, right: 0, ascent: 0, descent: 0 }, 5);
    expect(r).toEqual({ width: 11, height: 11, x: 5, y: 5 });
  });
});

describe("fitWithin", () => {
  it("scales big photos down to the working size and leaves small ones", () => {
    expect(fitWithin(4800, 3600)).toEqual({ width: PHOTO_MAX_SIDE, height: 1800, scale: 0.5 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600, scale: 1 });
  });
});

/** RGBA image: paper(x, y) gives the paper grey; ink(x, y) marks pen pixels. */
function photo(
  w: number,
  h: number,
  paper: (x: number, y: number) => number,
  ink: (x: number, y: number) => [number, number, number] | null,
): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const c = ink(x, y);
      const p = paper(x, y);
      d[o] = c ? c[0] : p;
      d[o + 1] = c ? c[1] : p;
      d[o + 2] = c ? c[2] : p;
      d[o + 3] = 255;
    }
  }
  return d;
}

const alphaAt = (d: Uint8ClampedArray, w: number, x: number, y: number) => d[(y * w + x) * 4 + 3];

describe("extractInk", () => {
  const W = 200;
  const H = 100;
  // a 4 px wide horizontal pen line at y 48..51 from x 20 to 179
  const line = (x: number, y: number) => x >= 20 && x < 180 && y >= 48 && y < 52;

  it("keeps the ink opaque and makes shadowed paper transparent", () => {
    // paper darkens from 235 on the left to 150 on the right (a shadow across the sheet)
    const src = photo(
      W,
      H,
      (x) => Math.round(235 - (85 * x) / (W - 1)),
      (x, y) => (line(x, y) ? [30, 30, 30] : null),
    );
    const r = extractInk(src, W, H);
    expect(alphaAt(r.data, W, 100, 50)).toBe(255);
    expect(alphaAt(r.data, W, 190, 50)).toBe(255 - 255); // dark paper at the right edge
    expect(alphaAt(r.data, W, 195, 10)).toBe(0);
    expect(alphaAt(r.data, W, 5, 90)).toBe(0);
    expect(r.bounds).toEqual({ x: 20, y: 48, width: 160, height: 4 });
    expect(r.inkShare).toBeCloseTo((160 * 4) / (W * H), 3);
  });

  it("drops dust specks but keeps a pen dot", () => {
    const src = photo(
      W,
      H,
      () => 230,
      (x, y) =>
        line(x, y) || // the line
        (x >= 100 && x < 104 && y >= 20 && y < 24) || // a 4×4 dot over an i
        (x === 10 && y === 90) // one dark pixel of dust
          ? [20, 20, 20]
          : null,
    );
    const r = extractInk(src, W, H);
    expect(r.specks).toBe(1);
    expect(alphaAt(r.data, W, 10, 90)).toBe(0);
    expect(alphaAt(r.data, W, 101, 21)).toBe(255);
    expect(r.bounds).toEqual({ x: 20, y: 20, width: 160, height: 32 });
  });

  it("keeps the blue of a ballpoint, corrected for the paper colour", () => {
    // warm paper (230, 220, 200) and blue ink (40, 60, 150)
    const src = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const x = i % W;
      const y = (i - x) / W;
      const c = line(x, y) ? [40, 60, 150] : [230, 220, 200];
      src.set([...c, 255], i * 4);
    }
    const r = extractInk(src, W, H);
    const o = (50 * W + 100) * 4;
    expect(Array.from(r.data.slice(o, o + 4))).toEqual([44, 70, 191, 255]);
  });

  it("paints the ink in the chosen colour", () => {
    const src = photo(
      W,
      H,
      () => 230,
      (x, y) => (line(x, y) ? [30, 30, 30] : null),
    );
    const r = extractInk(src, W, H, { color: "#1e3a8a" });
    const o = (50 * W + 100) * 4;
    expect(Array.from(r.data.slice(o, o + 4))).toEqual([0x1e, 0x3a, 0x8a, 255]);
  });

  it("keeps faint pencil only at a higher sensitivity", () => {
    // light grey pencil: 25 % darker than the paper
    const src = photo(
      W,
      H,
      () => 220,
      (x, y) => (line(x, y) ? [165, 165, 165] : null),
    );
    expect(extractInk(src, W, H, { sensitivity: 0 }).bounds).toBeNull();
    expect(alphaAt(extractInk(src, W, H, { sensitivity: 100 }).data, W, 100, 50)).toBe(255);
  });

  it("treats transparent pixels as paper", () => {
    const src = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const x = i % W;
      const y = (i - x) / W;
      if (line(x, y)) src.set([0, 0, 0, 255], i * 4);
    }
    const r = extractInk(src, W, H);
    expect(r.bounds).toEqual({ x: 20, y: 48, width: 160, height: 4 });
    expect(alphaAt(r.data, W, 0, 0)).toBe(0);
  });

  it("finds nothing on blank paper or a too-short buffer", () => {
    expect(
      extractInk(
        photo(
          W,
          H,
          () => 240,
          () => null,
        ),
        W,
        H,
      ).bounds,
    ).toBeNull();
    expect(extractInk(new Uint8ClampedArray(8), W, H).bounds).toBeNull();
  });
});

describe("padBox", () => {
  it("grows the box and keeps it inside the picture", () => {
    expect(padBox({ x: 5, y: 40, width: 50, height: 10 }, 100, 60, 10)).toEqual({
      x: 0,
      y: 30,
      width: 65,
      height: 30,
    });
  });
});
