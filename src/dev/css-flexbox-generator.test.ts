import { describe, expect, it } from "vitest";
import {
  type FlexLayout,
  type FlexLayoutInput,
  MAX_ITEMS,
  MAX_TEXT,
  PRESET_IDS,
  buildFlexbox,
  decodeLayout,
  defaultLayout,
  encodeLayout,
  itemLabel,
  normalizeItem,
  normalizeLayout,
  presetLayout,
} from "./css-flexbox-generator.js";

const noteCodes = (input: FlexLayoutInput) => buildFlexbox(input).notes.map((n) => n.code);

describe("container rule", () => {
  it("prints only what differs from the CSS initial values", () => {
    expect(buildFlexbox(defaultLayout()).css).toBe(
      ".flex-container {\n  display: flex;\n  gap: 12px;\n}",
    );
    expect(buildFlexbox({ rowGap: 0, columnGap: 0 }).css).toBe(
      ".flex-container {\n  display: flex;\n}",
    );
  });

  it("prints the defaults on request", () => {
    expect(buildFlexbox({ rowGap: 0, columnGap: 0 }, { showDefaults: true }).container).toEqual({
      selector: ".flex-container",
      declarations: [
        "display: flex;",
        "flex-direction: row;",
        "flex-wrap: nowrap;",
        "justify-content: flex-start;",
        "align-items: stretch;",
        "align-content: stretch;",
        "gap: 0;",
      ],
    });
  });

  it("prints every non-default container property", () => {
    expect(
      buildFlexbox({
        display: "inline-flex",
        direction: "column-reverse",
        wrap: "wrap-reverse",
        justify: "space-between",
        align: "baseline",
        alignContent: "space-evenly",
        rowGap: 8,
        columnGap: 24,
        height: 240,
        includeHeight: true,
      }).container.declarations,
    ).toEqual([
      "display: inline-flex;",
      "flex-direction: column-reverse;",
      "flex-wrap: wrap-reverse;",
      "justify-content: space-between;",
      "align-items: baseline;",
      "align-content: space-evenly;",
      "gap: 8px 24px;",
      "height: 240px;",
    ]);
  });

  it("writes row-gap before column-gap and keeps a zero", () => {
    expect(buildFlexbox({ rowGap: 0, columnGap: 10 }).css).toContain("gap: 0 10px;");
    expect(buildFlexbox({ rowGap: 10, columnGap: 0 }).css).toContain("gap: 10px 0;");
  });

  it("keeps the preview height out of the CSS unless asked", () => {
    expect(buildFlexbox({ height: 500 }).css).not.toContain("height");
  });
});

describe("item rules", () => {
  it("writes flex, min-width, align-self, order and the auto margin", () => {
    const r = buildFlexbox({
      items: [
        {},
        {
          grow: 2,
          shrink: 0,
          basis: 200,
          basisUnit: "px",
          alignSelf: "center",
          order: -1,
          push: true,
          minZero: true,
        },
      ],
    });
    expect(r.css).toContain(
      [
        ".item-2 {",
        "  flex: 2 0 200px;",
        "  min-width: 0;",
        "  align-self: center;",
        "  order: -1;",
        "  margin-left: auto;",
        "}",
      ].join("\n"),
    );
    expect(r.itemDeclarations[0]).toEqual([]);
  });

  it("writes every basis unit", () => {
    const flex = (basis: number, basisUnit: "auto" | "px" | "%" | "rem") =>
      buildFlexbox({ items: [{ grow: 1, basis, basisUnit }] }).itemDeclarations[0]?.[0];
    expect(flex(50, "auto")).toBe("flex: 1 1 auto;");
    expect(flex(0, "%")).toBe("flex: 1 1 0%;");
    expect(flex(0, "px")).toBe("flex: 1 1 0px;");
    expect(flex(12.5, "rem")).toBe("flex: 1 1 12.5rem;");
  });

  it("turns the margin and the minimum size with the main axis", () => {
    const decl = (direction: FlexLayout["direction"]) =>
      buildFlexbox({ direction, items: [{ push: true, minZero: true }] }).itemDeclarations[0];
    expect(decl("row")).toEqual(["min-width: 0;", "margin-left: auto;"]);
    expect(decl("row-reverse")).toEqual(["min-width: 0;", "margin-right: auto;"]);
    expect(decl("column")).toEqual(["min-height: 0;", "margin-top: auto;"]);
    expect(decl("column-reverse")).toEqual(["min-height: 0;", "margin-bottom: auto;"]);
  });

  it("gives equal items one rule", () => {
    const r = buildFlexbox({ items: [{ grow: 1 }, { order: 2 }, { grow: 1 }] });
    expect(r.itemRules).toEqual([
      { selector: ".item-1,\n.item-3", declarations: ["flex: 1 1 auto;"] },
      { selector: ".item-2", declarations: ["order: 2;"] },
    ]);
  });

  it("uses a child selector and no item classes when every item is the same", () => {
    const r = buildFlexbox({ items: [{ grow: 1 }, { grow: 1 }] });
    expect(r.itemRules).toEqual([
      { selector: ".flex-container > *", declarations: ["flex: 1 1 auto;"] },
    ]);
    expect(r.html).not.toContain("item-");
  });

  it("gives a single item its own class", () => {
    expect(buildFlexbox({ items: [{ grow: 1 }] }).css).toContain(".item-1 {");
  });
});

describe("HTML", () => {
  it("has one div per item, classes only where the CSS uses them, escaped text", () => {
    expect(
      buildFlexbox({ items: [{ text: 'A & <b> "x"' }, { order: 1 }, { text: "Docs" }] }).html,
    ).toBe(
      [
        '<div class="flex-container">',
        "  <div>A &amp; &lt;b&gt; &quot;x&quot;</div>",
        '  <div class="item-2">div 2</div>',
        "  <div>Docs</div>",
        "</div>",
      ].join("\n"),
    );
  });

  it("follows the item count", () => {
    for (const n of [1, 5, MAX_ITEMS]) {
      const { html } = buildFlexbox({ items: Array.from({ length: n }, () => ({})) });
      expect(html.match(/<div>/g)).toHaveLength(n);
    }
  });
});

describe("notes", () => {
  it("is quiet for the default layout and every preset", () => {
    expect(noteCodes(defaultLayout())).toEqual([]);
    for (const id of PRESET_IDS) {
      expect(noteCodes(presetLayout(id)), id).toEqual([]);
    }
  });

  it("says align-content needs wrapping", () => {
    expect(noteCodes({ alignContent: "center" })).toContain("align-content-nowrap");
    expect(noteCodes({ alignContent: "center", wrap: "wrap", includeHeight: true })).toEqual([]);
  });

  it("names what does nothing without a container height", () => {
    const props = (l: FlexLayoutInput) =>
      buildFlexbox(l).notes.find((n) => n.code === "needs-height")?.props ?? [];
    expect(props({ direction: "column", justify: "center" })).toEqual(["justify-content"]);
    expect(
      props({ direction: "column", wrap: "wrap", items: [{ grow: 1 }, { push: true }] }),
    ).toEqual(["flex-wrap", "flex-grow", "margin: auto"]);
    expect(props({ align: "center", items: [{}] })).toEqual(["align-items"]);
    expect(props({ align: "center" })).toEqual([]);
    expect(props({ wrap: "wrap", alignContent: "center" })).toEqual(["align-content"]);
    expect(props({ direction: "column", justify: "center", includeHeight: true })).toEqual([]);
    expect(props({ justify: "center" })).toEqual([]);
  });

  it("says when growing items or auto margins leave justify-content nothing", () => {
    expect(noteCodes({ justify: "center", items: [{ grow: 1 }, {}] })).toContain("no-free-space");
    expect(noteCodes({ justify: "center", items: [{ push: true }, {}] })).toContain(
      "no-free-space",
    );
    // A sum of grow factors below 1 leaves part of the free space.
    expect(noteCodes({ justify: "center", items: [{ grow: 0.5 }, {}] })).toEqual([]);
    expect(noteCodes({ justify: "center", items: [{ grow: 0.5 }, { grow: 0.5 }] })).toContain(
      "no-free-space",
    );
  });

  it("says an inline-flex row has no free width", () => {
    expect(noteCodes({ display: "inline-flex", justify: "space-between" })).toEqual(["inline-fit"]);
    expect(noteCodes({ display: "inline-flex" })).toEqual([]);
  });

  it("says baseline acts as flex-start in a column", () => {
    expect(buildFlexbox({ direction: "column", align: "baseline" }).notes).toEqual([
      { code: "baseline-column", props: ["align-items"] },
    ]);
    expect(buildFlexbox({ direction: "column", items: [{ alignSelf: "baseline" }] }).notes).toEqual(
      [{ code: "baseline-column", props: ["align-self"] }],
    );
    expect(noteCodes({ align: "baseline" })).toEqual([]);
  });

  it("warns that reading order stays the HTML order", () => {
    expect(buildFlexbox({ direction: "row-reverse", items: [{ order: 1 }] }).notes).toEqual([
      { code: "visual-order", props: ["flex-direction", "order"] },
    ]);
  });
});

describe("normalisation", () => {
  it("falls back for unknown values and missing input", () => {
    for (const bad of [null, undefined, {}]) expect(normalizeLayout(bad)).toEqual(defaultLayout());
    expect(
      normalizeLayout({
        display: "grid",
        direction: "diagonal",
        wrap: "maybe",
        justify: "middle",
        align: "top",
        alignContent: "x",
        rowGap: "8",
        items: [],
      } as unknown as FlexLayoutInput),
    ).toEqual(defaultLayout());
  });

  it("clamps and rounds numbers", () => {
    const l = normalizeLayout({ rowGap: -4, columnGap: 250.4, height: 5, width: 5000 });
    expect([l.rowGap, l.columnGap, l.height, l.width]).toEqual([0, 100, 100, 100]);
    expect(normalizeLayout({ rowGap: 7.5 }).rowGap).toBe(8);
    expect(normalizeLayout({ rowGap: Number.NaN }).rowGap).toBe(12);
    expect(normalizeItem({ grow: -1, shrink: 1.239, order: 2.6 })).toMatchObject({
      grow: 0,
      shrink: 1.24,
      order: 3,
    });
    expect(Object.is(normalizeItem({ order: -0.2 }).order, 0)).toBe(true);
    expect(normalizeItem({ basis: 250, basisUnit: "%" }).basis).toBe(100);
    expect(normalizeItem({ basis: 250, basisUnit: "auto" }).basis).toBe(0);
  });

  it("limits items and text", () => {
    expect(normalizeLayout({ items: Array.from({ length: 50 }, () => ({})) }).items).toHaveLength(
      MAX_ITEMS,
    );
    expect(normalizeItem({ text: "  a \n\t b  " }).text).toBe("a b");
    const emoji = normalizeItem({ text: "😀".repeat(100) }).text;
    expect([...emoji]).toHaveLength(MAX_TEXT);
    expect(emoji.endsWith("😀")).toBe(true);
  });

  it("labels an item without text by its number", () => {
    expect(itemLabel(normalizeItem({}), 2)).toBe("div 3");
    expect(itemLabel(normalizeItem({ text: "Logo" }), 2)).toBe("Logo");
  });
});

describe("presets", () => {
  it("centre one element", () => {
    expect(buildFlexbox(presetLayout("center", ["Hi"])).css).toBe(
      ".flex-container {\n  display: flex;\n  justify-content: center;\n  align-items: center;\n  height: 300px;\n}",
    );
  });

  it("push the navbar links to the far end", () => {
    const r = buildFlexbox(presetLayout("navbar", ["Logo", "Docs", "Blog", "Sign in"]));
    expect(r.css).toContain(".item-2 {\n  margin-left: auto;\n}");
    expect(r.html).toContain("<div>Logo</div>");
  });

  it("let the main block of a page take the rest of the height", () => {
    expect(buildFlexbox(presetLayout("page")).css).toBe(
      ".flex-container {\n  display: flex;\n  flex-direction: column;\n  height: 300px;\n}\n\n.item-2 {\n  flex: 1 1 auto;\n}",
    );
  });

  it("are valid layouts", () => {
    for (const id of PRESET_IDS) {
      const layout = presetLayout(id);
      expect(normalizeLayout(layout), id).toEqual(layout);
    }
  });
});

describe("share link", () => {
  it("is empty for the default layout", () => {
    expect(encodeLayout(defaultLayout())).toBe("");
    expect(decodeLayout("#flex")).toEqual(defaultLayout());
  });

  it("round-trips everything", () => {
    const full = normalizeLayout({
      display: "inline-flex",
      direction: "column-reverse",
      wrap: "wrap-reverse",
      justify: "space-evenly",
      align: "baseline",
      alignContent: "space-around",
      rowGap: 0,
      columnGap: 33,
      height: 410,
      includeHeight: true,
      width: 60,
      mixedSizes: false,
      items: [
        { text: "Меню & <b> +1%" },
        {
          grow: 1.5,
          shrink: 0,
          basis: 12.5,
          basisUnit: "rem",
          alignSelf: "flex-end",
          order: -2,
          push: true,
          minZero: true,
        },
        { basis: 0, basisUnit: "%" },
      ],
    });
    expect(decodeLayout(encodeLayout(full))).toEqual(full);
    for (const id of PRESET_IDS) {
      const layout = presetLayout(id, ["Лого", "A+B"]);
      expect(decodeLayout(encodeLayout(layout)), id).toEqual(layout);
    }
  });

  it("ignores other hashes and survives a broken one", () => {
    for (const hash of ["", "#", "#embed", "#flexible", "#faq"])
      expect(decodeLayout(hash)).toBeNull();
    expect(decodeLayout("#flex&dir=%E0%A4%A&n=999&rg=abc&i1=gx b5vw o zz")).toMatchObject({
      direction: "row",
      rowGap: 12,
    });
    expect(decodeLayout("#flex&n=999")?.items).toHaveLength(MAX_ITEMS);
    expect(decodeLayout("#flex&n=-3")?.items).toHaveLength(1);
  });
});
