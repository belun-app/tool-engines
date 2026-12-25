/** The zone invariants Z1–Z9 (_pdf-invariants.ts) on hand-made tables and figures. */
import { describe, expect, it } from "vitest";
import {
  checkCaptions,
  checkCellWords,
  checkEdges,
  checkFigures,
  checkJoined,
  checkStacked,
  checkTiling,
  checkZoneWords,
  checkZonesApart,
} from "./_pdf-invariants.js";
import { type RegionLine, lineOf } from "./_pdf-lines.js";
import type { Word } from "./_pdf-page.js";
import type { Cell, FigureZone, TableZone } from "./_pdf-zones.js";

const word = (text: string, x0: number, y: number, x1 = x0 + 6 * text.length, size = 10): Word => ({
  glyphs: [],
  x0,
  x1,
  y,
  size,
  text,
});

const line = (...words: Word[]): RegionLine => {
  const row = { y: words[0].y, size: words[0].size, words };
  return lineOf(row, row, words);
};

const decided = <T>(value: T) => ({ value, evidence: [] });

/** A table of `rows` × `cols` slots on even edges, one word a cell, cells given or one a slot. */
function table(
  rows: number,
  cols: number,
  o: { cells?: Cell[]; xs?: number[]; ys?: number[]; empty?: boolean } = {},
): TableZone {
  const xs = o.xs ?? Array.from({ length: cols + 1 }, (_, i) => 100 + 60 * i);
  const ys = o.ys ?? Array.from({ length: rows + 1 }, (_, i) => 100 + 20 * i);
  const cells =
    o.cells ??
    Array.from({ length: rows * cols }, (_, i): Cell => {
      const row = Math.floor(i / cols);
      const col = i % cols;
      const box = { x0: xs[col], x1: xs[col + 1], y0: ys[row], y1: ys[row + 1] };
      return {
        row,
        col,
        rowSpan: 1,
        colSpan: 1,
        box,
        lines: o.empty ? [] : [line(word(`r${row}c${col}`, box.x0 + 4, box.y1 - 6, box.x0 + 30))],
        shade: "",
        head: row === 0,
      };
    });
  return {
    kind: "table",
    box: { x0: xs[0], x1: xs[xs.length - 1], y0: ys[0], y1: ys[ys.length - 1] },
    found: decided("lattice"),
    xs,
    ys,
    cols: decided("space"),
    rows: decided("space"),
    cells,
    headRows: 1,
    aligns: xs.slice(1).map(() => "left"),
    border: null,
    notes: [],
    caption: null,
    tag: 0,
  };
}

const kinds = (v: { invariant: string }[]) => v.map((x) => x.invariant);

describe("Z1: zones apart from each other and from the text", () => {
  it("accepts zones side by side and words outside them", () => {
    const a = table(2, 2);
    const b = { ...table(2, 2), box: { x0: 300, x1: 400, y0: 100, y1: 140 } };
    expect(checkZonesApart([a, b], [word("text", 100, 200)])).toEqual([]);
  });

  it("flags overlapping zones and a text word inside a zone", () => {
    const a = table(2, 2);
    const v = checkZonesApart([a, table(2, 2)], [word("in", 120, 115)]);
    expect(kinds(v)).toEqual(["Z1", "Z1"]);
  });
});

describe("Z2: the flow of a region is stacked", () => {
  it("accepts parts top down that touch", () => {
    const flow = [
      { y0: 0, y1: 50 },
      { y0: 50, y1: 80 },
    ];
    expect(checkStacked(new Map([[1, flow]]))).toEqual([]);
  });

  it("flags a part that starts above the end of the one before", () => {
    const flow = [
      { y0: 0, y1: 50 },
      { y0: 40, y1: 80 },
    ];
    expect(kinds(checkStacked(new Map([[1, flow]])))).toEqual(["Z2"]);
  });
});

describe("Z3: every word of a table in one place", () => {
  it("accepts the words of its cells, caption and notes", () => {
    const t = table(2, 2);
    const words = t.cells.flatMap((c) => c.lines.flatMap((l) => l.words));
    expect(checkZoneWords(t, words)).toEqual([]);
  });

  it("flags a word in no cell and a word in two", () => {
    const t = table(2, 2);
    const words = t.cells.flatMap((c) => c.lines.flatMap((l) => l.words));
    const twice = { ...t, notes: [t.cells[0].lines[0]] };
    expect(kinds(checkZoneWords(twice, words))).toEqual(["Z3"]);
    expect(kinds(checkZoneWords(t, [...words, word("lost", 0, 0)]))).toEqual(["Z3"]);
  });
});

describe("Z4: cells tile the lattice", () => {
  it("accepts one cell a slot, and a span with the slots it covers left out", () => {
    expect(checkTiling(table(2, 3))).toEqual([]);
    const t = table(2, 2);
    const wide = { ...t.cells[0], colSpan: 2 };
    expect(checkTiling({ ...t, cells: [wide, t.cells[2], t.cells[3]] })).toEqual([]);
  });

  it("flags a slot taken twice, a slot left empty and a cell off the lattice", () => {
    const t = table(2, 2);
    const wide = { ...t.cells[0], colSpan: 2 };
    expect(kinds(checkTiling({ ...t, cells: [wide, ...t.cells.slice(1)] }))).toEqual(["Z4", "Z4"]);
    expect(kinds(checkTiling({ ...t, cells: t.cells.slice(1) }))).toEqual(["Z4"]);
    const off = { ...t.cells[3], rowSpan: 2 };
    expect(kinds(checkTiling({ ...t, cells: [...t.cells.slice(0, 3), off] }))).toContain("Z4");
  });
});

describe("Z5: words inside their cells, uncut by column edges", () => {
  it("accepts words inside, and a word across an edge its cell spans", () => {
    expect(checkCellWords(table(2, 2))).toEqual([]);
    const t = table(1, 2);
    const box = { x0: 100, x1: 220, y0: 100, y1: 120 };
    const across: Cell = {
      ...t.cells[0],
      colSpan: 2,
      box,
      lines: [line(word("wide", 140, 114, 190))],
    };
    expect(checkCellWords({ ...t, cells: [across] })).toEqual([]);
  });

  it("flags a word outside its cell and an edge through a word", () => {
    const t = table(1, 2);
    const cut: Cell = { ...t.cells[0], lines: [line(word("cut", 140, 114, 190))] };
    const v = checkCellWords({ ...t, cells: [cut, t.cells[1]] });
    expect(kinds(v)).toEqual(["Z5", "Z5"]);
  });
});

describe("Z6: edges increase; every column and row is filled or drawn", () => {
  it("accepts a filled table and an empty one drawn by rules", () => {
    expect(checkEdges(table(2, 2))).toEqual([]);
    const ruled = { ...table(2, 2, { empty: true }), cols: decided("rules" as const) };
    expect(checkEdges({ ...ruled, rows: decided("rules" as const) })).toEqual([]);
  });

  it("flags edges that do not increase and an empty column of spaced text", () => {
    expect(kinds(checkEdges(table(1, 2, { xs: [100, 160, 160] })))).toContain("Z6");
    const t = table(1, 2);
    const v = checkEdges({ ...t, cells: [t.cells[0], { ...t.cells[1], lines: [] }] });
    expect(kinds(v)).toEqual(["Z6"]);
  });
});

describe("Z7: captions bound to one zone, nothing between", () => {
  const cap = line(word("Table", 100, 90), word("1.", 140, 90));
  const t = {
    ...table(2, 2),
    caption: { lines: [cap], lead: "Table", number: "1", side: "above" as const },
  };

  it("accepts a caption right above its table", () => {
    expect(checkCaptions([t], [cap, line(word("after", 100, 200))])).toEqual([]);
  });

  it("flags a line between, and a caption bound twice", () => {
    const between = line(word("between", 110, 97));
    const far = { ...t, caption: { ...t.caption, lines: [line(word("Table", 100, 60))] } };
    expect(kinds(checkCaptions([far], [between]))).toEqual(["Z7"]);
    const other = { ...t, box: { x0: 300, x1: 400, y0: 100, y1: 140 } };
    expect(kinds(checkCaptions([t, other], [cap]))).toEqual(["Z7"]);
  });
});

describe("Z8: figure labels are figure text; a picture in one figure", () => {
  const label = word("axis", 100, 100);
  const fig = (pictures: number[]): FigureZone => ({
    kind: "figure",
    box: { x0: 0, x1: 200, y0: 0, y1: 200 },
    found: decided("drawing"),
    pictures,
    drawn: true,
    labels: [label],
    caption: null,
  });

  it("accepts labels that went to the figure", () => {
    expect(checkFigures([fig([0]), fig([1])], () => "figure")).toEqual([]);
  });

  it("flags a label in the body and a picture in two figures", () => {
    expect(kinds(checkFigures([fig([0]), fig([0])], () => "body"))).toEqual(["Z8", "Z8", "Z8"]);
  });
});

describe("Z9: parts of a joined table", () => {
  it("accepts parts of the same columns and flags a part of another", () => {
    expect(checkJoined([table(2, 3), table(4, 3)])).toEqual([]);
    expect(kinds(checkJoined([table(2, 3), table(4, 2)]))).toEqual(["Z9"]);
  });
});
