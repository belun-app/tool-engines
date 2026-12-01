/** Syllables of a word, shared by the word counter and the readability checker. */

/** а е ё и о у ы э ю я, by code. */
const CYRILLIC_VOWELS = new Set([..."аеёиоуыэюя"].map((c) => c.charCodeAt(0)));
/** a e i o u y, by code. */
const LATIN_VOWELS = new Set([..."aeiouy"].map((c) => c.charCodeAt(0)));
/** a e o: two of them in a row are two syllables when the second one is accented ("Chloé"). */
const STRONG = new Set([..."aeo"].map((c) => c.charCodeAt(0)));
const LOWER_E = 101;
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
 * Cyrillic words have exactly as many syllables as vowels — that rule is taught in
 * Russian primary school and has no exceptions. Latin words are estimated by vowel
 * group, which is the usual approximation and is wrong for words like "cafe": a final "e" on
 * its own is taken for a silent one. An accented vowel is a vowel, never a silent one, and
 * opens a syllable where the accent says so ("naïve", "Chloé").
 * Takes the word in lower case.
 */
export function countSyllables(word: string): number {
  // "e" followed by a combining accent is the same letter as "é".
  const w = /\p{M}/u.test(word) ? word.normalize("NFC") : word;
  let cyrillic = 0;
  let count = 0;
  let sawLatin = false;
  let last = 0;
  /** The plain vowel before this letter; 0 after a consonant. */
  let vowel = 0;
  /** Whether the last letter is a vowel group of its own. */
  let alone = false;
  for (let i = 0; i < w.length; i++) {
    const code = w.charCodeAt(i);
    let base = code;
    let accent = false;
    let diaeresis = false;
    if (CYRILLIC_VOWELS.has(code)) {
      cyrillic++;
      continue;
    }
    if (code < 97 || code > 122) {
      const letter = code >= 0xc0 ? accented(code) : null;
      if (!letter) continue;
      ({ base, diaeresis } = letter);
      accent = base !== code;
    }
    sawLatin = true;
    if (!LATIN_VOWELS.has(base)) {
      vowel = 0;
      last = code;
      continue;
    }
    const hiatus =
      vowel !== 0 &&
      last !== code &&
      (diaeresis || (accent && STRONG.has(base) && STRONG.has(vowel)));
    alone = vowel === 0 || hiatus;
    if (alone) count++;
    vowel = base;
    last = code;
  }
  if (cyrillic) return cyrillic;
  if (!sawLatin) return 0;
  if (last === LOWER_E && alone && count > 1) count--;
  return Math.max(1, count);
}
