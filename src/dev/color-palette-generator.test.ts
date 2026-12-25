import { describe, expect, it } from "vitest";
import { contrastRatio, parseColor } from "./color-contrast-checker.js";
import {
  DARK_TEXT,
  LIGHT_TEXT,
  SCHEMES,
  SCHEME_OFFSETS,
  type Scheme,
  exportPalette,
  generatePalette,
  monoDarkerCount,
  paletteQuery,
  randomBaseHex,
  readPaletteQuery,
  textColorFor,
  tintShadeScale,
} from "./color-palette-generator.js";

const hexes = (input: string, scheme: Scheme) =>
  generatePalette(input, scheme).colors.map((c) => c.hex);

describe("generatePalette: hue schemes", () => {
  it("lists the seven schemes", () => {
    expect([...SCHEMES]).toEqual([
      "complementary",
      "split-complementary",
      "analogous",
      "triadic",
      "square",
      "tetradic",
      "monochromatic",
    ]);
  });

  it("rotates the hue of pure red", () => {
    expect(hexes("#ff0000", "complementary")).toEqual(["#ff0000", "#00ffff"]);
    // 150° -> (0, 255, 127.5) ; 210° -> (0, 127.5, 255)
    expect(hexes("#ff0000", "split-complementary")).toEqual(["#ff0000", "#00ff80", "#0080ff"]);
    expect(hexes("#ff0000", "analogous")).toEqual(["#ff0080", "#ff0000", "#ff8000"]);
    expect(hexes("#ff0000", "triadic")).toEqual(["#ff0000", "#00ff00", "#0000ff"]);
    expect(hexes("#ff0000", "square")).toEqual(["#ff0000", "#80ff00", "#00ffff", "#8000ff"]);
    // Tetradic is the rectangle: 0°, 60°, 180°, 240° (two complementary pairs).
    expect(hexes("#ff0000", "tetradic")).toEqual(["#ff0000", "#ffff00", "#00ffff", "#0000ff"]);
  });

  it("gives the default blue's harmonies used on the page", () => {
    expect(hexes("#3b82f6", "complementary")).toEqual(["#3b82f6", "#f6af3b"]);
    // Triadic of a mid blue is pink and lime green, no yellow.
    expect(hexes("#3b82f6", "triadic")).toEqual(["#3b82f6", "#f63b82", "#82f63b"]);
  });

  it("keeps the base swatch exactly as typed, whatever the rounding of HSL", () => {
    for (const hex of ["#3b82f6", "#123456", "#fedcba", "#010203", "#7f7f80"]) {
      for (const scheme of SCHEMES) {
        const r = generatePalette(hex, scheme);
        const base = r.colors.filter((c) => c.isBase);
        expect(base, `${hex} ${scheme}`).toHaveLength(1);
        expect(base[0].hex).toBe(hex);
      }
    }
  });

  it("returns a gray base alone for hue schemes, flagged gray", () => {
    for (const scheme of SCHEMES.filter((s) => s !== "monochromatic")) {
      const r = generatePalette("#808080", scheme);
      expect(r.gray).toBe("exact");
      expect(r.colors.map((c) => c.hex)).toEqual(["#808080"]);
      expect(r.merged).toBe(SCHEME_OFFSETS[scheme].length - 1);
    }
    expect(generatePalette("#000", "square").colors.map((c) => c.hex)).toEqual(["#000000"]);
    expect(generatePalette("#808080", "monochromatic").gray).toBe("none");
    expect(generatePalette("#3b82f6", "square").gray).toBe("none");
  });

  it("flags a nearly gray base and never repeats a swatch", () => {
    expect(generatePalette("#808081", "square").gray).toBe("near");
    expect(generatePalette("#7a8086", "square").gray).toBe("near");
    expect(generatePalette("#7a8087", "square").gray).toBe("none");
    for (let i = 0; i < 4096; i += 7) {
      const hex = `#${(i * 4099).toString(16).padStart(6, "0").slice(-6)}`;
      for (const scheme of SCHEMES) {
        const r = generatePalette(hex, scheme);
        const list = r.colors.map((c) => c.hex);
        expect(new Set(list).size, `${hex} ${scheme}`).toBe(list.length);
        expect(list.length + r.merged).toBe(
          scheme === "monochromatic" ? 5 : SCHEME_OFFSETS[scheme].length,
        );
      }
    }
  });

  it("falls back to complementary for an unknown scheme", () => {
    const r = generatePalette("#ff0000", "rainbow");
    expect(r.scheme).toBe("complementary");
    expect(r.colors).toHaveLength(2);
  });
});

describe("generatePalette: monochromatic", () => {
  it("steps lightness 15 points around a mid base", () => {
    const r = generatePalette("f00", "monochromatic");
    expect(r.colors.map((c) => c.hsl)).toEqual([
      "hsl(0, 100%, 20%)",
      "hsl(0, 100%, 35%)",
      "hsl(0, 100%, 50%)",
      "hsl(0, 100%, 65%)",
      "hsl(0, 100%, 80%)",
    ]);
    expect(r.colors[0].hex).toBe("#660000");
    expect(r.colors[4].hex).toBe("#ff9999");
  });

  it("keeps black and white and gives five different swatches", () => {
    expect(hexes("#000000", "monochromatic")).toEqual([
      "#000000",
      "#262626",
      "#4d4d4d",
      "#737373",
      "#999999",
    ]);
    expect(hexes("#ffffff", "monochromatic")).toEqual([
      "#666666",
      "#8c8c8c",
      "#b3b3b3",
      "#d9d9d9",
      "#ffffff",
    ]);
  });

  it("never repeats a swatch and keeps generated ones in 5-95% lightness", () => {
    for (let v = 0; v <= 255; v += 5) {
      const hex = `#${v.toString(16).padStart(2, "0").repeat(2)}ff`;
      const r = generatePalette(hex, "monochromatic");
      const list = r.colors.map((c) => c.hex);
      expect(new Set(list).size, hex).toBe(5);
      expect(list).toContain(hex);
    }
    for (let l = 0; l <= 1.0001; l += 0.01) {
      const d = monoDarkerCount(l);
      if (d > 0) expect(l - d * 0.15).toBeGreaterThanOrEqual(0.05 - 1e-9);
      if (d < 4) expect(l + (4 - d) * 0.15).toBeLessThanOrEqual(0.95 + 1e-9);
    }
  });
});

describe("generatePalette: input", () => {
  it("reads rgb(), hsl(), names and HEX with alpha", () => {
    expect(generatePalette("rgb(255,0,0)", "complementary").baseHex).toBe("#ff0000");
    expect(generatePalette("hsl(217 91% 60%)", "complementary").baseHex).toBe("#3c83f6");
    expect(generatePalette("red", "complementary").baseHex).toBe("#ff0000");
    expect(generatePalette("RebeccaPurple", "complementary").baseHex).toBe("#663399");
    const a = generatePalette("#3b82f680", "complementary");
    expect(a.valid).toBe(true);
    expect(a.baseHex).toBe("#3b82f6");
    expect(a.alpha).toBeCloseTo(128 / 255, 10);
    expect(generatePalette("#3b82f6", "complementary").alpha).toBe(1);
  });

  it("names the error instead of returning a palette", () => {
    expect(generatePalette("", "triadic")).toMatchObject({ valid: false, error: "empty" });
    expect(generatePalette("   ", "triadic").error).toBe("empty");
    for (const bad of ["#12", "#gggggg", "#12345", "rgb(256,0,0)", "oklch(0.6 0.2 250)", "blu"]) {
      const r = generatePalette(bad, "triadic");
      expect(r, bad).toMatchObject({ valid: false, error: "invalid", colors: [] });
    }
    expect(generatePalette("transparent", "triadic").error).toBe("transparent");
    expect(generatePalette("#0000", "triadic").error).toBe("transparent");
    expect(generatePalette(`#${"f".repeat(100)}`, "triadic").error).toBe("invalid");
  });
});

describe("swatch details", () => {
  it("returns rgb/hsl strings and WCAG luminance", () => {
    const c = generatePalette("#0000ff", "complementary").colors[0];
    expect(c.rgb).toBe("rgb(0, 0, 255)");
    expect(c.hsl).toBe("hsl(240, 100%, 50%)");
    expect(c.luminance).toBeCloseTo(0.0722, 10);
  });

  it("picks the label colour with the better contrast", () => {
    // White text on #3b82f6 is 3.68:1, dark text 4.6:1: the old luminance > 0.4 rule chose white.
    expect(textColorFor({ r: 0x3b, g: 0x82, b: 0xf6 })).toBe(DARK_TEXT);
    expect(textColorFor({ r: 0x80, g: 0x80, b: 0x80 })).toBe(DARK_TEXT);
    expect(textColorFor({ r: 0xa6, g: 0xa6, b: 0xa6 })).toBe(DARK_TEXT);
    expect(textColorFor({ r: 0x1e, g: 0x3a, b: 0x8a })).toBe(LIGHT_TEXT);
    expect(textColorFor({ r: 0, g: 0, b: 0 })).toBe(LIGHT_TEXT);
    // The chosen label is never the worse of the two, and with these two text colours the
    // better one is always above 4:1 (the worst case is a colour where both are equal).
    const light = parseColor(LIGHT_TEXT);
    const dark = parseColor(DARK_TEXT);
    if (!light || !dark) throw new Error("parse");
    for (const scheme of SCHEMES) {
      for (const c of generatePalette("#3b82f6", scheme).colors) {
        const bg = parseColor(c.hex);
        if (!bg) throw new Error("parse");
        const chosen = contrastRatio(c.text === DARK_TEXT ? dark : light, bg);
        const other = contrastRatio(c.text === DARK_TEXT ? light : dark, bg);
        expect(chosen, `${scheme} ${c.hex}`).toBeGreaterThanOrEqual(other);
        expect(chosen).toBeGreaterThan(4);
      }
    }
  });

  it("builds tints and shades 100-900 with the colour at 500", () => {
    const scale = tintShadeScale({ r: 255, g: 0, b: 0 });
    expect(scale.map((s) => s.step)).toEqual([100, 200, 300, 400, 500, 600, 700, 800, 900]);
    expect(scale.map((s) => s.hex)).toEqual([
      "#ffcccc",
      "#ff9999",
      "#ff6666",
      "#ff3333",
      "#ff0000",
      "#cc0000",
      "#990000",
      "#660000",
      "#330000",
    ]);
    const swatch = generatePalette("#3b82f6", "complementary").colors[1];
    expect(swatch.scale[4].hex).toBe(swatch.hex);
  });
});

describe("exportPalette", () => {
  const colors = generatePalette("#ff0000", "complementary").colors;

  it("writes CSS custom properties", () => {
    expect(exportPalette(colors, "css", false)).toBe(
      ":root {\n  --palette-1: #ff0000;\n  --palette-2: #00ffff;\n}",
    );
    const withScale = exportPalette(colors, "css", true);
    expect(withScale).toContain("  --palette-1-100: #ffcccc;\n");
    expect(withScale).toContain("  --palette-2-900: #003333;\n");
    expect(withScale.split("\n")).toHaveLength(2 + 2 * 10);
  });

  it("writes SCSS, a Tailwind v4 theme and Tailwind v3 JSON", () => {
    expect(exportPalette(colors, "scss", false)).toBe("$palette-1: #ff0000;\n$palette-2: #00ffff;");
    expect(exportPalette(colors, "tailwind", false)).toBe(
      "@theme {\n  --color-palette-1: #ff0000;\n  --color-palette-2: #00ffff;\n}",
    );
    expect(JSON.parse(exportPalette(colors, "json", false))).toEqual({
      "palette-1": "#ff0000",
      "palette-2": "#00ffff",
    });
    const json = JSON.parse(exportPalette(colors, "json", true));
    expect(json["palette-1"].DEFAULT).toBe("#ff0000");
    expect(json["palette-1"]["100"]).toBe("#ffcccc");
    expect(Object.keys(json["palette-2"])).toHaveLength(10);
  });
});

describe("random base and share link", () => {
  it("makes a saturated mid-light base from the random source", () => {
    // h = 0, s = 45%, l = 35%
    expect(randomBaseHex(() => 0)).toBe("#813131");
    let seed = 1;
    const rng = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 200; i++) {
      const hex = randomBaseHex(rng);
      const r = generatePalette(hex, "complementary");
      expect(r.valid).toBe(true);
      expect(r.gray).toBe("none");
    }
  });

  it("round-trips the colour and scheme through the query string", () => {
    expect(paletteQuery("#3b82f6", "triadic")).toBe("?color=3b82f6&scheme=triadic");
    expect(readPaletteQuery("?color=3b82f6&scheme=triadic")).toEqual({
      color: "#3b82f6",
      scheme: "triadic",
    });
    const q = paletteQuery("rgb(10, 20, 30)", "square");
    expect(readPaletteQuery(q)).toEqual({ color: "rgb(10, 20, 30)", scheme: "square" });
    expect(readPaletteQuery("?color=nonsense&scheme=rainbow")).toEqual({});
    expect(readPaletteQuery("")).toEqual({});
  });
});
