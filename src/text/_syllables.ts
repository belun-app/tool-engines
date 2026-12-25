/** Syllables of a word, shared by the word counter and the readability checker. */

/**
 * а е ё и о у ы э ю я and the Ukrainian and Belarusian є і ї, by code. Ў is a consonant
 * (a short "u" that never makes a syllable).
 */
const CYRILLIC_VOWELS = new Set([..."аеёиоуыэюяєії"].map((c) => c.charCodeAt(0)));
/** a e i o u y, by code. */
const LATIN_VOWELS = new Set([..."aeiouy"].map((c) => c.charCodeAt(0)));
/** a e o: two of them in a row are two syllables when the second one is accented ("Chloé"). */
const STRONG = new Set([..."aeo"].map((c) => c.charCodeAt(0)));
const LOWER_E = 101;
const LOWER_Y = 121;
/** The combining diaeresis. */
const DIAERESIS = 0x308;
/** Letters that have no decomposition, with the vowel they sound like. */
const SPECIAL = new Map([..."æaœoøoıi".matchAll(/(.)(.)/gu)].map((m) => [m[1], m[2]]));

interface Letter {
  /** Code of the plain letter under the accents. */
  base: number;
  diaeresis: boolean;
}

const letters = new Map<number, Letter | null>();

/** The plain letter of an accented Latin one; null for anything else. */
function accented(code: number): Letter | null {
  let letter = letters.get(code);
  if (letter === undefined) {
    const ch = String.fromCharCode(code);
    letter = null;
    if (/\p{Script=Latin}/u.test(ch)) {
      const plain = SPECIAL.get(ch) ?? ch;
      const parts = plain.normalize("NFD");
      letter = { base: parts.charCodeAt(0), diaeresis: parts.charCodeAt(1) === DIAERESIS };
    }
    letters.set(code, letter);
  }
  return letter;
}

/**
 * Where one vowel group of plain English letters holds two syllables. Each pattern ends
 * with the first vowel; the vowel after it opens a new syllable.
 */
const HIATUS: RegExp[] = [
  // "ra-di-o", "pre-mi-um", "ma-te-ri-al", not "-tion", "-cial", "mil-lion", "mar-riage".
  /[bdmpr]i(?=[aou])(?!age)/g,
  // "ra-ti-o", "port-fo-li-o".
  /[lt]i(?=os?$)/g,
  // "sci-ence", "so-ci-e-ty", "cli-ent", "qui-et" (but "an-cient", "ef-fi-cient").
  /^sci(?=e)|ci(?=ety)|^cli(?=en)|qui(?=et)/g,
  // "cre-ate", "re-act", "co-or-di-nate", "co-op-er-ate", "co-ex-ist".
  /^cre(?=at[eio])|^re(?=act)|^co(?=ord|oper|ex)/g,
  // "any-one", "every-one".
  /y(?=ones?$)/g,
  // "ob-vi-ous", "a-vi-a-tion", not "be-hav-ior".
  /vi(?=[aou])(?!ou?rs?$)/g,
  // "ex-pe-ri-ence", "va-ri-e-ty", "di-et": "ie" before n or t after a single consonant.
  /(?:^|[aeiou])[bdlmprv]i(?=e[nt])/g,
  // "ear-li-er", "ea-si-est": a comparative, in a word of two groups or more.
  /[aeiouy][^aeiouy]+i(?=e(?:rs?|st)$)/g,
  // "ac-tu-al", "si-tu-a-tion", not "qua", "gua".
  /[^qg]u(?=a)/g,
  // "in-flu-ence", "fu-el", not "que", "gue".
  /[^qg]u(?=e[nl])/g,
  // "vi-de-o", "the-o-ry", not "people", "jeopardy", "pigeon", "gorgeous", "George".
  /(?:^|[^aeiouycg])e(?=o)(?!op)|[cg]e(?=o[^unrp])/g,
  // "be-ing", "go-ing", "con-tin-u-ing" ("say-ing" is two already).
  /[aeiou](?=ings?$)/g,
  // "stu-dy-ing", "try-ing".
  /[^aeiou]y(?=i)/g,
];

/**
 * The first parts of compounds whose final "e" is silent: "some-thing", "home-work",
 * "safe-ty"; the rest has to hold a vowel ("timer" is two).
 */
const SILENT_E_PREFIX =
  /^(?:some|home|life|time|base|note|side|game|wide|fire|safe|file|wave|line|like|name|site|code|white|style)(?=[^aeiouy][a-z]*[aeiouy])|^someone/;
/** "ev-ery-thing", "ev-ery-where": the second "e" of "every" in a compound. */
const EVERY = /^every(?=[a-z])/;

/** Words the suffix rules below get wrong. */
const EXCEPTIONS = new Map([
  ["element", 3],
  ["elements", 3],
  ["vehement", 3],
  ["tenement", 3],
  ["business", 2],
  ["businesses", 3],
  ["embed", 2],
  ["argue", 2],
  ["argues", 2],
]);

/**
 * Cyrillic words have exactly as many syllables as vowels — that rule is taught in
 * Russian primary school and has no exceptions (Ukrainian and Belarusian follow it too,
 * with є, і, ї). Latin words are estimated: vowel groups, with the rules English spelling
 * needs ("asked" 1, "rules" 1, "table" 2, "radio" 3, "going" 2, "someone" 2). An accented
 * vowel is a vowel, never a silent one, and opens a syllable where the accent says so
 * ("naïve", "Chloé", "café"). Takes the word in lower case; parts joined by a hyphen or a
 * slash are counted on their own ("e-mail" 2).
 */
export function countSyllables(word: string): number {
  if (/[-‐‑–—/]/.test(word)) {
    let sum = 0;
    for (const part of word.split(/[-‐‑–—/]+/)) sum += countPart(part);
    return sum;
  }
  return countPart(word);
}

function countPart(word: string): number {
  // "e" followed by a combining accent is the same letter as "é".
  const w = /\p{M}/u.test(word) ? word.normalize("NFC") : word;
  let cyrillic = 0;
  /** The plain Latin letters of the word, accents dropped. */
  let plain = "";
  /** Whether each letter of `plain` carried an accent. */
  const accents: boolean[] = [];
  const diaereses: boolean[] = [];
  for (let i = 0; i < w.length; i++) {
    const code = w.charCodeAt(i);
    if (CYRILLIC_VOWELS.has(code)) {
      cyrillic++;
      continue;
    }
    let base = code;
    let diaeresis = false;
    if (code < 97 || code > 122) {
      const letter = code >= 0xc0 ? accented(code) : null;
      if (!letter) continue;
      ({ base, diaeresis } = letter);
    }
    plain += String.fromCharCode(base);
    accents.push(base !== code);
    diaereses.push(diaeresis);
  }
  if (cyrillic) return cyrillic;
  const n = plain.length;
  if (!n) return 0;
  const known = EXCEPTIONS.get(plain);
  if (known) return known;

  /** Letters that open a syllable of their own although a vowel stands before them. */
  const split = new Set<number>();
  if (!accents.includes(true)) {
    for (const re of HIATUS) {
      for (const m of plain.matchAll(re)) split.add(m.index + m[0].length);
    }
  }
  /** Letters that are not heard at all. */
  let silent = -1;
  const prefix = SILENT_E_PREFIX.exec(plain);
  if (prefix) silent = plain.startsWith("someone") ? 3 : prefix[0].length - 1;
  else if (EVERY.test(plain)) silent = 2;

  let count = 0;
  /** The plain vowel before this letter; 0 after a consonant. */
  let vowel = 0;
  /** Whether each letter is a vowel; a "y" before a vowel at the start or after one is not. */
  const isVowel: boolean[] = [];
  /** Whether the last vowel group is a syllable of its own (index of its first letter). */
  const opens: boolean[] = [];
  for (let i = 0; i < n; i++) {
    const base = plain.charCodeAt(i);
    let v = LATIN_VOWELS.has(base) && i !== silent;
    if (v && base === LOWER_Y && !accents[i] && i + 1 < n) {
      const next = plain.charCodeAt(i + 1);
      if (LATIN_VOWELS.has(next) && next !== LOWER_Y && (i === 0 || vowel !== 0)) v = false;
    }
    isVowel.push(v);
    if (!v) {
      vowel = 0;
      opens.push(false);
      continue;
    }
    const hiatus =
      vowel !== 0 &&
      (split.has(i) ||
        (plain.charCodeAt(i - 1) !== base || accents[i] !== accents[i - 1]
          ? diaereses[i] || (accents[i] && STRONG.has(base) && STRONG.has(vowel))
          : false));
    const alone = vowel === 0 || hiatus;
    opens.push(alone);
    if (alone) count++;
    vowel = base;
  }

  /** Whether letter i is a plain "e" that makes a vowel group of its own after a consonant. */
  const loneE = (i: number) =>
    i > 0 &&
    plain.charCodeAt(i) === LOWER_E &&
    !accents[i] &&
    opens[i] &&
    !isVowel[i - 1] &&
    (i + 1 >= n || !isVowel[i + 1]);
  /** The letters of `plain` with "j" for a consonant "y", for the suffix patterns. */
  const shape = [...plain].map((c, i) => (c === "y" && !isVowel[i] ? "j" : c)).join("");

  if (count > 1) {
    if (loneE(n - 1)) {
      // A final "e" is silent ("make"), except in "-ble", "-tle", "-tre" ("table", "centre").
      if (!/[^aeiouyl]le$|[^aeiouyr]re$/.test(shape)) count--;
    } else if (/[^aeiouy]e[sd]$/.test(shape) && loneE(n - 2)) {
      // "-es" and "-ed" add no syllable ("rules", "asked") except after the sounds they need
      // a vowel for ("boxes", "wanted") and in "-bles", "-dled", "hundred".
      const keep = shape.endsWith("s")
        ? /(?:[sxzcg]|ch|sh)es$|[^aeiouyl]les$|[^aeiouyr]res$/.test(shape)
        : /[td]ed$|[^aeiouyl]led$|[^aeiouyr]red$/.test(shape);
      if (!keep) count--;
    } else {
      // A silent "e" before a suffix: "state-ment", "safe-ly", "care-ful", "home-less".
      const m = /[aeiouy][^aeiouy]e(?:ly|ful(?:ly)?|less|ness|ments?)$/.exec(shape);
      if (m && loneE(m.index + 2)) count--;
    }
  }
  // "unique", "league", "cheque": a final "ue" after q or g is silent.
  if (count > 1 && /[qg]ues?$/.test(shape) && opens[n - (shape.endsWith("s") ? 3 : 2)]) count--;
  // "basically", "automatically": "-ically" is said "-ic-ly".
  if (count > 2 && shape.endsWith("ically")) count--;
  // "-ism", "spasm", "rhythm": the "m" after "s" or "th" is a syllable.
  if (/[aeiouy]sms?$|thms?$/.test(shape)) count++;
  // "idea", "area": a final "a" after "e".
  if (count > 1 && /[^aeiouy]eas?$/.test(shape) && !split.has(n - 1)) count++;
  // "didn't", "couldn't", "isn't".
  if (/[dstz]n['’]t(?![\p{L}])/u.test(w)) count++;
  return Math.max(1, count);
}
