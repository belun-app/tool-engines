import { describe, expect, it } from "vitest";
import {
  type JsonNumber,
  JsonSyntaxError,
  MAX_DEPTH,
  jsonToCsv,
  parseJsonValues,
  stringifyJson,
} from "./json-to-csv-converter.js";

describe("jsonToCsv", () => {
  it("returns the empty result for blank input", () => {
    const r = jsonToCsv("   ");
    expect(r.csv).toBe("");
    expect(r.rows).toBe(0);
    expect(r.error).toBe("");
  });

  it("reports invalid JSON without throwing", () => {
    const r = jsonToCsv("{not json");
    expect(r.csv).toBe("");
    expect(r.error).not.toBe("");
    expect(r.errorInfo?.code).toBe("expected-key");
  });

  it("calls an empty array empty, not invalid", () => {
    const r = jsonToCsv("[]");
    expect(r.error).toBe("");
    expect(r.notice).toBe("empty");
    expect(r.rows).toBe(0);
  });

  it("does not count an empty object as a row", () => {
    for (const input of ["{}", "[{},{}]"]) {
      const r = jsonToCsv(input);
      expect(r.error).toBe("");
      expect(r.notice).toBe("no-keys");
      expect(r.csv).toBe("");
      expect(r.rows).toBe(0);
    }
  });

  it("converts an array of objects with a CRLF-joined header", () => {
    const r = jsonToCsv('[{"a":1,"b":"x"},{"a":2,"b":"y"}]');
    expect(r.csv).toBe("a,b\r\n1,x\r\n2,y");
    expect(r.rows).toBe(2);
    expect(r.columns).toBe(2);
    expect(r.source).toBe("array");
  });

  it("unions keys in first-seen order and leaves missing keys blank", () => {
    expect(jsonToCsv('[{"a":1},{"b":2,"a":3},{"c":null}]').csv).toBe("a,b,c\r\n1,,\r\n3,2,\r\n,,");
  });

  it("serialises booleans, nulls and nested values", () => {
    expect(jsonToCsv('[{"t":true,"f":false,"n":null,"o":{"k":1},"arr":[1,2]}]').csv).toBe(
      't,f,n,o,arr\r\ntrue,false,,"{""k"":1}","[1,2]"',
    );
  });

  it("quotes fields containing the delimiter, quotes or newlines", () => {
    expect(jsonToCsv('[{"x":"a,b"},{"x":"say \\"hi\\""},{"x":"l1\\nl2"},{"x":"r\\r"}]').csv).toBe(
      'x\r\n"a,b"\r\n"say ""hi"""\r\n"l1\nl2"\r\n"r\r"',
    );
  });

  it("only quotes for the chosen delimiter", () => {
    expect(jsonToCsv('[{"x":"a,b","y":"c;d"}]', { delimiter: ";" }).csv).toBe('x;y\r\na,b;"c;d"');
    expect(jsonToCsv('[{"x":1,"y":2}]', { delimiter: "\t" }).csv).toBe("x\ty\r\n1\t2");
  });

  it("drops the header on request", () => {
    expect(jsonToCsv('[{"a":1}]', { includeHeader: false }).csv).toBe("1");
  });

  it("treats a single object without arrays as one row", () => {
    const r = jsonToCsv('{"name":"Аня","city":"Минск"}');
    expect(r.csv).toBe("name,city\r\nАня,Минск");
    expect(r.rows).toBe(1);
    expect(r.source).toBe("object");
  });

  it("collapses primitives and mixed arrays into a single value column", () => {
    expect(jsonToCsv('[1,"two",null,[3,4]]').csv).toBe('value\r\n1\r\ntwo\r\n\r\n"[3,4]"');
    expect(jsonToCsv("42").csv).toBe("value\r\n42");
    expect(jsonToCsv('[{"a":1},2]').columns).toBe(1);
  });

  it("keeps integers above 2^53 digit for digit", () => {
    const r = jsonToCsv(
      '[{"tweet_id":1867234567890123457,"user":"a"},{"tweet_id":1867234567890123458,"user":"b"}]',
    );
    expect(r.csv).toBe("tweet_id,user\r\n1867234567890123457,a\r\n1867234567890123458,b");
    expect(r.longNumbers).toBe(2);
    expect(jsonToCsv("12345678901234567890").csv).toBe("value\r\n12345678901234567890");
  });

  it("copies numbers as written, also inside nested JSON", () => {
    expect(jsonToCsv('[{"p":1.50,"e":2E3,"z":-0,"n":{"id":12345678901234567890}}]').csv).toBe(
      'p,e,z,n\r\n1.50,2E3,-0,"{""id"":12345678901234567890}"',
    );
    expect(jsonToCsv('[{"n":{"id":12345678901234567890}}]').longNumbers).toBe(1);
    expect(jsonToCsv('[{"id":123456789012345}]').longNumbers).toBe(0);
  });

  it("writes a decimal comma on request and quotes it for a comma delimiter", () => {
    const input = '[{"Имя":"Иван; мл.","Сумма":1.5,"id":7}]';
    expect(jsonToCsv(input, { delimiter: ";", decimalComma: true }).csv).toBe(
      'Имя;Сумма;id\r\n"Иван; мл.";1,5;7',
    );
    expect(jsonToCsv('[{"x":2.25}]', { decimalComma: true }).csv).toBe('x\r\n"2,25"');
    // Text that looks like a number is left alone.
    expect(jsonToCsv('[{"x":"1.5"}]', { decimalComma: true }).csv).toBe("x\r\n1.5");
  });

  it("escapes formula-like text on request, not numbers", () => {
    const input = '[{"name":"=HYPERLINK(\\"http://x\\",\\"click\\")","n":-5,"s":"-5","t":"@a"}]';
    expect(jsonToCsv(input).csv).toBe(
      'name,n,s,t\r\n"=HYPERLINK(""http://x"",""click"")",-5,-5,@a',
    );
    expect(jsonToCsv(input, { escapeFormulas: true }).csv).toBe(
      `name,n,s,t\r\n"'=HYPERLINK(""http://x"",""click"")",-5,'-5,'@a`,
    );
    expect(jsonToCsv('[{"+k":1}]', { escapeFormulas: true }).csv).toBe("'+k\r\n1");
  });

  it("flattens nested objects into dotted columns", () => {
    const input =
      '[{"id":1,"address":{"city":"Oslo","geo":{"lat":59.9}},"tags":["a","b"]},{"id":2,"address":{"zip":"0150"},"meta":{}}]';
    const r = jsonToCsv(input, { flatten: true });
    expect(r.csv).toBe(
      'id,address.city,address.geo.lat,tags,address.zip,meta\r\n1,Oslo,59.9,"[""a"",""b""]",,\r\n2,,,,0150,',
    );
    const cols = jsonToCsv(input, { flatten: true, arrays: "columns" });
    expect(cols.csv.split("\r\n")[0]).toBe(
      "id,address.city,address.geo.lat,tags.0,tags.1,address.zip,meta",
    );
    expect(
      jsonToCsv('[{"a":[{"b":1},{"b":2}],"e":[]}]', { flatten: true, arrays: "columns" }).csv,
    ).toBe("a.0.b,a.1.b,e\r\n1,2,");
  });

  it("takes the rows from the array inside an API response", () => {
    const r = jsonToCsv('{"data":[{"id":1},{"id":2}],"total":2}');
    expect(r.csv).toBe("id\r\n1\r\n2");
    expect(r.source).toBe("wrapper");
    expect(r.recordsPath).toEqual(["data"]);
    expect(r.candidates).toEqual([{ path: ["data"], count: 2 }]);
  });

  it("picks the largest array of objects, also one level down, and obeys a choice", () => {
    const input =
      '{"meta":{"page":1},"response":{"items":[{"a":1},{"a":2},{"a":3}]},"errors":[{"m":"x"}]}';
    const auto = jsonToCsv(input);
    expect(auto.recordsPath).toEqual(["response", "items"]);
    expect(auto.rows).toBe(3);
    expect(auto.candidates.map((c) => c.path.join("."))).toEqual(["response.items", "errors"]);
    expect(jsonToCsv(input, { recordsPath: ["errors"] }).csv).toBe("m\r\nx");
    const whole = jsonToCsv(input, { recordsPath: null, flatten: true });
    expect(whole.source).toBe("object");
    expect(whole.rows).toBe(1);
    // An unknown path falls back to the object itself.
    expect(jsonToCsv(input, { recordsPath: ["nope"] }).source).toBe("object");
  });

  it("reads JSON Lines and objects separated by commas", () => {
    const lines = jsonToCsv('{"a":1}\n{"a":2}\r\n\n{"a":3,"b":"x"}\n');
    expect(lines.csv).toBe("a,b\r\n1,\r\n2,\r\n3,x");
    expect(lines.source).toBe("lines");
    expect(jsonToCsv('{"a":1},\n{"a":2}').rows).toBe(2);
  });

  it("reports where a JSON Lines record breaks", () => {
    const r = jsonToCsv('{"a":1}\n{"a":2,}\n');
    expect(r.errorInfo).toEqual({ code: "trailing-comma", line: 2, column: 7, found: "," });
  });
});

describe("parseJsonValues errors", () => {
  const info = (text: string) => {
    try {
      parseJsonValues(text);
    } catch (err) {
      if (err instanceof JsonSyntaxError) return err.info;
      throw err;
    }
    return null;
  };

  it("gives a code, line and column for each kind of mistake", () => {
    expect(info('[{"a":1},]')).toEqual({ code: "trailing-comma", line: 1, column: 9, found: "," });
    expect(info('[\n  {"a": 1}\n  {"a": 2}\n]')).toEqual({
      code: "expected-comma",
      line: 3,
      column: 3,
      found: "{",
    });
    expect(info("{'a': 1}")?.code).toBe("expected-key");
    expect(info('{"a" 1}')?.code).toBe("expected-colon");
    expect(info('{"a": 1')?.code).toBe("unexpected-end");
    expect(info('["abc')?.code).toBe("unterminated-string");
    expect(info('["a\\x"]')?.code).toBe("bad-escape");
    expect(info('["a\nb"]')).toEqual({ code: "control-char", line: 1, column: 4, found: "U+000A" });
    expect(info("[01]")?.code).toBe("bad-number");
    expect(info("[1.]")?.code).toBe("bad-number");
    expect(info("[NaN]")).toEqual({ code: "unexpected-char", line: 1, column: 2, found: "N" });
    expect(info(`${"[".repeat(MAX_DEPTH + 5)}`)?.code).toBe("too-deep");
  });

  it("reads strings, escapes, a BOM and repeated keys like JSON.parse", () => {
    const text = '\uFEFF{"s":"a\\"b\\\\c\\u00e9\\n","k":1,"x":true,"k":2}';
    const [obj] = parseJsonValues(text);
    expect(obj).toBeInstanceOf(Map);
    const map = obj as Map<string, unknown>;
    expect(map.get("s")).toBe('a"b\\cé\n');
    expect([...map.keys()]).toEqual(["s", "k", "x"]);
    expect((map.get("k") as JsonNumber).raw).toBe("2");
    expect(stringifyJson(obj)).toBe(JSON.stringify(JSON.parse(text.slice(1))));
  });

  it("converts a large file in reasonable time", () => {
    const rows = Array.from({ length: 50_000 }, (_, i) => ({
      id: 1867234567890123457n.toString(),
      n: i,
      name: `User ${i}, "quoted"`,
      address: { city: "Oslo", zip: String(i).padStart(4, "0") },
    }));
    const input = JSON.stringify(rows);
    const t0 = performance.now();
    const r = jsonToCsv(input, { flatten: true });
    const ms = performance.now() - t0;
    expect(r.rows).toBe(50_000);
    expect(r.columns).toBe(5);
    expect(ms).toBeLessThan(5000);
  });
});
