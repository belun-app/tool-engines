import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROOT_FONT_SIZE,
  buildConversionTable,
  convertCssLength,
  convertCssUnits,
  convertStylesheetPx,
  formatCssLength,
  formatCssNumber,
  isRounded,
  parseCssLength,
  parseFontSize,
} from "./px-to-rem-converter.js";

describe("parseCssLength", () => {
  it("reads a bare number with no unit", () => {
    expect(parseCssLength("24")).toEqual({ ok: true, value: 24, unit: null });
    expect(parseCssLength(" -8 ")).toEqual({ ok: true, value: -8, unit: null });
  });

  it("reads a value pasted with its unit instead of turning it into zero", () => {
    expect(parseCssLength("16px")).toEqual({ ok: true, value: 16, unit: "px" });
    expect(parseCssLength("1.5rem")).toEqual({ ok: true, value: 1.5, unit: "rem" });
    expect(parseCssLength("2 EM")).toEqual({ ok: true, value: 2, unit: "em" });
    expect(parseCssLength("150%")).toEqual({ ok: true, value: 150, unit: "%" });
    expect(parseCssLength("12pt")).toEqual({ ok: true, value: 12, unit: "pt" });
    expect(parseCssLength(".5rem")).toEqual({ ok: true, value: 0.5, unit: "rem" });
  });

  it("reads a decimal comma on a Russian page", () => {
    expect(parseCssLength("1,5rem", "ru")).toEqual({ ok: true, value: 1.5, unit: "rem" });
    expect(parseCssLength("0,875", "ru")).toEqual({ ok: true, value: 0.875, unit: null });
  });

  it("reads e-notation, which CSS allows", () => {
    expect(parseCssLength("1e3")).toEqual({ ok: true, value: 1000, unit: null });
    expect(parseCssLength("1e3px")).toEqual({ ok: true, value: 1000, unit: "px" });
    expect(parseCssLength("2.5E-1rem")).toEqual({ ok: true, value: 0.25, unit: "rem" });
  });

  it("keeps only the value of a pasted declaration", () => {
    expect(parseCssLength("font-size: 18px;")).toEqual({ ok: true, value: 18, unit: "px" });
    expect(parseCssLength("padding:24px !important")).toEqual({
      ok: true,
      value: 24,
      unit: "px",
    });
  });

  it("reports empty, junk and units it cannot convert", () => {
    expect(parseCssLength("")).toEqual({ ok: false, error: "empty" });
    expect(parseCssLength("   ")).toEqual({ ok: false, error: "empty" });
    expect(parseCssLength("abc")).toEqual({ ok: false, error: "invalid" });
    expect(parseCssLength("px")).toEqual({ ok: false, error: "invalid" });
    expect(parseCssLength("16px 24px")).toEqual({ ok: false, error: "invalid" });
    expect(parseCssLength("12vw")).toEqual({ ok: false, error: "unsupported-unit", unit: "vw" });
    expect(parseCssLength("3ch")).toEqual({ ok: false, error: "unsupported-unit", unit: "ch" });
  });
});

describe("parseFontSize", () => {
  it("reads px and a percentage of the 16px browser default", () => {
    expect(parseFontSize("16")).toEqual({ ok: true, px: 16, fromPercent: false });
    expect(parseFontSize("10px")).toEqual({ ok: true, px: 10, fromPercent: false });
    expect(parseFontSize("62.5%")).toEqual({ ok: true, px: 10, fromPercent: true });
    expect(parseFontSize("62,5%", "ru")).toEqual({ ok: true, px: 10, fromPercent: true });
    expect(parseFontSize("125%")).toEqual({ ok: true, px: 20, fromPercent: true });
  });

  it("refuses zero, negative and junk sizes instead of silently using 16", () => {
    expect(parseFontSize("0")).toEqual({ ok: false, error: "not-positive" });
    expect(parseFontSize("-16")).toEqual({ ok: false, error: "not-positive" });
    expect(parseFontSize("abc")).toEqual({ ok: false, error: "invalid" });
    expect(parseFontSize("")).toEqual({ ok: false, error: "empty" });
  });
});

describe("convertCssLength", () => {
  it("converts px at the default 16px root (24px = 1.5rem = 18pt = 150%)", () => {
    expect(DEFAULT_ROOT_FONT_SIZE).toBe(16);
    expect(convertCssLength(24, "px", 16)).toEqual({
      px: 24,
      rem: 1.5,
      em: 1.5,
      pt: 18,
      percent: 150,
    });
  });

  it("computes em and % from the parent font size, not the root", () => {
    const r = convertCssLength(24, "px", 16, 20);
    expect(r?.rem).toBe(1.5);
    expect(r?.em).toBe(1.2);
    expect(r?.percent).toBe(120);
  });

  it("converts every input unit to px", () => {
    expect(convertCssLength(2, "rem", 16)?.px).toBe(32);
    expect(convertCssLength(1.25, "em", 16, 20)?.px).toBe(25);
    expect(convertCssLength(150, "%", 16, 12)?.px).toBe(18);
    expect(convertCssLength(12, "pt", 16)?.px).toBe(16);
  });

  it("uses a 10px root for the 62.5% trick", () => {
    expect(convertCssLength(24, "px", 10)?.rem).toBe(2.4);
  });

  it("handles zero and negative lengths", () => {
    expect(convertCssLength(0, "px", 16)?.rem).toBe(0);
    expect(convertCssLength(-8, "px", 16)?.rem).toBe(-0.5);
  });

  it("returns null for an invalid value or font size", () => {
    expect(convertCssLength(Number.NaN, "px", 16)).toBeNull();
    expect(convertCssLength(10, "px", 0)).toBeNull();
    expect(convertCssLength(10, "px", -16)).toBeNull();
    expect(convertCssLength(10, "px", 16, 0)).toBeNull();
    expect(convertCssLength(Number.POSITIVE_INFINITY, "rem", 16)).toBeNull();
    expect(convertCssLength(1e308, "rem", 16)).toBeNull();
  });
});

describe("convertCssUnits (three-unit form)", () => {
  it("keeps its old results and zeros for invalid input", () => {
    expect(convertCssUnits(24, "px", 16)).toEqual({ px: 24, rem: 1.5, em: 1.5 });
    expect(convertCssUnits(10, "px", 0)).toEqual({ px: 0, rem: 0, em: 0 });
  });
});

describe("buildConversionTable", () => {
  it("builds the default table at 16px", () => {
    const t = buildConversionTable(16);
    expect(t).toHaveLength(23);
    expect(t[0]).toEqual({ px: 1, rem: 0.0625 });
    expect(t.find((r) => r.px === 16)).toEqual({ px: 16, rem: 1 });
    expect(t.at(-1)).toEqual({ px: 128, rem: 8 });
  });

  it("accepts custom values, drops non-finite ones, and rejects a bad root", () => {
    expect(buildConversionTable(10, [5, Number.NaN, 15])).toEqual([
      { px: 5, rem: 0.5 },
      { px: 15, rem: 1.5 },
    ]);
    expect(buildConversionTable(0)).toEqual([]);
    expect(buildConversionTable(Number.NaN)).toEqual([]);
  });
});

describe("formatCssNumber", () => {
  it("keeps five decimals, so 12.5px is the exact 0.78125rem", () => {
    expect(formatCssNumber(12.5 / 16)).toBe("0.78125");
    expect(formatCssNumber(1.5)).toBe("1.5");
    expect(formatCssNumber(2)).toBe("2");
    expect(formatCssNumber(1 / 3)).toBe("0.33333");
    expect(formatCssNumber(1 / 3, 2)).toBe("0.33");
  });

  it("never writes -0 and formats non-finite as 0", () => {
    expect(formatCssNumber(-0.000001)).toBe("0");
    expect(formatCssNumber(Number.NaN)).toBe("0");
    expect(formatCssNumber(Number.POSITIVE_INFINITY)).toBe("0");
  });

  it("adds the unit", () => {
    expect(formatCssLength(0.875, "rem")).toBe("0.875rem");
    expect(formatCssLength(150, "%")).toBe("150%");
  });
});

describe("isRounded", () => {
  it("is true only when digits were cut", () => {
    expect(isRounded(1 / 3)).toBe(true);
    expect(isRounded(12.5 / 16)).toBe(false);
    expect(isRounded(0.1 + 0.2)).toBe(false);
    expect(isRounded(1.5)).toBe(false);
  });
});

describe("convertStylesheetPx", () => {
  const run = (css: string, root = 16, keepHairlines = true) =>
    convertStylesheetPx(css, { rootFontSize: root, keepHairlines });

  it("rewrites px in declaration values", () => {
    const r = run(".card { padding: 24px 16px; margin: -8px 0; font-size: 14px; }");
    expect(r.css).toBe(".card { padding: 1.5rem 1rem; margin: -0.5rem 0; font-size: 0.875rem; }");
    expect(r.converted).toBe(4);
  });

  it("follows the root size", () => {
    expect(run("a{font-size:24px}", 10).css).toBe("a{font-size:2.4rem}");
  });

  it("accepts bare declarations without a selector", () => {
    expect(run("padding: 16px; gap: 8px").css).toBe("padding: 1rem; gap: 0.5rem");
  });

  it("leaves selectors, names, comments, strings and url() alone", () => {
    const css = [
      ".w-10px, a:hover { width: 10px; }",
      ":root { --gap-8px: 8px; }",
      "/* 16px */ b { content: '16px'; background: url(img-16px.png); }",
    ].join("\n");
    const r = run(css);
    expect(r.css).toBe(
      [
        ".w-10px, a:hover { width: 0.625rem; }",
        ":root { --gap-8px: 0.5rem; }",
        "/* 16px */ b { content: '16px'; background: url(img-16px.png); }",
      ].join("\n"),
    );
    expect(r.converted).toBe(2);
  });

  it("keeps px in media and container conditions and counts them", () => {
    const r = run("@media (min-width: 768px) { .a { padding: 32px; } }");
    expect(r.css).toBe("@media (min-width: 768px) { .a { padding: 2rem; } }");
    expect(r.keptInQueries).toBe(1);
    expect(r.converted).toBe(1);
  });

  it("keeps 1px hairlines unless told otherwise", () => {
    const css = "a { border: 1px solid; outline: 0.5px dotted; margin: 0px; }";
    const kept = run(css);
    expect(kept.css).toBe("a { border: 1px solid; outline: 0.5px dotted; margin: 0rem; }");
    expect(kept.keptHairlines).toBe(2);
    expect(run(css, 16, false).css).toBe(
      "a { border: 0.0625rem solid; outline: 0.03125rem dotted; margin: 0rem; }",
    );
  });

  it("handles calc(), uppercase PX, e-notation and nested rules", () => {
    const r = run(".a { width: calc(100% - 32PX); top: 1e1px; &:hover { left: 4px; } }");
    expect(r.css).toBe(
      ".a { width: calc(100% - 2rem); top: 0.625rem; &:hover { left: 0.25rem; } }",
    );
  });

  it("does nothing with an invalid root", () => {
    const r = run("a { width: 16px }", 0);
    expect(r.css).toBe("a { width: 16px }");
    expect(r.converted).toBe(0);
  });

  it("survives unclosed comments and strings", () => {
    expect(run("a { width: 16px; /* open").css).toBe("a { width: 1rem; /* open");
    expect(run("a { content: '16px").css).toBe("a { content: '16px");
  });

  it("converts a large stylesheet quickly", () => {
    const css = ".c { padding: 12px 24px; margin: 0 auto 16px; }\n".repeat(20000);
    const t0 = performance.now();
    const r = run(css);
    expect(r.converted).toBe(60000);
    expect(performance.now() - t0).toBeLessThan(10000);
  });
});
