import { describe, expect, it } from "vitest";
import {
  MAX_COUNTED,
  MAX_DETAILED,
  checkFlags,
  parseRegexLiteral,
  scanPattern,
  testRegex,
  toRegexLiteral,
} from "./regex-tester.js";

// Catastrophic-backtracking patterns (e.g. /(a+)+$/ on "aaaa…b") are not exercised: the
// engine runs RegExp synchronously, so such a test would hang the worker. The page runs the
// engine in a Web Worker with a timeout; the page's browser test checks that.

const values = (p: string, f: string, t: string) => testRegex(p, f, t).matches.map((m) => m.value);

describe("testRegex: matches", () => {
  it("finds all matches with index and length when g is set", () => {
    const r = testRegex("\\d+", "g", "a1 b22 c333");
    expect(r.valid).toBe(true);
    expect(r.global).toBe(true);
    expect(r.matchCount).toBe(3);
    expect(r.matches.map((m) => [m.value, m.index, m.length])).toEqual([
      ["1", 1, 1],
      ["22", 4, 2],
      ["333", 8, 3],
    ]);
  });

  // Regression: the result used the flags the tool chose (g was always added), not the
  // flags typed. Without g JavaScript finds the first match only, and so does the tester.
  it("finds only the first match without g, as exec() and match() do", () => {
    const r = testRegex("\\d+", "", "a1 b22 c333");
    expect(r.matchCount).toBe(1);
    expect(r.matches[0]).toMatchObject({ value: "1", index: 1 });
    expect(r.hints.map((h) => h.code)).toContain("not-global");
    // only one match in the text: nothing to hint
    expect(testRegex("b", "", "abc").hints.map((h) => h.code)).not.toContain("not-global");
  });

  it("y (sticky) stops at the first gap, like JavaScript", () => {
    expect(values("\\d", "gy", "12a3")).toEqual(["1", "2"]);
    expect(values("\\d", "g", "12a3")).toEqual(["1", "2", "3"]);
    expect(values("\\d", "y", "a1")).toEqual([]);
  });

  it("matches the semantics of String.prototype.matchAll for zero-length matches", () => {
    const viaEngine = (p: string, t: string) =>
      testRegex(p, "g", t).matches.map((m) => [m.value, m.index]);
    const viaJs = (p: string, t: string) =>
      [...t.matchAll(new RegExp(p, "g"))].map((m) => [m[0], m.index]);
    for (const [p, t] of [
      ["a*", "aab"],
      ["(?:)", "abc"],
      ["\\b", "hi there"],
      ["x?", "yxy"],
    ]) {
      expect(viaEngine(p, t), `${p} on ${t}`).toEqual(viaJs(p, t));
    }
  });

  it("works on Cyrillic and emoji text", () => {
    expect(values("\\p{L}+", "gu", "Привет, мир 😀")).toEqual(["Привет", "мир"]);
    expect(testRegex("😀", "u", "a😀b").matches[0]).toMatchObject({ index: 1, length: 2 });
  });

  it("handles zero-length matches across an emoji without the u flag", () => {
    expect(testRegex("(?:)", "g", "😀").matches.map((m) => m.index)).toEqual([0, 1, 2]);
  });

  // Regression: the empty-match guard stepped into the middle of a surrogate pair and looped forever
  it("terminates on zero-length matches with the u or v flag on emoji text", () => {
    expect(testRegex("x*", "gu", "a😀b").matches.map((m) => m.index)).toEqual([0, 1, 3, 4]);
    expect(testRegex("x*", "gv", "a😀b").matches.map((m) => m.index)).toEqual([0, 1, 3, 4]);
    expect(testRegex("(?:)", "gu", "😀😀").matches.map((m) => m.index)).toEqual(
      [..."😀😀".matchAll(/(?:)/gu)].map((m) => m.index),
    );
  });

  it("returns a valid empty result for an empty pattern", () => {
    const r = testRegex("", "g", "anything");
    expect(r.valid).toBe(true);
    expect(r.matchCount).toBe(0);
    expect(r.matches).toEqual([]);
  });

  it("returns no matches for empty text", () => {
    expect(testRegex("a", "g", "").matchCount).toBe(0);
  });
});

describe("testRegex: capture groups", () => {
  it("lists numbered groups with their values and positions", () => {
    const r = testRegex("(\\d{4})-(\\d{2})", "g", "2026-12 and 2025-01");
    expect(r.groupCount).toBe(2);
    expect(r.matches[0].captures).toEqual([
      { number: 1, value: "2026", start: 0, end: 4 },
      { number: 2, value: "12", start: 5, end: 7 },
    ]);
    expect(r.matches[1].captures.map((c) => c.value)).toEqual(["2025", "01"]);
    expect(r.matches[1].captures[0].start).toBe(12);
  });

  it("names named groups and keeps their numbers", () => {
    const r = testRegex("(?<y>\\d{4})-(\\d{2})-(?<d>\\d{2})", "g", "on 2024-01-31");
    expect(r.groupNames).toEqual(["y", undefined, "d"]);
    expect(r.matches[0].captures).toEqual([
      { number: 1, name: "y", value: "2024", start: 3, end: 7 },
      { number: 2, value: "01", start: 8, end: 10 },
      { number: 3, name: "d", value: "31", start: 11, end: 13 },
    ]);
    expect(r.matches[0].groups).toEqual({ y: "2024", d: "31" });
    expect(testRegex("a", "", "a").matches[0].groups).toEqual({});
  });

  it("tells a group that did not take part from one that captured an empty string", () => {
    const r = testRegex("(a)|(b)(c?)", "g", "b");
    expect(r.matches[0].captures).toEqual([
      { number: 1, value: undefined },
      { number: 2, value: "b", start: 0, end: 1 },
      { number: 3, value: "", start: 1, end: 1 },
    ]);
  });

  it("does not count non-capturing groups, lookarounds or escaped brackets", () => {
    const r = testRegex("(?:x)(?<=x)(?!b)\\((a)(?=[(])[(]", "", "x(a(");
    expect(r.groupCount).toBe(1);
    expect(r.matches[0].captures).toEqual([{ number: 1, value: "a", start: 2, end: 3 }]);
  });

  it("does not add the d flag to what is reported", () => {
    expect(testRegex("(a)", "g", "a").flags).toBe("g");
    expect(testRegex("(a)", "dg", "a").matches[0].captures[0]).toMatchObject({ start: 0, end: 1 });
  });
});

describe("testRegex: flags", () => {
  it("applies i, m and s", () => {
    expect(testRegex("abc", "gi", "ABC abc").matchCount).toBe(2);
    expect(testRegex("^x", "gm", "x\nx").matchCount).toBe(2);
    expect(testRegex("^x", "g", "x\nx").matchCount).toBe(1);
    expect(testRegex("a.b", "s", "a\nb").matchCount).toBe(1);
    expect(testRegex("a.b", "", "a\nb").matchCount).toBe(0);
  });

  it("passes v through: set subtraction works instead of a false syntax error", () => {
    const r = testRegex("[\\p{L}--[a-z]]+", "gv", "café ёж");
    expect(r.valid).toBe(true);
    expect(r.matches.map((m) => m.value)).toEqual(["é", "ёж"]);
  });

  it("passes d through", () => {
    const r = testRegex("b", "dg", "abc");
    expect(r.valid).toBe(true);
    expect(r.flags).toBe("dg");
  });

  it("rejects letters that are not flags instead of dropping them", () => {
    const r = testRegex("a", "gx", "aaa");
    expect(r.valid).toBe(false);
    expect(r.errorCode).toBe("flag-unknown");
    expect(r.errorFlag).toBe("x");
    expect(r.error).toMatch(/"x" is not a JavaScript flag/);
    expect(r.matchCount).toBe(0);
    expect(testRegex("a", "G", "a").errorCode).toBe("flag-unknown");
  });

  it("rejects a repeated flag and u with v", () => {
    expect(testRegex("a", "gg", "a")).toMatchObject({
      errorCode: "flag-duplicate",
      errorFlag: "g",
    });
    expect(testRegex("a", "uv", "a").errorCode).toBe("flag-uv");
  });

  it("checkFlags accepts all eight flags at once except u with v", () => {
    expect(checkFlags("dgimsuy").ok).toBe(true);
    expect(checkFlags("dgimsvy").ok).toBe(true);
    expect(checkFlags("").ok).toBe(true);
    expect(checkFlags("gimx")).toEqual({ ok: false, code: "flag-unknown", flag: "x" });
  });

  it("reports invalid patterns with the engine's message", () => {
    const bad = testRegex("(unclosed", "", "x");
    expect(bad.valid).toBe(false);
    expect(bad.errorCode).toBe("syntax");
    expect(bad.error).toMatch(/Invalid regular expression/);
    expect(testRegex("[", "", "").valid).toBe(false);
  });

  it("reports non-string input instead of throwing", () => {
    expect(testRegex(undefined as unknown as string, "", "a").valid).toBe(false);
    expect(testRegex("a", "", null as unknown as string).valid).toBe(false);
    expect(testRegex("a", undefined as unknown as string, "aa").matchCount).toBe(1);
  });
});

describe("testRegex: limits", () => {
  it("keeps details for the first 1000 matches but counts on", () => {
    const r = testRegex("a", "g", "a".repeat(2500));
    expect(r.matches.length).toBe(MAX_DETAILED);
    expect(r.matchCount).toBe(2500);
    expect(r.countCapped).toBe(false);
  });

  it("says when counting stopped at the limit", () => {
    const r = testRegex("a", "g", "a".repeat(30), { maxDetailed: 5, maxCounted: 20 });
    expect(r.matches.length).toBe(5);
    expect(r.matchCount).toBe(20);
    expect(r.countCapped).toBe(true);
    const exact = testRegex("a", "g", "a".repeat(20), { maxDetailed: 5, maxCounted: 20 });
    expect(exact.countCapped).toBe(false);
  });

  it("counts a realistic large text quickly", () => {
    const text = "2026-12-21 INFO request ok\n".repeat(40_000);
    const t0 = performance.now();
    const r = testRegex("(\\d{4})-(\\d{2})-(\\d{2})", "g", text);
    expect(r.matchCount).toBe(40_000);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(MAX_COUNTED).toBeGreaterThan(40_000);
  });
});

describe("testRegex: replace", () => {
  it("replaces with $1, $<name>, $&, $$ the way String.prototype.replace does", () => {
    const p = "(?<y>\\d{4})-(\\d{2})";
    const t = "2026-12 and 2025-01";
    for (const rep of ["$2/$1", "$<y>!", "[$&]", "$$", "$`|", "|$'", ""]) {
      expect(testRegex(p, "g", t, { replacement: rep }).replaced, rep).toBe(
        t.replace(new RegExp(p, "g"), rep),
      );
    }
  });

  it("replaces only the first match without g", () => {
    expect(testRegex("a", "", "aaa", { replacement: "b" }).replaced).toBe("baa");
  });

  it("leaves replaced undefined when no replacement is asked for", () => {
    expect(testRegex("a", "g", "aaa").replaced).toBeUndefined();
  });
});

describe("hints", () => {
  const codes = (p: string, f: string, t: string) => testRegex(p, f, t).hints.map((h) => h.code);

  it("\\p{…} without u or v", () => {
    expect(codes("\\p{L}+", "g", "Привет")).toContain("property-without-u");
    expect(codes("\\p{L}+", "gu", "Привет")).not.toContain("property-without-u");
    expect(codes("\\p{L}+", "gv", "Привет")).not.toContain("property-without-u");
    expect(testRegex("\\p{L}+", "g", "x").hints[0].token).toBe("\\p{L}");
  });

  it("\\w and \\b on text with non-Latin letters", () => {
    expect(codes("\\w+", "g", "Привет")).toContain("word-non-latin");
    expect(codes("\\bкот\\b", "g", "кот")).toContain("word-non-latin");
    expect(codes("\\w+", "g", "hello")).not.toContain("word-non-latin");
    // \b inside a class is a backspace, not a word boundary
    expect(codes("[\\b]", "g", "ёж")).not.toContain("word-non-latin");
  });

  it("[а-я] without ё when the text has ё", () => {
    expect(codes("[а-я]+", "gi", "ёлка")).toContain("cyrillic-yo");
    expect(codes("[а-яё]+", "gi", "ёлка")).not.toContain("cyrillic-yo");
    expect(codes("[а-я]+", "gi", "елка")).not.toContain("cyrillic-yo");
  });

  it("PCRE and Python syntax", () => {
    expect(codes("(?i)abc", "", "abc")).toContain("pcre-inline-flags");
    expect(codes("(?i:abc)", "", "abc")).not.toContain("pcre-inline-flags");
    expect(codes("a++b", "", "ab")).toContain("pcre-possessive");
    expect(codes("a*+b", "", "ab")).toContain("pcre-possessive");
    expect(codes("a+?b", "", "ab")).not.toContain("pcre-possessive");
    expect(codes("\\++", "", "++")).not.toContain("pcre-possessive");
    expect(codes("(?>a)", "", "a")).toContain("pcre-atomic");
    expect(codes("(?P<y>a)", "", "a")).toContain("python-named-group");
    expect(codes("\\Aabc\\z", "", "abc")).toContain("pcre-anchor");
    expect(codes("[\\A]", "", "A")).not.toContain("pcre-anchor");
  });

  it("gives hints on a syntax error too", () => {
    const r = testRegex("a++", "", "a");
    expect(r.valid).toBe(false);
    expect(r.hints.map((h) => h.code)).toEqual(["pcre-possessive"]);
  });
});

describe("scanPattern", () => {
  it("finds group names and skips classes, including nested ones with v", () => {
    expect(scanPattern("(a)(?<n>b)[(](?:c)").groupNames).toEqual([undefined, "n"]);
    expect(scanPattern("[[(]](x)", "v").groupNames).toEqual([undefined]);
  });
});

describe("literals", () => {
  it("toRegexLiteral escapes / and newlines like RegExp.source", () => {
    expect(toRegexLiteral("a/b", "gi")).toBe("/a\\/b/gi");
    expect(toRegexLiteral("a\nb", "")).toBe("/a\\nb/");
    expect(toRegexLiteral("(", "")).toBe("");
  });

  it("parseRegexLiteral splits /…/flags and refuses anything else", () => {
    expect(parseRegexLiteral("/\\d+/gi")).toEqual({ pattern: "\\d+", flags: "gi" });
    expect(parseRegexLiteral(" /a\\/b/ ")).toEqual({ pattern: "a\\/b", flags: "" });
    expect(parseRegexLiteral("/a/x")).toBeNull();
    expect(parseRegexLiteral("\\d+")).toBeNull();
    expect(parseRegexLiteral("/(/")).toBeNull();
  });
});
