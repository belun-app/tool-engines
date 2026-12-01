import { describe, expect, it } from "vitest";
import { countSyllables } from "./_syllables.js";

describe("countSyllables", () => {
  it.each([
    // A final "e" alone is silent, at least one syllable is left.
    ["make", 1],
    ["the", 1],
    ["rhythm", 1],
    ["any", 2],
    // A final "e" that belongs to a group is heard.
    ["coffee", 2],
    ["movie", 2],
    ["tree", 1],
    ["молоко", 3],
    ["ёж", 1],
    ["123", 0],
    ["日本", 0],
  ])("%s → %i", (word, n) => {
    expect(countSyllables(word)).toBe(n);
  });

  // Review finding: accented vowels were not vowels, "naïve café résumé" had 3 syllables.
  it.each([
    ["naïve", 2],
    ["café", 2],
    ["résumé", 3],
    ["chloé", 2],
    ["noël", 2],
    ["zoë", 2],
    ["león", 2],
    ["über", 2],
    ["für", 1],
    ["häuser", 2],
    ["où", 1],
    ["école", 2],
    ["cœur", 1],
    ["smörgåsbord", 3],
    ["pää", 1],
  ])("accented: %s → %i", (word, n) => {
    expect(countSyllables(word)).toBe(n);
    expect(countSyllables(word.normalize("NFD")), "decomposed").toBe(n);
  });

  it("takes an accented consonant for a consonant", () => {
    expect(countSyllables("mañana")).toBe(3);
    expect(countSyllables("straße")).toBe(1);
  });
});
