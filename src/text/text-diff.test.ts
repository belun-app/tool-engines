import { describe, expect, it } from "vitest";
import { type DiffLine, MAX_LINES, diffTexts, diffWords, formatUnified } from "./text-diff.js";

const plain = (lines: DiffLine[]) => lines.map(({ type, text }) => ({ type, text }));

/** Length of the longest common subsequence, by the textbook table (small inputs only). */
function lcsLength(a: string[], b: string[]): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] =
        a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[a.length][b.length];
}

/** Deterministic pseudo-random generator (no Math.random in tests). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("diffTexts", () => {
  it("returns an empty diff when both texts are empty", () => {
    const r = diffTexts("", "");
    expect(r.lines).toEqual([]);
    expect([r.additions, r.deletions, r.equal]).toEqual([0, 0, 0]);
  });

  it("reports identical texts as all equal, with line numbers on both sides", () => {
    const r = diffTexts("a\nb\nc", "a\nb\nc");
    expect([r.additions, r.deletions, r.equal]).toEqual([0, 0, 3]);
    expect(r.lines[2]).toMatchObject({ type: "equal", text: "c", lineA: 3, lineB: 3 });
  });

  it("finds a changed line as one removal plus one addition", () => {
    const r = diffTexts("a\nb\nc", "a\nB\nc");
    expect(plain(r.lines)).toEqual([
      { type: "equal", text: "a" },
      { type: "removed", text: "b" },
      { type: "added", text: "B" },
      { type: "equal", text: "c" },
    ]);
    expect([r.additions, r.deletions, r.equal]).toEqual([1, 1, 2]);
    expect(r.lines[1].lineA).toBe(2);
    expect(r.lines[2].lineB).toBe(2);
  });

  it("finds an inserted and a deleted line with the LCS kept", () => {
    const r = diffTexts("a\nb\nc\nd", "a\nc\nd\ne");
    expect(plain(r.lines)).toEqual([
      { type: "equal", text: "a" },
      { type: "removed", text: "b" },
      { type: "equal", text: "c" },
      { type: "equal", text: "d" },
      { type: "added", text: "e" },
    ]);
    expect(r.lines[4]).toMatchObject({ lineB: 4 });
    expect(r.lines[4].lineA).toBeUndefined();
  });

  it("compares Cyrillic and emoji lines exactly", () => {
    const r = diffTexts("привет\n👋", "привет\n👍");
    expect([r.additions, r.deletions, r.equal]).toEqual([1, 1, 1]);
  });

  it("reports only an addition when the original is empty", () => {
    const r = diffTexts("", "a");
    expect(r.deletions).toBe(0);
    expect(plain(r.lines)).toEqual([{ type: "added", text: "a" }]);
  });

  // Review N1/N4: "a\n" vs "a" showed an empty removed line.
  it("ignores one trailing line break", () => {
    const r = diffTexts("a\nb\n", "a\nb");
    expect([r.additions, r.deletions, r.equal]).toEqual([0, 0, 2]);
    expect(r.totalA).toBe(2);
    // Two trailing breaks are a real empty last line.
    expect(diffTexts("a\n\n", "a").deletions).toBe(1);
  });

  it("treats Windows line breaks like Unix ones", () => {
    const r = diffTexts("a\r\nb\r\n", "a\nb");
    expect(r.equal).toBe(2);
    expect(r.additions + r.deletions).toBe(0);
  });

  // Review B1/B2: texts over 2,000 lines were cut silently and reported as unchanged.
  it("finds a change in line 2,400 of 2,500-line texts", () => {
    const a = Array.from({ length: 2500 }, (_, i) => `line ${i + 1}`);
    const b = [...a];
    b[2399] = "line 2400 changed";
    const r = diffTexts(a.join("\n"), b.join("\n"));
    expect([r.additions, r.deletions, r.equal]).toEqual([1, 1, 2499]);
    expect(r.skippedA + r.skippedB).toBe(0);
    const removed = r.lines.find((l) => l.type === "removed");
    expect(removed).toMatchObject({ text: "line 2400", lineA: 2400 });
  });

  it("says how many lines were left out past the limit", () => {
    const a = Array.from({ length: MAX_LINES + 5 }, (_, i) => `l${i}`).join("\n");
    const r = diffTexts(a, "l0");
    expect(r.totalA).toBe(MAX_LINES + 5);
    expect(r.skippedA).toBe(5);
    expect(r.skippedB).toBe(0);
    expect(r.deletions).toBe(MAX_LINES - 1);
    const small = diffTexts("a\nb\nc", "a\nb\nc", { maxLines: 2 });
    expect([small.skippedA, small.skippedB, small.equal]).toEqual([1, 1, 2]);
  });

  it("gives a shortest edit script that turns A into B (random texts vs the LCS table)", () => {
    const rand = rng(42);
    for (let t = 0; t < 300; t++) {
      const alphabet = 1 + Math.floor(rand() * 5);
      const mk = () =>
        Array.from({ length: Math.floor(rand() * 14) }, () =>
          String.fromCharCode(97 + Math.floor(rand() * alphabet)),
        );
      const a = mk();
      const b = mk();
      const r = diffTexts(a.join("\n"), b.join("\n"));
      // Replaying the script gives back both texts.
      expect(r.lines.filter((l) => l.type !== "added").map((l) => l.text)).toEqual(a);
      expect(r.lines.filter((l) => l.type !== "removed").map((l) => l.text)).toEqual(b);
      // A shortest script keeps a longest common subsequence.
      expect(r.equal).toBe(lcsLength(a, b));
      expect(r.approximate).toBe(false);
    }
  });

  it("diffs two 20,000-line texts with scattered edits quickly and exactly", () => {
    const a = Array.from({ length: MAX_LINES }, (_, i) => `row ${i % 997} ${i}`);
    const b = a.map((l, i) => (i % 500 === 0 ? `${l} edited` : l));
    const t = performance.now();
    const r = diffTexts(a.join("\n"), b.join("\n"));
    expect(performance.now() - t).toBeLessThan(3000);
    expect([r.additions, r.deletions]).toEqual([40, 40]);
    expect(r.approximate).toBe(false);
  });

  it("handles two large texts with nothing in common without a search", () => {
    const a = Array.from({ length: MAX_LINES }, (_, i) => `a${i}`).join("\n");
    const b = Array.from({ length: MAX_LINES }, (_, i) => `b${i}`).join("\n");
    const r = diffTexts(a, b);
    expect([r.additions, r.deletions, r.equal]).toEqual([MAX_LINES, MAX_LINES, 0]);
    expect(r.approximate).toBe(false);
  });

  it("stays correct when the work budget runs out on a pathological input", () => {
    // Lines drawn from two values only: a huge number of equally short scripts.
    const rand = rng(7);
    const mk = () => Array.from({ length: MAX_LINES }, () => (rand() < 0.5 ? "x" : "y"));
    const a = mk();
    const b = mk();
    const t = performance.now();
    const r = diffTexts(a.join("\n"), b.join("\n"));
    expect(performance.now() - t).toBeLessThan(5000);
    expect(r.approximate).toBe(true);
    expect(r.lines.filter((l) => l.type !== "added").map((l) => l.text)).toEqual(a);
    expect(r.lines.filter((l) => l.type !== "removed").map((l) => l.text)).toEqual(b);
  });

  // Review M1/M2: one changed word coloured two whole paragraphs.
  it("marks the changed word inside a changed paragraph", () => {
    const a =
      "The quick brown fox jumps over the lazy dog while the farmer watches from the porch and the sun goes down behind the hills.";
    const b = a.replace("lazy", "sleepy");
    const r = diffTexts(a, b);
    const removed = r.lines.find((l) => l.type === "removed");
    const added = r.lines.find((l) => l.type === "added");
    expect(removed?.segments?.filter((s) => s.changed).map((s) => s.text)).toEqual(["lazy"]);
    expect(added?.segments?.filter((s) => s.changed).map((s) => s.text)).toEqual(["sleepy"]);
    expect(added?.segments?.map((s) => s.text).join("")).toBe(b);
    expect(removed?.segments?.map((s) => s.text).join("")).toBe(a);
  });

  it("pairs changed lines in order inside a block", () => {
    const r = diffTexts("one two three\nfour five six", "one 2 three\nfour five 6");
    const marks = r.lines.map((l) => l.segments?.filter((s) => s.changed).map((s) => s.text));
    expect(plain(r.lines).map((l) => l.type)).toEqual(["removed", "removed", "added", "added"]);
    expect(marks).toEqual([["two"], ["six"], ["2"], ["6"]]);
  });

  it("does not split lines that have little in common into words", () => {
    const r = diffTexts("apples and pears", "a completely different sentence");
    expect(r.lines.every((l) => l.segments === undefined)).toBe(true);
  });

  it("marks a trailing space as the change when whitespace counts", () => {
    const r = diffTexts("hello ", "hello");
    const removed = r.lines.find((l) => l.type === "removed");
    expect(removed?.segments).toEqual([
      { text: "hello", changed: false },
      { text: " ", changed: true },
    ]);
  });

  it("ignores spaces, tabs, no-break spaces and zero-width characters on request", () => {
    const opts = { ignoreWhitespace: true };
    expect(diffTexts("hello ", "hello", opts).equal).toBe(1);
    expect(diffTexts("a  b\tc", "a b c", opts).additions).toBe(0);
    expect(diffTexts("a\u00a0b", "a b", opts).additions).toBe(0);
    expect(diffTexts("\ufeffkey=1", "key=1", opts).additions).toBe(0);
    expect(diffTexts("ab", "a b", opts).additions).toBe(1);
    // Without the option these are differences.
    expect(diffTexts("a\u00a0b", "a b").additions).toBe(1);
  });

  it("ignores letter case on request, Cyrillic included", () => {
    expect(diffTexts("Привет Мир", "привет мир", { ignoreCase: true }).equal).toBe(1);
    expect(diffTexts("Привет Мир", "привет мир").equal).toBe(0);
  });

  it("keeps word marks consistent with the options", () => {
    const r = diffTexts("The Cat sat  here", "the cat sat there", {
      ignoreCase: true,
      ignoreWhitespace: true,
    });
    const added = r.lines.find((l) => l.type === "added");
    expect(added?.segments?.filter((s) => s.changed).map((s) => s.text)).toEqual(["there"]);
  });
});

describe("diffWords", () => {
  it("splits words, spaces and punctuation", () => {
    const w = diffWords("Hello, world.", "Hello, world!");
    expect(w?.a.filter((s) => s.changed).map((s) => s.text)).toEqual(["."]);
    expect(w?.b.filter((s) => s.changed).map((s) => s.text)).toEqual(["!"]);
  });
});

describe("formatUnified", () => {
  it("prefixes lines with -, + and a space", () => {
    expect(formatUnified(diffTexts("a\nb", "a\nc").lines)).toBe("  a\n- b\n+ c");
  });
});
