import { describe, expect, it } from "vitest";
import {
  type MarkdownTableOptions,
  detectDelimiter,
  displayWidth,
  fitTable,
  generateMarkdownTable,
  isColumnAlign,
  parseDelimited,
  parseTable,
} from "./markdown-table-generator.js";

const opts = (over: Partial<MarkdownTableOptions> = {}): MarkdownTableOptions => ({
  rows: [
    ["Name", "Qty", "Price"],
    ["Apple", "3", "1.50"],
    ["Kiwi", "12", "0.2"],
  ],
  aligns: ["left", "center", "right"],
  pretty: true,
  outerPipes: true,
  escapePipes: true,
  ...over,
});

describe("generateMarkdownTable", () => {
  it("builds a pretty, aligned GFM table", () => {
    const r = generateMarkdownTable(
      opts({
        rows: [
          ["Name", "Quant", "Price"],
          ["Apple", "3", "1.50"],
          ["Kiwi", "12", "0.2"],
        ],
      }),
    );
    expect(r.markdown).toBe(
      [
        "| Name  | Quant | Price |",
        "| :---- | :---: | ----: |",
        "| Apple |   3   |  1.50 |",
        "| Kiwi  |  12   |   0.2 |",
      ].join("\n"),
    );
    expect(r).toMatchObject({ rowCount: 3, columnCount: 3, valid: true });
  });

  it("keeps a narrow centered column aligned in pretty mode", () => {
    const lines = generateMarkdownTable(opts()).markdown.split("\n");
    expect(lines[1]).toHaveLength(lines[0].length);
  });

  it("builds a compact table without outer pipes", () => {
    const r = generateMarkdownTable(opts({ pretty: false, outerPipes: false, aligns: [] }));
    expect(r.markdown).toBe("Name|Qty|Price\n---|---|---\nApple|3|1.50\nKiwi|12|0.2");
    expect(generateMarkdownTable(opts({ pretty: false })).markdown.split("\n")[1]).toBe(
      "|:---|:---:|---:|",
    );
  });

  it("pads/truncates rows to the header width and escapes pipes and newlines", () => {
    const r = generateMarkdownTable(
      opts({
        rows: [["A", "B"], ["x|y"], ["1", "2", "extra"], ["line1\nline2", "  sp  "]],
        aligns: [],
        pretty: false,
      }),
    );
    expect(r.markdown.split("\n")).toEqual([
      "|A|B|",
      "|---|---|",
      "|x\\|y||",
      "|1|2|",
      "|line1<br>line2|sp|",
    ]);
  });

  it("leaves pipes alone when escaping is off", () => {
    const r = generateMarkdownTable(
      opts({ rows: [["a|b"]], aligns: [], pretty: false, escapePipes: false }),
    );
    expect(r.markdown.split("\n")[0]).toBe("|a|b|");
  });

  it("measures width in columns (Cyrillic is one column per letter)", () => {
    const r = generateMarkdownTable(opts({ rows: [["Имя"], ["Анна-Мария"]], aligns: [] }));
    expect(r.markdown.split("\n")[0]).toBe("| Имя        |");
    expect(r.markdown.split("\n")[1]).toBe("| ---------- |");
  });

  it("returns the invalid result for no rows or no columns", () => {
    const invalid = {
      markdown: "",
      rowCount: 0,
      columnCount: 0,
      valid: false,
      outerPipesKept: false,
    };
    expect(generateMarkdownTable(opts({ rows: [] }))).toEqual(invalid);
    expect(generateMarkdownTable(opts({ rows: [[]] }))).toEqual(invalid);
  });
});

describe("parseTable", () => {
  it("reads a Markdown table with alignments and escaped pipes", () => {
    const r = parseTable("| A | B | C |\n|:--|:-:|--:|\n| 1 | x\\|y | 3 |\n| 4 |");
    expect(r.source).toBe("markdown");
    expect(r.aligns).toEqual(["left", "center", "right"]);
    expect(r.rows).toEqual([
      ["A", "B", "C"],
      ["1", "x|y", "3"],
      ["4", "", ""],
    ]);
  });

  it("round-trips generated Markdown", () => {
    const md = generateMarkdownTable(opts()).markdown;
    const r = parseTable(md);
    expect(r.rows).toEqual(opts().rows);
    expect(r.aligns).toEqual(["left", "center", "right"]);
  });

  it("reads CSV with quotes, escaped quotes and embedded commas", () => {
    const r = parseTable('name,quote\n"Smith, J","He said ""hi"""\nA,');
    expect(r.source).toBe("delimited");
    expect(r.rows).toEqual([
      ["name", "quote"],
      ["Smith, J", 'He said "hi"'],
      ["A", ""],
    ]);
    expect(r.aligns).toEqual(["none", "none"]);
  });

  it("reads TSV when most lines contain tabs", () => {
    expect(parseTable("a\tb\r\nc\td").rows).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("splits pipe lines without a delimiter row on the pipes", () => {
    const r = parseTable("| a | b |\n| c | d |");
    expect(r).toMatchObject({ source: "delimited", delimiter: "|" });
    expect(r.rows).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("returns empty for blank input", () => {
    expect(parseTable("  \n\n ")).toEqual({
      rows: [],
      aligns: [],
      source: "empty",
      delimiter: "",
    });
  });

  it("keeps an empty first cell in TSV", () => {
    expect(parseTable("A\tB\n\tx").rows[1]).toEqual(["", "x"]);
  });
});

describe("multi-line cells, outer pipes and single-column input", () => {
  const gen = (over: Partial<MarkdownTableOptions>) =>
    generateMarkdownTable(opts({ aligns: [], ...over })).markdown.split("\n");

  it("a quoted CSV field with a line break stays one cell, written as <br>", () => {
    const r = parseTable('Name,Note\n"line one\nline two",x\nB,y');
    expect(r.rows).toEqual([
      ["Name", "Note"],
      ["line one<br>line two", "x"],
      ["B", "y"],
    ]);
    expect(gen({ rows: r.rows, pretty: false })[2]).toBe("|line one<br>line two|x|");
  });

  it("a multi-line cell copied from Excel (quoted TSV, CRLF) stays one cell", () => {
    expect(parseTable('A\tB\r\n"one\r\ntwo"\t3\r\n').rows).toEqual([
      ["A", "B"],
      ["one<br>two", "3"],
    ]);
  });

  it("reads an unclosed quote as a character instead of swallowing the rest", () => {
    expect(parseDelimited('a,"b\nc,d', ",")).toEqual([
      ["a", '"b'],
      ["c", "d"],
    ]);
  });

  it("keeps outer pipes for a one-column table", () => {
    const r = generateMarkdownTable(
      opts({ rows: [["Only"], ["one"], ["two"]], aligns: [], outerPipes: false }),
    );
    expect(r.markdown.split("\n")[0]).toBe("| Only |");
    expect(r.outerPipesKept).toBe(true);
  });

  it("keeps outer pipes when a first or last cell is empty", () => {
    expect(
      gen({
        rows: [
          ["A", "B"],
          ["", "x"],
        ],
        outerPipes: false,
      })[2],
    ).toBe("|     | x   |");
    expect(
      gen({
        rows: [
          ["A", "B"],
          ["", "x"],
        ],
        outerPipes: false,
        pretty: false,
      })[2],
    ).toBe("||x|");
    expect(
      gen({
        rows: [
          ["A", ""],
          ["x", "y"],
        ],
        outerPipes: false,
        pretty: false,
      })[0],
    ).toBe("|A||");
  });

  it("keeps outer pipes when a first cell would start a heading, list or code block", () => {
    for (const first of ["# Title", "- item", "1. step", "> quote", "```js", "<div>"]) {
      const r = generateMarkdownTable(
        opts({
          rows: [
            ["A", "B"],
            [first, "x"],
          ],
          aligns: [],
          outerPipes: false,
        }),
      );
      expect(r.outerPipesKept, first).toBe(true);
    }
    // Four spaces of right-aligned padding would start an indented code block.
    const padded = generateMarkdownTable(
      opts({
        rows: [
          ["Amount", "B"],
          ["1", "x"],
        ],
        aligns: ["right", "none"],
        outerPipes: false,
      }),
    );
    expect(padded.outerPipesKept).toBe(true);
  });

  it("leaves the pipes out when the table is safe without them", () => {
    const r = generateMarkdownTable(opts({ outerPipes: false, pretty: false, aligns: [] }));
    expect(r.outerPipesKept).toBe(false);
    expect(r.markdown.split("\n")[0]).toBe("Name|Qty|Price");
    expect(parseTable("-5|x\n---|---\n1.50|y").rows[1][0]).toBe("1.50");
    expect(
      generateMarkdownTable(
        opts({
          rows: [
            ["A", "B"],
            ["-5", "1.50"],
          ],
          aligns: [],
          outerPipes: false,
        }),
      ).outerPipesKept,
    ).toBe(false);
  });

  it("a compact cell ending in a backslash does not escape the next pipe", () => {
    const lines = gen({
      rows: [
        ["Path", "Dir", "Notes"],
        ["a", "C:\\dir\\", "build"],
      ],
      pretty: false,
    });
    expect(lines[2]).toBe("|a|C:\\dir\\ |build|");
    expect(parseTable(lines.join("\n")).rows[1]).toEqual(["a", "C:\\dir\\", "build"]);
    const noOuter = gen({
      rows: [
        ["Path", "Dir"],
        ["C:\\dir\\", "x\\"],
      ],
      pretty: false,
      outerPipes: false,
    });
    expect(noOuter[2]).toBe("C:\\dir\\ |x\\");
  });

  it("reads semicolon CSV saved by Excel with Russian settings", () => {
    const r = parseTable("Имя;Возраст;Город\nАня;30;Минск\nБорис;41;Гродно");
    expect(r.delimiter).toBe(";");
    expect(r.rows[2]).toEqual(["Борис", "41", "Гродно"]);
    // A decimal comma inside a semicolon file is not a separator.
    expect(parseTable("a;b\n1,5;2,25").rows[1]).toEqual(["1,5", "2,25"]);
  });

  it("detects the separator outside quotes", () => {
    expect(detectDelimiter('a,b\n"x;y",z')).toBe(",");
    expect(detectDelimiter("a\tb,c\nd\te")).toBe("\t");
    expect(detectDelimiter("one\ntwo")).toBe("");
  });

  it("one line without a separator is not a table; several lines make one column", () => {
    expect(parseTable("hello world").source).toBe("empty");
    expect(parseTable("apple\npear\nplum")).toMatchObject({
      source: "delimited",
      delimiter: "",
      rows: [["apple"], ["pear"], ["plum"]],
    });
  });

  it("fitTable cuts to the limits and reports what was left out", () => {
    const rows = Array.from({ length: 76 }, (_, r) =>
      Array.from({ length: 15 }, (_, c) => `r${r}c${c + 1}`),
    );
    const fit = fitTable(rows, [], 61, 12);
    expect(fit.rows).toHaveLength(61);
    expect(fit.rows[0]).toHaveLength(12);
    expect(fit.aligns).toHaveLength(12);
    expect(fit).toMatchObject({ droppedRows: 15, droppedColumns: 3 });
    expect(fitTable(rows.slice(0, 3), ["left"], 61, 20)).toMatchObject({
      droppedRows: 0,
      droppedColumns: 0,
      aligns: ["left", ...new Array(14).fill("none")],
    });
  });

  it("pads by display width, so CJK and emoji line up", () => {
    expect(displayWidth("漢字😀")).toBe(6);
    expect(displayWidth("e\u0301")).toBe(1);
    expect(displayWidth("👩‍💻")).toBe(2);
    const lines = gen({
      rows: [
        ["spaced", "x"],
        ["漢字😀", "y"],
      ],
    });
    expect(lines[0]).toBe("| spaced | x   |");
    expect(lines[2]).toBe("| 漢字😀 | y   |");
  });
});

describe("isColumnAlign", () => {
  it("guards the alignment values", () => {
    expect(isColumnAlign("center")).toBe(true);
    expect(isColumnAlign("justify")).toBe(false);
  });
});
