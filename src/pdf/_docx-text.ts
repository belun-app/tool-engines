/**
 * The plain text of a Word document: a line per paragraph, table cells separated by tabs. Text
 * boxes follow the paragraph they are anchored in; footnotes and endnotes are kept apart, in the
 * order they are referred to; headers and footers are left out.
 */
import type { Block, DocxModel } from "./_docx-read.js";

export interface DocxText {
  text: string;
  /** Paragraphs with something in them, table cells included. */
  paragraphs: number;
  /** Footnotes and endnotes, a line per paragraph; "" when there are none. */
  notes: string;
}

function linesOf(blocks: readonly Block[], out: string[]): void {
  for (const b of blocks) {
    if (b.t === "table") {
      for (const row of b.rows) {
        const cells = row.cells
          // The lower part of a vertically merged cell repeats nothing.
          .filter((c) => c.vMerge !== "cont")
          .map((c) => {
            const own: string[] = [];
            linesOf(c.blocks, own);
            return own.join(" ");
          });
        out.push(cells.join("\t"));
      }
      continue;
    }
    let line = "";
    const boxes: string[] = [];
    for (const i of b.inlines) {
      if (i.t === "text") line += i.text;
      else if (i.t === "tab") line += "\t";
      else if (i.t === "br") line += "\n";
      else if ((i.t === "box" || i.t === "float") && i.box.blocks) linesOf(i.box.blocks, boxes);
    }
    out.push(line, ...boxes);
  }
}

export function docxText(doc: DocxModel): DocxText {
  const lines: string[] = [];
  for (const s of doc.sections) linesOf(s.blocks, lines);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const notes: string[] = [];
  for (const key of doc.noteLabels.keys()) {
    const own: string[] = [];
    linesOf(doc.notes.get(key) ?? [], own);
    notes.push(...own.map((l) => l.trim()).filter(Boolean));
  }
  return {
    text: lines.join("\n"),
    paragraphs: lines.filter((l) => l.trim()).length,
    notes: notes.join("\n"),
  };
}
