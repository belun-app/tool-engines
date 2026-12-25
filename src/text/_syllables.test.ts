import { describe, expect, it } from "vitest";
import { countSyllables } from "./_syllables.js";

describe("countSyllables", () => {
  it.each([
    // A final "e" alone is silent, at least one syllable is left.
    ["make", 1],
    ["the", 1],
    // "rhy-thm": the "m" after "th" is a syllable (CMU dictionary: R IH1 DH AH0 M).
    ["rhythm", 2],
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

  // Regression: accented vowels were not vowels, "naïve café résumé" had 3 syllables.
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

  // Regression: a silent "-ed" or "-es" was a syllable and a
  // final consonant + "le" was not, so ordinary English prose scored a band too hard.
  it.each([
    ["jumped walked asked looked played called moved used", 8],
    ["makes takes names rules notes games likes times", 8],
    ["table little people simple apple bottle middle single", 16],
  ])("%s → %i", (words, n) => {
    expect(words.split(" ").reduce((sum, w) => sum + countSyllables(w), 0)).toBe(n);
  });

  // Counts from the CMU Pronouncing Dictionary.
  it.each([
    // "-es" and "-ed" keep their vowel after the sounds that need it.
    ["houses", 2],
    ["boxes", 2],
    ["faces", 2],
    ["pages", 2],
    ["watches", 2],
    ["wishes", 2],
    ["wanted", 2],
    ["needed", 2],
    ["created", 3],
    ["decided", 3],
    ["reviewed", 2],
    ["proposed", 2],
    ["changes", 2],
    // A syllabic "l" or "r" after a consonant: "han-dled", "hun-dred", "cen-tre".
    ["hundred", 2],
    ["handled", 2],
    ["tables", 2],
    ["centre", 2],
    ["smiles", 1],
    // A "y" before a vowel is a consonant.
    ["eyes", 1],
    ["player", 2],
    ["beyond", 2],
    // Two vowels that are two syllables.
    ["radio", 3],
    ["video", 3],
    ["period", 3],
    ["idea", 3],
    ["area", 3],
    ["going", 2],
    ["being", 2],
    ["doing", 2],
    ["studying", 3],
    ["trying", 2],
    ["actual", 3],
    ["situation", 4],
    ["influence", 3],
    ["experience", 4],
    ["variety", 4],
    ["science", 2],
    ["society", 4],
    ["client", 2],
    ["quiet", 2],
    // A silent "e" inside a word.
    ["someone", 2],
    ["something", 2],
    ["everything", 3],
    ["everyone", 3],
    ["anyone", 3],
    ["statement", 2],
    ["lately", 2],
    ["careful", 2],
    ["useful", 2],
    ["homeless", 2],
    ["safety", 2],
    ["business", 2],
    // Endings said differently from their spelling.
    ["tourism", 3],
    ["unique", 2],
    ["league", 1],
    ["basically", 3],
    ["automatically", 5],
    ["didn't", 2],
    ["couldn't", 2],
    ["isn't", 2],
    // Parts of a hyphenated word are words of their own.
    ["e-mail", 2],
    ["state-of-the-art", 4],
  ])("dictionary: %s → %i", (word, n) => {
    expect(countSyllables(word)).toBe(n);
  });

  // 300 words of the site's own English pages (every sixth of the 1,800 most frequent, longer
  // than three letters), with the counts of the CMU Pronouncing Dictionary; "2/3" means the
  // dictionary has both. The old vowel-group count got 87% of the 2,000 most frequent right.
  it("agrees with the dictionary on at least 97% of common words", () => {
    const wrong: string[] = [];
    const pairs = DICTIONARY_SAMPLE.trim().split(/\s+/);
    for (const pair of pairs) {
      const [word, counts] = pair.split(":");
      const n = countSyllables(word);
      if (!counts.split("/").map(Number).includes(n)) wrong.push(`${word}: ${n}, not ${counts}`);
    }
    expect(pairs.length).toBe(300);
    expect(wrong.length, wrong.join("; ")).toBeLessThanOrEqual(9);
  });

  it("takes an accented consonant for a consonant", () => {
    expect(countSyllables("mañana")).toBe(3);
    expect(countSyllables("straße")).toBe(1);
  });
});

const DICTIONARY_SAMPLE = `
  class:1 label:2 rounded:2 option:2 table:2 section:2 file:1 page:1 question:2 what:1
  leading:2 relaxed:2 overflow:3 string:1 note:1 link:1 into:2 open:2 height:1 start:1
  collapse:2 cursor:2 format:2 break:1 error:2 numbers:2 path:1 example:3 slot:1
  layouts:2 round:1 back:1 about:2 side:1 letters:2 over:2 column:2 props:1 windows:2
  area:3 components:3 their:1 find:1 record:2 seconds:2 have:1 resolution:4 like:1
  gives:1 point:1 exact:2 angle:2 percent:2 mark:1 search:1 amount:2 wrong:1 these:1
  part:1 wheel:1 sound:1 light:1 look:1 voice:1 loan:1 shown:1 volume:2 play:1 audio:3
  will:1 plain:1 takes:1 sides:1 against:2 half:1 build:1 caption:2 bits:1 monthly:2
  sent:1 week:1 leaves:1 help:1 picker:2 load:1 extra:2 language:2 tone:1 github:2
  local:2 holds:1 dates:1 relative:3 make:1 would:1 entry:2 microsoft:3 emerald:2/3
  else:1 fast:1 payment:2 legend:2 added:2 worked:1 toggle:2 browsers:2 apple:2 sales:1
  ready:2 should:1 uploaded:3 ends:1 position:3 dead:1 stops:1 prefix:2 fits:1 undo:2
  happens:2 hide:1 history:2/3 checks:1 access:2 tile:1 dialog:3 hold:1 spacing:2 want:1
  diff:1 tests:1 baseline:2 working:2 chip:1 view:1 straight:1 decimals:3 angles:2
  computer:3 city:2 recommended:4 burn:1 char:1 extract:2 array:2 palette:2 builder:2
  radio:3 dots:1 reader:2 stored:1 measure:2 apply:2 know:1 honors:2 recording:3
  splitter:2 rounding:2 terms:1 flags:1 puts:1 opening:3 meaning:2 weighted:2 alone:2
  symbol:2 thumbnail:2 player:2 phones:1 tiles:1 drift:1 dashes:2 scanned:1 tree:1
  printed:2 cases:2 passwords:2 skip:1 throw:1 came:1 quarter:2 documents:3 cash:1
  reduced:2 issues:2 lengths:1 editor:3 costs:1 pauses:2 covered:2 covers:2 trainer:2
  reverser:3 article:3 cubic:2 screens:1 storage:2 handle:2 winner:2 appear:2 indent:2
  money:2 principal:3 reduce:2 busy:2 bookmarks:2 converting:3 thousand:2 scientific:4
  thresholds:2 edges:2 speaking:2 host:1 rectangle:3 fancy:2 blur:1 tested:2 menu:2
  bigger:2 elements:3 internet:3 matching:2 grades:1 native:2 fewer:2 stores:1 knockout:2
  hyphen:2 eight:1 trimester:3 loading:2 compression:3 translator:3 said:1 agree:2
  anyone:3 neither:2 fertile:2 fills:1 today:2 release:2 orientation:5 bulk:1 quote:1
  signed:1 disallow:3 submit:2 exists:2 ignored:2 reversed:2 personal:3 being:2 alpha:2
  higher:2 along:2 norm:1 story:2 suggestion:3 restore:2 rendered:2 compares:2 positive:3
  schema:2 signs:1 curly:2 animated:4 defaults:2 damaged:2 duplicates:3 indentation:4
  deviation:4 updates:2 widths:1 suits:1 clicking:2 modules:2 design:2 directions:3
  contains:2 discord:2 prizes:2 semi:2 entirely:4 correctly:3 sine:1 signatures:3 rooms:1
  motion:2 idle:2 possible:3 passages:3 soon:1 separators:4 convention:3 sorted:2
  execute:3 luhn:1 batch:1 advice:2 resting:2 escape:2
`;
