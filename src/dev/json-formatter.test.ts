import { describe, expect, it, vi } from "vitest";
import {
  type JsonErrorCode,
  type JsonFixCode,
  MAX_PRETTY_LENGTH,
  childPath,
  errorExcerpt,
  formatJSON,
  formatJSONWith,
  jsonStats,
  lineColumn,
  locateError,
  minifyJSON,
  parseJSON,
  repairJSON,
  textPage,
  validateJSON,
  writeCompact,
} from "./json-formatter.js";

describe("formatJSON", () => {
  it("pretty-prints with 2 spaces by default", () => {
    expect(formatJSON('{"a":1,"b":[true,null]}')).toEqual({
      formatted: '{\n  "a": 1,\n  "b": [\n    true,\n    null\n  ]\n}',
      error: null,
      isValid: true,
    });
  });

  it("honours a custom indent", () => {
    expect(formatJSON('{"a":1}', 4).formatted).toBe('{\n    "a": 1\n}');
    expect(formatJSON('{"a":1}', 0).formatted).toBe('{"a":1}');
  });

  it("formats scalars and keeps Unicode", () => {
    expect(formatJSON("42").formatted).toBe("42");
    expect(formatJSON('"привет 😀"').formatted).toBe('"привет 😀"');
  });

  it("reports invalid JSON instead of throwing", () => {
    for (const bad of ["", "{", "{'a':1}", "[1,]", "undefined", "{a:1}"]) {
      const r = formatJSON(bad);
      expect(r.isValid).toBe(false);
      expect(r.formatted).toBeNull();
      expect(typeof r.error).toBe("string");
    }
  });
});

describe("minifyJSON", () => {
  it("removes all insignificant whitespace", () => {
    expect(minifyJSON('{\n  "a" : [ 1, 2 ],\n  "b": "x y"\n}').formatted).toBe(
      '{"a":[1,2],"b":"x y"}',
    );
  });

  it("reports invalid JSON", () => {
    expect(minifyJSON("nope").isValid).toBe(false);
  });
});

describe("validateJSON", () => {
  it("validates", () => {
    expect(validateJSON("[]")).toEqual({ isValid: true, error: null });
    expect(validateJSON("[").isValid).toBe(false);
  });
});

describe("data is never changed", () => {
  it("copies number lexemes verbatim", () => {
    const input = '{"big":12345678901234567890,"f":1.0,"huge":1e400,"neg":-0,"e":2.50E-3}';
    expect(minifyJSON(input).formatted).toBe(input);
    expect(formatJSON(input).formatted).toBe(
      '{\n  "big": 12345678901234567890,\n  "f": 1.0,\n  "huge": 1e400,\n  "neg": -0,\n  "e": 2.50E-3\n}',
    );
  });

  it("keeps duplicate keys and their order", () => {
    expect(minifyJSON('{ "b": 1, "a": 2, "b": 3 }').formatted).toBe('{"b":1,"a":2,"b":3}');
    expect(formatJSON('{"a":1,"a":2}').formatted).toBe('{\n  "a": 1,\n  "a": 2\n}');
  });

  it("keeps string escapes as written", () => {
    const input = String.raw`["\u00e9","\/","a\"b","\\",""]`;
    expect(minifyJSON(input).formatted).toBe(input);
    expect(formatJSON(String.raw`[ "\u00e9" ]`).formatted).toBe(String.raw`[
  "\u00e9"
]`);
  });

  it("keeps structural characters inside strings", () => {
    const input = '{"k":"a, b: [c] {d}"}';
    expect(minifyJSON(` ${input} `).formatted).toBe(input);
  });

  it("matches the JSON.stringify layout for ordinary JSON", () => {
    const value = { a: [], b: {}, c: [1, { d: [true, false, null] }], e: "x", f: [[]] };
    const text = JSON.stringify(value);
    for (const indent of [0, 1, 2, 4, 10, 20]) {
      expect(formatJSON(text, indent).formatted).toBe(JSON.stringify(value, null, indent));
    }
    expect(formatJSON(text, "\t").formatted).toBe(JSON.stringify(value, null, "\t"));
  });

  it("accepts every JSON whitespace character between tokens", () => {
    expect(minifyJSON('\t{\r\n "a"\t:\n[ 1 ,\r2 ] }\n').formatted).toBe('{"a":[1,2]}');
  });

  it("handles deep nesting without recursion", () => {
    const nest = (depth: number) => `${"[".repeat(depth)}1${"]".repeat(depth)}`;
    const deep = nest(10000);
    expect(minifyJSON(` ${deep.split("").join(" ")} `).formatted).toBe(deep);
    // Pretty output grows with the square of the depth (indentation), so keep it smaller.
    const input = nest(500);
    const pretty = formatJSON(input).formatted ?? "";
    expect(pretty.split("\n")).toHaveLength(2 * 500 + 1);
    expect(minifyJSON(pretty).formatted).toBe(input);
  });
});

describe("locateError", () => {
  const cases: [string, JsonErrorCode, number, number, string?][] = [
    ['{"a": 1,}', "trailing-comma", 1, 8],
    ["[1, 2,\n]", "trailing-comma", 1, 6],
    ["{'a': 1}", "single-quote", 1, 2],
    ["{“a”: 1}", "smart-quote", 1, 2],
    ["{a: 1}", "unquoted-key", 1, 2, '"a"'],
    ["[1 2]", "missing-comma", 1, 4],
    ['{"a": 1\n "b": 2}', "missing-comma", 2, 2],
    ['{"a" 1}', "missing-colon", 1, 6],
    ['{"a": }', "missing-value", 1, 7],
    ['{"a": ,"b": 1}', "missing-value", 1, 7],
    ["[,1]", "extra-comma", 1, 2],
    ["{,}", "extra-comma", 1, 2],
    ['{"a": True}', "bad-literal", 1, 7, "true"],
    ['{"a": None}', "bad-literal", 1, 7, "null"],
    ["[NaN]", "non-json-value", 1, 2, "null"],
    ["[-Infinity]", "non-json-value", 1, 2],
    ["[undefined]", "non-json-value", 1, 2],
    ["[hello]", "unquoted-string", 1, 2, '"hello"'],
    ['{"a": 1} // note', "comment", 1, 10],
    ["/* c */ {}", "comment", 1, 1],
    ["[012]", "bad-number", 1, 2],
    ["[+1]", "bad-number", 1, 2],
    ["[.5]", "bad-number", 1, 2],
    ["[1.]", "bad-number", 1, 2],
    ["[0x1F]", "bad-number", 1, 2],
    ['["abc', "unclosed-string", 1, 2],
    ['["a\nb"]', "control-char", 1, 4],
    ['["a\tb"]', "control-char", 1, 4],
    ['["\\x41"]', "bad-escape", 1, 3],
    ['["\\u12"]', "bad-escape", 1, 3],
    [" {}", "invisible-char", 1, 1],
    ["﻿{}", "invisible-char", 1, 1],
    ['{"a": 1]', "mismatched-bracket", 1, 8, "}"],
    ["[1}", "mismatched-bracket", 1, 3, "]"],
    ["{]", "mismatched-bracket", 1, 2],
    ["{} {}", "extra-data", 1, 4],
    ['{"a": [1, {"b": 2', "unexpected-end", 1, 18, "}]}"],
    ["", "empty", 1, 1],
    ["   \n ", "empty", 2, 2],
    ["@", "unexpected-char", 1, 1],
  ];
  for (const [input, code, line, column, expected] of cases) {
    it(`${JSON.stringify(input)} → ${code} at ${line}:${column}`, () => {
      const e = locateError(input);
      expect(e?.code).toBe(code);
      expect([e?.line, e?.column]).toEqual([line, column]);
      if (expected !== undefined) expect(e?.expected).toBe(expected);
      expect(e?.message.length).toBeGreaterThan(10);
      expect(e?.message).not.toMatch(/\{[te]\}/);
    });
  }

  it("returns null for valid JSON", () => {
    for (const ok of ["{}", "[]", "0", '"x"', "null", ' { "a" : [ -0.5e+3 , true ] } ']) {
      expect(locateError(ok)).toBeNull();
    }
  });

  it("puts the offset on the reported line and column", () => {
    const input = '{\n  "a": 1,\n  "b": [1, 2,]\n}';
    const e = locateError(input);
    expect(e?.code).toBe("trailing-comma");
    expect(input[e?.offset ?? -1]).toBe(",");
    expect(lineColumn(input, e?.offset ?? 0)).toEqual({ line: e?.line, column: e?.column });
    expect(e?.line).toBe(3);
  });

  it("formatJSONWith returns the explained error", () => {
    const r = formatJSONWith("{a:1}");
    expect(r.isValid).toBe(false);
    expect(r.detail?.code).toBe("unquoted-key");
    expect(r.error).toBe(r.detail?.message);
  });
});

/** Small deterministic PRNG (mulberry32), so the fuzz corpus is the same on every run. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("strict parser agrees with JSON.parse", () => {
  const nativeOk = (s: string) => {
    try {
      JSON.parse(s);
      return true;
    } catch {
      return false;
    }
  };
  it("on 20,000 random short inputs", () => {
    const alphabet = [
      "{",
      "}",
      "[",
      "]",
      ":",
      ",",
      '"',
      "a",
      "1",
      "0",
      " ",
      "-",
      ".",
      "e",
      "\\",
      "n",
      "u",
      "t",
      "'",
      "\n",
    ];
    const rand = rng(42);
    for (let k = 0; k < 20000; k++) {
      const len = 1 + Math.floor(rand() * 9);
      let s = "";
      for (let j = 0; j < len; j++) s += alphabet[Math.floor(rand() * alphabet.length)];
      const parsed = parseJSON(s);
      expect(parsed.ok, JSON.stringify(s)).toBe(nativeOk(s));
      if (parsed.ok) expect(writeCompact(parsed.root)).toBe(minifyJSON(s).formatted);
    }
  });

  it("on structured random JSON", () => {
    const rand = rng(7);
    const gen = (depth: number): unknown => {
      const r = rand();
      if (depth > 3 || r < 0.4) {
        const pick = Math.floor(rand() * 5);
        return [rand() * 1e6 - 5e5, 'sé\n"q"', true, null, -0][pick];
      }
      if (r < 0.7) return Array.from({ length: Math.floor(rand() * 4) }, () => gen(depth + 1));
      const o: Record<string, unknown> = {};
      for (let i = 0; i < Math.floor(rand() * 4); i++)
        o[`k${Math.floor(rand() * 9)} x`] = gen(depth + 1);
      return o;
    };
    for (let k = 0; k < 500; k++) {
      const text = JSON.stringify(gen(0), null, k % 3);
      const parsed = parseJSON(text);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(writeCompact(parsed.root)).toBe(JSON.stringify(JSON.parse(text)));
    }
  });

  it("parses deep nesting without recursion", () => {
    const deep = `${"[".repeat(20000)}${"]".repeat(20000)}`;
    const parsed = parseJSON(deep);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(writeCompact(parsed.root)).toBe(deep);
  });
});

describe("sort keys", () => {
  it("sorts every object level A→Z and keeps array order", () => {
    const r = formatJSONWith('{"b":1,"a":{"d":[3,1,{"z":0,"y":0}],"c":2}}', 2, {
      sortKeys: true,
    });
    expect(r.formatted).toBe(
      JSON.stringify({ a: { c: 2, d: [3, 1, { y: 0, z: 0 }] }, b: 1 }, null, 2),
    );
  });

  it("keeps lexemes, escapes and duplicate keys (stable)", () => {
    const r = formatJSONWith('{"b":1.0,"\\u0061":2,"b":3}', 0, { sortKeys: true });
    expect(r.formatted).toBe('{"\\u0061":2,"b":1.0,"b":3}');
  });

  it("is the plain format when off", () => {
    expect(formatJSONWith('{"b":1,"a":2}', 0).formatted).toBe('{"b":1,"a":2}');
  });
});

describe("jsonStats", () => {
  it("counts objects, arrays, keys, values and depth", () => {
    expect(jsonStats('{"a":[1,"x",{"b":null}],"c":true,"s":"k:v"}')).toEqual({
      objects: 2,
      arrays: 1,
      keys: 4,
      values: 5,
      depth: 3,
    });
    expect(jsonStats("42")).toEqual({ objects: 0, arrays: 0, keys: 0, values: 1, depth: 0 });
    expect(jsonStats('{ "a" : "b" }').keys).toBe(1);
  });
});

describe("childPath", () => {
  it("writes JSONPath", () => {
    expect(childPath("$", "users")).toBe("$.users");
    expect(childPath("$.users", 0)).toBe("$.users[0]");
    expect(childPath("$", "first name")).toBe('$["first name"]');
    expect(childPath("$", "1a")).toBe('$["1a"]');
    expect(childPath("$", 'q"')).toBe('$["q\\""]');
  });
});

describe("repairJSON", () => {
  const fixed = (input: string) => {
    const r = repairJSON(input, 0);
    return { json: r.repaired, codes: r.fixes.map((f) => f.code) };
  };
  const cases: [string, string, JsonFixCode[]][] = [
    [
      "{a: 1, b: 'x', c: True, d: None,}",
      '{"a":1,"b":"x","c":true,"d":null}',
      ["single-quote", "unquoted-key", "python-literal", "trailing-comma"],
    ],
    ['```json\n{"a": 1}\n```', '{"a":1}', ["code-fence"]],
    ['Here it is:\n```json\n{"a": 1}\n```\nAnything else?', '{"a":1}', ["code-fence"]],
    [
      '```\n{"a": [1, 2, // two\n',
      '{"a":[1,2]}',
      ["code-fence", "comment", "unclosed", "trailing-comma"],
    ],
    [
      '{"a": [1, 2, 3,], // note\n "b": NaN}',
      '{"a":[1,2,3],"b":null}',
      ["comment", "trailing-comma", "non-json-value"],
    ],
    ['{"a": 1 /* x */, "b": 2} # end', '{"a":1,"b":2}', ["comment"]],
    ['{"name": "John,\n "age": 30}', '{"name":"John","age":30}', ["unclosed-string"]],
    ['{"name": "John\r\n}', '{"name":"John"}', ["unclosed-string"]],
    ['{"a":1}\n{"a":2}', '[{"a":1},{"a":2}]', ["wrapped-array"]],
    ['{"a": {"b": [1, 2', '{"a":{"b":[1,2]}}', ["unclosed"]],
    ['{"a": "trunc', '{"a":"trunc"}', ["unclosed-string", "unclosed"]],
    [
      "{name: John Smith, age: +30, hex: 0x1F, x: .5, y: 5., z: 007}",
      '{"name":"John Smith","age":30,"hex":31,"x":0.5,"y":5,"z":7}',
      ["unquoted-key", "unquoted-string", "bad-number"],
    ],
    ["{“q”: “v”}", '{"q":"v"}', ["smart-quote"]],
    ['callback({"a":1});', '{"a":1}', ["jsonp"]],
    ['{"a" 1 "b" 2}', '{"a":1,"b":2}', ["missing-colon", "missing-comma"]],
    ['{"a" = 1}', '{"a":1}', ["missing-colon"]],
    ["[1 2 3]", "[1,2,3]", ["missing-comma"]],
    ['{"a":1}}', '{"a":1}', ["extra-bracket"]],
    ["[1,,2,]", "[1,2]", ["extra-comma", "trailing-comma"]],
    ['{"a":,"b":}', '{"a":null,"b":null}', ["missing-value"]],
    ['{"a"}', '{"a":null}', ["missing-value"]],
    ["{'it\\'s': 'say \"hi\"'}", '{"it\'s":"say \\"hi\\""}', ["single-quote"]],
    ['["a\tb", "c\\d"]', '["a\\tb","c\\\\d"]', ["control-char", "bad-escape"]],
    ['﻿{ "a": 1}', '{"a":1}', ["invisible-char"]],
    ['{"a": [1}', '{"a":[1]}', ["unclosed"]],
    ["[undefined, -Infinity, Null]", "[null,null,null]", ["non-json-value", "python-literal"]],
    ["{ключ: значение}", '{"ключ":"значение"}', ["unquoted-key", "unquoted-string"]],
    ["{a: 2024-01-31}", '{"a":"2024-01-31"}', ["unquoted-key", "unquoted-string"]],
    ['{"a":1},', '{"a":1}', ["trailing-comma"]],
  ];
  for (const [input, json, codes] of cases) {
    it(`${JSON.stringify(input)} → ${json}`, () => {
      const r = fixed(input);
      expect(r.json).toBe(json);
      expect(r.codes).toEqual(codes);
    });
  }

  it("counts each kind of fix", () => {
    const r = repairJSON("[1,2,3,]\n// a\n// b", 0);
    expect(r.fixes).toEqual([
      { code: "comment", count: 2 },
      { code: "trailing-comma", count: 1 },
    ]);
  });

  it("returns valid input re-indented with no fixes", () => {
    const r = repairJSON('{"a":[1,2]}', 2);
    expect(r).toEqual({
      repaired: '{\n  "a": [\n    1,\n    2\n  ]\n}',
      fixes: [],
      isValid: true,
      error: null,
    });
  });

  it("keeps number lexemes and escapes of valid parts", () => {
    expect(repairJSON('{"n": 12345678901234567890, "s": "\\u00e9",}', 0).repaired).toBe(
      '{"n":12345678901234567890,"s":"\\u00e9"}',
    );
  });

  it("reports failure instead of inventing data for empty input", () => {
    const r = repairJSON("   ", 2);
    expect(r.isValid).toBe(false);
    expect(r.repaired).toBeNull();
    expect(r.error?.code).toBe("empty");
  });

  it("always returns valid JSON or null on random input", () => {
    const alphabet = [
      "{",
      "}",
      "[",
      "]",
      ":",
      ",",
      '"',
      "'",
      "a",
      "1",
      " ",
      "-",
      ".",
      "\\",
      "\n",
      "/",
      "*",
      "#",
      "T",
      "=",
      "“",
    ];
    const rand = rng(99);
    for (let k = 0; k < 5000; k++) {
      let s = "";
      const len = 1 + Math.floor(rand() * 12);
      for (let j = 0; j < len; j++) s += alphabet[Math.floor(rand() * alphabet.length)];
      const r = repairJSON(s, 2);
      if (r.repaired !== null) expect(() => JSON.parse(r.repaired as string), s).not.toThrow();
      expect(r.isValid).toBe(r.repaired !== null);
    }
  });
});

describe("errorExcerpt", () => {
  it("returns the error line and the caret column", () => {
    const input = '{\n  "a": 1,\n  "b": [1, 2,]\n}';
    const e = locateError(input);
    const ex = errorExcerpt(input, e?.offset ?? 0);
    expect(ex.text).toBe('  "b": [1, 2,]');
    expect(ex.text[ex.caret]).toBe(",");
  });

  it("cuts long lines around the caret", () => {
    const input = `[${"1,".repeat(200)}]`;
    const e = locateError(input);
    const ex = errorExcerpt(input, e?.offset ?? 0, 40);
    expect(ex.text.startsWith("…")).toBe(true);
    expect(ex.text.length).toBeLessThanOrEqual(42);
    expect(ex.text[ex.caret]).toBe(",");
  });

  it("handles an error at the end of the input and tabs", () => {
    expect(errorExcerpt('\t{"a":', 6)).toEqual({ text: ' {"a":', caret: 6 });
  });
});

describe("input too deep or too large to pretty-print", () => {
  const nest = (depth: number) => `${"[".repeat(depth)}${"]".repeat(depth)}`;

  it("reports the limit instead of throwing, and can still minify", () => {
    for (const depth of [8300, 20_000, 100_000]) {
      const input = nest(depth);
      const r = formatJSONWith(input, 2);
      expect(r.isValid).toBe(true);
      expect(r.formatted).toBeNull();
      expect(r.limit).toBe("depth");
      expect(r.error).toMatch(/too deeply nested/);
      expect(r.detail).toBeNull();
      expect(formatJSONWith(input, 2, { sortKeys: true }).limit).toBe("depth");
      expect(formatJSONWith(input, 0)).toMatchObject({ formatted: input, isValid: true });
      expect(minifyJSON(input).limit).toBeUndefined();
    }
  });

  it("pretty-prints 8,000 levels with 2 spaces", () => {
    const r = formatJSON(nest(8000));
    expect(r.limit).toBeUndefined();
    expect(r.formatted?.length).toBe(2 * 8000 ** 2);
    expect(r.formatted?.length).toBeLessThanOrEqual(MAX_PRETTY_LENGTH);
  });

  it("repairs deep input to the compact form", () => {
    const r = repairJSON(`${"[".repeat(20_000)}1,`, 2);
    expect(r.isValid).toBe(true);
    expect(r.repaired).toBe(`${"[".repeat(20_000)}1${"]".repeat(20_000)}`);
    expect(repairJSON(nest(20_000), 2).repaired).toBe(nest(20_000));
  });

  it("keeps the message short when deep input ends too early", () => {
    const e = locateError("[".repeat(20_000));
    expect(e?.code).toBe("unexpected-end");
    expect(e?.expected).toBe(`${"]".repeat(23)}… (20000)`);
    expect(locateError("[".repeat(24))?.expected).toBe("]".repeat(24));
  });

  it("does not take a stack overflow in JSON.parse for invalid JSON", () => {
    const spy = vi.spyOn(JSON, "parse").mockImplementation(() => {
      throw new RangeError("Maximum call stack size exceeded.");
    });
    try {
      expect(formatJSONWith("[[1]]", 0)).toMatchObject({ formatted: "[[1]]", isValid: true });
      expect(locateError("[[1]")?.code).toBe("unexpected-end");
      expect(validateJSON("[1,]").isValid).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("strings with backslashes before a quote", () => {
  it("finds the closing quote after any run of backslashes", () => {
    for (let k = 0; k < 8; k++) {
      const slashes = "\\".repeat(k);
      const value = { [`k${slashes}`]: `${slashes}"${slashes}`, b: "" };
      const text = JSON.stringify(value);
      expect(minifyJSON(JSON.stringify(value, null, 3)).formatted).toBe(text);
      expect(formatJSON(text).formatted).toBe(JSON.stringify(value, null, 2));
      expect(jsonStats(text)).toMatchObject({ keys: 2, values: 2 });
    }
  });
});

describe("textPage", () => {
  it("returns a short text whole", () => {
    expect(textPage("abc", 0, 10)).toEqual({ from: 0, to: 3 });
    expect(textPage("", 0, 10)).toEqual({ from: 0, to: 0 });
  });

  it("walks a text from start to end without gaps and ends pages at line breaks", () => {
    const text = JSON.stringify(
      Array.from({ length: 500 }, (_, i) => ({ i, name: `user ${i}` })),
      null,
      2,
    );
    let at = 0;
    let joined = "";
    while (at < text.length) {
      const page = textPage(text, at, 1000);
      expect(page.from).toBe(at);
      expect(page.to).toBeGreaterThan(at);
      expect(page.to - page.from).toBeLessThanOrEqual(1000);
      if (page.to < text.length) expect(text[page.to - 1]).toBe("\n");
      joined += text.slice(page.from, page.to);
      at = page.to;
    }
    expect(joined).toBe(text);
  });

  it("never splits a surrogate pair", () => {
    const text = "😀".repeat(2000);
    for (const start of [0, 1001, 1500, 1501]) {
      const { from, to } = textPage(text, start, 999);
      expect(from % 2).toBe(0);
      expect(to % 2).toBe(0);
      expect(to).toBeGreaterThan(from);
    }
  });

  it("starts at the line start when it is near, and clamps the offset", () => {
    const text = `${"x".repeat(500)}\n${"y".repeat(500)}`;
    expect(textPage(text, 550, 100).from).toBe(501);
    expect(textPage(text, 400, 50).from).toBe(400);
    expect(textPage(text, -50, 100).from).toBe(0);
    expect(textPage(text, 5000, 100).to).toBe(text.length);
  });
});
