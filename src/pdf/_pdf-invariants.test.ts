/** The invariants I4, I5 and M9 (_pdf-invariants.ts) on hand-made graphs and flows. */
import { describe, expect, it } from "vitest";
import { checkBars, checkBaselines, checkOrder } from "./_pdf-invariants.js";
import type { Edge, EdgeKind, OrderGraph } from "./_pdf-model.js";
import { WEIGHTS } from "./_pdf-order.js";
import type { Glyph } from "./_pdf-page.js";

const edge = (from: number, to: number, kind: EdgeKind): Edge => ({
  from,
  to,
  kind,
  weight: WEIGHTS[kind],
});
const graph = (edges: Edge[], removed: Edge[], order: number[]): OrderGraph => ({
  nodes: [...order].sort((a, b) => a - b),
  edges,
  removed: removed.map((value) => ({ value, evidence: [] })),
  order,
});

describe("I4: removed edges", () => {
  it("allows the lightest edge of a cycle to go", () => {
    const e = [edge(1, 2, "above"), edge(2, 1, "column")];
    expect(checkOrder(graph(e, [e[1]], [1, 2]))).toEqual([]);
  });

  it("allows an above edge to go from a cycle of above edges", () => {
    const e = [edge(1, 2, "above"), edge(2, 3, "above"), edge(3, 1, "above")];
    expect(checkOrder(graph(e, [e[2]], [1, 2, 3]))).toEqual([]);
  });

  it("flags an above edge removed from a cycle that a lighter edge closes", () => {
    const e = [edge(1, 2, "above"), edge(2, 1, "tag")];
    const v = checkOrder(graph(e, [e[0]], [2, 1]));
    expect(v.map((x) => x.invariant)).toEqual(["I4"]);
  });

  it("flags an edge removed that closed no cycle", () => {
    const e = [edge(1, 2, "column"), edge(2, 3, "above")];
    const v = checkOrder(graph(e, [e[0]], [1, 2, 3]));
    expect(v.map((x) => x.invariant)).toEqual(["I4"]);
  });

  it("counts only the edges still there when an edge went", () => {
    // 3 → 1 goes from the cycle 1 → 2 → 3 → 1, then 1 → 2 from the cycle 1 → 2 → 1…
    const e = [edge(1, 2, "column"), edge(2, 3, "above"), edge(3, 1, "column"), edge(2, 1, "tag")];
    expect(checkOrder(graph(e, [e[2], e[0]], [2, 1, 3]))).toEqual([]);
    // …but with 1 → 2 gone first, 3 → 1 closes no cycle any more.
    const v = checkOrder(graph(e, [e[0], e[2]], [2, 3, 1]));
    expect(v.some((x) => x.invariant === "I4")).toBe(true);
  });
});

describe("I5: lines laid out go down", () => {
  const line = (y: number, size = 10) => ({ y, top: y - 0.8 * size, bottom: y + 0.2 * size });

  it("accepts lines top down, and two parts of one baseline", () => {
    expect(checkBaselines([[line(100), line(114), line(114), line(128)]])).toEqual([]);
  });

  it("accepts a large line beside small ones laid out first", () => {
    // A title of 24 pt whose baseline is below the first 10 pt line beside it.
    expect(checkBaselines([[line(110, 24), line(100), line(114)]])).toEqual([]);
  });

  it("flags a line laid out after one wholly below it", () => {
    const v = checkBaselines([[line(100)], [line(100), line(128), line(114)]]);
    expect(v).toEqual([{ invariant: "I5", message: "flow 1: baseline 114 after 128" }]);
  });
});

describe("M9: a bar is no other rule", () => {
  const bar = { box: { x0: 100, y0: 200, x1: 120, y1: 200 }, kind: "fraction" as const };
  const glyph = (c: string, x: number, y: number, underline: boolean) =>
    ({
      c,
      x,
      y,
      w: 5,
      style: { size: 10, underline, strike: false },
    }) as unknown as Glyph;

  it("passes a bar that is only a bar", () => {
    expect(checkBars([bar], [], [], [glyph("a", 105, 198, false)])).toEqual([]);
  });

  it("flags a bar that is also a running rule, a lattice's rule or an underline", () => {
    const v = checkBars(
      [bar],
      [bar.box],
      [{ rules: { h: [bar.box] } }],
      [glyph("a", 105, 198, true)],
    );
    expect(v.map((x) => x.message)).toEqual([
      "fraction bar 100.0–120.0 at 200.0 is a rule too",
      "fraction bar 100.0–120.0 at 200.0 is a rule of a lattice too",
      'fraction bar 100.0–120.0 at 200.0 underlines or strikes "a"',
    ]);
  });
});
