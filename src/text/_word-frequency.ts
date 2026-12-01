/**
 * Word-frequency lists for ranking spelling suggestions: how common a dictionary word is,
 * as a band from 0 (the commonest) up, each band half as frequent as the one before.
 *
 * File format: one line per band, the words of the band separated by spaces, in
 * alphabetical order (sorted words compress well). Band 0 holds words used 32 768 times per
 * million or more, band 15 words used once per million. A Russian word stands in the list
 * once, with ё when people write it that way (пошёл, but лет and небо).
 */

/** Frequency per million of the words on the first line. */
const TOP = 32768;

/** Key of a word: ё and е are one letter, the case stays. */
export const frequencyKey = (word: string): string => word.replace(/ё/g, "е").replace(/Ё/g, "Е");

/** The file for a map of word → uses per million words. */
export function formatFrequencies(perMillion: ReadonlyMap<string, number>): string {
  const bands: string[][] = [];
  for (const [word, f] of perMillion) {
    const band = Math.max(0, Math.ceil(Math.log2(TOP / f)));
    while (bands.length <= band) bands.push([]);
    bands[band].push(word);
  }
  return `${bands.map((words) => words.sort().join(" ")).join("\n")}\n`;
}

/** Word → band, from the text of a file. */
export function parseFrequencies(text: string): Map<string, number> {
  const out = new Map<string, number>();
  text
    .trimEnd()
    .split("\n")
    .forEach((line, band) => {
      for (const word of line.trim().split(" ")) if (word) out.set(word, band);
    });
  return out;
}
