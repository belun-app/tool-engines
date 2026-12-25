/**
 * Joins the parts of a table that runs over a page break. The
 * second part must be the first thing on the next page and have as many columns; besides that it
 * takes one of: the same table element in a tagged PDF, or the same lattice near the top of its
 * page with the head of the table printed again or the first part at the foot of its page. Two
 * tables are never joined on less. The parts are the Word tables of table zones, which carry the
 * white around each edge of their lattices (`TableSource.gutters`).
 */

import { type Block, type PageBlocks, type Table, blockText, joinAcross } from "./_pdf-blocks.js";
import { type GlyphIds, appendIds } from "./_pdf-ids.js";
import { PAGE_END } from "./_pdf-lattice.js";

/** Text of each cell of row `r`; "" for a slot covered from above. */
const cellTexts = (t: Table, r: number): string[] =>
  t.rows[r].cells.map((c) =>
    c.rowSpan === 0 ? "" : c.blocks.map(blockText).join(" ").replace(/\s+/g, " ").trim(),
  );

const spans = (t: Table, r: number) => t.rows[r].cells.map((c) => c.colSpan).join();

/** How many rows at the top of `b` print the head of `a` again. */
function repeated(a: Table, b: Table): number {
  let n = 0;
  while (n < Math.min(a.rows.length, b.rows.length - 1, 4)) {
    const x = cellTexts(a, n);
    const y = cellTexts(b, n);
    if (spans(a, n) !== spans(b, n) || x.join("\n") !== y.join("\n") || !x.some(Boolean)) break;
    n++;
  }
  // A head is not cut through a merged cell, and a lone "Total" or "Yes" is not a head.
  while (
    n > 0 &&
    b.rows.slice(0, n).some((row, r) => row.cells.some((c) => c.rowSpan > 1 && r + c.rowSpan > n))
  )
    n--;
  if (n === 0) return 0;
  const filled = cellTexts(a, 0).filter(Boolean).length;
  return filled >= Math.min(2, a.cols.length) ? n : 0;
}

/**
 * The lattices of two tables agree: they have as many columns, and each inner edge of one (from
 * its left edge) lies in the white strip around that edge of the other.
 */
function sameLattice(a: Table, b: Table): boolean {
  const ga = a.source?.gutters;
  const gb = b.source?.gutters;
  if (!ga || !gb || a.cols.length !== b.cols.length) return false;
  const edges = (t: Table) =>
    t.cols.slice(0, -1).map((_, i) => t.cols.slice(0, i + 1).reduce((s, w) => s + w, 0));
  const ea = edges(a);
  const eb = edges(b);
  const inside = (x: number, g: [number, number]) => x >= g[0] && x <= g[1];
  return ea.every((x, i) => inside(eb[i], ga[i]) || inside(x, gb[i]));
}

/**
 * Number of rows of `b`, a table at the top of the next page, to leave out when it continues `a`;
 * -1 when it does not. The same `Table` element of a tagged PDF; else
 * the same lattice, `b` within PAGE_END rows of the top of its page, and either the head of `a`
 * printed again or, when `b` opens with no head of its own, `a` within PAGE_END rows of the foot
 * of its page. A part read on the columns `a` carried (`TableSource.carried`: the layout claimed
 * it from the top of its page, carried from a table at the foot or with nothing under it) needs
 * the same lattice and no head of its own. Drawn lines are not compared: a part found from the
 * columns carried has none.
 */
function continues(a: Table, b: Table, page: PageBlocks, next: PageBlocks): number {
  const from = a.source;
  const to = b.source;
  if (!from || !to) return -1;
  if (from.tag > 0 && to.tag > 0 && from.tag !== to.tag) return -1;
  if (a.cols.length !== b.cols.length) return -1;
  const head = repeated(a, b);
  if (from.tag > 0 && from.tag === to.tag) return head;
  if (!sameLattice(a, b)) return -1;
  // A part read on the columns `a` carried opens its page: the layout claimed it from the top.
  if (!to.carried && to.top > next.textTop + PAGE_END * from.line) return -1;
  if (head > 0) return head;
  // A head that is not the head of `a` starts a table of its own: a head by the zone's head rows,
  // not a bold first row, which may be a group row or a subtotal.
  if (b.header > 0) return -1;
  return to.carried || from.bottom + PAGE_END * from.line > page.textEnd ? 0 : -1;
}

/** The rest of a row cut by the page break goes back into its cells. */
function mergeRow(a: Table, b: Table): void {
  const last = a.rows[a.rows.length - 1];
  const first = b.rows[0];
  if (spans(a, a.rows.length - 1) !== spans(b, 0)) return;
  if ([...last.cells, ...first.cells].some((c) => c.rowSpan !== 1)) return;
  for (const [i, cell] of last.cells.entries()) {
    const rest: Block[] = [...first.cells[i].blocks];
    joinAcross(cell.blocks, rest, { vocab: new Map(), dehyphenate: true, sure: true });
    cell.blocks.push(...rest);
  }
  last.height += first.height;
  b.rows.shift();
}

const body = (blocks: Block[]) =>
  blocks.filter((b) => !(b.t === "image" && b.float) && !(b.t === "p" && b.loose));

/** Ids of the glyphs in the paragraphs of some table rows, at any depth. */
function rowIds(rows: Table["rows"]): GlyphIds {
  const ids: GlyphIds = [];
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      if (b.t === "p") appendIds(ids, b.glyphIds);
      else if (b.t === "table") for (const r of b.rows) for (const c of r.cells) walk(c.blocks);
      else if (b.t === "columns") for (const c of b.cols) walk(c);
    }
  };
  for (const r of rows) for (const c of r.cells) walk(c.blocks);
  return ids;
}

/**
 * Joins tables over page breaks; pages left without content are taken out. `repeats` is the
 * length of the head rows left out because they print the head again, `removed` their glyphs.
 */
export function joinTables(pages: PageBlocks[]): {
  pages: PageBlocks[];
  repeats: number;
  removed: GlyphIds;
  /** The lattices of the parts joined, by the page of the second part (for Z9). */
  parts: Array<{ page: number; parts: Array<{ xs: number[] }> }>;
} {
  const out: PageBlocks[] = [];
  let repeats = 0;
  const removed: GlyphIds = [];
  const parts: Array<{ page: number; parts: Array<{ xs: number[] }> }> = [];
  const lattice = (t: Table) => {
    const xs = [t.source?.x0 ?? 0];
    for (const w of t.cols) xs.push(xs[xs.length - 1] + w);
    return { xs };
  };
  for (const page of pages) {
    const before = out[out.length - 1];
    const a = before ? body(before.blocks).pop() : undefined;
    const b = body(page.blocks)[0];
    if (before && a?.t === "table" && b?.t === "table" && page.index === before.lastIndex + 1) {
      const head = continues(a, b, before, page);
      if (head >= 0) {
        parts.push({ page: page.index, parts: [lattice(a), lattice(b)] });
        for (let r = 0; r < head; r++)
          repeats += cellTexts(b, r).join("").replace(/\s/g, "").length;
        appendIds(removed, rowIds(b.rows.splice(0, head)));
        if (head === 0 && b.source && a.source?.lastRow === b.source.firstRow && a.source.lastRow)
          mergeRow(a, b);
        a.header = Math.max(a.header, head);
        // Each cell keeps its own margins and the decimal stops measured in them.
        a.rows.push(...b.rows);
        if (a.source && b.source) {
          a.source = {
            ...a.source,
            bottom: b.source.bottom,
            lastRow: b.source.lastRow,
            line: b.source.line,
          };
        }
        page.blocks.splice(page.blocks.indexOf(b), 1);
        before.full = true;
        if (page.blocks.length === 0) {
          before.full = page.full;
          before.lastIndex = page.index;
          before.textTop = page.textTop;
          before.textEnd = page.textEnd;
          continue;
        }
        const first = page.blocks.find((x) => !(x.t === "image" && x.float));
        if (first?.t === "p") first.before = Math.max(first.before, 6);
      }
    }
    out.push(page);
  }
  return { pages: out, repeats, removed, parts };
}
