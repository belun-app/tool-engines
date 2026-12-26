import { describe, expect, it } from "vitest";
import { checkReadability } from "./readability-checker.js";
import { countWords } from "./word-counter.js";

describe("checkReadability", () => {
  it("returns the zero result with a dash label for empty input", () => {
    const r = checkReadability("  \n ");
    expect(r).toMatchObject({
      words: 0,
      sentences: 0,
      syllables: 0,
      fleschScore: 0,
      gradeLevel: 0,
      readabilityLabel: "—",
      band: null,
      avgWordsPerSentence: 0,
      avgSyllablesPerWord: 0,
      gunningFog: null,
      longSentences: [],
    });
  });

  it("computes Flesch and Flesch-Kincaid for a pangram (hand-calculated)", () => {
    // 9 words, 1 sentence; syllables: the1 quick1 brown1 fox1 jumps1 o-ver2 the1 la-zy2 dog1 = 11
    // Flesch = 206.835 - 1.015*9 - 84.6*11/9 = 206.835 - 9.135 - 103.4 = 94.3
    // FK grade = 0.39*9 + 11.8*11/9 - 15.59 = 3.51 + 14.4222 - 15.59 = 2.3422 -> 2.3
    const r = checkReadability("The quick brown fox jumps over the lazy dog.");
    expect(r.words).toBe(9);
    expect(r.sentences).toBe(1);
    expect(r.syllables).toBe(11);
    expect(r.fleschScore).toBe(94.3);
    expect(r.gradeLevel).toBe(2.3);
    expect(r.readabilityLabel).toBe("Very Easy");
    expect(r.avgWordsPerSentence).toBe(9);
    expect(r.avgSyllablesPerWord).toBe(1.22);
  });

  it("clamps Flesch to 0 and keeps a high grade for dense text", () => {
    // read-ing2 im-proves2 com-pre-hen-sion4 = 8 syllables, 3 words, 1 sentence
    // Flesch = 206.835 - 3.045 - 225.6 < 0 -> 0 ; grade = 1.17 + 31.47 - 15.59 = 17.05 -> 17
    const r = checkReadability("Reading improves comprehension.");
    expect(r.syllables).toBe(8);
    expect(r.fleschScore).toBe(0);
    expect(r.gradeLevel).toBe(17);
    expect(r.readabilityLabel).toBe("Very Difficult");
  });

  it("clamps Flesch to 100 and grade to 0 for very simple text", () => {
    // 6 one-syllable words: Flesch = 206.835 - 6.09 - 84.6 = 116.1 -> 100 ; grade -1.45 -> 0
    const r = checkReadability("The cat sat on the mat.");
    expect(r.fleschScore).toBe(100);
    expect(r.gradeLevel).toBe(0);
  });

  it("treats text without terminal punctuation as one sentence", () => {
    expect(checkReadability("no full stop here").sentences).toBe(1);
  });

  it("maps score bands to labels", () => {
    // 2 words per sentence of 2-syllable words: 206.835 - 2.03 - 169.2 = 35.6 -> Difficult
    expect(checkReadability("Happy pupils.").readabilityLabel).toBe("Difficult");
  });

  it("counts syllables in Cyrillic words", () => {
    expect(checkReadability("Молоко полезно.").syllables).toBeGreaterThan(0);
  });

  // The grade level of the word counter comes from here: it has to see the same sentences.
  it("does not end a sentence at an abbreviation or inside a number", () => {
    for (const [text, n] of [
      ["Mr. Brown went to the U.S. in 1999. He came back.", 2],
      ["It costs $5.99 at approx. 3 p.m. today.", 1],
      ["Version 3.5 kg. Dr. Smith, e.g. Tom.", 2],
    ] as const) {
      expect(checkReadability(text).sentences, text).toBe(n);
      expect(countWords(text).sentences, text).toBe(n);
      expect(checkReadability(text).syllables, text).toBe(countWords(text).syllables);
    }
    // "$5.99" and "3" are not words here: 6 words in 1 sentence.
    expect(checkReadability("It costs $5.99 at approx. 3 p.m. today.").avgWordsPerSentence).toBe(6);
    expect(checkReadability("naïve café résumé").syllables).toBe(7);
  });

  it("scores Russian with Oborneva's coefficients", () => {
    // 3 + 3 vowels; 2 words, 1 sentence: 206.835 - 1.3 * 2 - 60.1 * 3 = 23.9
    const r = checkReadability("Молоко полезно.");
    expect(r.syllables).toBe(6);
    expect(r.fleschScore).toBe(23.9);
  });

  // Regression: silent "-ed"/"-es" counted as syllables put this
  // at 68 syllables, Flesch 38.8 "Difficult", grade 10.9. By hand: 61 syllables.
  it("scores ordinary past-tense prose in the right band", () => {
    const r = checkReadability(
      "The committee reviewed the proposed changes and decided that most of them needed more work. Several members asked whether the updated rules applied to existing customers. The chairman promised to send detailed notes before the next meeting.",
    );
    expect(r.words).toBe(37);
    expect(r.sentences).toBe(3);
    // "Several" is 3 here; the dictionary allows 2 or 3.
    expect(r.syllables).toBe(61);
    // 206.835 - 1.015 * 37 / 3 - 84.6 * 61 / 37 = 54.8; 0.39 * 37 / 3 + 11.8 * 61 / 37 - 15.59 = 8.7
    expect(r.fleschScore).toBe(54.8);
    expect(r.readabilityLabel).toBe("Fairly Difficult");
    expect(r.band).toBe("fairly-difficult");
    expect(r.gradeLevel).toBe(8.7);
  });

  it("scores easy inflected text as easy", () => {
    const r = checkReadability(
      "She walked home and looked at the houses. He makes cakes and bakes pies. They jumped, laughed and played games.",
    );
    expect(r.fleschScore).toBe(100);
    expect(r.gradeLevel).toBe(0);
  });

  // "Hello" used to get 36.6 "Difficult", a list 0 "Very Difficult", numbers 100.
  it("gives no verdict below 30 words and does not count numbers as words", () => {
    expect(checkReadability("Hello").tooShort).toBe(true);
    const digits = checkReadability("123 456 789.");
    expect(digits.words).toBe(0);
    expect(digits.band).toBeNull();
    expect(digits.readabilityLabel).toBe("—");
    const thirty = checkReadability(`${"The cat sat on the mat. ".repeat(5)}Then it ran.`);
    expect(thirty.words).toBe(33);
    expect(thirty.tooShort).toBe(false);
  });

  it("ends a sentence at the end of a list line", () => {
    expect(checkReadability("Apples\nOranges\nBananas\nGrapes").sentences).toBe(4);
    expect(checkReadability("You need:\n- apples\n- pears\n- plums").sentences).toBe(4);
    expect(checkReadability("Title\n\nfirst paragraph\n\nsecond one").sentences).toBe(3);
    // A paragraph wrapped by hand stays one sentence.
    expect(
      checkReadability("The committee reviewed the\nproposed changes and,\nThen left.").sentences,
    ).toBe(1);
  });

  it("lists the sentences over 25 words with their place in the text", () => {
    const long = `Word ${"word ".repeat(29).trim()}.`;
    const text = `Short one here. ${long} Another short one.`;
    const r = checkReadability(text);
    expect(r.longSentences).toHaveLength(1);
    const [s] = r.longSentences;
    expect(s.words).toBe(30);
    expect(text.slice(s.start, s.end)).toBe(long.slice(0, -1));
    // Exactly 25 words is not long.
    expect(checkReadability(`${"word ".repeat(25).trim()}.`).longSentences).toEqual([]);
    // Ranges stay right after a list line break.
    const listed = `Intro\n${long}`;
    const [t] = checkReadability(listed).longSentences;
    expect(listed.slice(t.start, t.end)).toBe(long.slice(0, -1));
  });

  it("computes the English grade formulas (hand-calculated)", () => {
    // 2 sentences, 10 words, 52 letters; 3+ syllables: "beautiful" (3), "another" (3) = 2.
    // "Maria" is a name, not a complex word; it has 3 syllables, so SMOG counts it.
    const r = checkReadability("A beautiful garden grows here. Another flower blooms for Maria.");
    expect(r.words).toBe(10);
    expect(r.sentences).toBe(2);
    expect(r.letters).toBe(52);
    expect(r.longWords).toBe(3);
    // Fog = 0.4 * (5 + 100 * 2 / 10) = 10
    expect(r.gunningFog).toBe(10);
    // SMOG = 1.043 * sqrt(3 * 30 / 2) + 3.1291 = 10.125
    expect(r.smog).toBe(10.1);
    // CLI = 0.0588 * 520 - 0.296 * 20 - 15.8 = 8.856
    expect(r.colemanLiau).toBe(8.9);
    // ARI = 4.71 * 5.2 + 0.5 * 5 - 21.43 = 5.562
    expect(r.ari).toBe(5.6);
    expect(r.longWordShare).toBe(30);
  });

  it("does not count -ed, -es and -ing forms as complex words for Gunning Fog", () => {
    // de-cid-ed: "decide" is 2; in-ter-est-ing: "interest" is 3.
    const r = checkReadability("They decided. It is interesting.");
    expect(r.longWords).toBe(2);
    // Fog = 0.4 * (2.5 + 100 * 1 / 5) = 9
    expect(r.gunningFog).toBe(9);
  });

  it("leaves the English formulas out for Russian text and counts long words from 4 syllables", () => {
    const r = checkReadability("Мама мыла раму. Удивительная история произошла.");
    expect(r.language).toBe("ru");
    expect(r.gunningFog).toBeNull();
    expect(r.smog).toBeNull();
    expect(r.colemanLiau).toBeNull();
    expect(r.ari).toBeNull();
    expect(r.longWordSyllables).toBe(4);
    // у-ди-ви-тель-на-я (6), и-сто-ри-я (4), про-и-зо-шла (4)
    expect(r.longWords).toBe(3);
  });

  // і, ї, є used to be skipped as vowels: the Ukrainian sample had 13 syllables.
  it("counts Ukrainian vowels and marks Ukrainian text as approximate", () => {
    const r = checkReadability("Привіт, як справи? Це український текст для перевірки.");
    expect(r.syllables).toBe(16);
    expect(r.language).toBe("cyrillic");
    expect(checkReadability("Мама мыла раму.").language).toBe("ru");
  });

  it("lists the long words, most used first, with where they are", () => {
    const text =
      "Usually the committee met. The committee usually voted. Remarkably, Maria agreed. The committee left.";
    const r = checkReadability(text);
    expect(r.hardWords.map((w) => [w.word, w.count, w.syllables])).toEqual([
      ["committee", 3, 3],
      ["usually", 2, 4],
      ["remarkably", 1, 4],
      ["Maria", 1, 3],
    ]);
    expect(r.hardWordsDistinct).toBe(4);
    const usually = r.hardWords[1];
    // The first use is capitalised, the second is not: shown in lower case.
    expect(usually.at.map((at) => text.slice(at, at + usually.word.length))).toEqual([
      "Usually",
      "usually",
    ]);
    // Marks around a word are not part of it.
    const [remarkably] = r.hardWords.filter((w) => w.word === "remarkably");
    expect(text.slice(remarkably.at[0], remarkably.at[0] + 10)).toBe("Remarkably");
    expect(checkReadability("").hardWords).toEqual([]);
  });

  it("counts Russian long words from 4 syllables and caps the list", () => {
    const r = checkReadability("Удивительная история. История удивительная, история!");
    expect(r.hardWords.map((w) => [w.word, w.count])).toEqual([
      ["история", 3],
      ["удивительная", 2],
    ]);
    const many = Array.from({ length: 30 }, (_, i) => `beautiful${"a".repeat(i)}`).join(" ");
    const capped = checkReadability(many);
    expect(capped.hardWordsDistinct).toBe(30);
    expect(capped.hardWords).toHaveLength(20);
    const repeated = checkReadability("beautiful ".repeat(150));
    expect(repeated.hardWords[0].count).toBe(150);
    expect(repeated.hardWords[0].at).toHaveLength(100);
  });

  it("stays fast on a large text", () => {
    const text =
      "The committee reviewed the proposed changes.\nSeveral members asked why.\n".repeat(8000);
    const t0 = performance.now();
    const r = checkReadability(text);
    expect(r.sentences).toBe(16000);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});
