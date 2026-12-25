/** latticeOf and the stage-A finders (_pdf-lattice.ts) on hand-made tables. */
import { describe, expect, it } from "vitest";
import { checkCellWords, checkEdges, checkTiling, checkZoneWords } from "./_pdf-invariants.js";
import {
  carriedZone,
  connectivity,
  latticeDecision,
  latticeOf,
  pageZones,
  regionZones,
  ruleFrames,
  runningRules,
  runsAsText,
  tableNotes,
  tagTables,
  textColumns,
  textInColumns,
  twoColumns,
} from "./_pdf-lattice.js";
import { type RegionLine, lineOf } from "./_pdf-lines.js";
import { type MathSpec, page } from "./_pdf-model.fixture.js";
import type { Decision, TableStrip } from "./_pdf-model.js";
import type { Grid, PageContent, Word } from "./_pdf-page.js";
import { segmentPage } from "./_pdf-segment.js";
import type { Tag } from "./_pdf-tags.js";
import type { TableZone, ZoneEvidence } from "./_pdf-zones.js";

const SIZE = 10;
const CHAR = 5;

const word = (
  text: string,
  x0: number,
  y: number,
  o: { bold?: boolean; tag?: Partial<Tag> } = {},
): Word => {
  const glyphs = [...text].map((c, i) => ({
    c,
    x: x0 + i * CHAR,
    w: CHAR,
    style: { bold: o.bold === true },
  }));
  return {
    glyphs,
    x0,
    x1: x0 + CHAR * text.length,
    y,
    size: SIZE,
    text,
    ...(o.tag
      ? {
          tag: {
            block: 0,
            heading: 0,
            note: 0,
            reference: false,
            table: 0,
            row: 0,
            headerCell: false,
            toc: false,
            caption: 0,
            figure: 0,
            ...o.tag,
          },
        }
      : {}),
  } as unknown as Word;
};

/** A line of words at baseline `y`: [text, x0] pairs. */
const line = (y: number, ...parts: Array<[string, number] | Word>): RegionLine => {
  const words = parts
    .map((p) => (Array.isArray(p) ? word(p[0], p[1], y) : p))
    .sort((a, b) => a.x0 - b.x0);
  const row = { y, size: SIZE, words };
  return lineOf(row, row, words);
};

const found = (value: ZoneEvidence): Decision<ZoneEvidence> => ({ value, evidence: [] });
const h = (y: number, x0: number, x1: number) => ({ x0, x1, y0: y, y1: y });
const v = (x: number, y0: number, y1: number) => ({ x0: x, x1: x, y0, y1 });

const shape = (z: TableZone | null) => (z ? `${z.ys.length - 1}×${z.xs.length - 1}` : "none");
const firsts = (z: TableZone) =>
  z.cells
    .filter((c) => c.col === 0)
    .map((c) => c.lines.map((l) => l.words.map((w) => w.text).join(" ")).join(" / "));

/** The invariants Z3-Z6 on a zone, its words those of `lines`. */
const breaches = (z: TableZone, lines: RegionLine[]) => [
  ...checkZoneWords(
    z,
    lines.flatMap((l) => l.words),
  ),
  ...checkTiling(z),
  ...checkCellWords(z),
  ...checkEdges(z),
];

/** The words of running text from x0 on, a word gap of 0.3 em between them. */
const phrase = (text: string, x0: number): Array<[string, number]> => {
  const out: Array<[string, number]> = [];
  let x = x0;
  for (const t of text.split(" ")) {
    out.push([t, x]);
    x += CHAR * t.length + 0.3 * SIZE;
  }
  return out;
};

/** The words of a justified line from x0 to x1: the gaps between them stretched to fill it. */
const justified = (text: string, x0: number, x1: number): Array<[string, number]> => {
  const ts = text.split(" ");
  const ink = ts.reduce((s, t) => s + CHAR * t.length, 0);
  const gap = ts.length > 1 ? (x1 - x0 - ink) / (ts.length - 1) : 0;
  const out: Array<[string, number]> = [];
  let x = x0;
  for (const t of ts) {
    out.push([t, x]);
    x += CHAR * t.length + gap;
  }
  return out;
};

/** Three columns at x 100, 160, 220 (cells 60 wide), rows every 16 pt from y `top`. */
const grid3 = (rows: number, top = 112) =>
  Array.from({ length: rows }, (_, r) =>
    line(top + 16 * r, [`a${r}`, 104], [`b${r}`, 164], [`c${r}`, 224]),
  );

describe("latticeOf", () => {
  it("reads a closed grid: columns and rows from rules", () => {
    const lines = grid3(3);
    const box = { x0: 100, x1: 280, y0: 100, y1: 148 };
    const z = latticeOf({
      box,
      lines,
      hRules: [100, 116, 132, 148].map((y) => h(y, 100, 280)),
      vRules: [100, 160, 220, 280].map((x) => v(x, 100, 148)),
      found: found("lattice"),
    });
    expect(shape(z)).toBe("3×3");
    expect(z?.cols.value).toBe("rules");
    expect(z?.rows.value).toBe("rules");
    expect(firsts(z as TableZone)).toEqual(["a0", "a1", "a2"]);
    expect(breaches(z as TableZone, lines)).toEqual([]);
  });

  it("reads a frame with a rule under each row and spaced columns (rfc9562 p9)", () => {
    const lines = grid3(4);
    const z = latticeOf({
      box: { x0: 100, x1: 280, y0: 100, y1: 164 },
      lines,
      hRules: [100, 116, 132, 148, 164].map((y) => h(y, 100, 280)),
      vRules: [v(100, 100, 164), v(280, 100, 164)],
      found: found("frame"),
    });
    expect(shape(z)).toBe("4×3");
    expect(z?.cols.value).toBe("space");
    expect(z?.rows.value).toBe("rules");
  });

  it("reads ruled columns with spaced rows, the head ended by its rule (fr-2026-24218 p7)", () => {
    const head = line(110, ["Item", 104], ["2025", 164], ["2026", 224]);
    const body = Array.from({ length: 7 }, (_, r) =>
      line(130 + 12 * r, [`i${r}`, 104], [`${r}.5`, 164], [`${r}.7`, 224]),
    );
    const lines = [head, ...body];
    const z = latticeOf({
      box: { x0: 100, x1: 280, y0: 100, y1: 210 },
      lines,
      hRules: [h(100, 100, 280), h(116, 100, 280), h(210, 100, 280)],
      vRules: [160, 220].map((x) => v(x, 100, 210)),
      found: found("frame"),
    });
    expect(shape(z)).toBe("8×3");
    expect(z?.cols.value).toBe("rules");
    expect(z?.rows.value).toBe("space");
    expect(z?.headRows).toBe(1);
    expect(breaches(z as TableZone, lines)).toEqual([]);
  });

  // Columns ruled at 100, 160, 220 and 280, every line 9 pt under the one before, stubs closed by dots.
  const dottedTable = (rows: Array<Array<[string, number]>>) => {
    const head = line(110, ["Site", 104], ["Area", 164], ["Share", 224]);
    const lines = [head, ...rows.map((parts, r) => line(130 + 9 * r, ...parts))];
    const y1 = 130 + 9 * rows.length;
    return {
      lines,
      zone: latticeOf({
        box: { x0: 100, x1: 280, y0: 100, y1 },
        lines,
        hRules: [h(100, 100, 280), h(116, 100, 280), h(y1, 100, 280)],
        vRules: [100, 160, 220, 280].map((x) => v(x, 100, y1)),
        found: found("lattice"),
      }),
    };
  };

  it("opens a row at a stub set at the foot of its row, its dots on the values' line", () => {
    const dots: [string, number] = ["......", 122];
    const { lines, zone } = dottedTable([
      [["Red", 104], dots, ["5.2", 170], ["68", 230]],
      [["Cap", 104], dots, ["0.2", 170], ["56", 230]],
      [
        ["Ben", 104],
        ["Draw", 124],
      ],
      [
        ["West", 110],
        ["....", 132],
        ["0.1", 170],
        ["50", 230],
      ],
      [["Tex", 104], dots, ["0.9", 170], ["99", 230]],
    ]);
    expect(shape(zone)).toBe("5×3");
    expect(firsts(zone as TableZone)).toEqual([
      "Site",
      "Red ......",
      "Cap ......",
      "Ben Draw / West ....",
      "Tex ......",
    ]);
    expect(breaches(zone as TableZone, lines)).toEqual([]);
  });

  it("runs a stub without dots on to the line indented under it", () => {
    const dots: [string, number] = ["......", 122];
    const { lines, zone } = dottedTable([
      [["Red", 104], dots, ["High", 170], ["Low", 230]],
      [
        ["Cedar", 104],
        ["High", 170],
        ["MOD-", 230],
      ],
      [
        ["Canyon.", 110],
        ["ERATE.", 230],
      ],
      [["Cap", 104], dots, ["Low", 170], ["High", 230]],
      [
        ["Ben", 104],
        ["Slaugh", 126],
        ["Low", 170],
        ["VERY", 230],
      ],
      [
        ["Draw.", 110],
        ["LOW.", 230],
      ],
      [["Tex", 104], dots, ["High", 170], ["Low", 230]],
    ]);
    expect(shape(zone)).toBe("6×3");
    expect(firsts(zone as TableZone)).toEqual([
      "Site",
      "Red ......",
      "Cedar / Canyon.",
      "Cap ......",
      "Ben Slaugh / Draw.",
      "Tex ......",
    ]);
    expect(breaches(zone as TableZone, lines)).toEqual([]);
  });

  it("reads a short group line over dotted items as a row of its own, no colon after it", () => {
    // "Gain" leaves the room for the next line's first word before the column's text edge (157):
    // a group line, not the first line of a stub set at the foot of its row.
    const dots: [string, number] = ["......", 122];
    const item = (name: string, a: string, b: string): Array<[string, number]> => [
      [name, 110],
      [".....", 132],
      [a, 170],
      [b, 230],
    ];
    const { lines, zone } = dottedTable([
      [["Red", 104], dots, ["5.2", 170], ["68", 230]],
      [["Cap", 104], dots, ["0.2", 170], ["56", 230]],
      [["Gain", 104]],
      item("Cash", "1.1", "10"),
      item("Bond", "2.2", "20"),
      item("Land", "3.3", "30"),
      [["Tex", 104], dots, ["0.9", 170], ["99", 230]],
    ]);
    expect(shape(zone)).toBe("8×3");
    expect(firsts(zone as TableZone)).toEqual([
      "Site",
      "Red ......",
      "Cap ......",
      "Gain",
      "Cash .....",
      "Bond .....",
      "Land .....",
      "Tex ......",
    ]);
    expect(breaches(zone as TableZone, lines)).toEqual([]);
  });

  it("finds the columns of a booktabs table 0.6 em apart (arxiv-2611.21478 p7)", () => {
    // Number columns 6 pt apart (0.6 em at 10 pt): "49.2" ends at 120, "48.6" starts at 126.
    const lines = Array.from({ length: 5 }, (_, r) =>
      line(112 + 14 * r, [`m${r}`, 40], ["49.2", 100], ["48.6", 126], ["46.2", 152]),
    );
    const z = latticeOf({
      box: { x0: 40, x1: 180, y0: 100, y1: 180 },
      lines,
      hRules: [h(100, 40, 180), h(180, 40, 180)],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("5×4");
  });

  it("keeps a wrapped first cell in its row by the second usual step", () => {
    const lines: RegionLine[] = [];
    let y = 110;
    for (let r = 0; r < 5; r++) {
      lines.push(line(y, [`name${r}`, 100], [`v${r}`, 200]));
      lines.push(line(y + 11, [`more${r}`, 100]));
      y += 26;
    }
    const z = latticeOf({
      box: { x0: 100, x1: 230, y0: 100, y1: y },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("5×2");
    expect(firsts(z as TableZone)[0]).toBe("name0 / more0");
  });

  it("keeps a wrapped first cell in its row when the line above is full (one step)", () => {
    // Column 0 text ends at 160 in the full lines; continuation lines are single words.
    const lines: RegionLine[] = [];
    let y = 110;
    for (let r = 0; r < 4; r++) {
      lines.push(line(y, ["Tariffs,", 100], ["trade", 143], ["acts", 171], [`H${r}`, 200]));
      lines.push(line(y + 12, [`wrap${r}`, 100]));
      lines.push(line(y + 24, [`next${r}`, 100], [`J${r}`, 200]));
      y += 36;
    }
    const z = latticeOf({
      box: { x0: 100, x1: 230, y0: 100, y1: y },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(z).not.toBeNull();
    expect(firsts(z as TableZone)[0]).toBe("Tariffs, trade acts / wrap0");
  });

  it("makes a group line across all columns one cell", () => {
    const lines = [
      ...grid3(2),
      line(150, ["Armed", 104], ["Services", 132], ["Committee", 175], ["of", 223]),
      ...[0, 1].map((r) => line(176 + 16 * r, [`a${r}`, 104], [`b${r}`, 164], [`c${r}`, 224])),
    ];
    const z = latticeOf({
      box: { x0: 100, x1: 280, y0: 100, y1: 200 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(z).not.toBeNull();
    const group = (z as TableZone).cells.find((c) =>
      c.lines.some((l) => l.words[0].text === "Armed"),
    );
    expect(group?.colSpan).toBe(3);
    expect(breaches(z as TableZone, lines)).toEqual([]);
  });

  it("keeps a raised sign in the row below it (arxiv-2611.23934 p5)", () => {
    const lines: RegionLine[] = [];
    for (let r = 0; r < 4; r++) {
      const y = 112 + 16 * r;
      lines.push(line(y, [`a${r}`, 104], [`b${r}`, 164]));
      if (r === 2) lines.push(line(y + 4, ["√", 170]));
    }
    const z = latticeOf({
      box: { x0: 100, x1: 220, y0: 100, y1: 180 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("4×2");
  });

  it("drops a wall that cuts two words (irs-f1040 p1)", () => {
    const lines = Array.from({ length: 4 }, (_, r) =>
      line(112 + 16 * r, [`left${r}`, 104], [`wide${r}words`, 150], [`c${r}`, 240]),
    );
    const z = latticeOf({
      box: { x0: 100, x1: 280, y0: 100, y1: 164 },
      lines,
      hRules: [100, 116, 132, 148, 164].map((y) => h(y, 100, 280)),
      vRules: [100, 140, 170, 230, 280].map((x) => v(x, 100, 164)),
      found: found("lattice"),
    });
    expect(z?.xs.includes(170)).toBe(false);
    expect(breaches(z as TableZone, lines)).toEqual([]);
  });

  it("finds no table in a display fraction of two lines", () => {
    const lines = [line(110, ["a", 100], ["+", 140], ["b", 180]), line(122, ["c", 140])];
    expect(
      latticeOf({
        box: { x0: 100, x1: 190, y0: 100, y1: 130 },
        lines,
        hRules: [],
        vRules: [],
        found: found("strips"),
      }),
    ).toBeNull();
  });

  it("finds no table in prose", () => {
    const text = "the quick brown fox jumps over a lazy dog and runs off".split(" ");
    const lines = Array.from({ length: 6 }, (_, r) => {
      let x = 100 + (r % 2) * 7;
      return line(
        112 + 12 * r,
        ...text.map((t): [string, number] => {
          const at = x;
          x += CHAR * t.length + 3;
          return [t, at];
        }),
      );
    });
    expect(
      latticeOf({
        box: { x0: 100, x1: 380, y0: 100, y1: 190 },
        lines,
        hRules: [],
        vRules: [],
        found: found("strips"),
      }),
    ).toBeNull();
  });

  it("is a frame, not a table, when a ruled box holds one cell", () => {
    const lines = [line(112, ["just", 104], ["text", 140])];
    expect(
      latticeOf({
        box: { x0: 100, x1: 280, y0: 100, y1: 120 },
        lines,
        hRules: [h(100, 100, 280), h(120, 100, 280)],
        vRules: [v(100, 100, 120), v(280, 100, 120)],
        found: found("lattice"),
      }),
    ).toBeNull();
  });

  it("aligns a column of figures right", () => {
    const lines = Array.from({ length: 5 }, (_, r) => {
      const n = "1".repeat(r + 1);
      return line(112 + 14 * r, [`row${r}`, 100], [n, 230 - CHAR * n.length]);
    });
    const z = latticeOf({
      box: { x0: 100, x1: 240, y0: 100, y1: 180 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(z?.aligns).toEqual(["left", "right"]);
  });
});

describe("latticeOf, cases of the shadow run", () => {
  it("takes a drawn lattice as drawn, a head band of wrapped lines one row (irs-p505 p16)", () => {
    const head = [
      line(110, ["Taxable", 104], ["Enter", 164], ["Multiply", 224]),
      line(120, ["income", 104], ["amount", 164], ["by", 224]),
      line(130, ["from", 104], ["(a)", 164], ["(b)", 224]),
    ];
    const body = [146, 162, 178].map((y, r) =>
      line(y, [`a${r}`, 104], [`b${r}`, 164], [`c${r}`, 224]),
    );
    const lines = [...head, ...body];
    const xs = [100, 160, 220, 280];
    const ys = [100, 138, 154, 170, 186];
    const grid = {
      xs,
      ys,
      cells: ys
        .slice(1)
        .flatMap((_, r) => xs.slice(1).map((__, col) => ({ row: r, col, rowSpan: 1, colSpan: 1 }))),
    };
    const z = latticeOf({
      box: { x0: 100, x1: 280, y0: 100, y1: 186 },
      lines,
      hRules: ys.map((y) => h(y, 100, 280)),
      vRules: xs.map((x) => v(x, 100, 186)),
      found: found("lattice"),
      grid,
    });
    expect(shape(z)).toBe("4×3");
    expect(firsts(z as TableZone)[0]).toBe("Taxable / income / from");
  });

  it("keeps values stacked in a cell in their row (fr-2026-24218 p7)", () => {
    const lines: RegionLine[] = [];
    for (let r = 0; r < 4; r++) {
      const y = 112 + 24 * r;
      lines.push(line(y, [`p${r}`, 104], ["5,292.7", 164], ["68.2", 224], ["167.8", 284]));
      lines.push(line(y + 12, ["(2,141.9)", 164], ["(67.9)", 284]));
    }
    const z = latticeOf({
      box: { x0: 100, x1: 330, y0: 100, y1: 210 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("4×4");
  });

  it("reads columns across a letter-spaced line (fr-2026-24218 p1)", () => {
    const stars = (y: number) => {
      const w = word("*******", 104, y);
      return {
        ...w,
        glyphs: w.glyphs.map((g, i) => ({ ...g, x: 104 + 25 * i })),
        x1: 104 + 25 * 6 + CHAR,
      } as Word;
    };
    const lines = [
      ...grid3(2),
      line(150, stars(150)),
      ...[0, 1, 2].map((r) => line(166 + 16 * r, [`a${r}`, 104], [`b${r}`, 164], [`c${r}`, 224])),
    ];
    const z = latticeOf({
      box: { x0: 100, x1: 280, y0: 100, y1: 210 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(z?.xs.length).toBe(4);
    const across = (z as TableZone).cells.find((c) =>
      c.lines.some((l) => l.words[0].text === "*******"),
    );
    expect(across?.colSpan).toBe(3);
  });

  it("finds tagged columns of right-aligned figures", () => {
    const cell = (text: string, x: number, y: number, row: number, block: number) =>
      word(text, x, y, { tag: { table: 3, row, block } });
    const lines = [0, 1, 2, 3].map((r) => {
      const n = "9".repeat(r + 1);
      const y = 112 + 14 * r;
      return line(
        y,
        cell(`name${r}`, 100, y, 10 + r, 20 + 2 * r),
        cell(n, 200 - CHAR * n.length, y, 10 + r, 21 + 2 * r),
      );
    });
    const z = latticeOf({
      box: { x0: 100, x1: 210, y0: 100, y1: 170 },
      lines,
      hRules: [],
      vRules: [],
      found: found("tags"),
      tagged: true,
    });
    expect(shape(z)).toBe("4×2");
    expect(z?.cols.value).toBe("tags");
  });
});

describe("stage A evidence", () => {
  it("finds running rules: one place and span on most pages", () => {
    const head = h(50, 72, 540);
    const pages = [[head], [head, h(300, 72, 540)], [head], [head], [h(400, 100, 200)]];
    const running = runningRules(pages, 1);
    expect(running.map((s) => [...s])).toEqual([[0], [0], [0], [0], []]);
  });

  it("frames rules of one span that are not running", () => {
    const rules = [
      h(50, 72, 540),
      h(200, 100, 400),
      h(215, 100, 400),
      h(300, 100, 400),
      h(500, 72, 300),
    ];
    const frames = ruleFrames(rules, new Set([0]), 1);
    expect(frames).toHaveLength(1);
    expect(frames[0].box).toEqual({ x0: 100, x1: 400, y0: 200, y1: 300 });
    expect(frames[0].rules).toHaveLength(3);
  });

  it("takes a tagged table with rows of cells side by side, not a layout box", () => {
    const cell = (text: string, x: number, y: number, table: number, row: number, block: number) =>
      word(text, x, y, { tag: { table, row, block } });
    const table = [0, 1, 2].flatMap((r) => [
      cell(`a${r}`, 100, 112 + 14 * r, 7, 10 + r, 20 + 2 * r),
      cell(`b${r}`, 160, 112 + 14 * r, 7, 10 + r, 21 + 2 * r),
    ]);
    const box = [0, 1, 2].map((r) => cell(`p${r}`, 100, 300 + 14 * r, 9, 30 + r, 40 + r));
    const found = tagTables([...table, ...box]);
    expect(found.map((t) => t.table)).toEqual([7]);
  });
});

describe("labels and leaders", () => {
  const two = (rows: Array<[string, string]>) => {
    const lines = rows.map(([a, b], r) => line(112 + 14 * r, [a, 100], [b, 200]));
    return latticeOf({
      box: { x0: 96, x1: 320, y0: 100, y1: 112 + 14 * rows.length },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    }) as TableZone;
  };

  it("reads a column of list markers as a list", () => {
    const z = two([0, 1, 2, 3].map((r) => ["•", `item${r}`]));
    expect(twoColumns(z)).toBe("list");
  });

  it("reads rising integers beside one word a row as a table", () => {
    const z = two([0, 1, 2, 3].map((r) => [`${r + 1}`, `text${r}`]));
    expect(twoColumns(z)).toBe("table");
  });

  it("reads an abbreviation list as a table", () => {
    const z = two([
      ["AI", "artificial"],
      ["EU", "union"],
      ["GPU", "graphics"],
      ["LLM", "language"],
    ]);
    expect(twoColumns(z)).toBe("table");
  });
});

describe("stage B: regionZones", () => {
  const strip = (lines: RegionLine[], split: number): TableStrip => ({
    x0: split,
    x1: split,
    y0: Math.min(...lines.map((l) => l.y0)),
    y1: Math.max(...lines.map((l) => l.y1)),
    left: lines.map((l) => ({ words: l.words.filter((w) => w.x1 < split) })),
    right: lines.map((l) => ({ words: l.words.filter((w) => w.x0 > split) })),
    kind: { value: "table", evidence: [] },
  });

  it("makes a zone of the table strips over the region's width", () => {
    const prose = line(90, ["Some", 100], ["text", 130], ["above.", 160]);
    const rows = grid3(4);
    const found = regionZones([prose, ...rows], [strip(rows, 160)], 96, 290, false);
    expect(found).toHaveLength(1);
    expect(shape(found[0].zone)).toBe("4×3");
    expect(found[0].lines).toHaveLength(4);
    expect(found[0].zone.found.value).toBe("strips");
  });

  it("starts at its first row of two cells (a strip met the end of a paragraph)", () => {
    const end = line(96, ["as", 104], ["below.", 118]);
    const rows = grid3(4);
    const found = regionZones([end, ...rows], [strip([end, ...rows], 160)], 96, 290, false);
    expect(found).toHaveLength(1);
    expect(shape(found[0].zone)).toBe("4×3");
    expect(found[0].lines).not.toContain(end);
  });

  it("goes on over the line under a strip that fits its columns (a wider total)", () => {
    const rows = grid3(4);
    const total = line(176, ["Total", 104], ["b9", 164], ["c9", 224]);
    const found = regionZones([...rows, total], [strip(rows, 160)], 96, 290, false);
    expect(found).toHaveLength(1);
    expect(shape(found[0].zone)).toBe("5×3");
  });

  it("makes no zone of a strip of numbers beside running text", () => {
    const rows = [
      "The term air carrier means an air",
      "carrier or foreign air carrier, as those",
      "terms are defined in section 40102 of",
      "title 49, United States Code.",
    ].map((t, r) => line(112 + 14 * r, [`${r + 1}`, 100], ...phrase(t, 130)));
    expect(regionZones(rows, [strip(rows, 115)], 96, 290, false)).toEqual([]);
  });

  it("makes no zone of a strip of recital numbers", () => {
    const rows = [0, 1, 2, 3].map((r) =>
      line(112 + 14 * r, [`(${r + 9})`, 100], ["Recital", 140], ["text", 190], ["runs", 220]),
    );
    expect(regionZones(rows, [strip(rows, 130)], 96, 290, false)).toEqual([]);
  });
});

describe("leaders", () => {
  it("puts the edge of space past the leaders, in the space before the next column", () => {
    const rows = ["First", "Second", "Third", "Fourth"].map((t, r) =>
      line(
        112 + 14 * r,
        [t, 104],
        ["quarter", 108 + 5 * t.length],
        [".".repeat(10), 180],
        [`D${r}`, 250],
      ),
    );
    const z = latticeOf({
      box: { x0: 100, x1: 290, y0: 100, y1: 170 },
      lines: rows,
      hRules: [],
      vRules: [],
      found: found("strips"),
    }) as TableZone;
    expect(shape(z)).toBe("4×2");
    expect(z.xs[1]).toBe(240);
    expect(firsts(z)).toEqual([
      "First quarter ..........",
      "Second quarter ..........",
      "Third quarter ..........",
      "Fourth quarter ..........",
    ]);
  });
});

describe("table notes", () => {
  it("takes the lines under a table that open with a mark of its cells", () => {
    const rows = [
      line(112, ["Substance", 104], ["Limit", 224]),
      line(128, ["benzene", 104], ["0,00007", 224], ["(17)", 260]),
      line(144, ["toluene", 104], ["0,1", 224]),
      line(160, ["xylene", 104], ["0,2", 224]),
    ];
    const z = latticeOf({
      box: { x0: 100, x1: 290, y0: 100, y1: 164 },
      lines: rows,
      hRules: [],
      vRules: [],
      found: found("strips"),
    }) as TableZone;
    const below = [
      line(180, ["(17)", 104], ["Measured", 130], ["as", 180], ["benzene.", 196]),
      line(192, ["and", 130], ["at", 150], ["20", 165], ["°C.", 180]),
      line(230, ["The", 104], ["next", 130], ["paragraph.", 160]),
    ];
    const notes = tableNotes(z, below);
    expect(notes.map((l) => l.words[0].text)).toEqual(["(17)", "and"]);
  });

  it("takes nothing when the cells hold no mark", () => {
    const rows = grid3(4);
    const z = latticeOf({
      box: { x0: 100, x1: 280, y0: 100, y1: 164 },
      lines: rows,
      hRules: [],
      vRules: [],
      found: found("strips"),
    }) as TableZone;
    expect(tableNotes(z, [line(182, ["(1)", 104], ["note", 130])])).toEqual([]);
  });
});

describe("continuation", () => {
  it("claims the lines that fit the carried columns at the top of the next page", () => {
    const prev = latticeOf({
      box: { x0: 100, x1: 280, y0: 100, y1: 180 },
      lines: grid3(4),
      hRules: [],
      vRules: [],
      found: found("strips"),
    }) as TableZone;
    const next = [0, 1, 2].map((r) =>
      line(60 + 16 * r, [`d${r}`, 104], [`e${r}`, 164], [`f${r}`, 224]),
    );
    const prose = line(
      120,
      ["A", 100],
      ["paragraph", 110],
      ["of", 160],
      ["text", 175],
      ["again", 200],
    );
    const page = {
      metrics: { em: SIZE },
      rules: [],
      vrules: [],
      bars: [],
      recognized: false,
    } as unknown as PageContent;
    const rows = [...next, prose].map((l) => l.row);
    const z = carriedZone(prev, page, rows, new Set());
    expect(shape(z)).toBe("3×3");
    expect(z?.found.value).toBe("carried");
    expect(z?.xs).toEqual(prev.xs);
  });

  it("claims a group line centred as the group lines before, and a ragged last column", () => {
    // Two columns, their text from 100 to 300; the group lines are centred at 186, not at 200.
    const group = (y: number, text: string) => {
      const width =
        CHAR * text.replace(/ /g, "").length + 0.3 * SIZE * (text.split(" ").length - 1);
      return line(y, ...phrase(text, 186 - width / 2));
    };
    const pair = (y: number, r: number, last = `v${r}`) => line(y, [`k${r}`, 100], [last, 200]);
    const lines = [
      group(112, "Armed Services"),
      pair(128, 0),
      pair(144, 1, "b".repeat(20)),
      group(160, "Bank Housing"),
      pair(176, 2),
      pair(192, 3),
    ];
    const prev = latticeOf({
      box: { x0: 100, x1: 300, y0: 100, y1: 200 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    }) as TableZone;
    expect(prev.xs.length - 1).toBe(2);
    expect(prev.cells.filter((c) => c.colSpan === 2).length).toBeGreaterThan(0);
    // The next page: a group line centred at 186, a value reaching 5 pt past 300.
    const next = [
      group(60, "Health Labor"),
      pair(76, 4),
      pair(92, 5, "c".repeat(21)),
      pair(108, 6),
    ];
    const page = {
      metrics: { em: SIZE },
      rules: [],
      vrules: [],
      bars: [],
      recognized: false,
    } as unknown as PageContent;
    const z = carriedZone(
      prev,
      page,
      next.map((l) => l.row),
      new Set(),
    );
    expect(shape(z)).toBe("4×2");
    expect(z?.headRows).toBe(0);
    // A value reaching past RAGGED_EM (15 pt past 300, the em 10 pt) is beyond the table: the
    // claim ends over it, two lines short of a table.
    const past = [
      group(60, "Health Labor"),
      pair(76, 4),
      pair(92, 5, "c".repeat(23)),
      pair(108, 6),
    ];
    expect(
      carriedZone(
        prev,
        page,
        past.map((l) => l.row),
        new Set(),
      ),
    ).toBeNull();
  });

  // The page under a table of two columns that stopped short of the foot with nothing under it.
  const shortTable = () =>
    latticeOf({
      box: { x0: 100, x1: 300, y0: 100, y1: 180 },
      lines: [0, 1, 2, 3].map((r) => line(112 + 16 * r, [`key${r}`, 104], [`value${r}`, 204])),
      hRules: [],
      vRules: [],
      found: found("strips"),
    }) as TableZone;
  const plainPage = {
    metrics: { em: SIZE },
    rules: [],
    vrules: [],
    bars: [],
    recognized: false,
  } as unknown as PageContent;

  it("claims rows at the top of the next page only when they did not fit in the white the table left", () => {
    // Rows of two lines each, 30 pt a row, the value's first line to the column's edge and its
    // second a name (crs-rl30959 p50): the first two rows need 54 pt.
    const next: RegionLine[] = [];
    for (let r = 0; r < 3; r++) {
      const y = 60 + 30 * r;
      next.push(line(y, [`key${r}`, 104], ...justified("a value set wide", 204, 296)));
      next.push(line(y + 12, ...phrase("Of Labor", 204)));
    }
    const rows = next.map((l) => l.row);
    expect(shape(carriedZone(shortTable(), plainPage, rows, new Set(), { room: 40 }))).toBe("3×2");
    expect(carriedZone(shortTable(), plainPage, rows, new Set(), { room: 80 })).toBeNull();
    // Run to the foot, the table claims them whatever the white.
    expect(shape(carriedZone(shortTable(), plainPage, rows, new Set()))).toBe("3×2");
  });

  it("claims no list of keys and values at the top of the next page that fitted under the table", () => {
    // An address block after a page break: lines of a key and a value that fit the carried
    // columns, 14 pt apart, well within the white the table left on the page before (200 pt).
    const list = ["Name", "Street", "City", "Phone"].map((k, r) =>
      line(60 + 14 * r, [k, 104], ...phrase(`entry ${r}`, 204)),
    );
    const rows = list.map((l) => l.row);
    expect(shape(carriedZone(shortTable(), plainPage, rows, new Set()))).toBe("4×2");
    expect(carriedZone(shortTable(), plainPage, rows, new Set(), { room: 200 })).toBeNull();
  });

  it("ends the claim at a caption or a heading at the top of the next page", () => {
    // A caption centred on the table's text (104 to 234).
    const caption = line(60, ...phrase("Table 5. Next", 138.5));
    const rows = [
      caption,
      ...[0, 1, 2].map((r) => line(76 + 16 * r, [`k${r}`, 104], [`v${r}`, 204])),
    ].map((l) => l.row);
    const ends = (l: RegionLine) => l.words[0]?.text === "Table";
    expect(carriedZone(shortTable(), plainPage, rows, new Set())).not.toBeNull();
    expect(carriedZone(shortTable(), plainPage, rows, new Set(), { ends })).toBeNull();
  });

  it("claims nothing when the page starts with prose", () => {
    const prev = latticeOf({
      box: { x0: 100, x1: 280, y0: 100, y1: 180 },
      lines: grid3(4),
      hRules: [],
      vRules: [],
      found: found("strips"),
    }) as TableZone;
    const prose = line(
      60,
      ["A", 100],
      ["paragraph", 110],
      ["of", 160],
      ["text", 175],
      ["again", 200],
    );
    const page = {
      metrics: { em: SIZE },
      rules: [],
      vrules: [],
      bars: [],
      recognized: false,
    } as unknown as PageContent;
    expect(
      carriedZone(prev, page, [prose.row, ...grid3(3).map((l) => l.row)], new Set()),
    ).toBeNull();
  });
});

/* Tables and running text: the hard cases, one each. */

const stripOf = (lines: RegionLine[], split: number): TableStrip => ({
  x0: split,
  x1: split,
  y0: Math.min(...lines.map((l) => l.y0)),
  y1: Math.max(...lines.map((l) => l.y1)),
  left: lines.map((l) => ({ words: l.words.filter((w) => w.x1 < split) })),
  right: lines.map((l) => ({ words: l.words.filter((w) => w.x0 > split) })),
  kind: { value: "table", evidence: [] },
});
const texts = (z: TableZone) =>
  z.ys.slice(1).map((_, r) =>
    z.cells
      .filter((c) => c.row === r)
      .map(
        (c) =>
          `${c.colSpan > 1 ? `<${c.colSpan}>` : ""}${c.lines.map((l) => l.words.map((w) => w.text).join(" ")).join(" / ")}`,
      )
      .join(" | "),
  );
/** A drawn lattice of the edges `xs` and `ys`, every wall drawn. */
const lattice = (xs: number[], ys: number[]): Grid => {
  const cells = ys.slice(1).flatMap((_, r) =>
    xs.slice(1).map((__, c) => ({
      row: r,
      col: c,
      rowSpan: 1,
      colSpan: 1,
      shade: "",
      x0: xs[c],
      x1: xs[c + 1],
      y0: ys[r],
      y1: ys[r + 1],
    })),
  );
  return {
    x0: xs[0],
    x1: xs[xs.length - 1],
    y0: ys[0],
    y1: ys[ys.length - 1],
    xs,
    ys,
    cells,
    color: "000000",
    width: 0.5,
    rules: {
      h: ys.map((y) => h(y, xs[0], xs[xs.length - 1])),
      v: xs.map((x) => v(x, ys[0], ys[ys.length - 1])),
    },
  };
};
const pageOf = (lines: RegionLine[], o: { rules?: ReturnType<typeof h>[]; lattices?: Grid[] }) =>
  ({
    rows: lines.map((l) => l.row),
    rules: o.rules ?? [],
    vrules: [],
    bars: [],
    lattices: o.lattices ?? [],
    frames: [],
    metrics: { em: SIZE },
    recognized: false,
  }) as unknown as PageContent;

describe("running text is no table, tables are", () => {
  it("a column of lower-case one-word labels is a table", () => {
    const names = ["accuracy", "precision", "recall", "f1-score", "support", "coverage"];
    const rows = names.map((n, r) =>
      line(112 + 16 * r, [n, 104], [`0.9${r}`, 170], [`0.8${r}`, 220]),
    );
    const found = regionZones(rows, [stripOf(rows, 160)], 96, 290, false);
    expect(found.map((f) => shape(f.zone))).toEqual(["6×3"]);
  });

  it("the same table found by its tags keeps its rows", () => {
    const names = ["accuracy", "precision", "recall", "f1-score", "support", "coverage"];
    const tag = (r: number, k: number) => ({
      tag: { table: 7, row: 10 + r, block: 100 + 3 * r + k },
    });
    const rows = names.map((n, r) =>
      line(
        112 + 16 * r,
        word(n, 104, 112 + 16 * r, tag(r, 0)),
        word(`0.9${r}`, 170, 112 + 16 * r, tag(r, 1)),
        word(`0.8${r}`, 220, 112 + 16 * r, tag(r, 2)),
      ),
    );
    const z = latticeOf({
      box: { x0: 100, x1: 250, y0: 100, y1: 200 },
      lines: rows,
      hRules: [],
      vRules: [],
      found: found("tags"),
      tagged: true,
    });
    expect(shape(z)).toBe("6×3");
  });

  it("paragraphs beside side headings are running text, and the trace says why", () => {
    // Two paragraphs of justified lines, the last line of each short.
    const text = [
      "The agencies reported that the program",
      "was carried out as planned and that it",
      "would be finished within the first year",
      "of the plan, and it was.",
      "The second paragraph goes on with the",
      "rest of the text in this narrow column",
      "until its end.",
    ];
    const last = new Set([3, 6]);
    // Four lines of heading bridge the strip: evidence enough of an edge.
    const heads = ["Agencies", "Have Taken", "", "", "Results", "So Far", ""];
    const rows = text.map((t, r) =>
      line(
        112 + 12 * r,
        ...(heads[r] ? phrase(heads[r], 100) : []),
        // Word gaps under COL_STRIP_EM: a wider gap is a column's.
        ...(last.has(r) ? phrase(t, 180) : justified(t, 180, 360)),
      ),
    );
    const d = latticeDecision({
      box: { x0: 96, x1: 400, y0: 100, y1: 190 },
      lines: rows,
      hRules: [],
      vRules: [],
      found: found("frame"),
    });
    expect(d.value).toBeNull();
    expect(d.evidence.find((e) => e.rule === "row edges cutting a paragraph")?.pass).toBe(false);
  });

  it("a table numbered in its first column stays a table of its columns", () => {
    const names = ["Widget", "Gasket", "Flange", "Washer", "Sprock"];
    const rows = names.map((n, r) =>
      line(112 + 16 * r, [`${r + 1}`, 104], [n, 130], [`${10 + r}`, 200], [`${r}.50`, 250]),
    );
    const found = regionZones(rows, [stripOf(rows, 120)], 96, 290, false);
    expect(found.map((f) => shape(f.zone))).toEqual(["5×4"]);
  });

  it("ordinals beside one word a row are a table", () => {
    const names = ["Widget", "Gasket", "Flange", "Washer", "Sprock"];
    const rows = names.map((n, r) => line(112 + 16 * r, [`${r + 1}`, 104], [n, 130]));
    const found = regionZones(rows, [stripOf(rows, 120)], 96, 290, false);
    expect(found.map((f) => shape(f.zone))).toEqual(["5×2"]);
  });

  it("two strips of one table around a subtotal make one zone, each line once", () => {
    const a = grid3(4);
    const total = line(176, ["Subtotal", 104], ["b9", 164], ["c9", 224]);
    const b = Array.from({ length: 4 }, (_, r) =>
      line(192 + 16 * r, [`x${r}`, 104], [`y${r}`, 164], [`z${r}`, 224]),
    );
    const found = regionZones(
      [...a, total, ...b],
      [stripOf(a, 160), stripOf(b, 160)],
      96,
      290,
      false,
    );
    expect(found.map((f) => shape(f.zone))).toEqual(["9×3"]);
    const used = found.flatMap((f) => f.lines);
    expect(used.length).toBe(new Set(used).size);
  });

  it("a centred group line opening a strip table is its first row", () => {
    const head = line(96, ...phrase("Armed Services", 134));
    const rows = grid3(4);
    const found = regionZones([head, ...rows], [stripOf([head, ...rows], 160)], 96, 290, false);
    expect(found.map((f) => texts(f.zone)[0])).toEqual(["<3>Armed Services"]);
  });

  it("the last line of a paragraph above a strip table is no row of it", () => {
    const para = [
      line(80, ...phrase("A paragraph of text that runs across", 104)),
      line(92, ...phrase("the column", 104)),
    ];
    const rows = grid3(4, 104);
    const found = regionZones(
      [...para, ...rows],
      [stripOf([para[1], ...rows], 160)],
      96,
      290,
      false,
    );
    expect(found.map((f) => firsts(f.zone)[0])).toEqual(["a0"]);
  });

  it("sparse rows of five columns are rows of their own", () => {
    const xs = [104, 150, 196, 242, 288];
    const row = (r: number, cols: number[]) =>
      line(112 + 16 * r, ...cols.map((c): [string, number] => [`v${r}${c}`, xs[c]]));
    const all = [0, 1, 2, 3, 4];
    const rows = [
      row(0, all),
      row(1, all),
      row(2, [1, 2]),
      row(3, all),
      row(4, [3, 4]),
      row(5, all),
    ];
    const z = latticeOf({
      box: { x0: 100, x1: 320, y0: 100, y1: 200 },
      lines: rows,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("6×5");
  });

  it("the edge beside a group line lies in the middle of the gap, not in a sliver", () => {
    const rows = [
      line(100, ...phrase("Group heading text", 104)),
      ...[0, 1, 2, 3].map((r) => line(116 + 16 * r, [`alpha${r}`, 104], [`beta${r}`, 180])),
    ];
    const z = latticeOf({
      box: { x0: 100, x1: 230, y0: 90, y1: 180 },
      lines: rows,
      hRules: [],
      vRules: [],
      found: found("strips"),
    }) as TableZone;
    expect(z.xs[1]).toBeCloseTo((134 + 180) / 2, 0);
    expect(texts(z)[0]).toBe("<2>Group heading text");
  });
});

describe("stage A", () => {
  it("a drawn lattice of one column is a table of ruled rows; one cell is a panel", () => {
    const lines = [0, 1, 2].map((r) =>
      line(112 + 16 * r, ...phrase(`entry number ${r} of the box`, 104)),
    );
    const grid = lattice([100, 280], [100, 116, 132, 148]);
    const z = latticeOf({
      box: { x0: 100, x1: 280, y0: 100, y1: 148 },
      lines,
      hRules: grid.rules?.h ?? [],
      vRules: grid.rules?.v ?? [],
      found: found("lattice"),
      grid,
    });
    expect(shape(z)).toBe("3×1");
    const box = lattice([100, 280], [100, 148]);
    const frames: Array<{ x0: number }> = [];
    expect(pageZones(pageOf(lines, { lattices: [box] }), new Set(), true, frames as never)).toEqual(
      [],
    );
    expect(frames).toHaveLength(1);
  });

  it("two tables of one span with a paragraph between are two frames", () => {
    const t1 = grid3(4, 112);
    const prose = [
      "The text between the two tables runs on",
      "over several lines and it is set as one",
      "paragraph whose lines are full and that",
      "ends here at last with a short line.",
    ].map((t, r) => line(200 + 12 * r, ...(r < 3 ? justified(t, 100, 280) : phrase(t, 100))));
    const t2 = grid3(4, 412);
    const rules = [h(100, 100, 300), h(172, 100, 300), h(400, 100, 300), h(472, 100, 300)];
    const zones = pageZones(pageOf([...t1, ...prose, ...t2], { rules }), new Set());
    expect(zones.map((z) => [z.box.y0, z.box.y1])).toEqual([
      [100, 172],
      [400, 472],
    ]);
  });

  it("a running rule of mirrored pages runs on all of them", () => {
    const pages = Array.from({ length: 11 }, (_, p) => [h(50, p % 2 ? 60 : 90, p % 2 ? 500 : 530)]);
    expect(runningRules(pages, 2).map((s) => s.size)).toEqual(pages.map(() => 1));
  });

  it("a drawn head over unruled tagged rows is one table", () => {
    const tag = (r: number, k: number) => ({
      tag: { table: 7, row: 10 + r, block: 100 + 3 * r + k },
    });
    const rows = [0, 1, 2, 3, 4].map((r) =>
      line(
        112 + 16 * r,
        word(`a${r}`, 104, 112 + 16 * r, tag(r, 0)),
        word(`b${r}`, 164, 112 + 16 * r, tag(r, 1)),
        word(`c${r}`, 224, 112 + 16 * r, tag(r, 2)),
      ),
    );
    const head = lattice([100, 160, 220, 280], [100, 118]);
    const zones = pageZones(pageOf(rows, { lattices: [head] }), new Set());
    expect(zones.map(shape)).toEqual(["5×3"]);
  });

  it("a tagged table drawn as two lattices side by side is those two lattices", () => {
    const tag = (r: number, k: number) => ({
      tag: { table: 7, row: 10 + r, block: 100 + 6 * r + k },
    });
    const xs = [104, 164, 224, 304, 364, 424];
    const rows = [0, 1, 2, 3].map((r) =>
      line(112 + 16 * r, ...xs.map((x, k) => word(`v${r}${k}`, x, 112 + 16 * r, tag(r, k)))),
    );
    const left = lattice([100, 160, 220, 280], [100, 116, 132, 148, 164]);
    const right = lattice([300, 360, 420, 480], [100, 116, 132, 148, 164]);
    const zones = pageZones(pageOf(rows, { lattices: [left, right] }), new Set());
    expect(zones.map(shape)).toEqual(["4×3", "4×3"]);
  });

  it("a drawn lattice of two columns with numbers in the first is no list", () => {
    const rows = [0, 1, 2, 3].map((r) => line(112 + 16 * r, [`${r + 1}.`, 104], [`item${r}`, 180]));
    const grid = lattice([100, 160, 280], [100, 116, 132, 148, 164]);
    const zones = pageZones(pageOf(rows, { lattices: [grid] }), new Set());
    expect(zones.map(shape)).toEqual(["4×2"]);
  });

  it("a drawn lattice reaches to the rule that closes a row its walls left out", () => {
    // Walls end at the rule over the total row; the rule under it is drawn in two pieces.
    const body = [0, 1, 2].map((r) => line(112 + 16 * r, [`size${r}`, 104], [`${r + 4}`, 204]));
    const grid = lattice([100, 200, 280], [100, 116, 132, 148]);
    const closing = [h(164, 100, 190), h(164, 190, 280)];
    const total = line(160, ["Total", 104], ["15", 204]);
    const zones = pageZones(
      pageOf([...body, total], { lattices: [grid], rules: closing }),
      new Set(),
    );
    expect(zones.map(shape)).toEqual(["4×2"]);
    expect(zones[0].box.y1).toBe(164);
    expect(texts(zones[0]).at(-1)).toBe("Total | 15");
    // A line across the wall is no row of the table, nor a title set across it in one phrase,
    // nor a row under a rule further than its tallest row, nor one over a rule that stops short
    // of its side.
    const across = line(160, ["Source:", 104], ["survey", 196]);
    const title = line(160, ["Annual", 168], ["figures", 201]);
    const far = line(176, ["Total", 104], ["15", 204]);
    for (const [l, rules] of [
      [across, closing],
      [title, closing],
      [far, [h(180, 100, 280)]],
      [total, [h(164, 100, 250)]],
    ] as const) {
      const z = pageZones(pageOf([...body, l], { lattices: [grid], rules: [...rules] }), new Set());
      expect(z.map((x) => [shape(x), x.box.y1])).toEqual([["3×2", 148]]);
    }
  });
});

describe("notes and continuation", () => {
  const zoneOf = (rows: RegionLine[]) =>
    latticeOf({
      box: { x0: 100, x1: 290, y0: 100, y1: 164 },
      lines: rows,
      hRules: [],
      vRules: [],
      found: found("strips"),
    }) as TableZone;

  it("a citation in a cell is no mark; numbered paragraphs under the table are no notes", () => {
    const z = zoneOf([
      line(112, ["Provision", 104], ["Limit", 224]),
      line(128, ["Article", 104], ["5(1)", 144], ["0,7", 224]),
      line(144, ["Article", 104], ["6(2)", 144], ["0,1", 224]),
      line(160, ["Annex", 104], ["0,2", 224]),
    ]);
    const below = [
      line(182, ["(1)", 104], ...phrase("Member States shall", 130)),
      line(194, ...phrase("ensure that the limits", 104)),
      line(218, ["(2)", 104], ...phrase("The Commission", 130)),
    ];
    expect(tableNotes(z, below)).toEqual([]);
  });

  it("a mark set in its word marks a note; the text after the note is no note", () => {
    const z = zoneOf([
      line(112, ["Substance", 104], ["Limit", 224]),
      line(128, ["benzene", 104], ["0,00007*", 224]),
      line(144, ["toluene", 104], ["0,1", 224]),
      line(160, ["xylene", 104], ["0,2", 224]),
    ]);
    const below = [
      line(180, ["*", 104], ["Estimated.", 114]),
      line(192, ...phrase("The limits above apply", 104)),
      line(204, ...phrase("from the first day.", 104)),
    ];
    expect(tableNotes(z, below).map((l) => l.words[0].text)).toEqual(["*"]);
  });

  it("nothing is claimed below another zone at the top of the page", () => {
    const prev = zoneOf(grid3(4));
    const next = [0, 1, 2].map((r) =>
      line(120 + 16 * r, [`d${r}`, 104], [`e${r}`, 164], [`f${r}`, 224]),
    );
    const page = {
      metrics: { em: SIZE },
      rules: [],
      vrules: [],
      bars: [],
      recognized: false,
    } as unknown as PageContent;
    const held = [{ x0: 100, x1: 280, y0: 40, y1: 100 }];
    expect(
      carriedZone(
        prev,
        page,
        next.map((l) => l.row),
        new Set(),
        { held },
      ),
    ).toBeNull();
    expect(
      shape(
        carriedZone(
          prev,
          page,
          next.map((l) => l.row),
          new Set(),
        ),
      ),
    ).toBe("3×3");
  });

  it("the carried columns move with the page's text", () => {
    const prev = zoneOf(grid3(4));
    const next = [0, 1, 2].map((r) =>
      line(60 + 16 * r, [`d${r}`, 134], [`e${r}`, 194], [`f${r}`, 254]),
    );
    const page = {
      metrics: { em: SIZE },
      rules: [],
      vrules: [],
      bars: [],
      recognized: false,
    } as unknown as PageContent;
    const rows = next.map((l) => l.row);
    expect(carriedZone(prev, page, rows, new Set())).toBeNull();
    expect(shape(carriedZone(prev, page, rows, new Set(), { shift: 30 }))).toBe("3×3");
  });
});

describe("running text and formulas", () => {
  it("a word of running text holds letters, so the cases of a formula do not run", () => {
    // Four lines of cases, each as full as the next and starting in lower case.
    const cases = [
      "a, b = 0, . . . , d - 1,",
      "a = 0, . . . , d - 1, b = d,",
      "a = d, b = 0, . . . , d - 1,",
      "a = b = d.",
    ].map((t, i) => line(100 + 12 * i, ...phrase(t, 300)));
    expect(runsAsText(cases, SIZE, 1.5)).toBe(false);
    const prose = [
      "the federal income tax is a pay",
      "as you go tax and you must pay",
      "the tax as you earn or receive",
      "income during the year.",
    ].map((t, i) => line(100 + 12 * i, ...phrase(t, 300)));
    expect(runsAsText(prose, SIZE, 1.5)).toBe(true);
  });
});

describe("the stage B hook: mathematics", () => {
  // Two displays side by side (arxiv-2611.23459 p4: the cases of F⁻¹ and G⁻¹), no rule, no grid.
  const rows = ["x+y=1", "a−b=2", "u·v=3", "p/q=4", "r≤s+5"].map((t, r) =>
    line(112 + 14 * r, [t, 100], [`${t}′`, 250]),
  );
  const box = { x0: 96, x1: 320, y0: 100, y1: 180 };

  it("refuses a box of formula lines with no rule, no grid and no tags", () => {
    const d = latticeDecision({ box, lines: rows, hRules: [], vRules: [], found: found("frame") });
    expect(d.value).toBeNull();
    expect(d.evidence.find((e) => e.rule === "mathematics")?.pass).toBe(false);
  });

  it("reads a ruled box of formulas on its own evidence: a ruled table of formulas is a table", () => {
    const d = latticeDecision({
      box,
      lines: rows,
      hRules: [h(100, 96, 320), h(180, 96, 320)],
      vRules: [],
      found: found("frame"),
    });
    expect(d.evidence.some((e) => e.rule === "mathematics")).toBe(false);
  });

  // arxiv-2611.24756 p6-p7 without the document's gutter: two columns of short paragraphs, each
  // followed by three numbered display rows, the columns' baselines apart. Most pieces beside the
  // gutter are formulas and their numbers, so the sides measured whole are no prose; the regions
  // were one, read as a table of two columns.
  it("two columns of displays are two columns, each holding its displays", () => {
    const b = page();
    const display: MathSpec = {
      t: "row",
      items: [
        "x",
        { t: "up", text: "=" },
        { t: "frac", num: "a", den: "b" },
        { t: "up", text: "+" },
        "c",
      ],
    };
    let n = 0;
    for (const [x0, x1, top] of [
      [50, 290, 72],
      [310, 550, 78],
    ] as const)
      for (let k = 0, y = top; k < 6; k++) {
        b.column(x0, x1, 2, { top: y, paragraph: 2 });
        y += 2 * 12 + 6;
        for (let r = 0; r < 3; r++, y += 16) {
          b.formula(display, x0 + 80, y);
          b.word(`(${++n})`, x1 - 15, y);
        }
        y += 4;
      }
    const model = b.build();
    const seg = segmentPage(model, { frame: { x0: 50, x1: 550 } });
    const sides = seg.regions.map((r) => {
      const left = r.words.every((w) => w.x1 <= 300);
      const right = r.words.every((w) => w.x0 >= 300);
      return left ? "left" : right ? "right" : "across";
    });
    expect(sides.sort()).toEqual(["left", "right"]);
    expect(seg.regions.flatMap((r) => r.words).length).toBe(model.words.length);
  });
});

describe("rows when no step parts them", () => {
  it("keeps a wrapped stub in its row when it stands closer than 0.75 of the row step (crs-r41330 p25)", () => {
    // Rows 16 pt apart; the stub of one row wraps 10.5 pt below it: more than SUB_STEP (9.6) of
    // the step, less than ROW_STEP_SHARE (12) of it. The stub leaves room for the word: no wrap.
    const lines: RegionLine[] = [];
    for (let r = 0; r < 5; r++) {
      const y = 112 + 16 * r + (r > 2 ? 10.5 : 0);
      lines.push(line(y, [`n${r}`, 104], [`${r}1`, 164], [`${r}2`, 224]));
      if (r === 2) lines.push(line(y + 10.5, ["Rose", 104]));
    }
    const z = latticeOf({
      box: { x0: 100, x1: 280, y0: 100, y1: 200 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("5×3");
    expect(firsts(z as TableZone)[2]).toBe("n2 / Rose");
    expect(breaches(z as TableZone, lines)).toEqual([]);
  });

  it("goes on in the row above with a line of one column that is not the first (fr-2026-24218 p6)", () => {
    // A life process in the first column, its needs one a line in the second, all 12 pt apart.
    const needs = [3, 4, 2];
    const lines: RegionLine[] = [];
    let y = 112;
    needs.forEach((n, r) => {
      for (let k = 0; k < n; k++) {
        const need = line(y, ...phrase(`Need ${k} of it.`, 200));
        lines.push(k === 0 ? line(y, [`Stage${r}`, 104], ...need.words) : need);
        y += 12;
      }
    });
    // A drawn lattice of one band: ruled round, a rule between the columns (rows by space).
    const z = latticeOf({
      box: { x0: 100, x1: 340, y0: 100, y1: y },
      lines,
      hRules: [h(100, 100, 340), h(y, 100, 340)],
      vRules: [v(100, 100, y), v(190, 100, y), v(340, 100, y)],
      found: found("lattice"),
    });
    expect(shape(z)).toBe("3×2");
    expect(texts(z as TableZone)[1]).toBe(
      "Stage1 | Need 0 of it. / Need 1 of it. / Need 2 of it. / Need 3 of it.",
    );
    // The same rows as paragraphs beside side headings: lines set ragged, each but the last
    // ending where the next one's first word would not fit, the next going on in lower case. Read
    // line by line their rows cut the paragraphs: running text, no table.
    const prose: RegionLine[] = [];
    let at = 112;
    for (const [r, n] of needs.entries())
      for (let k = 0; k < n; k++) {
        const words = phrase(k + 1 < n ? "and the text of this goes on" : "to its end.", 200);
        if (k === 0) words[0] = ["The", 200];
        prose.push(k === 0 ? line(at, [`Stage${r}`, 104], ...words) : line(at, ...words));
        at += 12;
      }
    expect(
      latticeOf({
        box: { x0: 100, x1: 340, y0: 100, y1: at },
        lines: prose,
        hRules: [h(100, 100, 340), h(at, 100, 340)],
        vRules: [v(100, 100, at), v(190, 100, at), v(340, 100, at)],
        found: found("lattice"),
      }),
    ).toBeNull();
  });

  it("keeps the wrapped text of a first cell in its row by the paragraph rule", () => {
    // Guidelines in the first column, set ragged; two of them wrap, the next line in lower case
    // and too long for the room the line above leaves before the column's text
    // edge, though not before the middle of the white beside it. All lines 12 pt apart.
    const lines: RegionLine[] = [];
    let y = 112;
    for (let r = 0; r < 5; r++) {
      const wraps = r === 1 || r === 3;
      lines.push(
        line(
          y,
          ...phrase(wraps ? "Guideline for the prevention of" : `Guideline ${r}`, 104),
          [`${r}0`, 360],
          [`${r}1`, 400],
        ),
      );
      y += 12;
      if (wraps) {
        lines.push(line(y, ...phrase("infections (1981)", 104)));
        y += 12;
      }
    }
    const z = latticeOf({
      box: { x0: 100, x1: 420, y0: 100, y1: y },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("5×3");
    expect(firsts(z as TableZone)[1]).toBe("Guideline for the prevention of / infections (1981)");
  });

  it("starts a row under a rule drawn over part of the zone: a total under its sum lines (irs-p15 p34)", () => {
    // Figures set right to 200 and 300; the total line holds two of them under short rules.
    const fig = (t: string, right: number): [string, number] => [t, right - CHAR * t.length];
    const lines = [0, 1, 2, 3].map((r) =>
      line(
        112 + 12 * r,
        [`Quarter${r}`, 104],
        fig("12,000", 200),
        [`Later${r}`, 210],
        fig("12,000", 300),
      ),
    );
    lines.push(line(160, fig("$48,000", 200), fig("$51,000", 300)));
    const z = latticeOf({
      box: { x0: 100, x1: 310, y0: 100, y1: 166 },
      lines,
      hRules: [h(100, 100, 310), h(151, 165, 200), h(151, 265, 300), h(166, 100, 310)],
      vRules: [],
      found: found("frame"),
    });
    expect(shape(z)).toBe("5×4");
    expect(texts(z as TableZone)[4]).toBe(" | $48,000 |  | $51,000");
  });

  it("reads the drawn rows of a lattice whose cells wrap their text and break their lines (nasa-20260004379 p8)", () => {
    // A head, then two drawn rows: on the left a paragraph of two lines, on the right three short
    // lines broken by hand, well short of the column's text edge (set by the head). Rows by space
    // cut each paragraph.
    const xs = [100, 300, 420];
    const ys = [100, 116, 156, 196];
    const lines = [line(110, ["Degrees", 104], ...phrase("Intensity of the work", 304))];
    for (const [b, top] of [128, 168].entries())
      lines.push(
        line(
          top,
          ...justified(`Insight ${b} the team observes the work and`, 104, 296),
          ...phrase("Low: surface", 304),
        ),
        line(top + 12, ...phrase("seeks to understand it.", 104), ...phrase("(less time", 304)),
        line(top + 24, ...phrase("and cheaper)", 304)),
      );
    const z = latticeOf({
      box: { x0: 100, x1: 420, y0: 100, y1: 196 },
      lines,
      hRules: ys.map((y) => h(y, 100, 420)),
      vRules: xs.map((x) => v(x, 100, 196)),
      found: found("lattice"),
      grid: {
        xs,
        ys,
        cells: ys
          .slice(1)
          .flatMap((_, row) => [0, 1].map((col) => ({ row, col, rowSpan: 1, colSpan: 1 }))),
      },
    });
    expect(shape(z)).toBe("3×2");
    expect(texts(z as TableZone)[2]).toBe(
      "Insight 1 the team observes the work and / seeks to understand it. | Low: surface / (less time / and cheaper)",
    );
  });

  it("cuts the bands of a drawn lattice whose rules group its rows, each slot a cell (irs-p596 p30)", () => {
    // A head band over a double rule (a band of no word), then three bands of four lines of
    // values each; the drawn cells of a band span two columns and two columns, as an EIC table
    // draws them.
    const xs = [100, 140, 180, 220, 260];
    const ys = [100, 116, 118, 158, 198, 238];
    const head = line(110, ["From", 104], ["To", 144], ["Credit", 184], ["More", 224]);
    const body = [0, 1, 2].flatMap((b) =>
      [0, 1, 2, 3].map((k) => {
        const n = 4 * b + k;
        return line(
          126 + 40 * b + 9 * k,
          [`${n}a`, 104],
          [`${n}b`, 144],
          [`${n}c`, 184],
          [`${n}d`, 224],
        );
      }),
    );
    const lines = [head, ...body];
    const grid = {
      xs,
      ys,
      cells: [
        ...[0, 1].flatMap((row) =>
          [0, 1, 2, 3].map((col) => ({ row, col, rowSpan: 1, colSpan: 1 })),
        ),
        ...[2, 3, 4].flatMap((row) => [
          { row, col: 0, rowSpan: 1, colSpan: 2 },
          { row, col: 2, rowSpan: 1, colSpan: 2 },
        ]),
      ],
    };
    const z = latticeOf({
      box: { x0: 100, x1: 260, y0: 100, y1: 238 },
      lines,
      hRules: ys.map((y) => h(y, 100, 260)),
      vRules: [
        v(100, 100, 238),
        v(180, 100, 238),
        v(260, 100, 238),
        v(140, 100, 118),
        v(220, 100, 118),
      ],
      found: found("lattice"),
      grid,
    }) as TableZone;
    expect(shape(z)).toBe("13×4");
    expect(z.headRows).toBe(1);
    expect(texts(z)[0]).toBe("From | To | Credit | More");
    expect(texts(z)[5]).toBe("4a | 4b | 4c | 4d");
    expect(z.cells.every((c) => c.colSpan === 1 && c.rowSpan === 1)).toBe(true);
    expect(breaches(z, lines)).toEqual([]);
  });
});

describe("column edges as ranges", () => {
  // A head of two years over rows of figures, in a drawn box; three of the nine rows open with
  // an entry in a first column, fewer lines than a column of space needs (TABLE_MIN_LINES) and
  // under SPAN_SHARE of the lines, at the x of each of `starts`.
  const stubs = (starts: number[]) => {
    const lines = [line(110, ["2025", 204], ["2026", 264])];
    let k = 0;
    for (let r = 0; r < 9; r++) {
      const y = 124 + 12 * r;
      const values: Array<[string, number]> = [
        [`${r}1.5`, 204],
        [`${r}2.5`, 264],
      ];
      lines.push(r % 4 !== 0 ? line(y, ...values) : line(y, [`Area${r}`, starts[k++]], ...values));
    }
    return latticeOf({
      box: { x0: 100, x1: 300, y0: 100, y1: 236 },
      lines,
      hRules: [h(100, 100, 300), h(236, 100, 300)],
      vRules: [],
      found: found("lattice"),
    });
  };

  it("parts a first column of few entries from the margin when they start at one x (ALIGN_PT)", () => {
    expect(shape(stubs([104, 104.4, 104.8]))).toBe("10×3");
    // Entries 3 pt apart from each other are no column of their own.
    expect(stubs([104, 107, 110])?.xs.length).not.toBe(4);
  });

  it("takes a drawn wall for the free lines a note under the table leaves too few (irs-p15 p32)", () => {
    // Four columns drawn over three lines, then a note of two lines across the columns under the
    // walls: the first wall's strip is free on three lines only.
    const cols = (y: number, ...ts: string[]) =>
      line(y, ...ts.map((t, k): [string, number] => [t, 104 + 60 * k]));
    const lines = [
      cols(112, "July", "Oct.", "Jan.", "Apr."),
      cols(124, "thru", "thru", "thru", "thru"),
      cols(136, "Sept", "Dec.", "Mar.", "June"),
      line(154, ...phrase("* The lookback period for a filer who filed", 104)),
      line(166, ...phrase("2024 or 2025 is calendar year", 104)),
    ];
    const z = latticeOf({
      box: { x0: 100, x1: 340, y0: 100, y1: 172 },
      lines,
      hRules: [h(100, 100, 340), h(142, 100, 340), h(172, 100, 340)],
      vRules: [
        v(100, 100, 172),
        v(160, 100, 142),
        v(220, 100, 142),
        v(280, 100, 142),
        v(340, 100, 172),
      ],
      found: found("lattice"),
    });
    expect(z?.xs).toEqual([100, 160, 220, 280, 340]);
    expect(texts(z as TableZone)[0]).toBe("July | Oct. | Jan. | Apr.");
    expect(breaches(z as TableZone, lines)).toEqual([]);
  });

  it("adds a rule drawn over part of a ruled table where white space parts its columns (irs-p15 p52)", () => {
    // Walls at 160 and 220 run the zone; the one at 300 stops beside a cell that spans the last
    // two columns, so it runs 0.7 of the zone.
    const row = (y: number, r: number) =>
      line(y, [`item${r}`, 104], [`w${r}`, 164], [`Exempt${r}`, 224], [`Taxed${r}`, 304]);
    const lines = [
      ...[112, 124, 136, 148, 160, 172].map((y, r) => row(y, r)),
      line(196, ["item6", 104], ["w6", 164], ...phrase("Exempt if service is performed for", 224)),
      line(208, ...phrase("a purpose specified in section", 224)),
      line(220, ["item7", 104], ["w7", 164], ...phrase("Exempt under certain conditions.", 224)),
      ...[256, 268, 280, 292].map((y, r) => row(y, r + 8)),
    ];
    const z = latticeOf({
      box: { x0: 100, x1: 400, y0: 100, y1: 300 },
      lines,
      hRules: [h(100, 100, 400), h(300, 100, 400)],
      vRules: [
        v(100, 100, 300),
        v(160, 100, 300),
        v(220, 100, 300),
        v(300, 100, 180),
        v(300, 240, 300),
        v(400, 100, 300),
      ],
      found: found("frame"),
    });
    expect(z?.xs).toEqual([100, 160, 220, 300, 400]);
    expect(z?.cols.value).toBe("rules");
    expect(texts(z as TableZone)[0]).toBe("item0 | w0 | Exempt0 | Taxed0");
    expect(breaches(z as TableZone, lines)).toEqual([]);
  });

  it("settles an edge of space on the side of a shading in its white, else in its middle", () => {
    // A shaded first column whose fill ends 2 pt before the second column's text; the second
    // gap has no wall.
    const lines = Array.from({ length: 5 }, (_, r) =>
      line(112 + 12 * r, [`k${r}`, 104], [`v${r}`, 164], [`w${r}`, 224]),
    );
    const z = latticeOf({
      box: { x0: 100, x1: 280, y0: 100, y1: 172 },
      lines,
      hRules: [h(100, 100, 280), h(172, 100, 280)],
      vRules: [],
      shades: [{ x0: 100, x1: 162, y0: 100, y1: 172 }],
      found: found("frame"),
    });
    // The text of the columns ends at 114 and 174 and starts at 164 and 224.
    expect(z?.xs).toEqual([100, 162, 199, 280]);
  });
});

describe("tables without rules between their rows: the vetting measures", () => {
  /** A phrase of `n` words of four letters, three points apart, from `x0`. */
  const fours = (y: number, x0: number, n: number, cap = false): Array<[string, number]> =>
    Array.from({ length: n }, (_, i): [string, number] => [
      `${cap ? "W" : "w"}${String.fromCharCode(97 + ((i + y) % 26))}rd`,
      x0 + 23 * i,
    ]);
  const frame = (lines: RegionLine[], x1: number, y1: number) =>
    latticeOf({
      box: { x0: 100, x1, y0: 100, y1 },
      lines,
      hRules: [h(100, 100, x1), h(y1, 100, x1)],
      vRules: [],
      found: found("frame"),
    });

  it("connectivity: the share of filled cells with a neighbour in their row and in their column", () => {
    const cell = (row: number, col: number) => ({ row, col, lines: [line(110, ["x", 100])] });
    expect(connectivity([cell(0, 0), cell(0, 1), cell(1, 0), cell(1, 1)])).toBe(1);
    // Two cells alone in their rows: two of four held.
    expect(connectivity([cell(0, 0), cell(0, 1), cell(1, 0), cell(2, 1)])).toBe(0.5);
  });

  it("finds no table in text set in two columns whose lines open with capitals", () => {
    // Every line of both columns fills its column with words of four letters; no line starts in
    // lower case, so no row edge reads as cutting a paragraph: the text-columns measure tells it.
    const lines = Array.from({ length: 6 }, (_, r) =>
      line(112 + 12 * r, ...fours(r, 100, 8, true), ...fours(r + 3, 310, 8, true)),
    );
    const cells = lines.flatMap((l) =>
      [0, 1].map((col) => ({
        col,
        colSpan: 1,
        lines: [
          lineOf(
            l.row,
            l.row,
            l.words.filter((w) => w.x0 < 300 === (col === 0)),
          ),
        ],
      })),
    );
    expect(textColumns(cells, SIZE).full).toBe(1);
    expect(textColumns(cells, SIZE).item).toBeGreaterThan(25);
    expect(frame(lines, 500, 180)).toBeNull();
  });

  it("reads a table keyed by its first column, its cells wrapping side by side (arxiv-2611.23934 p4)", () => {
    // An empty head cell over the stub column, three entries in it flush left, and three columns of
    // text that wraps over three lines in each row.
    const lines: RegionLine[] = [line(110, ["Headone", 160], ["Headtwo", 260], ["Headthr", 360])];
    for (let r = 0; r < 3; r++) {
      const y = 124 + 36 * r;
      lines.push(
        line(y, [`Entry${r}`, 100], ...fours(y, 160, 3), ...fours(y, 260, 3), ...fours(y, 360, 3)),
      );
      lines.push(
        line(y + 12, ...fours(y + 1, 160, 3), ...fours(y + 1, 260, 3), ...fours(y + 1, 360, 3)),
      );
      lines.push(
        line(y + 24, ...fours(y + 2, 160, 1), ...fours(y + 2, 260, 1), ...fours(y + 2, 360, 2)),
      );
    }
    const z = frame(lines, 440, 236);
    expect(shape(z)).toBe("4×4");
    expect(firsts(z as TableZone)).toEqual(["", "Entry0", "Entry1", "Entry2"]);
    expect(breaches(z as TableZone, lines)).toEqual([]);
  });

  it("reads a sparse table between rules whose rows are keyed by the first column (arxiv-2611.16444 p2)", () => {
    // Values only where a field has them: rows of four, five and six cells, none the usual one
    // in REGULAR of the rows.
    const fill = [
      [1, 2, 3, 4, 5],
      [1, 2, 5],
      [1, 3, 4, 5],
      [2, 3, 4],
      [1, 2, 3, 4, 5],
      [1, 4, 5],
      [2, 3, 5],
    ];
    const lines = fill.map((cols, r) =>
      line(
        112 + 12 * r,
        [`band${r}`, 104],
        ...cols.map((k): [string, number] => [`2${k}.${r}`, 104 + 50 * k]),
      ),
    );
    const z = frame(lines, 380, 196);
    expect(shape(z)).toBe("7×6");
    // Two of its rows a phrase across the columns, as a listing sets its lines: five rows of
    // seven fit the columns, under KEYED_ROWS, and the frame holds no table.
    const unkeyed = fill.map((cols, r) =>
      r === 1 || r === 4
        ? line(112 + 12 * r, [`band${r}`, 104], ...phrase("see the note set under the table", 160))
        : line(
            112 + 12 * r,
            [`band${r}`, 104],
            ...cols.map((k): [string, number] => [`2${k}.${r}`, 104 + 50 * k]),
          ),
    );
    const refused = latticeDecision({
      box: { x0: 100, x1: 380, y0: 100, y1: 196 },
      lines: unkeyed,
      hRules: [h(100, 100, 380), h(196, 100, 380)],
      vRules: [],
      found: found("frame"),
    });
    expect(refused.value).toBeNull();
    expect(
      refused.evidence.find(
        (e) => e.rule === "rows keyed by the first column that fit the columns",
      ),
    ).toMatchObject({ pass: false });
  });

  // Entries in the first column, each with two paragraphs of five lines beside it (four lines
  // justified, seven words of four letters, and a last line of three words): in the second
  // column from 150 to 311, in the third from 330 to 491.
  const compared = (entry: (e: number) => string) => {
    const lines: RegionLine[] = [];
    for (let e = 0; e < 3; e++) {
      const top = 112 + 78 * e;
      for (let k = 0; k < 5; k++) {
        const y = top + 12 * k;
        const cell = (x0: number, x1: number, from: number) => {
          const ws = fours(y + from, x0, k < 4 ? 7 : 3, k === 0);
          return k < 4 ? justified(ws.map(([t]) => t).join(" "), x0, x1) : ws;
        };
        const first: Array<[string, number]> = k === 0 ? [[entry(e), 104]] : [];
        lines.push(line(y, ...first, ...cell(150, 311, 0), ...cell(330, 491, 7)));
      }
    }
    return lines;
  };

  it("keeps a framed table whose cells are justified paragraphs beside a column of entries", () => {
    const lines = compared((e) => ["Access", "Archive", "Backup"][e]);
    const z = frame(lines, 500, 340);
    expect(shape(z)).toBe("3×3");
    expect(firsts(z as TableZone)).toEqual(["Access", "Archive", "Backup"]);
    expect(breaches(z as TableZone, lines)).toEqual([]);
  });

  it("refuses list marks beside paragraphs: the marks open the lines of the text beside them", () => {
    // `o` set before each item, as nist-cswp29's lists are: text in columns with its marks; and
    // the numbers of points ("4.3.", "(iv)") before an act's paragraphs.
    for (const mark of [
      () => "o",
      (e: number) => `4.${e + 3}.`,
      (e: number) => `(${"iv".repeat(e + 1)})`,
    ])
      expect(frame(compared(mark), 500, 340)).toBeNull();
  });

  it("text in columns: every column running text, or list marks with the text beside them", () => {
    // Four entries, each beside a paragraph of three full lines of nine words.
    const cell = (col: number, ...ls: RegionLine[]) => ({ col, colSpan: 1, lines: ls });
    const text = (y: number, x0: number) =>
      line(y, ...justified("Wxrd ".repeat(9).trim(), x0, x0 + 214));
    const at = (k: number) => 112 + 36 * k;
    const prose = [0, 1, 2, 3].map((k) =>
      cell(1, ...[0, 1, 2].map((i) => text(at(k) + 12 * i, 150))),
    );
    const terms = ["Access", "Archive", "Backup", "Cipher"].map((t, k) =>
      cell(0, line(at(k), [t, 104])),
    );
    const marks = [0, 1, 2, 3].map((k) => cell(0, line(at(k), ["o", 104])));
    expect(textInColumns([...terms, ...prose], SIZE).text).toBe(false);
    expect(textInColumns([...marks, ...prose], SIZE).text).toBe(true);
    const left = [0, 1, 2, 3].map((k) => cell(0, ...[0, 1, 2].map((i) => text(at(k) + 12 * i, 0))));
    expect(textInColumns([...left, ...prose], SIZE).text).toBe(true);
  });

  it("text in columns: numbers of points and lines without a dot, run together, under a head", () => {
    // The same paragraphs beside minutes' points ("2.1"), an agreement's clauses ("1.2.6", "iii")
    // and pleading paper's line numbers, the last four run together in one cell.
    const cell = (col: number, ...ls: RegionLine[]) => ({ col, colSpan: 1, lines: ls });
    const text = (y: number, x0: number) =>
      line(y, ...justified("Wxrd ".repeat(9).trim(), x0, x0 + 214));
    const at = (k: number) => 112 + 36 * k;
    const prose = [0, 1, 2, 3].map((k) =>
      cell(1, ...[0, 1, 2].map((i) => text(at(k) + 12 * i, 150))),
    );
    const firsts = (ts: string[]) => ts.map((t, k) => cell(0, line(at(k), ...phrase(t, 104))));
    for (const ts of [
      ["2.1", "2.2", "2.3", "2.4"],
      ["1.2.6", "1.2.7", "1.2.8", "1.2.10"],
      ["(a)", "i", "ii", "iii"],
      ["21", "22", "23", "25 26 27 28"],
    ])
      expect(textInColumns([...firsts(ts), ...prose], SIZE).text).toBe(true);
    // A head over the points: the lead line of the list.
    const headed = [
      cell(0, line(96, ...phrase("Minutes", 104))),
      ...firsts(["2.1", "2.2", "2.3", "2.4"]),
    ];
    expect(textInColumns([...headed, ...prose], SIZE).text).toBe(true);
    // A word among the points, or words of the letters of roman numbers, are entries: a table.
    expect(textInColumns([...firsts(["2.1", "Access", "2.3", "2.4"]), ...prose], SIZE).text).toBe(
      false,
    );
    expect(textInColumns([...firsts(["civil", "ill", "vivid", "lid"]), ...prose], SIZE).text).toBe(
      false,
    );
  });

  it("keeps a sign between two rows with the row below, nearer it (arxiv-2611.23934 p5)", () => {
    const lines: RegionLine[] = [];
    for (let r = 0; r < 5; r++) {
      lines.push(line(112 + 16 * r, [`a${r}`, 104], [`b${r}`, 164]));
      if (r === 2) lines.push(line(112 + 16 * r + 9, ["√", 120]));
    }
    const z = latticeOf({
      box: { x0: 100, x1: 220, y0: 100, y1: 190 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("5×2");
    const sign = (z as TableZone).cells.find((c) =>
      c.lines.some((l) => l.words.some((w) => w.text === "√")),
    );
    expect(sign?.row).toBe(3);
  });

  it("keeps an indented line and a line under the last row in the cell above (rfc9110 p121, rfc9562 p1)", () => {
    // Rows of a name and a rule 12 pt apart; the second rule goes on in a line indented 12 pt
    // past where the rules start, and the last rule in a line under it at the rules' edge.
    const lines = [
      line(112, ["name0", 104], ...phrase("= rule zero", 200)),
      line(124, ["name1", 104], ...phrase("= rule one", 200)),
      line(136, ...phrase("( goes on )", 212)),
      line(148, ["name2", 104], ...phrase("= rule two", 200)),
      line(160, ["name3", 104], ...phrase("= rule three", 200)),
      line(172, ...phrase("and ends", 200)),
    ];
    const z = latticeOf({
      box: { x0: 100, x1: 300, y0: 100, y1: 178 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("4×2");
    expect(texts(z as TableZone)[1]).toBe("name1 | = rule one / ( goes on )");
    expect(texts(z as TableZone)[3]).toBe("name3 | = rule three / and ends");
  });

  it("keeps the next item of a list in its cell between rows of one line (gao-08-705 p17)", () => {
    // Stages and their processes 12 pt apart, each process a line opening with a dash; the
    // second stage has three.
    const lines = [
      line(112, ["Stage1", 104], ["-", 200], ...phrase("defining the criteria", 208)),
      line(124, ["Stage2", 104], ["-", 200], ...phrase("creating the portfolio", 208)),
      line(136, ["-", 200], ...phrase("evaluating the portfolio", 208)),
      line(148, ["-", 200], ...phrase("conducting reviews", 208)),
      line(160, ["Stage3", 104], ["-", 200], ...phrase("instituting the board", 208)),
    ];
    const z = latticeOf({
      box: { x0: 100, x1: 340, y0: 100, y1: 166 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("3×2");
  });

  it("keeps the bullet lists of a row keyed by its first column in their cells (nasa-20260001370 p12)", () => {
    // A drawn lattice of one band, rows by space: two entries in the first column, beside each
    // two lists of bullet items, some items wrapping; every line 12 pt apart. The lists' lines
    // fill the columns, but they are items and wrapped lines of the lists in the entry's cells.
    const lines: RegionLine[] = [];
    let y = 112;
    for (const r of [0, 1]) {
      lines.push(
        line(
          y,
          [`Entry${r}`, 104],
          ["•", 164],
          ...phrase("first item", 172),
          ["•", 264],
          ["long", 272],
        ),
        line(y + 12, ["•", 164], ...phrase("second item", 172), ["wrapped", 272]),
        line(y + 24, ["word", 172], ["•", 264], ...phrase("third item", 272)),
      );
      y += 36;
    }
    const z = latticeOf({
      box: { x0: 100, x1: 360, y0: 100, y1: y },
      lines,
      hRules: [h(100, 100, 360), h(y, 100, 360)],
      vRules: [100, 160, 260, 360].map((x) => v(x, 100, y)),
      found: found("lattice"),
    });
    expect(shape(z)).toBe("2×3");
  });

  it("keeps lines staggered down columns of their own apart (irs-i1040sc p18)", () => {
    // A drawn lattice of one band: four columns of entries 12 pt apart, each column 3 pt below the
    // one to its left. Read as one line, side by side lines would chain down the page; no cell
    // takes in two entries of its column.
    const lines: RegionLine[] = [];
    for (let i = 0; i < 6; i++)
      for (let k = 0; k < 4; k++)
        lines.push(line(112 + 12 * i + 3 * k, [`e${k}${i}`, 104 + 80 * k]));
    lines.sort((a, b) => a.row.y - b.row.y);
    const z = latticeOf({
      box: { x0: 100, x1: 420, y0: 100, y1: 200 },
      lines,
      hRules: [h(100, 100, 420), h(200, 100, 420)],
      vRules: [100, 180, 260, 340, 420].map((x) => v(x, 100, 200)),
      found: found("lattice"),
    });
    expect(z).not.toBeNull();
    for (const c of (z as TableZone).cells) expect(c.lines.length).toBeLessThanOrEqual(1);
  });

  it("keeps the bulleted points under a value in its row, set before the column's start", () => {
    // An agenda: times and sessions in one-line rows 12 pt apart; under the second session two
    // points, a bullet 16 pt before the column's start, each a usual step down.
    const rows: Array<Array<[string, number]>> = [
      [
        ["9:00", 104],
        ["Check-in", 180],
      ],
      [
        ["9:30", 104],
        ["Opening", 180],
      ],
      [
        ["•", 164],
        ["Remarks", 180],
      ],
      [
        ["•", 164],
        ["Greetings", 180],
      ],
      [
        ["10:00", 104],
        ["Session", 180],
      ],
      [
        ["11:00", 104],
        ["Break", 180],
      ],
      [
        ["11:15", 104],
        ["Panel", 180],
      ],
    ];
    const z = latticeOf({
      box: { x0: 100, x1: 300, y0: 100, y1: 190 },
      lines: rows.map((r, i) => line(112 + 12 * i, ...r)),
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("5×2");
    expect(texts(z as TableZone)[1]).toBe("9:30 | Opening / • Remarks / • Greetings");
  });

  it("reads a row of one value in a table of one-line rows as a row", () => {
    // Five rows 12 pt apart, the third with a value in its third column only: the step by
    // regularity is the usual step, so the line is a row, not the next line of a cell.
    const lines = [0, 1, 2, 3, 4].map((r) =>
      r === 2
        ? line(112 + 12 * r, ["32.5", 224])
        : line(112 + 12 * r, [`name${r}`, 104], [`${r}1.0`, 164], [`${r}2.0`, 224]),
    );
    const z = latticeOf({
      box: { x0: 100, x1: 300, y0: 100, y1: 166 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("5×3");
  });

  it("reads a row of one value as a row when its column ends at the box's edge", () => {
    // As above, the box ending where the last column's text does: the value above leaves no room
    // before the edge, yet between one-line rows a value alone is a row, not one stacked in a cell.
    const lines = [0, 1, 2, 3, 4].map((r) =>
      r === 2
        ? line(112 + 12 * r, ["32.5", 224])
        : line(112 + 12 * r, [`name${r}`, 104], [`${r}1.0`, 164], [`${r}2.0`, 224]),
    );
    const z = latticeOf({
      box: { x0: 100, x1: 245, y0: 100, y1: 166 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("5×3");
    expect(texts(z as TableZone)[2]).toBe(" |  | 32.5");
  });

  it("reads a row of one value as a row in a middle column of figures set right", () => {
    // Figures set right to 200 in the second column, the edge of space at 212: each figure ends
    // within a figure's width of it.
    const fig = (t: string, right: number): [string, number] => [t, right - CHAR * t.length];
    const lines = [0, 1, 2, 3, 4].map((r) =>
      r === 2
        ? line(112 + 12 * r, fig("75.5", 200))
        : line(112 + 12 * r, [`name${r}`, 104], fig(`${r}1.0`, 200), [`note${r}`, 224]),
    );
    const z = latticeOf({
      box: { x0: 100, x1: 300, y0: 100, y1: 166 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("5×3");
    expect(texts(z as TableZone)[2]).toBe(" | 75.5 | ");
  });

  it("reads a row of one value as a row in a column of values centred, of unlike widths", () => {
    // Values centred on 250: none shares an edge with another, so none is set off its column's
    // edges, and the value alone is a row.
    const mid = (t: string): [string, number] => [t, 250 - (CHAR * t.length) / 2];
    const values = ["1.5", "12.25", "", "100.125", "7.0"];
    const lines = values.map((t, r) =>
      r === 2
        ? line(112 + 12 * r, mid("4.0625"))
        : line(112 + 12 * r, [`name${r}`, 104], [`${r}1.0`, 164], mid(t)),
    );
    const z = latticeOf({
      box: { x0: 100, x1: 300, y0: 100, y1: 166 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("5×3");
    expect(texts(z as TableZone)[2]).toBe(" |  | 4.0625");
  });

  it("reads a word stacked under a one-word name at its column's edge as the name's next line", () => {
    // Names in the last column, one line a row; the third, "Headway", leaves no room before the
    // column's edge for "Gloucestershire", set a usual step under it: the cell's text wraps.
    const names = ["Charity", "Foundation", "Headway", "Trust", "Council"];
    const lines = names.map((t, r) =>
      line(112 + 12 * r + (r > 2 ? 12 : 0), [`name${r}`, 104], [`${r}1.0`, 164], [t, 224]),
    );
    lines.splice(3, 0, line(148, ["Gloucestershire", 224]));
    const z = latticeOf({
      box: { x0: 100, x1: 300, y0: 100, y1: 178 },
      lines,
      hRules: [],
      vRules: [],
      found: found("strips"),
    });
    expect(shape(z)).toBe("5×3");
    expect(texts(z as TableZone)[2]).toBe("name2 | 21.0 | Headway / Gloucestershire");
  });
});

describe("drawn grids of a script without case, read right to left", () => {
  /** A word of a right-to-left script ending at `x1`, its letters drawn right to left. */
  const rtlWord = (text: string, x1: number, y: number): Word => {
    const chars = [...text];
    const glyphs = chars.map((c, i) => ({
      c,
      x: x1 - (i + 1) * CHAR,
      w: CHAR,
      style: { bold: false },
    }));
    return {
      glyphs,
      x0: x1 - CHAR * chars.length,
      x1,
      y,
      size: SIZE,
      text,
      rtl: true,
    } as unknown as Word;
  };
  /** The words of a phrase read from the right, its first word ending at `x1`. */
  const rtlPhrase = (ws: readonly string[], x1: number, y: number, gap = 0.3 * SIZE): Word[] => {
    const out: Word[] = [];
    let x = x1;
    for (const t of ws) {
      out.push(rtlWord(t, x, y));
      x -= CHAR * [...t].length + gap;
    }
    return out;
  };
  /** A phrase justified from x1 (where it starts) to x0 (where it ends). */
  const rtlJustified = (ws: readonly string[], x0: number, x1: number, y: number): Word[] => {
    const ink = ws.reduce((s, t) => s + CHAR * [...t].length, 0);
    return rtlPhrase(ws, x1, y, (x1 - x0 - ink) / (ws.length - 1));
  };
  const scripts: Array<[string, string[]]> = [
    [
      "Hebrew",
      ["שלום", "עולם", "ספר", "בית", "מים", "אור", "דרך", "עיר", "לחם", "יום", "שנה", "ילד"],
    ],
    [
      "Arabic",
      ["سلام", "عالم", "كتاب", "بيت", "ماء", "نور", "طريق", "مدينة", "خبز", "يوم", "سنة", "ولد"],
    ],
  ];
  const pick = (ws: readonly string[], from: number, n: number) =>
    Array.from({ length: n }, (_, i) => ws[(from + i) % ws.length]);
  const gridOf = (xs: number[], ys: number[]) => ({
    xs,
    ys,
    cells: ys
      .slice(1)
      .flatMap((_, row) => xs.slice(1).map((__, col) => ({ row, col, rowSpan: 1, colSpan: 1 }))),
  });

  for (const [script, ws] of scripts) {
    // Two columns ruled at 100, 220 and 340; the text of each cell set right, from 336 and 216.
    // The right column's phrases are of two words, one of four: only that one reaches the
    // column's text start, at the line's end.
    const head = (y: number) =>
      line(y, ...rtlPhrase(pick(ws, 0, 1), 336, y), ...rtlPhrase(pick(ws, 1, 1), 216, y));
    const row = (y: number, r: number) =>
      line(
        y,
        ...rtlPhrase(pick(ws, r, r === 2 ? 4 : 2), 336, y),
        ...rtlPhrase(pick(ws, r + 5, 1), 216, y),
      );

    it(`reads one-line rows of ${script} in one drawn band as rows: each line leaves room at its end`, () => {
      const lines = [head(110), ...[0, 1, 2, 3, 4].map((r) => row(128 + 16 * r, r))];
      const xs = [100, 220, 340];
      const ys = [100, 116, 200];
      const z = latticeOf({
        box: { x0: 100, x1: 340, y0: 100, y1: 200 },
        lines,
        hRules: ys.map((y) => h(y, 100, 340)),
        vRules: xs.map((x) => v(x, 100, 200)),
        found: found("lattice"),
        grid: gridOf(xs, ys),
      });
      expect(shape(z)).toBe("6×2");
      expect(breaches(z as TableZone, lines)).toEqual([]);
    });

    it(`reads one-line rows of ${script} with a rule between each as the drawn rows`, () => {
      const lines = [head(110), ...[0, 1, 2, 3, 4].map((r) => row(126 + 16 * r, r))];
      const xs = [100, 220, 340];
      const ys = [100, 116, 132, 148, 164, 180, 196];
      const z = latticeOf({
        box: { x0: 100, x1: 340, y0: 100, y1: 196 },
        lines,
        hRules: ys.map((y) => h(y, 100, 340)),
        vRules: xs.map((x) => v(x, 100, 196)),
        found: found("lattice"),
        grid: gridOf(xs, ys),
      });
      expect(shape(z)).toBe("6×2");
      expect(z?.rows.value).toBe("rules");
    });

    it(`reads the drawn rows of ${script} cells whose text wraps at the line's end (left)`, () => {
      // The mirror of the lattice whose cells wrap their text: on the right a paragraph of two
      // lines, the first justified across its column, on the left three short lines broken by
      // hand, short of the column's text start (set by the head).
      const xs = [100, 220, 420];
      const ys = [100, 116, 156, 196];
      const lines = [
        line(110, ...rtlPhrase(pick(ws, 0, 1), 416, 110), ...rtlPhrase(pick(ws, 1, 6), 216, 110)),
      ];
      for (const [b, top] of [128, 168].entries())
        lines.push(
          line(
            top,
            ...rtlJustified(pick(ws, b, 9), 224, 416, top),
            ...rtlPhrase(pick(ws, b + 3, 2), 216, top),
          ),
          line(
            top + 12,
            ...rtlPhrase(pick(ws, b + 4, 3), 416, top + 12),
            ...rtlPhrase(pick(ws, b + 6, 1), 216, top + 12),
          ),
          line(top + 24, ...rtlPhrase(pick(ws, b + 7, 2), 216, top + 24)),
        );
      const z = latticeOf({
        box: { x0: 100, x1: 420, y0: 100, y1: 196 },
        lines,
        hRules: ys.map((y) => h(y, 100, 420)),
        vRules: xs.map((x) => v(x, 100, 196)),
        found: found("lattice"),
        grid: gridOf(xs, ys),
      });
      expect(shape(z)).toBe("3×2");
      expect(breaches(z as TableZone, lines)).toEqual([]);
    });

    it(`text in columns: ${script} paragraphs with the numbers of their points at the right`, () => {
      // Four paragraphs of three full lines of nine words set from 336, each opened at the right
      // by its number ("2.", "3.", …) in a column of its own from 342, under a head line.
      const cell = (col: number, ...ls: RegionLine[]) => ({ col, colSpan: 1, lines: ls });
      const at = (k: number) => 112 + 36 * k;
      const prose = [0, 1, 2, 3].map((k) =>
        cell(
          0,
          ...[0, 1, 2].map((i) =>
            line(at(k) + 12 * i, ...rtlPhrase(pick(ws, 0, 9), 336, at(k) + 12 * i)),
          ),
        ),
      );
      const numbers = [0, 1, 2, 3].map((k) => cell(1, line(at(k), [`${k + 2}.`, 342])));
      const head = cell(1, line(96, ...rtlPhrase(pick(ws, 0, 3), 352, 96)));
      expect(textInColumns([...prose, ...numbers], SIZE).text).toBe(true);
      expect(textInColumns([...prose, head, ...numbers], SIZE).text).toBe(true);
    });
  }
});

describe("a head drawn alone", () => {
  // A drawn head of two cells, then rows of a name and a figure set under it without rules.
  const head = () => [line(112, ["Name", 104], ["2026", 300])];
  const body = (n: number, top = 136) =>
    Array.from({ length: n }, (_, r) =>
      line(top + 16 * r, ...phrase(`Region number ${r}`, 104), [`${r}10,5`, 300]),
    );

  it("is the head of the rows under it that fit its columns, not of prose (ru-gov-60570 p2)", () => {
    const lines = [...head(), ...body(5)];
    const zones = pageZones(
      pageOf(lines, { lattices: [lattice([100, 280, 360], [100, 120])] }),
      new Set(),
    );
    expect(zones.map(shape)).toEqual(["6×2"]);
    expect(zones[0].xs).toEqual([100, 280, 360]);
    expect(zones[0].headRows).toBe(1);
    expect(texts(zones[0])[1]).toBe("Region number 0 | 010,5");
    expect(breaches(zones[0], lines)).toEqual([]);
    const prose = [
      "The text under the box runs on over",
      "several lines and it is set as one",
      "paragraph whose lines are full and",
      "that ends here at last with a line.",
    ].map((t, r) => line(136 + 12 * r, ...justified(t, 100, 360)));
    const boxed = pageZones(
      pageOf([...head(), ...prose], { lattices: [lattice([100, 280, 360], [100, 120])] }),
      new Set(),
    );
    // A drawn box of one row over prose stays a box of its own.
    expect(boxed.map((z) => [shape(z), z.box.y1])).toEqual([["1×2", 120]]);
  });

  it("leaves a line of one cell far under the last row, a slug at the foot of the page", () => {
    const lines = [...head(), ...body(5), line(240, ["2385036-2026", 300])];
    const zones = pageZones(
      pageOf(lines, { lattices: [lattice([100, 280, 360], [100, 120])] }),
      new Set(),
    );
    expect(zones.map(shape)).toEqual(["6×2"]);
    expect(zones[0].box.y1).toBeLessThan(230);
  });
});
