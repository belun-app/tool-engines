/**
 * Joins the parts of a table that runs over a page break. The second part must be the first
 * thing on the next page and have the same columns; besides that it takes one of: the same table
 * element in a tagged PDF, the head of the table printed again, or columns that are the same to
 * the point below a page the next row did not fit on. Two tables are never joined on less.
 */

import { type Block, type PageBlocks, type Table, blockText, joinAcross } from "./_pdf-blocks.js";

const rowText = (t: Table, r: number): string[] =>
  t.rows[r].cells.map((c) =>
    c.rowSpan === 0 ? "" : c.blocks.map(blockText).join(" ").replace(/\s+/g, " ").trim(),
  );

const spans = (t: Table, r: number) => t.rows[r].cells.map((c) => c.colSpan).join();

/** How many rows at the top of `b` print the head of `a` again. */
function repeated(a: Table, b: Table): number {
  let n = 0;
  while (n < Math.min(a.rows.length, b.rows.length - 1, 4)) {
    const x = rowText(a, n);
    const y = rowText(b, n);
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
  const filled = rowText(a, 0).filter(Boolean).length;
  return filled >= Math.min(2, a.cols.length) ? n : 0;
}

function sameColumns(a: Table, b: Table, tolerance: number): boolean {
  if (!a.source || !b.source || a.cols.length !== b.cols.length) return false;
  if (Math.abs(a.source.x0 - b.source.x0) > tolerance) return false;
  let x = 0;
  let y = 0;
  for (const [i, w] of a.cols.entries()) {
    x += w;
    y += b.cols[i];
    if (Math.abs(x - y) > tolerance) return false;
  }
  return true;
}

/** Number of rows of `b` to leave out when it continues `a`; -1 when it does not. */
function continues(a: Table, b: Table, page: PageBlocks, next: PageBlocks): number {
  const from = a.source;
  const to = b.source;
  if (!from || !to || (a.border === null) !== (b.border === null)) return -1;
  if (from.tag > 0 && to.tag > 0 && from.tag !== to.tag) return -1;
  if (a.cols.length !== b.cols.length) return -1;
  const head = repeated(a, b);
  if (from.tag > 0 && from.tag === to.tag) return head;
  const height = page.textEnd - page.textTop;
  if (to.top > next.textTop + 0.12 * height) return -1;
  if (head > 0 && (a.header > 0 || to.boldTop || a.border !== null)) {
    const wide = a.border ? 4 : 14;
    const near = sameColumns(a, b, wide) || Math.abs(from.x0 - to.x0) < 4;
    return near && from.bottom > page.textTop + 0.5 * height ? head : -1;
  }
  if (a.cols.length < 2 || to.boldTop || head > 0) return -1;
  const row = Math.max(from.line, b.rows[0].height);
  const full = from.bottom + row > page.textEnd - 2;
  if (a.border === null) {
    // Columns of aligned text: every one must start at the same point.
    const same = from.lefts.every((x, i) => Math.abs(x - to.lefts[i]) < 1.5);
    const long = a.rows.length >= 3 && b.rows.length >= 2;
    return full && same && long && to.top < next.textTop + 2 * from.line ? 0 : -1;
  }
  return full && to.top < next.textTop + 2 * from.line && sameColumns(a, b, 1.5) ? 0 : -1;
}

/** The rest of a row cut by the page break goes back into its cells. */
function mergeRow(a: Table, b: Table): void {
  const last = a.rows[a.rows.length - 1];
  const first = b.rows[0];
  if (spans(a, a.rows.length - 1) !== spans(b, 0)) return;
  if ([...last.cells, ...first.cells].some((c) => c.rowSpan !== 1)) return;
  for (const [i, cell] of last.cells.entries()) {
    const rest: Block[] = [...first.cells[i].blocks];
    joinAcross(cell.blocks, rest, { vocab: new Set(), dehyphenate: true, sure: true });
    cell.blocks.push(...rest);
  }
  last.height += first.height;
  b.rows.shift();
}

const body = (blocks: Block[]) =>
  blocks.filter((b) => !(b.t === "image" && b.float) && !(b.t === "p" && b.loose));

/**
 * Joins tables over page breaks; pages left without content are taken out. `repeats` is the
 * length of the head rows left out because they print the head again.
 */
export function joinTables(pages: PageBlocks[]): { pages: PageBlocks[]; repeats: number } {
  const out: PageBlocks[] = [];
  let repeats = 0;
  for (const page of pages) {
    const before = out[out.length - 1];
    const a = before ? body(before.blocks).pop() : undefined;
    const b = body(page.blocks)[0];
    if (before && a?.t === "table" && b?.t === "table" && page.index === before.lastIndex + 1) {
      const head = continues(a, b, before, page);
      if (head >= 0) {
        for (let r = 0; r < head; r++) repeats += rowText(b, r).join("").replace(/\s/g, "").length;
        b.rows.splice(0, head);
        if (head === 0 && b.source && a.source?.lastRow === b.source.firstRow && a.source.lastRow)
          mergeRow(a, b);
        a.header = Math.max(a.header, head);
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
  return { pages: out, repeats };
}
