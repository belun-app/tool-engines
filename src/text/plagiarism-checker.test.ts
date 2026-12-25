import { describe, expect, it } from "vitest";
import {
  type CompareOk,
  MAX_WORDS,
  MIN_WORDS,
  checkPlagiarism,
  clampMinWords,
  compareTexts,
  tokenize,
} from "./plagiarism-checker.js";

const ok = (a: string, b: string, k?: number): CompareOk => {
  const r = compareTexts(a, b, k);
  if (!r.ok) throw new Error(`expected a result, got ${r.error}`);
  return r;
};
const marked = (text: string, spans: { start: number; end: number }[]) =>
  spans.map((s) => text.slice(s.start, s.end));

const PARA =
  "Sea otters hold hands while they sleep so that they do not drift apart. " +
  "A group of resting otters is called a raft. " +
  "Each otter has a favourite rock that it keeps in a pouch of loose skin.";
const LONG = `${PARA}\n\nOtters live along the coasts of the North Pacific, from Japan to California. They eat sea urchins, crabs and clams, and they need about a quarter of their body weight in food every day. Their fur is the densest of any animal, with up to a million hairs per square inch, which keeps them warm without a layer of blubber. Hunting for the fur trade nearly wiped them out by the early twentieth century, and the species is still listed as endangered. Today the largest populations live in Alaska and along the central coast of California, where they help keep kelp forests healthy by eating the urchins that graze on kelp.`;

describe("compareTexts: how much of each text is found in the other", () => {
  it("a paragraph pasted into a longer text is 100% found there, the long text only partly", () => {
    const r = ok(PARA, LONG);
    expect(r.a.foundPercent).toBe(100);
    expect(r.a.matchingSentences).toBe(3);
    expect(r.b.foundPercent).toBeGreaterThan(15);
    expect(r.b.foundPercent).toBeLessThan(35);
    // the vocabulary index alone would call this low similarity
    expect(r.jaccardPercent).toBeLessThan(r.b.foundPercent + 5);
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0].words).toBe(r.a.words);
    expect(LONG.slice(r.passages[0].b.start, r.passages[0].b.end)).toBe(PARA.slice(0, -1));
  });

  it("the same words in another order are not a copied passage", () => {
    const r = ok("dog bites man", "man bites dog");
    expect(r.jaccardPercent).toBe(100);
    expect(r.a.foundPercent).toBe(0);
    expect(r.a.matchingSentences).toBe(0);
    expect(r.passages).toEqual([]);
  });

  it("identical texts are 100% both ways", () => {
    const t = "The cat sat on the mat. It was happy.";
    const r = ok(t, t);
    expect(r.a.foundPercent).toBe(100);
    expect(r.b.foundPercent).toBe(100);
    expect(r.a.matchingSentences).toBe(2);
    expect(r.a.spans).toEqual([{ start: 0, end: t.length - 1 }]);
  });

  it("unrelated texts are 0% and have no passages", () => {
    const r = ok("alpha beta gamma delta epsilon.", "one two three four five six.");
    expect(r.a.foundPercent).toBe(0);
    expect(r.b.foundPercent).toBe(0);
    expect(r.passages).toEqual([]);
    expect(r.sharedWords).toEqual([]);
  });

  it("a tiny match is at least 1% and a near-full one at most 99%", () => {
    const filler = Array.from({ length: 600 }, (_, i) => `w${i}`).join(" ");
    const r = ok(`${filler} the same five words here`, "the same five words here");
    expect(r.a.foundPercent).toBe(1);
    const r2 = ok(`${filler} extra`, filler);
    expect(r2.a.foundPercent).toBe(99);
    expect(r2.b.foundPercent).toBe(100);
  });
});

describe("passages and highlighting", () => {
  const A = "The quick brown fox jumps over the lazy dog. It was a sunny day in the park.";
  const B = "Yesterday the quick brown fox jumps over the lazy dog again. Rain fell all day.";

  it("lists the passage with its place in both texts and highlights it in both", () => {
    const r = ok(A, B);
    expect(r.passages).toHaveLength(1);
    const p = r.passages[0];
    expect(p.text).toBe("The quick brown fox jumps over the lazy dog");
    expect(p.words).toBe(9);
    expect(B.slice(p.b.start, p.b.end)).toBe("the quick brown fox jumps over the lazy dog");
    expect(marked(A, r.a.spans)).toEqual(["The quick brown fox jumps over the lazy dog"]);
    expect(marked(B, r.b.spans)).toEqual(["the quick brown fox jumps over the lazy dog"]);
  });

  it("lists the shared words, most frequent first, with counts in each text", () => {
    const r = ok(A, B);
    expect(r.sharedWords[0]).toEqual({ word: "the", countA: 3, countB: 2 });
    const words = r.sharedWords.map((w) => w.word);
    expect(words).toContain("fox");
    expect(words).toContain("day");
    expect(words).not.toContain("park");
  });

  it("a run shorter than the passage length does not count, a whole sentence does", () => {
    const r = ok("We met at noon near the station.", "They met at noon by the river.", 5);
    expect(r.passages).toEqual([]);
    const r3 = ok("We met at noon near the station.", "They met at noon by the river.", 3);
    expect(r3.passages.map((p) => p.text)).toEqual(["met at noon"]);
    const s = ok("Thank you. We left early.", "Thank you!", 5);
    expect(s.passages.map((p) => p.text)).toEqual(["Thank you"]);
    expect(s.a.matchingSentences).toBe(1);
  });

  it("picks the longest place in the other text when a run occurs there twice", () => {
    const a = "one two three four five six seven";
    const b = "one two three four five. one two three four five six seven";
    const r = ok(a, b, 5);
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0].words).toBe(7);
    expect(b.slice(r.passages[0].b.start, r.passages[0].b.end)).toBe(a);
  });

  it("ignores case, punctuation and curly apostrophes", () => {
    const r = ok(
      "Don’t stop, believing; hold on to that feeling!",
      "don't stop believing hold on to that feeling",
      5,
    );
    expect(r.a.foundPercent).toBe(100);
    expect(r.a.matchingSentences).toBe(1);
  });
});

describe("sentences, lines and Russian letters", () => {
  it("a line without end punctuation is a sentence of its own", () => {
    const r = ok("First heading\nSecond line\nThird line", "Second line");
    expect(r.a.sentences).toBe(3);
    expect(r.a.matchingSentences).toBe(1);
    expect(r.b.matchingSentences).toBe(1);
    expect(r.passages.map((p) => p.text)).toEqual(["Second line"]);
  });

  it("reads ё as е", () => {
    const r = ok("Ёлка зелёная", "Елка зеленая");
    expect(r.a.foundPercent).toBe(100);
    expect(r.jaccardPercent).toBe(100);
    expect(r.sharedWords.map((w) => w.word)).toEqual(["ёлка", "зелёная"]);
  });

  it("does not split after a decimal point or inside a sentence", () => {
    expect(new Set(tokenize("Pi is 3.14 today.").map((t) => t.sentence)).size).toBe(1);
    expect(new Set(tokenize("«Да!» — сказал он. Потом ушёл.").map((t) => t.sentence))).toEqual(
      new Set([0, 1, 2]),
    );
  });

  it("matches a Cyrillic passage pasted into a longer text", () => {
    const a = "Кошка сидела на ковре и смотрела в окно.";
    const b = `Утром шёл снег. ${a} Потом она уснула.`;
    const r = ok(a, b);
    expect(r.a.foundPercent).toBe(100);
    expect(marked(b, r.b.spans)).toEqual(["Кошка сидела на ковре и смотрела в окно"]);
  });

  it("keeps highlight positions right when lower-casing changes a letter's length (İ)", () => {
    const a = "İstanbul: the quick brown fox jumps today";
    const r = ok(a, "the quick brown fox jumps");
    expect(marked(a, r.a.spans)).toEqual(["the quick brown fox jumps"]);
  });

  it("treats NFD letters (й as и + breve) like NFC", () => {
    const nfd = "мой новый текст здесь сейчас".normalize("NFD");
    expect(ok(nfd, "мой новый текст здесь сейчас").a.foundPercent).toBe(100);
  });
});

describe("errors in words, not silent zeros", () => {
  it("an empty text is reported with its side", () => {
    expect(compareTexts("", "")).toEqual({ ok: false, error: "empty", side: "both" });
    expect(compareTexts("  ", "abc")).toEqual({ ok: false, error: "empty", side: "a" });
    expect(compareTexts("abc", "... !!!")).toEqual({ ok: false, error: "empty", side: "b" });
  });

  it("a text over the word limit is reported with its length", () => {
    const big = "word ".repeat(MAX_WORDS + 1);
    expect(compareTexts("abc", big)).toEqual({
      ok: false,
      error: "too-long",
      side: "b",
      words: MAX_WORDS + 1,
    });
  });

  it("clamps the passage length", () => {
    expect(clampMinWords(1)).toBe(MIN_WORDS.min);
    expect(clampMinWords(99)).toBe(MIN_WORDS.max);
    expect(clampMinWords(Number.NaN)).toBe(MIN_WORDS.default);
    expect(ok("a b c", "a b c", 1).minWords).toBe(MIN_WORDS.min);
  });
});

describe("big inputs", () => {
  it("compares two texts of the maximum length in well under two seconds", () => {
    const vocab = Array.from({ length: 3000 }, (_, i) => `w${i.toString(36)}`);
    let seed = 7;
    const rnd = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    const words = (n: number) =>
      Array.from(
        { length: n },
        (_, i) => vocab[Math.floor(rnd() * vocab.length)] + (i % 12 === 11 ? "." : ""),
      );
    const a = words(MAX_WORDS).join(" ");
    const b = `${words(MAX_WORDS / 2).join(" ")} ${a.slice(0, a.length / 2)}`;
    const t0 = performance.now();
    const r = ok(a, b.split(" ").slice(0, MAX_WORDS).join(" "));
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.a.foundPercent).toBeGreaterThan(40);
    expect(r.a.foundPercent).toBeLessThan(60);
  });

  it("a text of one repeated word stays fast", () => {
    const a = "la ".repeat(MAX_WORDS);
    const t0 = performance.now();
    const r = ok(a, a);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.a.foundPercent).toBe(100);
  });
});

describe("checkPlagiarism (earlier API)", () => {
  it("keeps its result shape: Jaccard word similarity and exact sentence matches", () => {
    // A words {the,cat,sat,dog,ran}=5, B {the,cat,sat,a,bird,flew}=6, common 3 -> 3/8 -> 38
    expect(checkPlagiarism("The cat sat. The dog ran.", "The cat sat. A bird flew.")).toEqual({
      similarityPercent: 38,
      matchingSentences: 1,
      totalSentencesA: 2,
      commonWords: 3,
      uniqueWordsA: 5,
      uniqueWordsB: 6,
    });
  });

  it("returns zeros for an empty text", () => {
    expect(checkPlagiarism("", "abc").similarityPercent).toBe(0);
    expect(checkPlagiarism("abc", "  ").totalSentencesA).toBe(0);
  });
});
