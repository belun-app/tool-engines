import { describe, expect, it } from "vitest";
import { writeDocx } from "./_docx.js";
import {
  type Block,
  type DocumentBlocks,
  type Paragraph,
  type Table,
  type TableCell,
  blankParagraph,
} from "./_pdf-blocks.js";
import type { TextStyle } from "./_pdf-page.js";

const style: TextStyle = {
  font: "Arial",
  size: 10,
  bold: false,
  italic: false,
  color: "",
  shade: "",
  underline: false,
  strike: false,
  vert: "",
  link: "",
};

const text = (s: string, extra: Partial<Paragraph> = {}): Paragraph => ({
  ...blankParagraph(),
  runs: [{ t: "text", text: s, style }],
  ...extra,
});

const cell = (blocks: Block[], extra: Partial<TableCell> = {}): TableCell => ({
  blocks,
  colSpan: 1,
  rowSpan: 1,
  shade: "",
  vAlign: "top",
  ...extra,
});

const table = (cols: number[], rows: TableCell[][]): Table => ({
  t: "table",
  cols,
  rows: rows.map((cells) => ({ height: 0, cells })),
  border: { color: "000000", width: 0.5 },
  fixed: true,
  indent: 0,
  before: 0,
  pageBreak: false,
  header: 0,
});

/** The body of the document.xml of a one-page document of `blocks` (parts are stored, not deflated). */
async function body(blocks: Block[]): Promise<string> {
  const margins = { left: 72, right: 72, top: 72, bottom: 72 };
  const doc = {
    pages: [
      {
        index: 0,
        width: 612,
        height: 792,
        blocks,
        full: false,
        textTop: 72,
        textEnd: 720,
        lastIndex: 0,
        margins,
      },
    ],
    body: style,
    headings: [],
    title: null,
    notes: [],
    looseNotes: [],
    margins,
    header: null,
    footer: null,
    evenHeader: null,
    evenFooter: null,
    firstHeader: null,
    firstFooter: null,
    titlePage: false,
    front: null,
    numbering: [],
    hyphenated: false,
    read: 0,
    moved: 0,
    repeats: 0,
    dropped: [],
    margin: [],
    lineNumbers: null,
  } as unknown as DocumentBlocks;
  const zip = await writeDocx(doc, new Map(), { pageBreaks: "auto", formatting: true });
  const all = new TextDecoder().decode(zip);
  return all.slice(all.indexOf("<w:body>"), all.indexOf("</w:body>"));
}

describe("writeDocx — tables in sections of columns", () => {
  const columns = (cols: Block[][], widths: number[], gaps: number[]): Block => ({
    t: "columns",
    cols,
    widths,
    gaps,
    flows: gaps.map(() => false),
  });

  it("fits a table to the column it stands in, not to the narrowest of its section", async () => {
    const t = table([105, 105], [[cell([text("a")]), cell([text("b")])]]);
    const xml = await body([columns([[text("left")], [t]], [200, 260], [20])]);
    expect(xml).toContain('<w:cols w:num="2" w:equalWidth="0">');
    expect(xml).toContain('<w:gridCol w:w="2100"/><w:gridCol w:w="2100"/>');
    expect(xml).toContain('<w:tblW w:w="4200" w:type="dxa"/>');
  });

  it("writes columns one after the other when a table would stand across the next column", async () => {
    // Run into the strip of 30 pt before its own column, the table of 200 pt would reach over
    // the column it stands in: no section of columns, the table where its column stands.
    const t = table([100, 100], [[cell([text("a")]), cell([text("b")])]]);
    const xml = await body([columns([[text("1")], [t]], [30, 400], [20])]);
    expect(xml).not.toContain('<w:cols w:num="2"');
    expect(xml).not.toContain('w:type="column"');
    expect(xml).toContain('<w:tblW w:w="4000" w:type="dxa"/><w:tblInd w:w="1000" w:type="dxa"/>');
    expect(xml).toContain('<w:gridCol w:w="2000"/><w:gridCol w:w="2000"/>');
  });

  it("scales the margins and stops of a grid scaled to its column, down to what its widest line leaves", async () => {
    // A grid of 300 pt in a column of 200: every measure of its cells is taken at two thirds.
    const t = table(
      [150, 150],
      [
        [
          cell([text("wide")], { need: 40 }),
          cell([text("\t1.5", { tabs: [{ pos: 60, align: "decimal" }] })], {
            margin: { left: 1, right: 1 },
            need: 99,
          }),
        ],
        [cell([text("c", { indent: 6 })], { margin: { left: 2, right: 3 }, need: 10 }), cell([])],
      ],
    );
    const xml = await body([columns([[t], [text("right")]], [200, 50], [20])]);
    expect(xml).toContain('<w:gridCol w:w="2000"/><w:gridCol w:w="2000"/>');
    // The table's margin: 3.5 pt at two thirds.
    expect(xml).toContain(
      '<w:tblCellMar><w:left w:w="47" w:type="dxa"/><w:right w:w="47" w:type="dxa"/></w:tblCellMar>',
    );
    const cells = [...xml.matchAll(/<w:tc>(.*?)<\/w:tc>/g)].map((m) => m[1]);
    expect(cells).toHaveLength(4);
    // Room enough: the table's margin.
    expect(cells[0]).not.toContain("<w:tcMar>");
    // Its line fills the cell of 100 pt: no margin, and the stop moves out by the margin it lost.
    expect(cells[1]).toContain(
      '<w:tcMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tcMar>',
    );
    expect(cells[1]).toContain(
      `<w:tab w:val="decimal" w:pos="${Math.round(((60 + 1) * 40) / 3)}"/>`,
    );
    // Its own margins and its indent, at two thirds.
    expect(cells[2]).toContain(
      '<w:tcMar><w:left w:w="27" w:type="dxa"/><w:right w:w="40" w:type="dxa"/></w:tcMar>',
    );
    expect(cells[2]).toContain('<w:ind w:left="80"/>');
  });

  it("writes a grid that fits its column as the PDF has it", async () => {
    const t = table(
      [105, 105],
      [
        [
          cell([text("\t1.5", { tabs: [{ pos: 60, align: "decimal" }] })], {
            margin: { left: 1, right: 1 },
            need: 99,
          }),
          cell([text("b")]),
        ],
      ],
    );
    const xml = await body([columns([[text("left")], [t]], [200, 260], [20])]);
    expect(xml).toContain('<w:gridCol w:w="2100"/><w:gridCol w:w="2100"/>');
    expect(xml).toContain(
      '<w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar>',
    );
    expect(xml).toContain(
      '<w:tcMar><w:left w:w="20" w:type="dxa"/><w:right w:w="20" w:type="dxa"/></w:tcMar>',
    );
    expect(xml).toContain('<w:tab w:val="decimal" w:pos="1200"/>');
  });
});
