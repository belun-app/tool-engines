import { describe, expect, it } from "vitest";
import {
  csvToJson,
  decodeCsvFile,
  detectDelimiter,
  jsonFileName,
  typeCell,
} from "./csv-to-json-converter.js";

const parse = (csv: string, opts = {}) => JSON.parse(csvToJson(csv, opts).json);
const codes = (csv: string, opts = {}) => csvToJson(csv, opts).warnings.map((w) => w.code);

describe("detectDelimiter", () => {
  it("picks the most frequent candidate on the first non-empty line", () => {
    expect(detectDelimiter("a,b,c\n1,2,3")).toBe(",");
    expect(detectDelimiter("\n\na;b;c")).toBe(";");
    expect(detectDelimiter("a\tb\tc")).toBe("\t");
    expect(detectDelimiter("a|b|c")).toBe("|");
  });

  it("defaults to comma when there is no candidate", () => {
    expect(detectDelimiter("single")).toBe(",");
    expect(detectDelimiter("")).toBe(",");
  });

  // Regression: commas inside quotes were counted.
  it("ignores delimiters inside quoted text", () => {
    expect(detectDelimiter('"Last, First";Age\n"Doe, Jane";30')).toBe(";");
    expect(detectDelimiter('"a, b, c, d"\t"e"\n"x, y"\t1')).toBe("\t");
  });

  it("prefers a delimiter whose count repeats on the next rows", () => {
    // Two commas in the header text, one semicolon per row everywhere.
    expect(detectDelimiter("Name, Surname;City\nAnn;Rome\nBob;Oslo\nEva;Riga")).toBe(";");
  });

  it("gives a tie between a comma and a tab to the tab", () => {
    // Thousands pasted from a spreadsheet without a header row: one comma and one tab per row.
    expect(detectDelimiter("12,500\t1\n1,234\t2")).toBe("\t");
    expect(detectDelimiter("1,5;2\n3,25;4")).toBe(";");
  });

  it("honours an Excel sep= line", () => {
    expect(detectDelimiter("sep=|\na,b|c")).toBe("|");
  });
});

describe("csvToJson", () => {
  it("returns the empty result for blank input", () => {
    const r = csvToJson("  \n ");
    expect(r.json).toBe("");
    expect(r.rows).toBe(0);
    expect(r.columns).toBe(0);
    expect(r.warnings).toEqual([]);
    expect(r.error).toBe("");
  });

  it("maps header rows to objects with typed values", () => {
    const r = csvToJson("name,age,active\nAnn,30,true\nBob,4.5,false");
    expect(r.rows).toBe(2);
    expect(r.columns).toBe(3);
    expect(r.delimiter).toBe(",");
    expect(r.warnings).toEqual([]);
    expect(JSON.parse(r.json)).toEqual([
      { name: "Ann", age: 30, active: true },
      { name: "Bob", age: 4.5, active: false },
    ]);
  });

  it("keeps leading-zero codes, signs and odd numbers as strings", () => {
    expect(parse("code\n007\n+5\n1e3\n.5\n-0.25\n0")).toEqual([
      { code: "007" },
      { code: "+5" },
      { code: "1e3" },
      { code: ".5" },
      { code: -0.25 },
      { code: 0 },
    ]);
  });

  it("keeps everything as text when typed is off", () => {
    expect(parse("a,b\n1,true", { typed: false })).toEqual([{ a: "1", b: "true" }]);
  });

  it("handles RFC 4180 quoting: delimiters, escaped quotes and newlines in cells", () => {
    const r = csvToJson('a,b\n"x, y","say ""hi""\nthere"');
    expect(JSON.parse(r.json)).toEqual([{ a: "x, y", b: 'say "hi"\nthere' }]);
    expect(r.warnings).toEqual([]);
  });

  it("accepts CRLF and lone CR line endings and drops blank lines", () => {
    expect(parse("a,b\r\n1,2\r\n\r\n3,4\r5,6\n\n")).toEqual([
      { a: 1, b: 2 },
      { a: 3, b: 4 },
      { a: 5, b: 6 },
    ]);
  });

  it("drops rows of empty cells that spreadsheets leave behind", () => {
    expect(parse("a;b\n1;2\n;\n;;\n")).toEqual([{ a: 1, b: 2 }]);
  });

  it("returns arrays of rows without a header and counts the widest row", () => {
    const r = csvToJson("1,2\n3,4,5", { header: false });
    expect(r.rows).toBe(2);
    expect(r.columns).toBe(3);
    expect(JSON.parse(r.json)).toEqual([
      [1, 2],
      [3, 4, 5],
    ]);
  });

  it("honours a forced delimiter and Cyrillic headers", () => {
    expect(parse("имя;город\nАня;Минск", { delimiter: ";" })).toEqual([
      { имя: "Аня", город: "Минск" },
    ]);
  });

  it("auto-detects tab-separated input", () => {
    const r = csvToJson("a\tb\n1\t2");
    expect(r.delimiter).toBe("\t");
    expect(JSON.parse(r.json)).toEqual([{ a: 1, b: 2 }]);
  });

  it("pretty-prints by default and compacts on request", () => {
    expect(csvToJson("a\n1").json).toBe('[\n  {\n    "a": 1\n  }\n]');
    expect(csvToJson("a\n1", { pretty: false }).json).toBe('[{"a":1}]');
  });

  it("returns zero rows for a header-only file", () => {
    const r = csvToJson("a,b\n");
    expect(r.rows).toBe(0);
    expect(r.columns).toBe(2);
    expect(r.json).toBe("[]");
  });

  it("does not mangle long numeric IDs", () => {
    expect(csvToJson("id\n12345678901234567890").json).toContain("12345678901234567890");
  });

  it("keeps a __proto__ column as an ordinary key", () => {
    const r = csvToJson("__proto__,constructor,a\nx,y,1", { pretty: false });
    expect(r.json).toBe('[{"__proto__":"x","constructor":"y","a":1}]');
    expect(r.columns).toBe(3);
    expect(({} as { x?: unknown }).x).toBeUndefined();
  });

  it("keeps a trailing empty cell at the end of the input", () => {
    expect(parse("a,b\n1,")).toEqual([{ a: 1, b: "" }]);
  });
});

// Regression: a quote inside a field merged rows without a word.
describe("stray and unclosed quotes", () => {
  it("keeps an inch mark inside an unquoted field as a character", () => {
    const r = csvToJson('item,size,qty\nfloppy,5" disk,3\nscreen,27" monitor,1');
    expect(r.rows).toBe(2);
    expect(JSON.parse(r.json)).toEqual([
      { item: "floppy", size: '5" disk', qty: 3 },
      { item: "screen", size: '27" monitor', qty: 1 },
    ]);
    expect(r.warnings).toEqual([{ code: "stray-quotes", count: 2, line: 2 }]);
  });

  it("re-reads a never-closed quote as a character and says on which line", () => {
    const r = csvToJson('a,b\n"oops,1\n2,3');
    expect(JSON.parse(r.json)).toEqual([
      { a: '"oops', b: 1 },
      { a: 2, b: 3 },
    ]);
    expect(r.warnings).toEqual([{ code: "unclosed-quote", count: 1, line: 2 }]);
  });

  // Regression: one warning per line put 1,000,000 items on the page.
  it("reports many unclosed quotes as one count with the first line", () => {
    const body = Array.from({ length: 60_000 }, (_, i) => `"x${i},${i}`).join("\n");
    const r = csvToJson(`a,b\n${body}`);
    expect(r.rows).toBe(60_000);
    expect(r.warnings).toEqual([{ code: "unclosed-quote", count: 60_000, line: 2 }]);
  });

  // Regression: with trim off, a blank after a multi-line quoted cell
  // split the row in two and was reported as an unclosed quote.
  it("keeps a multi-line quoted cell followed by a space as one cell", () => {
    const off = csvToJson('a,b\n"x\ny" ,1', { trim: false });
    expect(JSON.parse(off.json)).toEqual([{ a: "x\ny ", b: 1 }]);
    expect(off.warnings).toEqual([]);
    expect(parse('a,b\n"x\ny" ,1', { trim: true })).toEqual([{ a: "x\ny", b: 1 }]);
  });

  it("does not let an opening quote swallow the next line when text follows the close", () => {
    const r = csvToJson('a,b\n"abc,1\n"def,2');
    expect(r.rows).toBe(2);
    expect(r.warnings.map((w) => w.code)).toContain("unclosed-quote");
    expect(JSON.parse(r.json)[0]).toEqual({ a: '"abc', b: 1 });
  });

  // Regression: the warning said the quotes were kept, but they were removed.
  it("keeps the quotes of a quoted part followed by more text, and reports it", () => {
    const r = csvToJson('a;b\n"Утро" кружка;350\n"x;y" z;1');
    expect(JSON.parse(r.json)).toEqual([
      { a: '"Утро" кружка', b: 350 },
      { a: '"x;y" z', b: 1 },
    ]);
    expect(r.warnings).toEqual([{ code: "stray-quotes", count: 2, line: 2 }]);
  });

  it("counts lines inside quoted cells when it reports a line", () => {
    const r = csvToJson('a,b\n"x\ny",1\n3,4\n5" tall,6');
    expect(r.warnings).toEqual([{ code: "stray-quotes", count: 1, line: 5 }]);
  });
});

// Regression: duplicate headers and extra cells were dropped silently.
describe("headers and row widths", () => {
  it("renames duplicate column names instead of overwriting", () => {
    const r = csvToJson("id,name,name\n1,Ann,Smith");
    expect(JSON.parse(r.json)).toEqual([{ id: 1, name: "Ann", name_2: "Smith" }]);
    expect(r.columns).toBe(3);
    expect(r.keys).toEqual(["id", "name", "name_2"]);
    expect(r.warnings).toEqual([
      { code: "duplicate-headers", renamed: [{ from: "name", to: "name_2" }] },
    ]);
  });

  // Regression: renaming restarted from _2 for every repeat (quadratic).
  it("renames 40,000 equal headers in linear time", () => {
    const csv = `${new Array(40_000).fill("0").join(",")}\n1`;
    const started = performance.now();
    const r = csvToJson(csv);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(r.keys[1]).toBe("0_2");
    expect(r.keys[39_999]).toBe("0_40000");
    expect(new Set(r.keys).size).toBe(40_000);
  });

  it("never reuses a name that already exists", () => {
    expect(csvToJson("a,a_2,a\n1,2,3").keys).toEqual(["a", "a_2", "a_3"]);
  });

  it("keeps cells beyond the header under generated keys", () => {
    const r = csvToJson("a,b\n1,2,3,4\n5,6");
    expect(JSON.parse(r.json)).toEqual([
      { a: 1, b: 2, column_3: 3, column_4: 4 },
      { a: 5, b: 6, column_3: "", column_4: "" },
    ]);
    expect(r.columns).toBe(4);
    expect(r.warnings).toEqual([
      { code: "long-rows", count: 1, line: 2, keys: ["column_3", "column_4"] },
    ]);
  });

  it("ignores empty trailing cells beyond the header", () => {
    const r = csvToJson("a,b\n1,2,,\n3,4,");
    expect(r.keys).toEqual(["a", "b"]);
    expect(r.warnings).toEqual([]);
  });

  it("fills missing cells with empty strings and reports short rows", () => {
    const r = csvToJson("a,b,c\n1\n2,3,4\n5,6");
    expect(JSON.parse(r.json)[0]).toEqual({ a: 1, b: "", c: "" });
    expect(r.warnings).toEqual([{ code: "short-rows", count: 2, line: 2 }]);
  });

  it("names empty headers after their position", () => {
    const r = csvToJson("a,,c\n1,2,3");
    expect(r.keys).toEqual(["a", "column_2", "c"]);
    expect(r.warnings).toEqual([{ code: "empty-headers", keys: ["column_2"] }]);
  });
});

// Regression: spreadsheet output that was not typed or cleaned.
describe("spreadsheet habits", () => {
  it("strips a BOM pasted at the start", () => {
    expect(csvToJson("\uFEFFname,age\nAnn,30").keys).toEqual(["name", "age"]);
  });

  it("reads Excel's TRUE/FALSE and the Russian ИСТИНА/ЛОЖЬ as booleans", () => {
    expect(parse("v\nTRUE\nFalse\nИСТИНА\nЛОЖЬ\nyes")).toEqual([
      { v: true },
      { v: false },
      { v: true },
      { v: false },
      { v: "yes" },
    ]);
  });

  it("trims spaces around unquoted cells only when asked", () => {
    expect(parse("a, b\n1, 2")).toEqual([{ a: 1, " b": " 2" }]);
    expect(parse("a, b\n1, 2", { trim: true })).toEqual([{ a: 1, b: 2 }]);
    expect(parse('a, b\n1,  " padded, kept "  ', { trim: true })).toEqual([
      { a: 1, b: " padded, kept " },
    ]);
  });

  it("skips an Excel sep= line and uses its delimiter", () => {
    const r = csvToJson("sep=;\r\na;b\r\n1;2\r\n3\r\n");
    expect(r.delimiter).toBe(";");
    expect(JSON.parse(r.json)).toEqual([
      { a: 1, b: 2 },
      { a: 3, b: "" },
    ]);
    expect(r.warnings).toEqual([{ code: "short-rows", count: 1, line: 4 }]);
  });
});

// Regression: "1,5" in a semicolon file stayed a string, and then an earlier version
// read 12,500 pasted from an English Excel (tab-separated) as 12.5.
describe("number readings", () => {
  const auto = { numbers: "auto" as const };

  it("types a Russian semicolon file: 1,5, 12,500 and 1 234,50", () => {
    expect(parse("Имя;Сумма\nИван;1,5\nОля;1 234,50\nЮра;-0,25\nАня;12,500", auto)).toEqual([
      { Имя: "Иван", Сумма: 1.5 },
      { Имя: "Оля", Сумма: 1234.5 },
      { Имя: "Юра", Сумма: -0.25 },
      { Имя: "Аня", Сумма: 12.5 },
    ]);
    // A semicolon column with nothing but 12,500 still follows the semicolon file's habit.
    expect(parse("a;b\nx;12,500", auto)).toEqual([{ a: "x", b: 12.5 }]);
  });

  it("reads a German 12.500 in a semicolon file as twelve thousand five hundred", () => {
    expect(parse("Artikel;Menge;Preis\nA;12.500;1.234,50\nB;7;3,5", auto)).toEqual([
      { Artikel: "A", Menge: 12500, Preis: 1234.5 },
      { Artikel: "B", Menge: 7, Preis: 3.5 },
    ]);
  });

  it("does not turn thousands pasted from an English Excel into decimals", () => {
    const tsv =
      "region\tunits\tprice\nNorth\t12,500\t3.50\nSouth\t1,234\t4.00\nWest\t950\t2.25\nEast\t1,234,567\t1.00";
    const r = csvToJson(tsv, auto);
    expect(r.delimiter).toBe("\t");
    // 1,234,567 can only be a grouped number, so the whole column is read with a decimal point.
    expect(JSON.parse(r.json).map((x: { units: unknown }) => x.units)).toEqual([
      12500, 1234, 950, 1234567,
    ]);
    expect(r.warnings).toEqual([]);
  });

  it("keeps cells both readings allow as text with a warning when the column says nothing", () => {
    const r = csvToJson("region\tunits\nNorth\t12,500\nSouth\t950\nEast\t1,234", auto);
    expect(JSON.parse(r.json)).toEqual([
      { region: "North", units: "12,500" },
      { region: "South", units: 950 },
      { region: "East", units: "1,234" },
    ]);
    expect(r.warnings).toEqual([
      { code: "ambiguous-numbers", count: 2, line: 2, example: "12,500", keys: ["units"] },
    ]);
    // The same in a pipe file, quoted, and without a header row.
    const pipe = csvToJson('a|"12,500"\nb|"1.250"', { ...auto, header: false });
    expect(JSON.parse(pipe.json)).toEqual([
      ["a", "12,500"],
      ["b", "1.250"],
    ]);
    expect(pipe.warnings).toEqual([
      { code: "ambiguous-numbers", count: 2, line: 1, example: "12,500", keys: ["column_2"] },
    ]);
  });

  it("decides a tab column with a decimal comma from 1,5", () => {
    expect(parse("a\tb\nx\t1,5\ny\t12,500\nz\t1 234,50", auto)).toEqual([
      { a: "x", b: 1.5 },
      { a: "y", b: 12.5 },
      { a: "z", b: 1234.5 },
    ]);
  });

  it("keeps the ambiguous cells of a column with both kinds of evidence as text", () => {
    const r = csvToJson("a\tb\nx\t1,5\ny\t3.25\nz\t12,500", auto);
    expect(JSON.parse(r.json)).toEqual([
      { a: "x", b: 1.5 },
      { a: "y", b: 3.25 },
      { a: "z", b: "12,500" },
    ]);
    expect(r.warnings.map((w) => w.code)).toEqual(["ambiguous-numbers"]);
  });

  it("follows a chosen reading", () => {
    const tsv = "a\tb\nx\t12,500\ny\t1.250";
    expect(parse(tsv, { numbers: "dot" })).toEqual([
      { a: "x", b: 12500 },
      { a: "y", b: 1.25 },
    ]);
    expect(parse(tsv, { numbers: "comma" })).toEqual([
      { a: "x", b: 12.5 },
      { a: "y", b: 1250 },
    ]);
  });

  it("reads only plain numbers by default and in comma-separated files", () => {
    expect(parse("a;b\nx;1,5")).toEqual([{ a: "x", b: "1,5" }]);
    expect(parse('a,b,c\nx,"1,5","12,500"', auto)).toEqual([{ a: "x", b: "1,5", c: "12,500" }]);
    expect(parse("a,b\nx,12.500", auto)).toEqual([{ a: "x", b: 12.5 }]);
  });

  // Regression: 192.168.100.137 was read as the point-grouped 192168100137.
  it("keeps IP addresses as text in semicolon, tab and pipe files", () => {
    const rows = [
      ["host", "ip", "port"],
      ["srv1", "192.168.100.137", "8080"],
      ["srv2", "192.168.100.5", "22"],
      ["srv3", "203.113.167.162", "443"],
    ];
    for (const d of [";", "\t", "|"]) {
      const r = csvToJson(rows.map((row) => row.join(d)).join("\n"), auto);
      expect(r.delimiter).toBe(d);
      expect(JSON.parse(r.json).map((x: { ip: unknown }) => x.ip)).toEqual([
        "192.168.100.137",
        "192.168.100.5",
        "203.113.167.162",
      ]);
      expect(JSON.parse(r.json)[0].port).toBe(8080);
      expect(r.warnings).toEqual([]);
    }
    // One address alone in its column, and in a header-less pipe file.
    expect(parse("h|ip\nsrv1|192.168.178.101", auto)).toEqual([
      { h: "srv1", ip: "192.168.178.101" },
    ]);
    expect(parse("srv1|192.168.178.101", { ...auto, header: false })).toEqual([
      ["srv1", "192.168.178.101"],
    ]);
  });

  it("keeps versions and dates as text, also a version that looks grouped", () => {
    expect(parse("app;version\na;1.100.200\nb;1.10.2\nc;2.0", auto)).toEqual([
      { app: "a", version: "1.100.200" },
      { app: "b", version: "1.10.2" },
      { app: "c", version: "2.0" },
    ]);
    expect(parse("d\tn\n12.03.2026\t1.234.567", auto)).toEqual([{ d: "12.03.2026", n: 1234567 }]);
  });

  it("still reads point-grouped numbers, a billion beside other numbers too", () => {
    expect(parse("a;b;c\nx;1.234.567;1.234,50\ny;12.500;7", auto)).toEqual([
      { a: "x", b: 1234567, c: 1234.5 },
      { a: "y", b: 12500, c: 7 },
    ]);
    expect(parse("sum\tn\n1.000.000.000\t1\n500\t2", auto)).toEqual([
      { sum: 1000000000, n: 1 },
      { sum: 500, n: 2 },
    ]);
  });

  it("says so when an explicit 1.234,5 reads an address as a number", () => {
    const r = csvToJson("host;ip\nsrv1;192.168.100.137\nsrv2;192.168.100.5", { numbers: "comma" });
    expect(JSON.parse(r.json).map((x: { ip: unknown }) => x.ip)).toEqual([
      192168100137,
      "192.168.100.5",
    ]);
    expect(r.warnings).toEqual([
      { code: "dotted-numbers", count: 1, line: 2, example: "192.168.100.137", keys: ["ip"] },
    ]);
    // Real grouped numbers chosen by hand say nothing.
    expect(codes("a;b\nx;1.234.567", { numbers: "comma" })).toEqual([]);
  });

  it("keeps phone numbers grouped by spaces as text, but not amounts beside other numbers", () => {
    const r = csvToJson("name;phone\nAnna;601 234 567\nJan;602 345 678", auto);
    expect(JSON.parse(r.json).map((x: { phone: unknown }) => x.phone)).toEqual([
      "601 234 567",
      "602 345 678",
    ]);
    expect(r.warnings).toEqual([
      { code: "grouped-text", count: 2, line: 2, example: "601 234 567", keys: ["phone"] },
    ]);
    expect(parse("item;qty\na;1 500\nb;800\nc;12 000", auto)).toEqual([
      { item: "a", qty: 1500 },
      { item: "b", qty: 800 },
      { item: "c", qty: 12000 },
    ]);
    expect(parse("a;b\nx;1 234,50\ny;2 490", auto)).toEqual([
      { a: "x", b: 1234.5 },
      { a: "y", b: 2490 },
    ]);
  });

  it("keeps a column with a leading-zero code as text in every file", () => {
    const csv = "city,zip\nLondon,02134\nParis,75001";
    expect(parse(csv, auto)).toEqual([
      { city: "London", zip: "02134" },
      { city: "Paris", zip: "75001" },
    ]);
    expect(parse(csv.replaceAll(",", ";"), auto)[1].zip).toBe("75001");
    // The plain default of the engine types the other cells as before.
    expect(parse(csv)[1].zip).toBe(75001);
  });

  it("notes the decimal comma a semicolon file was read with when nothing else says so", () => {
    const r = csvToJson("item;weight\na;1.250\nb;2.375\nc;12.500", auto);
    expect(JSON.parse(r.json).map((x: { weight: unknown }) => x.weight)).toEqual([
      1250, 2375, 12500,
    ]);
    expect(r.warnings).toEqual([
      { code: "assumed-comma", count: 3, line: 2, example: "1.250", keys: ["weight"] },
    ]);
    // A column with 1,5 in it says which reading it uses: no note.
    expect(codes("a;b\nx;1,5\ny;12,500", auto)).toEqual([]);
  });

  it("does not read codes and dates as numbers", () => {
    for (const reading of ["dot", "comma", "unsure"] as const) {
      expect(typeCell("007,5", true, reading)).toBe("007,5");
      expect(typeCell("12.03.2026", true, reading)).toBe("12.03.2026");
      expect(typeCell("1 23,5", true, reading)).toBe("1 23,5");
      expect(typeCell("1.234 567", true, reading)).toBe("1.234 567");
    }
  });
});

describe("nested keys and JSON Lines", () => {
  it("builds nested objects from dotted headers", () => {
    expect(parse("id,address.city,address.zip\n1,Oslo,0150", { nested: true })).toEqual([
      { id: 1, address: { city: "Oslo", zip: "0150" } },
    ]);
  });

  it("keeps clashing dotted names flat and says so", () => {
    const r = csvToJson("a,a.b,c.d\n1,2,3", { nested: true });
    expect(JSON.parse(r.json)).toEqual([{ a: 1, "a.b": 2, c: { d: 3 } }]);
    expect(r.warnings).toEqual([{ code: "nest-conflict", keys: ["a.b"] }]);
  });

  it("leaves dotted names flat when nesting is off", () => {
    expect(parse("a.b\n1")).toEqual([{ "a.b": 1 }]);
  });

  it("does not touch Object.prototype through a nested __proto__ path", () => {
    parse("__proto__.polluted\nyes", { nested: true });
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it("writes one record per line as JSON Lines", () => {
    expect(csvToJson("a,b\n1,x\n2,y", { format: "jsonl" }).json).toBe(
      '{"a":1,"b":"x"}\n{"a":2,"b":"y"}',
    );
    expect(csvToJson("1,2\n3,4", { format: "jsonl", header: false }).json).toBe("[1,2]\n[3,4]");
  });
});

// The page needs a short preview of a big result.
describe("preview and size", () => {
  it("limits the preview to the first records and flags the cut", () => {
    const csv = `n\n${Array.from({ length: 10 }, (_, i) => i).join("\n")}`;
    const r = csvToJson(csv, { previewRecords: 3, pretty: false });
    expect(r.truncated).toBe(true);
    expect(r.preview).toBe('[{"n":0},{"n":1},{"n":2}]');
    expect(JSON.parse(r.json)).toHaveLength(10);
    const small = csvToJson("n\n1", { previewRecords: 3 });
    expect(small.truncated).toBe(false);
    expect(small.preview).toBe(small.json);
  });

  it("converts 200,000 rows quickly", () => {
    const lines = ["id,name,city,amount,active"];
    for (let i = 0; i < 200_000; i++) lines.push(`${i},Name ${i},"City, ${i % 50}",${i}.5,true`);
    const t = performance.now();
    const r = csvToJson(lines.join("\n"), { previewRecords: 500 });
    const ms = performance.now() - t;
    expect(r.rows).toBe(200_000);
    expect(r.warnings).toEqual([]);
    expect(ms).toBeLessThan(10_000);
  });

  it("stays linear on a file full of unclosed quotes", () => {
    const csv = `a,b\n${'"x,1\n'.repeat(2000)}`;
    const t = performance.now();
    const r = csvToJson(csv);
    expect(performance.now() - t).toBeLessThan(5000);
    expect(r.rows).toBeGreaterThan(0);
  });
});

// Regression: a Windows-1251 upload turned into replacement characters.
describe("decodeCsvFile", () => {
  const cp1251 = (s: string) =>
    Uint8Array.from(
      [...s].map((ch) => {
        const c = ch.charCodeAt(0);
        if (c >= 0x410 && c <= 0x44f) return c - 0x410 + 0xc0;
        if (c === 0x401) return 0xa8;
        if (c === 0x451) return 0xb8;
        return c;
      }),
    );

  it("reads UTF-8 and drops its BOM", () => {
    const bytes = new TextEncoder().encode("\uFEFFИмя;Город");
    expect(decodeCsvFile(bytes)).toEqual({ text: "Имя;Город", encoding: "utf-8" });
  });

  it("falls back to Windows-1251 for a Russian Excel export", () => {
    const r = decodeCsvFile(cp1251("Имя;Город;Сумма\r\nПётр;Минск;1,5\r\n"));
    expect(r?.encoding).toBe("windows-1251");
    expect(r?.text).toBe("Имя;Город;Сумма\r\nПётр;Минск;1,5\r\n");
  });

  it("falls back to Windows-1252 for accented Latin text", () => {
    const bytes = Uint8Array.from([..."name\nJosé Müller\n"].map((ch) => ch.charCodeAt(0)));
    expect(decodeCsvFile(bytes)).toEqual({ text: "name\nJosé Müller\n", encoding: "windows-1252" });
  });

  // Regression: short Cyrillic words and a run of capital accented letters.
  it("tells short Cyrillic words from a run of accented Latin capitals", () => {
    expect(decodeCsvFile(cp1251("name;ok\r\nIvan;Да\r\nOOO;ИП\r\n"))?.encoding).toBe(
      "windows-1251",
    );
    const latin1 = Uint8Array.from(
      [..."name,city\nÅsa Öberg,Malmö\nÅÄÖ AB,Göteborg\n"].map((ch) => ch.charCodeAt(0)),
    );
    expect(decodeCsvFile(latin1)?.encoding).toBe("windows-1252");
    // As many accented letters inside words as in a free-standing run: the runs decide.
    const tie = Uint8Array.from(
      [..."name\nÅsa\nMalmö\nÖrjan\nÅÄÖ\n"].map((ch) => ch.charCodeAt(0)),
    );
    expect(decodeCsvFile(tie)?.encoding).toBe("windows-1252");
  });

  it("reads UTF-16 with a BOM and refuses binary files", () => {
    const le = new Uint8Array([0xff, 0xfe, 0x61, 0, 0x2c, 0, 0x62, 0]);
    expect(decodeCsvFile(le)).toEqual({ text: "a,b", encoding: "utf-16le" });
    expect(decodeCsvFile(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toBeNull();
  });
});

describe("jsonFileName", () => {
  it("swaps the extension", () => {
    expect(jsonFileName("orders.csv")).toBe("orders.json");
    expect(jsonFileName("orders.CSV", "jsonl")).toBe("orders.jsonl");
    expect(jsonFileName("")).toBe("data.json");
  });
});
