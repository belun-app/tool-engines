import { describe, expect, it } from "vitest";
import {
  type FixedGridOptions,
  type GridArea,
  areaFromCells,
  autoLayout,
  buildAreaRows,
  buildAutoGrid,
  buildFixedGrid,
  buildTrackTemplate,
  checkAreaName,
  findOverlaps,
  fitAreas,
  nextAreaName,
  parseTrack,
  readingOrder,
} from "./css-grid-generator.js";

const area = (name: string, rowStart: number, colStart: number, rowEnd: number, colEnd: number) =>
  ({ name, rowStart, colStart, rowEnd, colEnd }) satisfies GridArea;

const holyGrail: FixedGridOptions = {
  columns: ["200px", "1fr"],
  rows: ["auto", "1fr", "auto"],
  columnGap: 16,
  rowGap: 16,
  areas: [
    area("header", 1, 1, 2, 3),
    area("sidebar", 2, 1, 3, 2),
    area("main", 2, 2, 3, 3),
    area("footer", 3, 1, 4, 3),
  ],
};

describe("parseTrack", () => {
  it("reads lengths, percentages, fr and keywords", () => {
    expect(parseTrack("240px")).toEqual({ ok: true, css: "240px", flexible: false });
    expect(parseTrack("25%")).toEqual({ ok: true, css: "25%", flexible: false });
    expect(parseTrack("2fr")).toEqual({ ok: true, css: "2fr", flexible: true });
    expect(parseTrack("12.5rem")).toMatchObject({ ok: true, css: "12.5rem" });
    for (const k of ["auto", "min-content", "max-content"]) {
      expect(parseTrack(k)).toMatchObject({ ok: true, css: k });
    }
    expect(parseTrack(" AUTO ")).toMatchObject({ ok: true, css: "auto" });
  });

  it("reads a bare number as fr and a decimal comma as a point", () => {
    expect(parseTrack("2")).toMatchObject({ ok: true, css: "2fr" });
    expect(parseTrack("1,5fr")).toMatchObject({ ok: true, css: "1.5fr" });
    expect(parseTrack("1,5")).toMatchObject({ ok: true, css: "1.5fr" });
    expect(parseTrack("01.50px")).toMatchObject({ ok: true, css: "1.5px" });
    expect(parseTrack("0px")).toMatchObject({ ok: true, css: "0" });
  });

  it("reads minmax() and fit-content()", () => {
    expect(parseTrack("minmax(200px, 1fr)")).toEqual({
      ok: true,
      css: "minmax(200px, 1fr)",
      flexible: true,
    });
    expect(parseTrack("minmax(0,1fr)")).toMatchObject({ ok: true, css: "minmax(0, 1fr)" });
    expect(parseTrack("minmax(auto, 300px)")).toMatchObject({ ok: true, flexible: false });
    expect(parseTrack("fit-content(300px)")).toMatchObject({ ok: true, css: "fit-content(300px)" });
    expect(parseTrack("fit-content(0)")).toMatchObject({ ok: true, css: "fit-content(0)" });
  });

  // Note: calc() and friends are valid CSS, so they must not be called
  // "not a track size"; the tool says it does not evaluate them.
  it("names math functions as valid CSS it does not read", () => {
    for (const t of [
      "calc(100% - 20px)",
      "min(200px, 100%)",
      "max(10rem, 20%)",
      "clamp(100px, 20vw, 300px)",
      "minmax(min(240px, 100%), 1fr)",
      "fit-content(calc(50% - 1rem))",
    ]) {
      expect(parseTrack(t)).toEqual({ ok: false, error: "math" });
    }
    expect(parseTrack("minmax(200px, 1fr)")).toMatchObject({ ok: true });
  });

  // Regression: "-5" became 0fr and "abc", "", "1e3" were ignored silently.
  it("names the problem instead of writing a wrong size", () => {
    expect(parseTrack("-5")).toEqual({ ok: false, error: "negative" });
    expect(parseTrack("-20px")).toEqual({ ok: false, error: "negative" });
    expect(parseTrack("abc")).toEqual({ ok: false, error: "invalid" });
    expect(parseTrack("")).toEqual({ ok: false, error: "empty" });
    expect(parseTrack("   ")).toEqual({ ok: false, error: "empty" });
    expect(parseTrack("1e3")).toEqual({ ok: false, error: "invalid" });
    expect(parseTrack("10furlongs")).toEqual({ ok: false, error: "invalid" });
    expect(parseTrack("minmax(1fr, 200px)")).toEqual({ ok: false, error: "fr-min" });
    expect(parseTrack("minmax(200px)")).toEqual({ ok: false, error: "invalid" });
    expect(parseTrack("minmax(200, 1fr)")).toEqual({ ok: false, error: "invalid" });
    expect(parseTrack("fit-content(1fr)")).toEqual({ ok: false, error: "invalid" });
    expect(parseTrack("fit-content(300)")).toEqual({ ok: false, error: "invalid" });
    expect(parseTrack("1fr 2fr")).toEqual({ ok: false, error: "several" });
    expect(parseTrack("repeat(3, 1fr)")).toEqual({ ok: false, error: "invalid" });
  });
});

describe("buildTrackTemplate", () => {
  it("collapses identical tracks into repeat() and lists the rest", () => {
    expect(buildTrackTemplate(["1fr", "1fr", "1fr"])).toBe("repeat(3, 1fr)");
    expect(buildTrackTemplate(["200px", "1fr"])).toBe("200px 1fr");
    expect(buildTrackTemplate(["1fr"])).toBe("1fr");
    expect(buildTrackTemplate([])).toBe("none");
  });
});

describe("area names", () => {
  it("accepts identifiers in any alphabet and refuses what CSS refuses", () => {
    expect(checkAreaName("header")).toBeNull();
    expect(checkAreaName("main-content_2")).toBeNull();
    expect(checkAreaName("шапка")).toBeNull();
    expect(checkAreaName("")).toBe("name-empty");
    expect(checkAreaName("2col")).toBe("name-digit");
    expect(checkAreaName("--x")).toBe("name-digit");
    expect(checkAreaName("side bar")).toBe("name-invalid");
    expect(checkAreaName("a.b")).toBe("name-invalid");
    expect(checkAreaName("auto")).toBe("name-reserved");
    expect(checkAreaName("Span")).toBe("name-reserved");
  });

  it("gives the first free default name", () => {
    expect(nextAreaName([])).toBe("item1");
    expect(nextAreaName([area("item1", 1, 1, 2, 2), area("Item2", 1, 2, 2, 3)])).toBe("item3");
  });
});

describe("areas on the grid", () => {
  it("makes a rectangle from two clicked cells in any order", () => {
    expect(areaFromCells({ row: 2, col: 3 }, { row: 1, col: 1 })).toEqual({
      rowStart: 1,
      colStart: 1,
      rowEnd: 3,
      colEnd: 4,
    });
  });

  it("finds overlapping areas", () => {
    const list = [area("a", 1, 1, 2, 3)];
    expect(findOverlaps(list, { rowStart: 1, colStart: 2, rowEnd: 2, colEnd: 4 })).toHaveLength(1);
    expect(findOverlaps(list, { rowStart: 1, colStart: 3, rowEnd: 2, colEnd: 4 })).toHaveLength(0);
  });

  it("cuts areas to a smaller grid and drops the ones left outside", () => {
    const result = fitAreas([area("a", 1, 1, 2, 4), area("b", 1, 4, 2, 5)], 2, 1);
    expect(result.areas).toEqual([area("a", 1, 1, 2, 3)]);
    expect(result.clipped).toEqual(["a"]);
    expect(result.removed).toEqual(["b"]);
  });

  it("orders areas by row, then column", () => {
    const order = readingOrder([
      area("c", 2, 1, 3, 2),
      area("b", 1, 2, 2, 3),
      area("a", 1, 1, 2, 2),
    ]);
    expect(order.map((a) => a.name)).toEqual(["a", "b", "c"]);
  });

  it("pads the template-areas rows so the columns line up", () => {
    expect(buildAreaRows(holyGrail.areas ?? [], 2, 3)).toEqual([
      "header  header",
      "sidebar main",
      "footer  footer",
    ]);
    expect(buildAreaRows([area("a", 1, 2, 2, 3)], 3, 1)).toEqual([". a ."]);
  });
});

describe("buildFixedGrid", () => {
  it("writes the plain grid with one div per cell when there are no areas", () => {
    const result = buildFixedGrid({
      columns: ["1fr", "1fr", "1fr"],
      rows: ["1fr", "1fr"],
      columnGap: 12,
      rowGap: 12,
    });
    expect(result.ok).toBe(true);
    expect(result.css).toBe(
      ".grid-container {\n  display: grid;\n  grid-template-columns: repeat(3, 1fr);\n  grid-template-rows: repeat(2, 1fr);\n  gap: 12px;\n}",
    );
    expect(result.html.match(/<div>/g)).toHaveLength(6);
  });

  it("writes named areas, item rules and the matching HTML", () => {
    const result = buildFixedGrid(holyGrail);
    expect(result.css).toContain(
      'grid-template-areas:\n    "header  header"\n    "sidebar main"\n    "footer  footer";',
    );
    expect(result.css).toContain(".sidebar {\n  grid-area: sidebar;\n}");
    expect(result.html).toBe(
      '<div class="grid-container">\n  <div class="header">header</div>\n  <div class="sidebar">sidebar</div>\n  <div class="main">main</div>\n  <div class="footer">footer</div>\n</div>',
    );
  });

  it("writes line numbers as row-start / col-start / row-end / col-end", () => {
    const result = buildFixedGrid({ ...holyGrail, placement: "lines" });
    expect(result.css).not.toContain("grid-template-areas");
    expect(result.css).toContain(".header {\n  grid-area: 1 / 1 / 2 / 3;\n}");
    expect(result.css).toContain(".main {\n  grid-area: 2 / 2 / 3 / 3;\n}");
  });

  // Regression: spans left the declared grid and an extra row appeared. Every item now has
  // an explicit area inside the grid, and nothing is auto-placed next to it.
  it("never places an item outside the declared grid", () => {
    const result = buildFixedGrid({
      columns: ["1fr", "1fr", "1fr"],
      rows: ["1fr", "1fr"],
      columnGap: 0,
      rowGap: 0,
      areas: [area("wide", 1, 1, 2, 3)],
    });
    expect(result.ok).toBe(true);
    expect(result.areaRows).toEqual(["wide wide .", ".    .    ."]);
    expect(result.html.match(/<div class=/g)).toHaveLength(2);
  });

  // Regression: "Column start 5, span 9" on a 3-column grid went into the CSS silently.
  it("refuses an area beyond the grid instead of writing it", () => {
    const result = buildFixedGrid({
      columns: ["1fr", "1fr", "1fr"],
      rows: ["1fr"],
      columnGap: 0,
      rowGap: 0,
      areas: [area("x", 1, 5, 2, 14)],
    });
    expect(result.ok).toBe(false);
    expect(result.css).toBe("");
    expect(result.issues).toEqual([{ code: "area-outside", index: 0, name: "x" }]);
  });

  it("reports bad tracks, names, duplicates and overlaps, and writes no code", () => {
    const result = buildFixedGrid({
      columns: ["1fr", "-5"],
      rows: ["abc"],
      columnGap: 0,
      rowGap: 0,
      areas: [
        area("a", 1, 1, 2, 2),
        area("A", 1, 2, 2, 3),
        area("b", 1, 1, 2, 3),
        area("1x", 1, 1, 2, 2),
      ],
    });
    expect(result.ok).toBe(false);
    expect(result.css).toBe("");
    expect(result.issues).toEqual([
      { code: "track", kind: "column", index: 1, error: "negative" },
      { code: "track", kind: "row", index: 0, error: "invalid" },
      { code: "area-name", index: 1, name: "A", error: "name-duplicate" },
      { code: "area-overlap", index: 2, name: "b", other: "a" },
      { code: "area-name", index: 3, name: "1x", error: "name-digit" },
      { code: "area-overlap", index: 3, name: "1x", other: "a" },
    ]);
  });

  it("refuses more than 12 tracks", () => {
    const result = buildFixedGrid({
      columns: Array(13).fill("1fr"),
      rows: ["1fr"],
      columnGap: 0,
      rowGap: 0,
    });
    expect(result.issues).toEqual([{ code: "count", kind: "column" }]);
  });

  it("writes gaps, alignment and two different gaps", () => {
    const result = buildFixedGrid({
      columns: ["1fr"],
      rows: ["1fr"],
      columnGap: 24,
      rowGap: 8,
      justifyItems: "center",
      alignItems: "end",
    });
    expect(result.css).toContain("gap: 8px 24px;");
    expect(result.css).toContain("justify-items: center;");
    expect(result.css).toContain("align-items: end;");
    const none = buildFixedGrid({ columns: ["1fr"], rows: ["1fr"], columnGap: 0, rowGap: 0 });
    expect(none.css).not.toContain("gap");
  });

  it("stacks areas into one column in a media query", () => {
    const named = buildFixedGrid({ ...holyGrail, stackBelow: 600 });
    expect(named.css).toContain(
      '@media (max-width: 600px) {\n  .grid-container {\n    grid-template-columns: 1fr;\n    grid-template-rows: none;\n    grid-template-areas:\n      "header"\n      "sidebar"\n      "main"\n      "footer";\n  }\n}',
    );
    const lines = buildFixedGrid({ ...holyGrail, placement: "lines", stackBelow: 600 });
    expect(lines.css).toContain(
      ".header,\n  .sidebar,\n  .main,\n  .footer {\n    grid-area: auto;\n  }",
    );
    const off = buildFixedGrid({ ...holyGrail, stackBelow: 0 });
    expect(off.css).not.toContain("@media");
  });

  it("escapes nothing it does not need to and returns nothing for junk", () => {
    expect(buildFixedGrid(null as unknown as FixedGridOptions).ok).toBe(false);
  });
});

describe("buildAutoGrid", () => {
  it("writes the auto-fit recipe with the HTML cards", () => {
    const result = buildAutoGrid({
      repeat: "auto-fit",
      minWidth: 240,
      items: 3,
      columnGap: 16,
      rowGap: 16,
    });
    expect(result.css).toBe(
      ".grid-container {\n  display: grid;\n  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));\n  gap: 16px;\n}",
    );
    expect(result.html.match(/class="card"/g)).toHaveLength(3);
  });

  it("wraps the minimum in min() when asked and writes auto-fill", () => {
    const result = buildAutoGrid({
      repeat: "auto-fill",
      minWidth: 240,
      items: 3,
      columnGap: 16,
      rowGap: 16,
      guard: true,
    });
    expect(result.columnTemplate).toBe("repeat(auto-fill, minmax(min(240px, 100%), 1fr))");
  });

  it("refuses widths and counts out of range", () => {
    const result = buildAutoGrid({
      repeat: "auto-fit",
      minWidth: 5,
      items: 0,
      columnGap: 0,
      rowGap: 0,
    });
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => i.code)).toEqual(["min-width", "items"]);
  });
});

describe("autoLayout", () => {
  it("counts columns the way the spec does", () => {
    // (1000 + 16) / (240 + 16) = 3.97 → 3 columns of (1000 - 32) / 3.
    expect(autoLayout(1000, 240, 16, 12, "auto-fit")).toEqual({
      tracks: 3,
      filled: 3,
      columns: 3,
      cardWidth: 322.67,
      rows: 4,
      overflow: false,
    });
    expect(autoLayout(1040, 240, 16, 12, "auto-fit").tracks).toBe(4);
  });

  it("auto-fit stretches few cards, auto-fill keeps the empty tracks", () => {
    expect(autoLayout(1200, 240, 16, 2, "auto-fit").cardWidth).toBe(592);
    const fill = autoLayout(1200, 240, 16, 2, "auto-fill");
    expect(fill.tracks).toBe(4);
    expect(fill.cardWidth).toBe(288);
  });

  // Regression: the summary printed `tracks` for auto-fit, so 2 cards at 960 px
  // read "3 columns of 472 px" while the preview showed 2 columns of 472 px.
  it("counts the visible columns: auto-fit drops the collapsed tracks, auto-fill keeps them", () => {
    expect(autoLayout(960, 240, 16, 2, "auto-fit")).toMatchObject({
      tracks: 3,
      filled: 2,
      columns: 2,
      cardWidth: 472,
      rows: 1,
    });
    expect(autoLayout(1200, 240, 16, 1, "auto-fit")).toMatchObject({
      tracks: 4,
      columns: 1,
      cardWidth: 1200,
    });
    expect(autoLayout(960, 240, 16, 2, "auto-fill")).toMatchObject({ tracks: 3, columns: 3 });
    expect(autoLayout(960, 240, 16, 8, "auto-fit")).toMatchObject({ tracks: 3, columns: 3 });
  });

  it("overflows a narrow container without the min() guard", () => {
    expect(autoLayout(200, 240, 16, 3, "auto-fit")).toMatchObject({ tracks: 1, overflow: true });
    expect(autoLayout(200, 240, 16, 3, "auto-fit", true)).toMatchObject({
      tracks: 1,
      cardWidth: 200,
      overflow: false,
    });
  });
});
