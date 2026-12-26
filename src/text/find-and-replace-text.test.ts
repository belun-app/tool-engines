import { describe, expect, it } from "vitest";
import {
  MAX_MARKS,
  MAX_PAIRS,
  classifyRegexError,
  escapeRegExp,
  findAndReplace,
  parseReplaceList,
  replaceList,
  unescapeReplacement,
} from "./find-and-replace-text.js";

describe("escapeRegExp", () => {
  it("escapes every regex metacharacter", () => {
    const special = ".*+?^${}()|[]\\";
    expect(new RegExp(escapeRegExp(special)).test(`x${special}y`)).toBe(true);
    expect(escapeRegExp("a.b")).toBe("a\\.b");
  });
});

describe("findAndReplace", () => {
  it("returns the text unchanged with zero counts for empty text or empty find", () => {
    expect(findAndReplace("", "a", "b")).toMatchObject({ output: "", matchCount: 0, valid: true });
    expect(findAndReplace("abc", "", "x")).toMatchObject({
      output: "abc",
      matchCount: 0,
      replacements: 0,
    });
  });

  it("replaces every literal match, case-insensitive by default", () => {
    const r = findAndReplace("Cat cat CAT dog", "cat", "fox");
    expect(r.output).toBe("fox fox fox dog");
    expect(r.matchCount).toBe(3);
    expect(r.replacements).toBe(3);
    expect(r.linesAffected).toBe(1);
  });

  it("respects caseSensitive", () => {
    expect(findAndReplace("Cat cat", "cat", "fox", { caseSensitive: true }).output).toBe("Cat fox");
  });

  it("treats regex characters literally when useRegex is off", () => {
    expect(findAndReplace("a.b axb", ".", "!").output).toBe("a!b axb");
  });

  it("counts distinct affected lines", () => {
    const r = findAndReplace("a a\nb\na", "a", "z");
    expect(r.output).toBe("z z\nb\nz");
    expect(r.linesAffected).toBe(2);
  });

  it("wholeWord uses Unicode word boundaries (Latin and Cyrillic)", () => {
    expect(
      findAndReplace("cat category bobcat cat_x", "cat", "X", { wholeWord: true }).output,
    ).toBe("X category bobcat cat_x");
    expect(findAndReplace("кот котёнок кот", "кот", "пёс", { wholeWord: true }).output).toBe(
      "пёс котёнок пёс",
    );
  });

  it("firstOnly replaces only the first match but counts all", () => {
    const r = findAndReplace("a a a", "a", "b", { firstOnly: true });
    expect(r.output).toBe("b a a");
    expect(r.matchCount).toBe(3);
    expect(r.replacements).toBe(1);
  });

  it("preserveCase mirrors lower, Capitalised and ALL CAPS", () => {
    const r = findAndReplace("cat Cat CAT cAt", "cat", "dog", { preserveCase: true });
    // mixed case "cAt" keeps the replacement as typed
    expect(r.output).toBe("dog Dog DOG dog");
    expect(findAndReplace("Кот", "кот", "пёс", { preserveCase: true }).output).toBe("Пёс");
    // a single upper-case letter counts as Capitalised, not ALL CAPS
    expect(findAndReplace("A", "a", "xy", { preserveCase: true }).output).toBe("Xy");
  });

  it("expands $1, named groups, $&, $$ and $` / $' in regex mode", () => {
    const opts = { useRegex: true, caseSensitive: true };
    expect(findAndReplace("John Smith", "(\\w+) (\\w+)", "$2, $1", opts).output).toBe(
      "Smith, John",
    );
    expect(
      findAndReplace("2026-11-14", "(?<y>\\d+)-(?<m>\\d+)-(?<d>\\d+)", "$<d>.$<m>.$<y>", opts)
        .output,
    ).toBe("14.11.2026");
    expect(findAndReplace("cost 5", "\\d", "$$$&", opts).output).toBe("cost $5");
    expect(findAndReplace("abc", "b", "[$`|$']", opts).output).toBe("a[a|c]c");
    // $12 with only one group = group 1 followed by "2"; $9 with no group 9 stays literal
    expect(findAndReplace("x", "(x)", "$12-$9", opts).output).toBe("x2-$9");
  });

  it("does not expand $ templates in literal mode", () => {
    expect(findAndReplace("a", "a", "$&$&").output).toBe("$&$&");
  });

  it("handles zero-length regex matches without looping forever", () => {
    expect(findAndReplace("ab\ncd", "^", "> ", { useRegex: true }).output).toBe("> ab\n> cd");
    const r = findAndReplace("abc", "x*", "-", { useRegex: true });
    // matches before a, b, c and at the end
    expect(r.output).toBe("-a-b-c-");
    expect(r.matchCount).toBe(4);
  });

  it("reports an invalid regex instead of throwing", () => {
    const r = findAndReplace("abc", "(", "x", { useRegex: true });
    expect(r.valid).toBe(false);
    expect(r.error).not.toBe("");
    expect(r.output).toBe("abc");
  });

  it("stops at 100,000 matches and flags the limit", () => {
    const r = findAndReplace("a".repeat(100_005), "a", "b");
    expect(r.matchCount).toBe(100_000);
    expect(r.limitReached).toBe(true);
    // the tail after the cap is left as it was
    expect(r.output).toBe(`${"b".repeat(100_000)}aaaaa`);
  });

  it("replaces emoji", () => {
    expect(findAndReplace("I 👍 it", "👍", "❤️").output).toBe("I ❤️ it");
  });
  it("reads \\n, \\t and \\r in a regex replacement as the characters", () => {
    const opts = { useRegex: true };
    expect(findAndReplace("a, b, c", ", ", "\\n", opts).output).toBe("a\nb\nc");
    expect(findAndReplace("a,b", ",", "\\t", opts).output).toBe("a\tb");
    expect(findAndReplace("a\nb", "\\n", "\\r\\n", opts).output).toBe("a\r\nb");
    // a doubled backslash is one backslash, and \\n after it stays the two characters
    expect(findAndReplace("a", "a", "\\\\n", opts).output).toBe("\\n");
    // other escapes are kept as typed
    expect(findAndReplace("a", "a", "\\d", opts).output).toBe("\\d");
  });

  it("keeps backslashes literal in plain mode, where a real line break can be typed", () => {
    expect(findAndReplace("a, b", ", ", "\\n").output).toBe("a\\nb");
    expect(findAndReplace("a, b", ", ", "\n").output).toBe("a\nb");
    expect(findAndReplace("one\ntwo", "\n", " + ").output).toBe("one + two");
  });

  it("reads \\1 to \\9 in a regex replacement as group references, like $1", () => {
    const opts = { useRegex: true };
    expect(findAndReplace("Smith, John", "(\\w+), (\\w+)", "\\2 \\1", opts).output).toBe(
      "John Smith",
    );
    // a doubled backslash before a digit is a backslash and the digit
    expect(findAndReplace("a", "(a)", "\\\\1", opts).output).toBe("\\1");
  });

  it("unescapeReplacement handles mixed escapes and $ templates", () => {
    expect(unescapeReplacement("$1\\n$2")).toBe("$1\n$2");
    expect(unescapeReplacement("no escapes")).toBe("no escapes");
  });

  it("compiles with the Unicode flag: \\p{L}, astral characters, any alphabet", () => {
    const opts = { useRegex: true };
    const letters = findAndReplace("héllo wörld 123", "\\p{L}+", "W", opts);
    expect(letters.output).toBe("W W 123");
    expect(letters.matchCount).toBe(2);
    expect(letters.unicode).toBe(true);
    expect(findAndReplace("a🙂b", "a.b", "ok", opts).output).toBe("ok");
    expect(
      findAndReplace("Привет, Мир", "\\p{Lu}", "_", { ...opts, caseSensitive: true }).output,
    ).toBe("_ривет, _ир");
  });

  it("falls back to legacy mode for patterns only valid without the Unicode flag", () => {
    const r = findAndReplace("a-b", "\\-", "+", { useRegex: true });
    expect(r.valid).toBe(true);
    expect(r.unicode).toBe(false);
    expect(r.output).toBe("a+b");
  });

  it("zero-length matches do not split an emoji", () => {
    expect(findAndReplace("🙂x", "", "-", { useRegex: true }).output).toBe("🙂x");
    expect(findAndReplace("🙂x", "(?:)", "-", { useRegex: true }).output).toBe("-🙂-x-");
  });

  it("returns the bare reason and a code for an invalid regex", () => {
    const r = findAndReplace("abc", "(a", "x", { useRegex: true });
    expect(r.valid).toBe(false);
    expect(r.errorCode).toBe("unclosed-group");
    expect(r.error).not.toMatch(/Invalid regular expression/);
    expect(r.error).not.toMatch(/\/[a-z]+:/);
    expect(findAndReplace("abc", "a)", "x", { useRegex: true }).errorCode).toBe("unmatched-paren");
    expect(findAndReplace("abc", "[a", "x", { useRegex: true }).errorCode).toBe("unclosed-class");
    expect(findAndReplace("abc", "*a", "x", { useRegex: true }).errorCode).toBe(
      "nothing-to-repeat",
    );
    expect(findAndReplace("abc", "[z-a]", "x", { useRegex: true }).errorCode).toBe("bad-range");
    expect(findAndReplace("abc", "a\\", "x", { useRegex: true }).errorCode).toBe(
      "trailing-backslash",
    );
    expect(findAndReplace("abc", "a{3,1}", "x", { useRegex: true }).errorCode).toBe(
      "bad-quantifier",
    );
  });

  it("reports a bad pattern even before any text is pasted", () => {
    const r = findAndReplace("", "(a", "x", { useRegex: true });
    expect(r.valid).toBe(false);
    expect(r.errorCode).toBe("unclosed-group");
  });

  it("classifies engine messages from other browsers", () => {
    expect(classifyRegexError("unterminated parenthetical").code).toBe("unclosed-group");
    expect(classifyRegexError("Invalid regular expression: missing )").code).toBe("unclosed-group");
    expect(classifyRegexError("missing terminating ] for character class").code).toBe(
      "unclosed-class",
    );
    expect(classifyRegexError("invalid identity escape in regular expression").code).toBe(
      "bad-escape",
    );
    const other = classifyRegexError("Invalid regular expression: /a/gm: Something new");
    expect(other).toEqual({ code: "other", reason: "Something new" });
  });

  it("whole word in a regex tries a shorter alternative when the longer one is glued", () => {
    // "кот учёный" sits inside "кот учёныйй"; the plain "кот" before it is still a word
    const r = findAndReplace("кот учёныйй", "кот учёный|кот", "X", {
      useRegex: true,
      wholeWord: true,
    });
    expect(r.output).toBe("X учёныйй");
    // a later match inside a skipped one is still found
    expect(findAndReplace("ab b", "b", "X", { wholeWord: true }).output).toBe("ab X");
  });

  it("marks where each replacement landed in the output", () => {
    const r = findAndReplace("a cat, a cat", "cat", "dog");
    expect(r.marks).toEqual([
      { start: 2, end: 5 },
      { start: 9, end: 12 },
    ]);
    const del = findAndReplace("a-b", "-", "");
    expect(del.marks).toEqual([{ start: 1, end: 1 }]);
    const many = findAndReplace("a".repeat(MAX_MARKS + 10), "a", "b");
    expect(many.marks).toHaveLength(MAX_MARKS);
    expect(many.replacements).toBe(MAX_MARKS + 10);
  });
});

describe("parseReplaceList", () => {
  it("splits on a tab, => or →, trims around the arrows, skips blank lines", () => {
    const { pairs, issues } = parseReplaceList("cat => dog\n\nbig\tlarge \n  red→ blue  \nold =>");
    expect(pairs).toEqual([
      { find: "cat", replace: "dog", line: 1 },
      { find: "big", replace: "large ", line: 3 },
      { find: "red", replace: "blue", line: 4 },
      { find: "old", replace: "", line: 5 },
    ]);
    expect(issues).toEqual([]);
  });

  it("reports lines without a separator, an empty search and duplicates", () => {
    const { pairs, issues } = parseReplaceList("cat\n=> x\nCat => a\ncat => b");
    expect(pairs).toEqual([{ find: "Cat", replace: "a", line: 3 }]);
    expect(issues.map((i) => [i.line, i.code])).toEqual([
      [1, "no-separator"],
      [2, "empty-find"],
      [4, "duplicate"],
    ]);
    const long = Array.from({ length: MAX_PAIRS + 3 }, (_, i) => `w${i} => x`).join("\n");
    const capped = parseReplaceList(long);
    expect(capped.pairs).toHaveLength(MAX_PAIRS);
    expect(capped.issues).toEqual([
      { line: MAX_PAIRS + 1, code: "too-many", text: `w${MAX_PAIRS}` },
    ]);
    // case-sensitive lists treat Cat and cat as different words
    expect(parseReplaceList("Cat => a\ncat => b", true).pairs).toHaveLength(2);
  });
});

describe("replaceList", () => {
  it("swaps two words in one pass instead of chaining", () => {
    const r = replaceList("cat chases dog", "cat => dog\ndog => cat");
    expect(r.output).toBe("dog chases cat");
    expect(r.pairCounts).toEqual([1, 1]);
    expect(r.replacements).toBe(2);
  });

  it("prefers the longer search text at the same position", () => {
    const r = replaceList("New York and New Delhi", "New => Old\nNew York => NYC");
    expect(r.output).toBe("NYC and Old Delhi");
    expect(r.pairCounts).toEqual([1, 1]);
  });

  it("applies case, whole word, match case and first-only per line", () => {
    expect(
      replaceList("Кот и котёнок, КОТ", "кот => пёс", { wholeWord: true, preserveCase: true })
        .output,
    ).toBe("Пёс и котёнок, ПЁС");
    expect(replaceList("a b a b", "a => x\nb => y", { firstOnly: true }).output).toBe("x y a b");
    expect(replaceList("A a", "a => x", { caseSensitive: true }).output).toBe("A x");
    // regex characters in a list are literal
    expect(replaceList("1+1=2", "1+1 => two", { useRegex: true }).output).toBe("two=2");
  });

  it("whole word with a list falls back to the shorter entry", () => {
    expect(
      replaceList("New Yorker, New", "New York => NYC\nNew => Old", { wholeWord: true }).output,
    ).toBe("Old Yorker, Old");
  });

  it("returns the text unchanged and the issues when the list has no valid pair", () => {
    const r = replaceList("abc", "just words");
    expect(r.output).toBe("abc");
    expect(r.issues[0].code).toBe("no-separator");
  });
});
