/**
 * Joining the forms of one word: English plurals by rule, any form with a dictionary.
 */

import { type StemLookup, chooseStems } from "../text/_unique-words.js";

/** Words that look like the plural of another word and are not (or mean something else). */
const NOT_PLURALS = new Set(
  `news goods means customs arms physics economics politics mathematics ethics athletics series
   species woods looks works glasses spectacles thanks greens always perhaps besides sometimes`
    .trim()
    .split(/s+/),
);

const IRREGULAR: Readonly<Record<string, string>> = {
  men: "man",
  women: "woman",
  children: "child",
  feet: "foot",
  teeth: "tooth",
  mice: "mouse",
  wives: "wife",
  knives: "knife",
  lives: "life",
  leaves: "leaf",
  shelves: "shelf",
  halves: "half",
  wolves: "wolf",
  criteria: "criterion",
  analyses: "analysis",
  crises: "crisis",
};

/**
 * The singular of an English word, if it is in the same text. Nothing is guessed: "products"
 * joins "product" only when the text has both, so a wrong stem never reaches the picture.
 */
export function singularIn(word: string, has: (w: string) => boolean): string | null {
  const w = word.replace(/’/g, "'");
  if (w.endsWith("'s") && w.length > 3) {
    const base = w.slice(0, -2);
    if (has(base)) return base;
  }
  if (w.length < 4 || NOT_PLURALS.has(w) || !/^[a-z'-]+$/.test(w)) return null;
  const irregular = IRREGULAR[w];
  if (irregular && has(irregular)) return irregular;
  if (!w.endsWith("s") || /(?:ss|us|is)$/.test(w)) return null;
  if (w.endsWith("ies") && w.length > 4 && has(`${w.slice(0, -3)}y`)) return `${w.slice(0, -3)}y`;
  if (/(?:s|x|z|ch|sh|o)es$/.test(w) && has(w.slice(0, -2))) return w.slice(0, -2);
  return has(w.slice(0, -1)) ? w.slice(0, -1) : null;
}

/** Word → the word it is counted under; words that stand for themselves are not listed. */
export function pluralMap(counts: ReadonlyMap<string, number>): Map<string, string> {
  const map = new Map<string, string>();
  const has = (w: string) => counts.has(w);
  for (const word of counts.keys()) {
    const single = singularIn(word, has);
    if (single && single !== word) map.set(word, single);
  }
  // products' → product's → product: follow the chain to its end.
  for (const [word, target] of map) {
    let end = target;
    for (let i = 0; i < 3; i++) {
      const next = map.get(end);
      if (!next || next === word) break;
      end = next;
    }
    map.set(word, end);
  }
  return map;
}

/** Word → dictionary word, the one that covers most of this text when there is a choice. */
export function stemMap(
  counts: ReadonlyMap<string, number>,
  stems: StemLookup,
): Map<string, string> {
  return chooseStems(counts, stems);
}
