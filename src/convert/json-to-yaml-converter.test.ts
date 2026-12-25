import { describe, expect, it } from "vitest";
import {
  MAX_JSON_NODES,
  MAX_YAML_DEPTH,
  convertJsonYaml,
  decodeTextFile,
  firstRepeatedKey,
  jsonToYaml,
  parseYaml,
} from "./json-to-yaml-converter.js";

const toYaml = (json: string) => convertJsonYaml(json, "json-to-yaml");
const toJson = (yaml: string) => convertJsonYaml(yaml, "yaml-to-json");

describe("jsonToYaml", () => {
  it("renders scalars", () => {
    expect(jsonToYaml(null)).toBe("null");
    expect(jsonToYaml(true)).toBe("true");
    expect(jsonToYaml(42)).toBe("42");
    expect(jsonToYaml(-1.5)).toBe("-1.5");
    expect(jsonToYaml("hello")).toBe("hello");
  });

  it("renders nested mappings and sequences with two-space indents", () => {
    const value = { name: "app", tags: ["a", "b"], db: { host: "x", port: 5432 } };
    expect(jsonToYaml(value)).toBe(
      ["name: app", "tags:", "  - a", "  - b", "db:", "  host: x", "  port: 5432"].join("\n"),
    );
  });

  it("renders arrays of objects and arrays of arrays in compact form", () => {
    expect(jsonToYaml([{ a: 1, b: 2 }, { c: 3 }])).toBe("- a: 1\n  b: 2\n- c: 3");
    expect(jsonToYaml([[1, 2], [3]])).toBe("- - 1\n  - 2\n- - 3");
  });

  it("renders empty collections inline", () => {
    expect(jsonToYaml([])).toBe("[]");
    expect(jsonToYaml({})).toBe("{}");
    expect(jsonToYaml({ a: [], b: {} })).toBe("a: []\nb: {}");
    expect(jsonToYaml([[], {}])).toBe("- []\n- {}");
  });

  it("quotes strings that would change meaning as plain YAML", () => {
    const quoted = [
      "",
      " lead",
      "trail ",
      "true",
      "No",
      "off",
      "y",
      "N",
      "~",
      "null",
      "<<",
      "123",
      "1.5",
      "1e3",
      "1_000",
      "0x1F",
      "0b101",
      ".inf",
      "-.Inf",
      ".NaN",
      "12:30",
      "- dash",
      "#hash",
      "a: b",
      "end:",
      "a #c",
      "*ref",
      "...",
      "tab\there",
      "@at",
    ];
    for (const s of quoted) {
      expect(jsonToYaml({ k: s })).toBe(`k: ${JSON.stringify(s)}`);
    }
    // Safe strings stay plain, including Cyrillic, URLs and image tags.
    expect(jsonToYaml({ k: "Привет мир" })).toBe("k: Привет мир");
    expect(jsonToYaml({ k: "http://x.com/a" })).toBe("k: http://x.com/a");
    expect(jsonToYaml({ k: "nginx:1.27" })).toBe("k: nginx:1.27");
  });

  it("escapes line and paragraph separators and C1 characters", () => {
    expect(jsonToYaml({ k: "a\u2028b\u0085" })).toBe('k: "a\\u2028b\\u0085"');
  });

  it("quotes keys by the same rules as values", () => {
    expect(toYaml('{"NO":"Norway","no":"x","off":true,"Yes":1,"TRUE":2,"Null":3}').output).toBe(
      '"NO": Norway\n"no": x\n"off": true\n"Yes": 1\n"TRUE": 2\n"Null": 3',
    );
    expect(toYaml('{"a b":1,"1":2,"ok_key":3,"Имя":4,"a[0]":5}').output).toBe(
      'a b: 1\n"1": 2\nok_key: 3\nИмя: 4\n"a[0]": 5',
    );
  });

  it("quotes date-like strings", () => {
    expect(jsonToYaml({ d: "2024-01-01" })).toBe('d: "2024-01-01"');
  });

  it("writes strings with line breaks as literal block scalars", () => {
    expect(toYaml('{"script":"echo one\\necho two\\n"}').output).toBe(
      "script: |\n  echo one\n  echo two\n",
    );
    expect(toYaml('{"s":"a\\nb"}').output).toBe("s: |-\n  a\n  b\n");
    // The last empty line of |+ needs a line break of its own to be read back.
    expect(toYaml('{"s":"a\\n\\nb\\n\\n"}').output).toBe("s: |+\n  a\n\n  b\n\n");
    expect(parseYaml("s: |+\n  a\n\n  b\n\n")).toEqual({ s: "a\n\nb\n\n" });
    expect(parseYaml("- |+\n\n")).toEqual(["\n"]);
    expect(toYaml('["x\\n  indented\\n"]').output).toBe("- |\n  x\n    indented\n");
    expect(toYaml('{"a":{"b":["l1\\nl2"]}}').output).toBe(
      "a:\n  b:\n    - |-\n      l1\n      l2\n",
    );
    // Cases a block scalar cannot keep exactly stay double-quoted.
    expect(toYaml('{"s":" lead\\nx"}').output).toBe('s: " lead\\nx"');
    expect(toYaml('{"s":"a\\r\\nb"}').output).toBe('s: "a\\r\\nb"');
    expect(toYaml('{"s":"a\\n   \\nb"}').output).toBe('s: "a\\n   \\nb"');
    expect(toYaml('{"s":"\\n\\n"}').output).toBe('s: "\\n\\n"');
  });
});

describe("JSON to YAML keeps numbers as written", () => {
  it("does not round integers above 2^53 or rewrite other numbers", () => {
    expect(toYaml('{"id":9007199254740993}').output).toBe("id: 9007199254740993");
    expect(toYaml('{"big":1867234567890123457,"f":1.0,"neg":-0,"p":0.10}').output).toBe(
      "big: 1867234567890123457\nf: 1.0\nneg: -0\np: 0.10",
    );
  });

  it("writes exponents so YAML 1.1 readers still see a float, never Infinity", () => {
    expect(toYaml('{"huge":1e400,"a":2E-3,"b":1.5e+10}').output).toBe(
      "huge: 1.0e+400\na: 2.0e-3\nb: 1.5e+10",
    );
  });

  it("keeps key order, also for keys that look like numbers", () => {
    expect(toYaml('{"b":1,"2":2,"1":3}').output).toBe('b: 1\n"2": 2\n"1": 3');
  });

  it("turns several JSON values (JSON Lines) into YAML documents", () => {
    const r = toYaml('{"a":1}\n{"a":2}');
    expect(r.output).toBe("a: 1\n---\na: 2");
    expect(r.documents).toBe(2);
    expect(r.notice).toMatch(/2 JSON values .* 2 YAML documents/);
  });
});

describe("JSON errors", () => {
  it("names line and column the same in every browser, in the page language", () => {
    const input = '{\n  "a": 1,\n  "b": 2,\n}';
    const en = toYaml(input);
    expect(en.errorCode).toBe("json:trailing-comma");
    expect(en.error).toBe(
      "Comma before a closing bracket at line 3, column 9. JSON does not allow a trailing comma: delete it.",
    );
    const ru = convertJsonYaml(input, "json-to-yaml", "ru");
    expect(ru.error).toMatch(/^Лишняя запятая перед закрывающей скобкой \(строка 3, символ 9\)/);
  });

  it("suggests the other direction when the input is YAML", () => {
    expect(toYaml("name: x").error).toMatch(/switch the direction to YAML → JSON/);
    expect(convertJsonYaml("name: x", "json-to-yaml", "ru").error).toMatch(/Похоже на YAML/);
    expect(toYaml("{bad").error).not.toMatch(/switch the direction/);
  });
});

describe("parseYaml", () => {
  it("returns null for an empty / comment-only document", () => {
    expect(parseYaml("")).toBeNull();
    expect(parseYaml("# just a comment\n---\n")).toBeNull();
  });

  it("parses scalars by YAML 1.2 core rules", () => {
    expect(parseYaml("~")).toBeNull();
    expect(parseYaml("Null")).toBeNull();
    expect(parseYaml("TRUE")).toBe(true);
    expect(parseYaml("false")).toBe(false);
    expect(parseYaml("-17")).toBe(-17);
    expect(parseYaml("0x1F")).toBe(31);
    expect(parseYaml("0o17")).toBe(15);
    expect(parseYaml("1.5e3")).toBe(1500);
    expect(parseYaml(".5")).toBe(0.5);
    expect(parseYaml("yes")).toBe("yes");
    expect(parseYaml("'it''s'")).toBe("it's");
    expect(parseYaml('"tab\\there"')).toBe("tab\there");
  });

  it("parses nested block mappings and sequences", () => {
    const yaml = [
      "# config",
      "name: app # inline comment",
      "url: http://x.com:8080/a#frag",
      "tags:",
      "  - a",
      "  - b",
      "same_indent:",
      "- x",
      "- y",
      "db:",
      "  host: localhost",
      "  port: 5432",
      "items:",
      "  - id: 1",
      "    ok: true",
      "  - id: 2",
      "empty:",
      "note: it's fine # comment",
    ].join("\n");
    expect(parseYaml(yaml)).toEqual({
      name: "app",
      url: "http://x.com:8080/a#frag",
      tags: ["a", "b"],
      same_indent: ["x", "y"],
      db: { host: "localhost", port: 5432 },
      items: [{ id: 1, ok: true }, { id: 2 }],
      empty: null,
      note: "it's fine",
    });
  });

  it("parses flow collections, including ones spanning lines", () => {
    expect(parseYaml("a: [1, 'two', {k: v}, ]")).toEqual({ a: [1, "two", { k: "v" }] });
    expect(parseYaml("a: {x: 1,\n  y: [2, 3]}")).toEqual({ a: { x: 1, y: [2, 3] } });
    expect(parseYaml("[]")).toEqual([]);
    expect(parseYaml('{"a":1,"b":[true,null]}')).toEqual({ a: 1, b: [true, null] });
  });

  it("parses literal and folded block scalars with chomping", () => {
    expect(parseYaml("a: |\n  l1\n  l2\nb: 1")).toEqual({ a: "l1\nl2\n", b: 1 });
    expect(parseYaml("a: |-\n  l1\n  l2")).toEqual({ a: "l1\nl2" });
    expect(parseYaml("a: >\n  one\n  two\n\n  three")).toEqual({ a: "one two\nthree\n" });
    expect(parseYaml("a: >\n  one\n    code\n  two")).toEqual({ a: "one\n  code\ntwo\n" });
    expect(parseYaml("a: |2\n   lead\n  x")).toEqual({ a: " lead\nx\n" });
    expect(parseYaml("a: |\n  \tTab inside\n")).toEqual({ a: "\tTab inside\n" });
  });

  it("parses simple explicit keys", () => {
    expect(parseYaml("? simple\na: 1\n? key\n: value")).toEqual({
      simple: null,
      a: 1,
      key: "value",
    });
  });

  it("parses quoted keys and sequence items that start a mapping", () => {
    expect(parseYaml("\"a b\": 1\n'c': 2")).toEqual({ "a b": 1, c: 2 });
    expect(parseYaml("-\n  k: v")).toEqual([{ k: "v" }]);
  });

  it("throws line-numbered errors for broken input", () => {
    expect(() => parseYaml("a: 1\n\tb: 2")).toThrow(/Line 2: a tab in the indentation/);
    expect(() => parseYaml("a: [1, 2")).toThrow(/Line 1/);
    expect(() => parseYaml("a: 'open")).toThrow(/never closed/);
    expect(() => parseYaml("? [a, b]\n: v")).toThrow(/complex keys/);
    expect(() => parseYaml("a: 1\n  b: 2")).toThrow(/Line 2: this line is indented under a value/);
    expect(() => parseYaml("a: 1\na: 2")).toThrow(/Line 2: the key “a” is already/);
    expect(() => parseYaml("a: *nope")).toThrow(/alias \*nope has no anchor/);
    expect(() => parseYaml("a: !Ref Bucket")).toThrow(/Line 1: !Ref is a custom tag/);
    expect(() => parseYaml('a: "x" y')).toThrow(/text after the closing quote/);
  });

  it("round-trips JSON through YAML", () => {
    const value = {
      s: "Привет: мир",
      n: [1, -2.5, 0],
      nested: { arr: [{ a: "true" }, [null, "x"]], e: {} },
      quote: 'he said "hi"',
      text: "line 1\nline 2\n",
      kw: { no: "NO", on: "y" },
    };
    expect(parseYaml(jsonToYaml(value))).toEqual(value);
  });

  it("keeps trailing newlines with |+", () => {
    expect(parseYaml("a: |+\n  x\n\nb: 1")).toEqual({ a: "x\n\n", b: 1 });
  });
});

describe("YAML to JSON: multi-document files", () => {
  it("turns documents separated by --- into a JSON array instead of merging them", () => {
    const k8s = [
      "apiVersion: v1",
      "kind: Service",
      "metadata:",
      "  name: web",
      "---",
      "apiVersion: apps/v1",
      "kind: Deployment",
      "metadata:",
      "  name: web",
      "spec:",
      "  replicas: 2",
    ].join("\n");
    const r = toJson(k8s);
    expect(JSON.parse(r.output)).toEqual([
      { apiVersion: "v1", kind: "Service", metadata: { name: "web" } },
      {
        apiVersion: "apps/v1",
        kind: "Deployment",
        metadata: { name: "web" },
        spec: { replicas: 2 },
      },
    ]);
    expect(r.documents).toBe(2);
    expect(r.notice).toMatch(/^2 YAML documents/);
    expect(JSON.parse(toJson("a: 1\n---\nb: 2").output)).toEqual([{ a: 1 }, { b: 2 }]);
    expect(convertJsonYaml("a: 1\n---\nb: 2", "yaml-to-json", "ru").notice).toMatch(
      /^Документов YAML в файле: 2/,
    );
  });

  it("keeps one document as it is: a leading ---, a trailing ---, ... and directives", () => {
    for (const input of [
      "---\na: 1",
      "a: 1\n---\n",
      "%YAML 1.2\n---\na: 1\n...\n",
      "--- # c\na: 1",
    ]) {
      const r = toJson(input);
      expect(r.output).toBe('{\n  "a": 1\n}');
      expect(r.notice).toBe("");
    }
  });

  it("reads content on the --- line itself", () => {
    expect(JSON.parse(toJson("--- {a: 1}\n--- [2]").output)).toEqual([{ a: 1 }, [2]]);
    expect(JSON.parse(toJson("--- |\n  text\n").output)).toBe("text\n");
  });

  it("does not split on --- that belongs to a value", () => {
    expect(JSON.parse(toJson("a: |\n  ---\n  b\n").output)).toEqual({ a: "---\nb\n" });
    expect(JSON.parse(toJson("a: ---").output)).toEqual({ a: "---" });
  });
});

describe("YAML to JSON keeps numbers", () => {
  it("copies integers digit for digit", () => {
    expect(toJson("u: 1867234567890123457\np: 12345678901234567890").output).toBe(
      '{\n  "u": 1867234567890123457,\n  "p": 12345678901234567890\n}',
    );
  });

  it("writes YAML number forms as valid JSON", () => {
    const r = toJson(
      "a: 007\nb: +5\nc: .5\nd: 5.\ne: 1e3\nf: 0xFFFFFFFFFFFFFFFF\ng: 0o17\nh: -0\ni: 1.50",
    );
    expect(r.output).toBe(
      '{\n  "a": 7,\n  "b": 5,\n  "c": 0.5,\n  "d": 5.0,\n  "e": 1e3,\n  "f": 18446744073709551615,\n  "g": 15,\n  "h": -0,\n  "i": 1.50\n}',
    );
    expect(() => JSON.parse(r.output)).not.toThrow();
  });

  it("writes .inf and .nan as strings and says so", () => {
    const r = toJson("a: .inf\nb: -.Inf\nc: .NaN");
    expect(JSON.parse(r.output)).toEqual({ a: ".inf", b: "-.Inf", c: ".NaN" });
    expect(r.notice).toMatch(/Line 1: \.inf is a YAML number that JSON cannot hold/);
  });

  it("keeps key order for keys that look like numbers", () => {
    expect(toJson("b: 1\n2: x\n1: y").output).toBe('{\n  "b": 1,\n  "2": "x",\n  "1": "y"\n}');
  });
});

describe("YAML to JSON: common YAML that used to be refused", () => {
  it("resolves anchors, aliases and merge keys", () => {
    const compose = [
      "x-defaults: &defaults",
      "  restart: always",
      "  logging:",
      "    driver: json-file",
      "services:",
      "  web:",
      "    <<: *defaults",
      "    image: nginx",
      "  worker:",
      "    <<: *defaults",
      "    restart: on-failure",
    ].join("\n");
    expect(JSON.parse(toJson(compose).output)).toEqual({
      "x-defaults": { restart: "always", logging: { driver: "json-file" } },
      services: {
        web: { restart: "always", logging: { driver: "json-file" }, image: "nginx" },
        worker: { restart: "on-failure", logging: { driver: "json-file" } },
      },
    });
    expect(
      JSON.parse(toJson("defaults: &d\n  restart: always\nweb:\n  <<: *d\n  image: nginx").output),
    ).toEqual({ defaults: { restart: "always" }, web: { restart: "always", image: "nginx" } });
  });

  it("merges a list of mappings, the earlier one winning, and keeps explicit keys", () => {
    const yaml = "a: &a {x: 1, y: 1}\nb: &b {y: 2, z: 2}\nc:\n  x: 0\n  <<: [*a, *b]";
    expect(JSON.parse(toJson(yaml).output).c).toEqual({ x: 0, y: 1, z: 2 });
    expect(JSON.parse(toJson("a: &a {k: 1}\nb: {<<: *a, j: 2}").output).b).toEqual({ k: 1, j: 2 });
    expect(toJson("a: &s text\nb:\n  <<: *s").errorCode).toBe("yaml:merge-not-mapping");
  });

  it("resolves aliases of scalars, in sequences and in flow collections", () => {
    const yaml = "- &v 1867234567890123457\n- *v\n- &m {k: v}\n- [*m, *v]";
    expect(toJson(yaml).output).toContain("1867234567890123457,\n  1867234567890123457");
    expect(JSON.parse(toJson(yaml).output)[3]).toEqual([{ k: "v" }, 1867234567890123500]);
  });

  it("reads plain scalars that go on over several lines", () => {
    expect(JSON.parse(toJson("key: some text\n  continued here\nother: 1").output)).toEqual({
      key: "some text continued here",
      other: 1,
    });
    expect(JSON.parse(toJson("- one\n  two\n\n  three\n- four").output)).toEqual([
      "one two\nthree",
      "four",
    ]);
    expect(JSON.parse(toJson("k: a # note\nm: b").output)).toEqual({ k: "a", m: "b" });
  });

  it("reads quoted strings that go on over several lines", () => {
    expect(JSON.parse(toJson('x: "multi\n  line\n\n  str"\ny: 1').output)).toEqual({
      x: "multi line\nstr",
      y: 1,
    });
    expect(JSON.parse(toJson('x: "joined\\\n  here"').output)).toEqual({ x: "joinedhere" });
    expect(JSON.parse(toJson("x: 'it''s\n  long'").output)).toEqual({ x: "it's long" });
  });

  it("decodes every double-quoted escape", () => {
    const r = toJson('b: "\\x41\\u00e9\\U0001F600\\0\\a\\e\\N\\_\\L\\P\\/\\ \\t"');
    expect(JSON.parse(r.output).b).toBe("Aé😀\0\x07\x1b\x85\xa0\u2028\u2029/ \t");
    expect(toJson('b: "\\q"').errorCode).toBe("yaml:bad-escape");
    expect(toJson('b: "\\x4"').errorCode).toBe("yaml:bad-escape");
  });

  it("applies !!str and the other standard tags", () => {
    expect(JSON.parse(toJson("a: !!str 123\nb: !!int 5\nc: ! yes\nd: !!str true").output)).toEqual({
      a: "123",
      b: 5,
      c: "yes",
      d: "true",
    });
  });
});

describe("YAML errors in the page language", () => {
  it("returns Russian messages with the line number", () => {
    const tab = convertJsonYaml("a: 1\n\tb: 2", "yaml-to-json", "ru");
    expect(tab.error).toBe(
      "Строка 2: табуляция в отступе. В YAML отступы делают только пробелами: замените табуляцию пробелами.",
    );
    expect(tab.errorLine).toBe(2);
    expect(convertJsonYaml("a: 1\n b: 2", "yaml-to-json", "ru").error).toMatch(
      /^Строка 2: строка сдвинута под значение/,
    );
    expect(convertJsonYaml("a: *x", "yaml-to-json", "ru").error).toMatch(
      /^Строка 1: у ссылки \*x нет якоря &x/,
    );
  });

  it("has a message for every error in both languages", () => {
    const inputs = [
      "a: 1\n\tb: 2",
      "a: 1\n b: 2",
      "a:\n  b: 1\n c: 2",
      "a: |x",
      "a: 'x",
      'a: "x" y',
      'a: "\\q"',
      "a: *x",
      "a: !Ref x",
      "a: !!str [1]",
      "? [x]",
      ": x",
      "a: 1\na: 2",
      "<<: 5",
      "a: [1}",
      'a: {"b" 1}',
      "a: [1] x",
      "- a\nb: 1",
    ];
    for (const input of inputs) {
      for (const lang of ["en", "ru"] as const) {
        const r = convertJsonYaml(input, "yaml-to-json", lang);
        expect(r.errorCode, input).toMatch(/^yaml:/);
        expect(r.error, input).not.toMatch(/\{\w+\}/);
        expect(r.error, input).toMatch(lang === "ru" ? /[а-я]/ : /^(Line|The)/);
      }
    }
  });
});

describe("convertJsonYaml", () => {
  it("returns the empty result for blank input", () => {
    expect(convertJsonYaml("  ", "json-to-yaml")).toEqual({
      output: "",
      error: "",
      errorCode: "",
      errorLine: 0,
      notice: "",
      documents: 0,
      outputLines: 0,
      outputCharacters: 0,
    });
  });

  it("converts JSON to YAML and counts lines and characters", () => {
    const r = toYaml('{"a":1,"b":[true]}');
    expect(r.output).toBe("a: 1\nb:\n  - true");
    expect(r.outputLines).toBe(3);
    expect(r.outputCharacters).toBe(r.output.length);
  });

  it("converts YAML to pretty JSON", () => {
    expect(toJson("a: 1\r\nb: x\r\n").output).toBe('{\n  "a": 1,\n  "b": "x"\n}');
  });

  it("returns errors instead of throwing", () => {
    expect(toYaml("{bad").error).not.toBe("");
    expect(toJson("a: [1").error).toMatch(/Line 1/);
  });
});

describe("hostile input", () => {
  it("keeps __proto__ as an ordinary key instead of changing the prototype", () => {
    const block = parseYaml("__proto__:\n  polluted: yes\na: 1") as Record<string, unknown>;
    expect(Object.getPrototypeOf(block)).toBe(Object.prototype);
    expect(Object.keys(block)).toEqual(["__proto__", "a"]);
    expect((block as { polluted?: unknown }).polluted).toBeUndefined();
    expect(JSON.stringify(block)).toBe('{"__proto__":{"polluted":"yes"},"a":1}');

    const flow = parseYaml('{"__proto__": {x: 1}, constructor: 2}') as Record<string, unknown>;
    expect(Object.getPrototypeOf(flow)).toBe(Object.prototype);
    expect(JSON.stringify(flow)).toBe('{"__proto__":{"x":1},"constructor":2}');
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();

    const r = toJson("__proto__:\n  polluted: yes");
    expect(r.output).toBe('{\n  "__proto__": {\n    "polluted": "yes"\n  }\n}');
  });

  it("round-trips a __proto__ key from JSON", () => {
    const yaml = toYaml('{"__proto__":{"a":1}}').output;
    expect(yaml).toBe("__proto__:\n  a: 1");
    expect(JSON.stringify(parseYaml(yaml))).toBe('{"__proto__":{"a":1}}');
  });

  it("reports an error for nesting beyond the limits instead of overflowing the stack", () => {
    for (const input of [
      "- ".repeat(10000),
      `${"[".repeat(10000)}${"]".repeat(10000)}`,
      `a: ${"{b: ".repeat(5000)}1${"}".repeat(5000)}`,
    ]) {
      expect(() => parseYaml(input)).toThrow(/nesting deeper than 1000 levels/);
      expect(toJson(input).error).toMatch(/nesting deeper than 1000/);
    }
    const deepJson = `${"[".repeat(5000)}1${"]".repeat(5000)}`;
    expect(toYaml(deepJson).errorCode).toBe("json:too-deep");
  });

  it("parses nesting up to the limit", () => {
    const depth = MAX_YAML_DEPTH - 1;
    const parsed = parseYaml(`${"[".repeat(depth)}1${"]".repeat(depth)}`);
    let v: unknown = parsed;
    let levels = 0;
    while (Array.isArray(v)) {
      v = v[0];
      levels++;
    }
    expect(levels).toBe(depth);
    expect(v).toBe(1);
  });

  it("reads big pretty-printed JSON and long quoted strings in linear time", () => {
    // 8,000 records, 1.6 MB: this took over 20 s when every line re-read the joined text.
    const items = Array.from({ length: 8000 }, (_, i) => ({
      id: i,
      name: `Item ${i}`,
      tags: ["a"],
    }));
    const quoted = `k: "${Array.from({ length: 40000 }, (_, i) => `  line ${i}`).join("\n")}"`;
    const started = performance.now();
    expect(toJson(JSON.stringify(items, null, 2)).error).toBe("");
    expect(toJson(quoted).error).toBe("");
    expect(toJson(quoted.slice(0, -1)).errorCode).toBe("yaml:unterminated-quote");
    expect(performance.now() - started).toBeLessThan(8000);
  });

  it("refuses aliases that expand exponentially (billion laughs)", () => {
    const lines = ["a: &a [x, x, x, x, x, x, x, x, x, x]"];
    const names = "abcdefghij";
    for (let k = 1; k < names.length; k++) {
      const prev = names[k - 1];
      lines.push(`${names[k]}: &${names[k]} [${Array(10).fill(`*${prev}`).join(", ")}]`);
    }
    const started = performance.now();
    const r = toJson(lines.join("\n"));
    expect(r.errorCode).toBe("yaml:too-large");
    expect(r.error).toContain(MAX_JSON_NODES.toLocaleString("en-US"));
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe("YAML to JSON edge cases", () => {
  const json = (yaml: string) => {
    const r = toJson(yaml);
    expect(r.error, yaml).toBe("");
    return JSON.parse(r.output);
  };

  it("reads a collection after ': ' of an explicit key (? key)", () => {
    expect(json("? key\n: - a\n  - b")).toEqual({ key: ["a", "b"] });
    expect(json("? key\n: k: v")).toEqual({ key: { k: "v" } });
    expect(json("- ? key\n  : - a")).toEqual([{ key: ["a"] }]);
    // PyYAML: an empty key and keys over 128 characters (wrapped over two lines).
    expect(json("? ''\n: k: v\n  n: 1\nnext: 2")).toEqual({ "": { k: "v", n: 1 }, next: 2 });
    const words = Array(30).fill("word");
    const pyLongKey = `x:\n  ? ${words.slice(0, 16).join(" ")}\n    ${words.slice(16).join(" ")}\n  : a: 1\n    b: 2`;
    expect(json(pyLongKey)).toEqual({ x: { [words.join(" ")]: { a: 1, b: 2 } } });
    expect(json("? key\n: [1, 2]\n? other\n: plain text")).toEqual({
      key: [1, 2],
      other: "plain text",
    });
    expect(toJson("? - a\n: b").errorCode).toBe("yaml:complex-key");
    expect(toJson("? a: b\n: c").errorCode).toBe("yaml:complex-key");
    expect(json("? -foo\n: 1")).toEqual({ "-foo": 1 });
    // "?" without a space is a character of a plain key.
    expect(json("?q: 1\nb:\n  ?r: 2")).toEqual({ "?q": 1, b: { "?r": 2 } });
  });

  it("reads PyYAML's ? keys inside { } (long or multi-line keys in flow style)", () => {
    expect(json('--- {? "l\\n" : !!bool "true"}')).toEqual({ "l\n": true });
    expect(json("{? 'line1\n\n    line2' : 'v'}")).toEqual({ "line1\nline2": "v" });
    expect(json("{? long key words\n  wrapped : 1, b: 2}")).toEqual({
      "long key words wrapped": 1,
      b: 2,
    });
  });

  it("folds quoted strings that go on over lines inside [ ] and { }", () => {
    expect(json('a: ["abc\\\n  def"]')).toEqual({ a: ["abcdef"] });
    expect(json('labels: {title: "Hello \\\n    world", n: 1}')).toEqual({
      labels: { title: "Hello world", n: 1 },
    });
    expect(json("steps: [build, 'line one\n\n  line two', deploy]")).toEqual({
      steps: ["build", "line one\nline two", "deploy"],
    });
    expect(json('a: ["one\n  two"]')).toEqual({ a: ["one two"] });
    // A "#" inside a quoted string on a continuation line is text, not a comment.
    expect(json('a: ["one\n  # two"]')).toEqual({ a: ["one # two"] });
    // A plain scalar over lines folds as well; a comment line ends nothing inside brackets.
    expect(json("a: [one\n  two, three]")).toEqual({ a: ["one two", "three"] });
    expect(json("a: [1, # first\n  2]")).toEqual({ a: [1, 2] });
  });

  it("reads PyYAML's wrapped flow output with escaped Cyrillic", () => {
    const py =
      'steps: [build, "\\u041F\\u0440\\u0438\\u0432\\u0435\\u0442 \\u043C\\u0438\\u0440 \\u041F\\u0440\\\n' +
      "    \\u0438\\u0432\\u0435\\u0442\\\n" +
      '    \\ \\u043C\\u0438\\u0440", deploy]\n' +
      "t: {title: 'Hello Hello\n    Hello '}";
    expect(json(py)).toEqual({
      steps: ["build", "Привет мир Привет мир", "deploy"],
      t: { title: "Hello Hello Hello " },
    });
  });

  it("applies core tags, also to quoted text (PyYAML default_style='\"')", () => {
    const py =
      '"f": !!float "1.5"\n"i": !!float ".inf"\n"n": !!null "null"\n"ok": !!bool "true"\n"port": !!int "8080"\n"s": "x"';
    const r = toJson(py);
    expect(r.error).toBe("");
    expect(r.output).toBe(
      '{\n  "f": 1.5,\n  "i": ".inf",\n  "n": null,\n  "ok": true,\n  "port": 8080,\n  "s": "x"\n}',
    );
    expect(r.notice).toContain(".inf");
    expect(json('a: !!int "0x1F"\nb: !!float "2"\nc: !!bool off\nd: !!int 1_000')).toEqual({
      a: 31,
      b: 2,
      c: false,
      d: 1000,
    });
    expect(toJson('a: !!float "2"').output).toContain('"a": 2.0');
    expect(json("a: [!!int '7', !!bool 'false']")).toEqual({ a: [7, false] });
    expect(json("a: !!binary |\n  AAFi\n  aW5h\n")).toEqual({ a: "AAFiaW5h" });
    expect(json("a: !!seq [1]\nb: !!map {c: 1}")).toEqual({ a: [1], b: { c: 1 } });
    for (const bad of ['a: !!int "x"', "a: !!bool maybe", "a: !!float abc", "a: !!map [1]"]) {
      expect(toJson(bad).errorCode, bad).toBe("yaml:bad-tag");
    }
  });

  it("reads a flow collection whose closing bracket is in the key's column", () => {
    expect(json("branches: [\n  main,\n  dev\n]\nnext: 1")).toEqual({
      branches: ["main", "dev"],
      next: 1,
    });
    expect(json('config: {\n  "a": 1\n}\nb: 2')).toEqual({ config: { a: 1 }, b: 2 });
  });

  it("accepts tab-indented JSON in the YAML direction", () => {
    expect(json('{\n\t"a": 1,\n\t"b": [\n\t\t2\n\t]\n}')).toEqual({ a: 1, b: [2] });
  });

  it("reads single pairs in [ ] and keys without values in { } as YAML does", () => {
    expect(json("a: [k: v, x]")).toEqual({ a: [{ k: "v" }, "x"] });
    expect(json('a: ["k": 1]')).toEqual({ a: [{ k: 1 }] });
    expect(json("a: [http://x.org, '12:30']")).toEqual({ a: ["http://x.org", "12:30"] });
    expect(json("a: {x, y}")).toEqual({ a: { x: null, y: null } });
  });

  it("ends a plain value at ' #' even after a quote inside it", () => {
    expect(json("run: echo 'a # b'")).toEqual({ run: "echo 'a" });
    expect(json('run: "a # b"')).toEqual({ run: "a # b" });
    expect(json("run: it's # note")).toEqual({ run: "it's" });
    expect(json("- 'a # b'\n- &x 'c # d'")).toEqual(["a # b", "c # d"]);
  });

  it("names the line of a repeated key inside multi-line brackets", () => {
    const r = toJson('{\n  "a": 1,\n  "b": 2,\n  "a": 3\n}');
    expect(r.errorCode).toBe("yaml:duplicate-key");
    expect(r.errorLine).toBe(4);
  });

  it("ends YAML with a line break when the last value is a block scalar", () => {
    expect(toYaml('{"script": "npm ci\\nnpm test"}').output).toBe(
      "script: |-\n  npm ci\n  npm test\n",
    );
    expect(toYaml('{"script": "npm ci\\nnpm test\\n"}').output).toBe(
      "script: |\n  npm ci\n  npm test\n",
    );
    expect(toYaml('{"a": "x"}').output).toBe("a: x");
  });

  it("says the number of documents without a bracketed ending in Russian", () => {
    const r = convertJsonYaml('{"a":1}\n{"a":2}\n{"a":3}', "json-to-yaml", "ru");
    expect(r.notice).not.toContain("(ов)");
    expect(r.notice).toContain("Документов YAML: 3");
  });

  it("refuses JSON output past the length limit", () => {
    const long = "x".repeat(1_000_000);
    const yaml = [`a: &a "${long}"`, `b: [${Array(100).fill("*a").join(", ")}]`].join("\n");
    const r = toJson(yaml);
    expect(r.errorCode).toBe("yaml:too-long");
    expect(convertJsonYaml(yaml, "yaml-to-json", "ru").error).toMatch(/[а-я]/);
  });
});

describe("indent option", () => {
  const four = { indent: 4 } as const;
  const y4 = (json: string) => convertJsonYaml(json, "json-to-yaml", "en", four).output;
  const j4 = (yaml: string) => convertJsonYaml(yaml, "yaml-to-json", "en", four).output;

  it("defaults to two spaces, as before", () => {
    expect(toYaml('{"a": {"b": 1}}').output).toBe("a:\n  b: 1");
    expect(convertJsonYaml('{"a": {"b": 1}}', "json-to-yaml", "en", {}).output).toBe("a:\n  b: 1");
  });

  it("indents YAML mappings and block scalars by four spaces", () => {
    expect(y4('{"a": {"b": {"c": 1}}}')).toBe("a:\n    b:\n        c: 1");
    expect(y4('{"run": "npm ci\\nnpm test\\n"}')).toBe("run: |\n    npm ci\n    npm test\n");
  });

  it("pads the dash so a mapping in a list keeps its keys in one column", () => {
    const yaml = y4('{"ports": [{"name": "http", "port": 80}, [1, 2], "x"]}');
    expect(yaml).toBe(
      "ports:\n    -   name: http\n        port: 80\n    -   - 1\n        - 2\n    - x",
    );
    expect(JSON.parse(convertJsonYaml(yaml, "yaml-to-json").output)).toEqual({
      ports: [{ name: "http", port: 80 }, [1, 2], "x"],
    });
  });

  it("writes JSON with four spaces, numbers still exact", () => {
    expect(j4("a:\n  b: [1, 2]\nid: 1867234567890123457")).toBe(
      '{\n    "a": {\n        "b": [\n            1,\n            2\n        ]\n    },\n    "id": 1867234567890123457\n}',
    );
  });

  it("ignores an indent it does not offer", () => {
    const r = convertJsonYaml('{"a": {"b": 1}}', "json-to-yaml", "en", {
      indent: 3 as unknown as 2,
    });
    expect(r.output).toBe("a:\n  b: 1");
  });
});

describe("repeated JSON keys", () => {
  it("says which key lost a value instead of dropping it silently", () => {
    const r = toYaml('{\n  "a": 1,\n  "b": {"x": 1},\n  "a": 2\n}');
    expect(r.output).toBe("a: 2\nb:\n  x: 1");
    expect(r.notice).toContain('Line 4: the key "a" is repeated');
    expect(convertJsonYaml('{"a":1,"a":2}', "json-to-yaml", "ru").notice).toContain(
      "Строка 1: ключ «a» повторяется",
    );
  });

  it("compares keys after escapes and ignores equal keys in different objects", () => {
    expect(firstRepeatedKey('{"a": 1, "\\u0061": 2}')).toEqual({ key: "a", line: 1 });
    expect(firstRepeatedKey('[{"a": 1}, {"a": 2}]')).toBeNull();
    expect(firstRepeatedKey('{"a": {"a": 1}, "b": ["a", "a"]}')).toBeNull();
    expect(firstRepeatedKey('{"k": "a, \\"a\\": 1", "a": 2}')).toBeNull();
    expect(firstRepeatedKey('{"a": 1}\n{"a": 2}')).toBeNull();
    expect(toYaml('{"a": 1, "b": 2}').notice).toBe("");
  });
});

describe("alias limit and repeated-key notice", () => {
  it("does not apply the alias limit to a big YAML without aliases", () => {
    // Ten values a line: more than MAX_JSON_NODES in all.
    const n = MAX_JSON_NODES / 10 + 10;
    const yaml = "- [1, 2, 3, 4, 5, 6, 7, 8, 9]\n".repeat(n);
    const r = toJson(yaml);
    expect(r.error).toBe("");
    expect(r.outputLines).toBe(n * 11 + 2);
    // With one alias the same tree is held to the limit, and the message says why.
    const aliased = toJson(`- &x [0]\n- *x\n${yaml}`);
    expect(aliased.errorCode).toBe("yaml:too-large");
    expect(aliased.error).toContain("alias");
  });

  it("says the last value is kept by the parsers, not by a rule of JSON", () => {
    expect(toYaml('{"a":1,"a":2}').notice).toContain(
      "Only its last value is kept here, as most JSON parsers do",
    );
    expect(convertJsonYaml('{"a":1,"a":2}', "json-to-yaml", "ru").notice).toContain(
      "как и в большинстве парсеров JSON",
    );
  });
});

describe("big values under a key, up to the 10 MB file cap", () => {
  // The page opens files up to 10 MB (MAX_FILE_BYTES in the mount). Chrome threw
  // "Maximum call stack size exceeded" once a value under a key rendered to more lines than
  // it takes as call arguments (about 65,000 in the worker); a top-level array was safe.
  const CAP = 10 * 1024 * 1024;
  const SLOW = 120_000;

  /** `{"total":n,"items":[…]}` of `make(i)` records, just under `bytes` characters. */
  const wrapped = (bytes: number, make: (i: number) => string, key = "items") => {
    const parts: string[] = [];
    let size = 0;
    for (let i = 0; ; i += 1) {
      const s = make(i);
      if (size + s.length + 1 > bytes - 64) break;
      parts.push(s);
      size += s.length + 1;
    }
    return { n: parts.length, text: `{"total":${parts.length},"${key}":[${parts.join(",")}]}` };
  };
  const record = (i: number) => `{"id":${i},"name":"item ${i}","tags":["a","b"],"ok":true}`;
  const sameJson = (a: string, b: string) =>
    expect(JSON.stringify(JSON.parse(a))).toBe(JSON.stringify(JSON.parse(b)));

  it(
    "converts a 10 MB API dump with its records under a key, and back",
    () => {
      const { n, text } = wrapped(CAP, record);
      expect(text.length).toBeGreaterThan(CAP - 100);
      expect(text.length).toBeLessThanOrEqual(CAP);
      const r = toYaml(text);
      expect(r.error).toBe("");
      // total + items: + 6 lines a record (id, name, tags:, - a, - b, ok).
      expect(r.outputLines).toBe(2 + 6 * n);
      expect(r.outputLines).toBeGreaterThan(200_000);
      const lines = r.output.split("\n");
      expect(lines.slice(0, 8)).toEqual([
        `total: ${n}`,
        "items:",
        "  - id: 0",
        "    name: item 0",
        "    tags:",
        "      - a",
        "      - b",
        "    ok: true",
      ]);
      expect(lines[lines.length - 1]).toBe("    ok: true");
      // Swap: the YAML of a big list under a key converts back to the same JSON, and that
      // JSON converts to the same YAML again.
      const back = toJson(r.output);
      expect(back.error).toBe("");
      sameJson(back.output, text);
      expect(toYaml(back.output).output).toBe(r.output);
    },
    SLOW,
  );

  it(
    "converts a 10 MB minified {data:[…]} at four-space indent",
    () => {
      const { n, text } = wrapped(CAP, (i) => `{"id":${i},"v":[${i},${i + 1}]}`, "data");
      const r = convertJsonYaml(text, "json-to-yaml", "en", { indent: 4 });
      expect(r.error).toBe("");
      expect(r.outputLines).toBe(2 + 4 * n);
      expect(r.output.split("\n", 4)).toEqual([
        `total: ${n}`,
        "data:",
        "    -   id: 0",
        "        v:",
      ]);
    },
    SLOW,
  );

  it(
    "converts a 10 MB GeoJSON FeatureCollection of points",
    () => {
      const feature = (i: number) =>
        `{"type":"Feature","geometry":{"type":"Point","coordinates":[${i / 100},${i / 200}]},"properties":{"n":${i}}}`;
      const parts: string[] = [];
      let size = 0;
      for (let i = 0; size < CAP - 200; i += 1) {
        parts.push(feature(i));
        size += parts[i].length + 1;
      }
      const text = `{"type":"FeatureCollection","features":[${parts.join(",")}]}`;
      expect(text.length).toBeLessThanOrEqual(CAP);
      const r = toYaml(text);
      expect(r.error).toBe("");
      expect(r.outputLines).toBe(2 + 8 * parts.length);
      expect(r.output.split("\n", 6)).toEqual([
        "type: FeatureCollection",
        "features:",
        "  - type: Feature",
        "    geometry:",
        "      type: Point",
        "      coordinates:",
      ]);
      sameJson(toJson(r.output).output, text);
    },
    SLOW,
  );

  it(
    "converts a map of 750,000 keys under one key",
    () => {
      const n = 750_000;
      const text = `{"ids":{${Array.from({ length: n }, (_, i) => `"k${i}":${i % 10}`).join(",")}}}`;
      expect(text.length).toBeLessThanOrEqual(CAP);
      const r = toYaml(text);
      expect(r.error).toBe("");
      expect(r.outputLines).toBe(1 + n);
      expect(r.output.split("\n", 3)).toEqual(["ids:", "  k0: 0", "  k1: 1"]);
      sameJson(toJson(r.output).output, text);
    },
    SLOW,
  );

  it(
    "writes one string of 1,000,000 lines as a block scalar, in a list too",
    () => {
      const s = Array.from({ length: 1_000_000 }, (_, i) => `l${i}`).join("\n");
      const r = toYaml(JSON.stringify({ text: s }));
      expect(r.error).toBe("");
      // key line + 1,000,000 content lines + the line break after a block scalar at the end.
      expect(r.outputLines).toBe(1_000_002);
      expect(r.output.split("\n", 3)).toEqual(["text: |-", "  l0", "  l1"]);
      expect(JSON.parse(toJson(r.output).output)).toEqual({ text: s });
      const inList = toYaml(JSON.stringify([s]));
      expect(inList.error).toBe("");
      expect(inList.output.split("\n", 2)).toEqual(["- |-", "  l0"]);
    },
    SLOW,
  );

  it("words an unexpected engine error in the page language", () => {
    // A text whose every read throws stands for any fault inside the converter.
    const broken = new Proxy(
      {},
      {
        get: (_t, p) => {
          if (p === "trim") return () => "x";
          throw new RangeError("Maximum call stack size exceeded");
        },
      },
    ) as unknown as string;
    for (const lang of ["en", "ru"] as const) {
      const r = convertJsonYaml(broken, "json-to-yaml", lang);
      expect(r.errorCode).toBe("internal");
      expect(r.output).toBe("");
      expect(r.error).not.toContain("Maximum call stack");
    }
    expect(convertJsonYaml(broken, "json-to-yaml", "en").error).toContain(
      "The converter stopped on an error of its own",
    );
    expect(convertJsonYaml(broken, "yaml-to-json", "ru").error).toContain(
      "Конвертер остановился на собственной ошибке",
    );
  });
});

describe("decodeTextFile", () => {
  const bytes = (...b: number[]) => new Uint8Array(b);

  it("reads UTF-8 and drops its BOM", () => {
    const utf8 = new TextEncoder().encode("\ufeffk: Привет");
    expect(decodeTextFile(utf8)).toEqual({ text: "k: Привет", encoding: "utf-8" });
  });

  it("refuses Windows-1251 instead of turning it into U+FFFD", () => {
    // "k: Привет" in Windows-1251.
    const cp1251 = bytes(0x6b, 0x3a, 0x20, 0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2);
    expect(decodeTextFile(cp1251)).toEqual({ error: "not-utf8" });
  });

  it("reads UTF-16 with a byte order mark", () => {
    const le = bytes(0xff, 0xfe, 0x61, 0x00, 0x3a, 0x00, 0x20, 0x00, 0x1f, 0x04);
    expect(decodeTextFile(le)).toEqual({ text: "a: П", encoding: "utf-16le" });
    const be = bytes(0xfe, 0xff, 0x00, 0x61, 0x00, 0x3a, 0x00, 0x20, 0x04, 0x1f);
    expect(decodeTextFile(be)).toEqual({ text: "a: П", encoding: "utf-16be" });
  });

  it("calls a file with NUL bytes binary", () => {
    expect(decodeTextFile(bytes(0x7b, 0x00, 0x7d))).toEqual({ error: "binary" });
    expect(decodeTextFile(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00))).toEqual({
      error: "binary",
    });
    expect(decodeTextFile(bytes(0xff, 0xfe, 0x00, 0x00))).toEqual({ error: "binary" });
  });
});
