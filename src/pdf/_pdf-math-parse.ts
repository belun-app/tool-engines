/**
 * The 2-D layout of a formula as a tree: `parseMath(words, bars)` on the words of one equation or
 * atom, with the bars of its fractions, roots and overlines (_pdf-page.ts `findBars`).
 *
 * The parse works on glyphs, since one word of the page can hold a base, its exponent and the
 * numerator of a fraction drawn after it. Each step is a sort and a sweep, in the order of the
 * design, and each group of glyphs it sets apart is parsed again by the same steps (the regions
 * of Zanibbi, Blostein and Cordy's baseline structure tree):
 *
 * 1. **Delimiter stacks.** Pieces of tall delimiters (U+239B–23B3) at one x, from a top piece to
 *    a bottom piece, are one delimiter; the pieces of `∫` one operator. Bars `|` `‖` whose ink is
 *    known, at one x, each touching the next, are one tall bar.
 * 2. **Bars**, widest first. The glyphs inside a fraction bar's extent above it are its
 *    numerator, those under it its denominator, up to another fraction's part (`partUpTo`: two
 *    fractions one over the other); in a whole row (`whole`), a bar with one part only refuses
 *    the row. A radical bar's are the body of the `√` whose right end meets its left
 *    end, and the glyphs of a script's size over the left of the `√` its index. An overline's are
 *    its base.
 * 3. **Fences.** A tall delimiter and the next of the same height that closes it hold what lies
 *    between them, on their height; a delimiter with no partner (a case brace) what lies on its
 *    side. Two tall bars `|` with nothing between them are one `‖`: a fence has a body. Inside a
 *    fence, lines of glyphs of its full size one under another are a grid, cut into columns at
 *    gaps of COL_STRIP_EM (of cases, only where every line has text on both sides: a condition
 *    is one cell, `mergeConditions`); two lines of one column are a stack without a bar.
 * 4. **Accents**: a spacing accent over a glyph within ACCENT_GAP of its baseline.
 * 5. **Limits**: the line nearest over or under a large operator (∑, ∫, ⋃: Unicode's class L) or
 *    an operator name that takes limits (lim, max), centred on it within `tolX` (of an operator
 *    whose ink is known, the upper one right and the lower one left by up to LIMIT_SLANT_EM); the
 *    line of the nearest glyph the reader did not mark, with its scripts; of a line that runs
 *    under a second operator too, the widest stretch centred on this one.
 * 6. **Main baseline**: the baseline that carries the most width among the glyphs the reader did
 *    not mark as scripts, of the group's full size (`smallOf`); a large operator stands on it
 *    wherever its origin is (the origin of a glyph of an extension font is at its top: M4).
 * 7. **Scripts.** A glyph or group off the main baseline is a script of the item to its left on
 *    it: superscript above the baseline, subscript under it, when the reader marked it, or it is
 *    set at most SCRIPT_SIZE_SHARE of the group's size. Over or under an item that takes no
 *    limits, or left of every item, it is not read: the parse fails; a script cut into the right
 *    half of an operator whose ink is known is its script (`cutIn`). A script is read with all
 *    its glyphs as marked.
 * 8. **Rows.** The items of the main baseline left to right; an operator's operand is what
 *    follows it up to the next relation sign (Unicode's class R); glyphs with no structure
 *    between them are runs, cut where the slant of their letters changes.
 *
 * The tree is then held to M2 and M3 (_pdf-invariants.ts). Whatever fails returns null: the
 * formula is written line by line. Nothing is guessed.
 */

import { type Box, LIMIT_SLANT_EM, TOL_X_EM, centreX } from "./_pdf-geom.js";
import { INK_SLACK_EM, checkLeaves, checkNode } from "./_pdf-invariants.js";
import { COL_STRIP_EM } from "./_pdf-lattice.js";
import {
  BAR_PIECES,
  CLOSES,
  LIMIT_NAMES,
  type MathNode,
  Memo,
  OPENS,
  OPERATOR_NAMES,
  PIECES,
  childNodes,
  glyphBox,
  glyphsOf,
  isNary,
  isRelation,
  summaryOf,
} from "./_pdf-math.js";
import { DEFAULT_STEP_EM } from "./_pdf-model.js";
import { ACCENT_GAP, type Bar, type Glyph, type InkBox, type Word, inkHangs } from "./_pdf-page.js";
import {
  SCRIPT_OF_SCRIPT_SHARE,
  SCRIPT_SIZE_SHARE,
  SHIFT_MAX_EM,
  SHIFT_MIN_EM,
} from "./_pdf-scripts.js";
import { COMBINING_OF, isCombining } from "./_pdf-words.js";

/** A part of a formula being parsed: a glyph, a sign, or a node already built. */
interface Item {
  kind: "glyph" | "op" | "delim" | "mark" | "node";
  /** Of a glyph, an operator, a delimiter or a mark: its glyphs (a glyph's marks after it). */
  glyphs: Glyph[];
  /** Of a node, and of an operator once its limits are found. */
  node: MathNode | null;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Baseline of a glyph or a mark; NaN for the others. */
  y: number;
  /** Every glyph of it is marked a script by the reader (`style.vert`). */
  script: boolean;
  /** A glyph's or a mark's character, an operator's, a delimiter's. */
  char: string;
  /** Of an operator: its limits over and under it. */
  lower?: MathNode | null;
  upper?: MathNode | null;
  /** Of a delimiter. */
  opens?: boolean;
  closes?: boolean;
}

interface Ctx {
  /** The median size of the formula's glyphs, points. */
  em: number;
  /**
   * The size of the line the formula stands in, points: an atom's host line's (`parseMath`'s
   * `lineEm`), at least `em`.
   */
  lineEm: number;
  /** Two x positions closer than this are one (TOL_X_EM). */
  tol: number;
  /** Two baselines closer than this are one (SHIFT_MIN_EM: less is no script). */
  shift: number;
  /** The word of each glyph. */
  wordOf: Map<Glyph, Word>;
  /** The ink of the glyphs whose font's metrics give it (`PageContent.inks`), by glyph id. */
  inks: ReadonlyMap<number, InkBox>;
  /** The words are a whole display row (`parseMath`'s `whole`). */
  whole: boolean;
  /** How many groups the one being read is nested in (`group`, bounded by MATH_DEPTH_MAX). */
  depth: number;
}

/**
 * The bound of a formula's depth, two counts under one value; past either the formula is refused
 * and written as its words. `group` counts how many groups the one being read is nested in
 * (fences, parts of fractions, scripts, limits, cells); `nodeItem`, `operands` and the check of
 * the finished tree in `parseOnce` count the levels of a tree. Each level is a few calls on the
 * stack of the parse and of every writer, so a row of thousands of nested delimiters would end
 * the stack and fail the whole document (work bound). A nesting costs one level or two: 63 bare
 * fractions or exponents nested in each other are read, but a fraction in a sum (`a + \frac{…}{y}`)
 * is a row and a fraction, so about 32 of those nest; real formulas (continued fractions, nested
 * radicals) reach about ten.
 */
export const MATH_DEPTH_MAX = 64;

/**
 * The parse cannot go on: the formula is not read. One value, thrown and caught inside
 * `parseMath`: a refusal is an answer, not an error, and an `Error` built for each one cost its
 * stack. `why` names the refusal where it is thrown.
 */
const REFUSED: unique symbol = Symbol("refused");

const refuse = (_why: string): never => {
  throw REFUSED;
};

/** The delimiters (`OPENS`, `CLOSES`) that only open, and only close: a row that leaves one open goes on (`rowsOf`). */
export const OPENS_ONLY: ReadonlySet<string> = new Set([...OPENS].filter((c) => !CLOSES.has(c)));
export const CLOSES_ONLY: ReadonlySet<string> = new Set([...CLOSES].filter((c) => !OPENS.has(c)));
const PARTNER: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  "⌈": "⌉",
  "⌊": "⌋",
  "|": "|",
  "‖": "‖",
  "⟨": "⟩",
};

const RADICALS = new Set(["√", "∛", "∜"]);
const NO_INKS: ReadonlyMap<number, InkBox> = new Map();
const LETTER = /\p{L}/u;
/** Mathematical Alphanumeric Symbols: their style is in their code, not their font. */
const isMathLetter = (c: string) => {
  const code = c.codePointAt(0) ?? 0;
  return code >= 0x1d400 && code <= 0x1d7ff;
};
const isMark = (c: string) => COMBINING_OF.has(c) || isCombining(c);

/**
 * The tree of the formula drawn by `words`, with the bars among `bars` that lie in it; null when
 * a step finds no reading or the tree breaks M2 or M3. `whole`: the words are a whole row of a
 * display (`mathZones`), not an atom of a line of text, and a fraction bar of theirs with one part
 * only refuses them (`applyBars`). `lineEm`: the size of the line of text the formula stands in
 * (an atom's), when it is larger than the formula's own median size (`smallOf`); 0 for none.
 */
export function parseMath(
  words: readonly Word[],
  bars: readonly Bar[],
  inks: ReadonlyMap<number, InkBox> = NO_INKS,
  whole = false,
  lineEm = 0,
): MathNode | null {
  // Words with no inks given (the default) are parsed each time: a memo under the one default map
  // would keep their parses for the life of the process.
  if (inks === NO_INKS) return parseOnce(words, bars, inks, whole, lineEm);
  // One parse a set of words: a formula is read again from the same words and bars on every cut
  // of its page, and a row that is one atom and nothing else is the atom.
  let memo = parsed.get(inks);
  if (!memo) {
    memo = new Map();
    parsed.set(inks, memo);
  }
  const key = `${whole ? "W" : ""}${lineEm}:${parseKey(words, bars)}`;
  const known = memo.get(key);
  if (known !== undefined) return known;
  const node = parseOnce(words, bars, inks, whole, lineEm);
  memo.set(key, node);
  return node;
}

/**
 * The parses of a page, by the words and bars read (`parseKey`); a page's inks are its own map
 * (`PageContent.inks`), so the parses go with the page.
 */
const parsed = new WeakMap<ReadonlyMap<number, InkBox>, Map<string, MathNode | null>>();
const wordIds = new WeakMap<Word, number>();
let nextWordId = 0;

/** The words, by identity, and the bars, by place, that a parse reads. */
function parseKey(words: readonly Word[], bars: readonly Bar[]): string {
  let key = "";
  for (const w of words) {
    let id = wordIds.get(w);
    if (id === undefined) {
      id = nextWordId++;
      wordIds.set(w, id);
    }
    key += `${id},`;
  }
  for (const b of bars) key += `|${b.kind}:${b.box.x0},${b.box.y0},${b.box.x1},${b.box.y1}`;
  return key;
}

function parseOnce(
  words: readonly Word[],
  bars: readonly Bar[],
  inks: ReadonlyMap<number, InkBox>,
  whole: boolean,
  lineEm: number,
): MathNode | null {
  const wordOf = new Map<Glyph, Word>();
  const sizes: number[] = [];
  for (const w of words)
    for (const g of w.glyphs)
      if (g.c.trim() !== "") {
        wordOf.set(g, w);
        sizes.push(g.style.size);
      }
  if (sizes.length === 0) return null;
  sizes.sort((a, b) => a - b);
  const em = sizes[sizes.length >> 1];
  const ctx: Ctx = {
    em,
    lineEm: Math.max(em, lineEm),
    tol: TOL_X_EM * em,
    shift: SHIFT_MIN_EM * em,
    wordOf,
    inks,
    whole,
    depth: 0,
  };
  let node: MathNode;
  try {
    let items = glyphItems(words, ctx);
    const box = bounds(items);
    items = operatorNames(stacks(composedSigns(items, ctx), ctx), ctx);
    // The bars of the formula: over its extent, and at most ACCENT_GAP over its top (an
    // overline, or a radical bar whose sign is not among the words: the parse then refuses).
    const own = bars.filter(
      (b) =>
        b.box.x1 > box.x0 &&
        b.box.x0 < box.x1 &&
        b.box.y0 >= box.y0 - ACCENT_GAP * em &&
        b.box.y0 <= box.y1,
    );
    node = group(items, own, ctx, false);
    if (tallerThan(node, MATH_DEPTH_MAX)) refuse("a tree deeper than MATH_DEPTH_MAX");
  } catch (e) {
    if (e === REFUSED) return null;
    throw e;
  }
  const kept = words.map((w) => ({ ...w, glyphs: w.glyphs.filter((g) => g.c.trim() !== "") }));
  if (checkLeaves(node, kept).length > 0 || checkNode(node).length > 0) return null;
  return node;
}

/* ------------------------------------------------------------------ *
 * Items
 * ------------------------------------------------------------------ */

function bounds(items: readonly { x0: number; x1: number; y0: number; y1: number }[]): Box {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const b of items) {
    x0 = Math.min(x0, b.x0);
    y0 = Math.min(y0, b.y0);
    x1 = Math.max(x1, b.x1);
    y1 = Math.max(y1, b.y1);
  }
  return { x0, y0, x1, y1 };
}

/** One item per glyph; a combining mark goes with the glyph before it in its word. */
function glyphItems(words: readonly Word[], ctx: Ctx): Item[] {
  const out: Item[] = [];
  for (const w of words) {
    let last: Item | null = null;
    for (const g of w.glyphs) {
      if (!ctx.wordOf.has(g)) continue;
      if (last && isCombining(g.c)) {
        last.glyphs.push(g);
        continue;
      }
      const b = glyphBox(g);
      // A glyph whose ink is known stands where its ink is. One whose ink reaches under its origin
      // past a text descent and not over it hangs (`inkHangs`: TeX's big operators, delimiters
      // and radicals hang from an origin at their top): it has no baseline, and stands on a line
      // its ink meets, as a stack of pieces does. A delimiter taller than a line of its size is a
      // tall one (`\big(` … `\Bigg(`: one glyph of the extension font), as a stack of pieces is.
      const ink = ctx.inks.get(g.id);
      if (ink) {
        b.y0 = ink.top;
        b.y1 = ink.bottom;
      }
      const hangs = ink !== undefined && inkHangs(g, ink);
      const tall =
        ink !== undefined &&
        (OPENS.has(g.c) || CLOSES.has(g.c)) &&
        ink.bottom - ink.top > glyphBox(g).y1 - glyphBox(g).y0;
      last = {
        kind: tall ? "delim" : isNary(g.c) ? "op" : isMark(g.c) ? "mark" : "glyph",
        glyphs: [g],
        node: null,
        x0: b.x0,
        x1: b.x1,
        y0: b.y0,
        y1: b.y1,
        y: hangs ? Number.NaN : g.y,
        script: g.style.vert !== "",
        char: g.c,
        ...(tall ? { opens: OPENS.has(g.c), closes: CLOSES.has(g.c) } : {}),
      };
      out.push(last);
    }
  }
  return out;
}

/**
 * Signs TeX draws as one sign over another, by its own definitions in
 * plain TeX: `\cong` is `∼` over `=`, `\doteq` is `.` over `=`. Nothing else is composed.
 */
const COMPOSED: ReadonlyMap<string, string> = new Map([
  ["∼", "≅"],
  [".", "≐"],
]);

/**
 * How far over the baseline of `=` the baseline of the sign set over it stands at most, em: the
 * `∼` of `\cong` stands 4.0–4.1 pt over its `=` at 11 pt, 0.37 em (arxiv-2611.19326 p4, p10).
 */
export const COMPOSED_RISE_EM = 0.5;

/**
 * A sign of two signs (`COMPOSED`): the upper one centred over an `=` within tolX, its baseline
 * over the `=`'s by at most COMPOSED_RISE_EM, is one relation, its glyphs both
 * (arxiv-2611.19326 p4, `G ≅ K₁ ∨ (H ∪ (n − n_k)K₁)`: read apart, the `∼` stood over an item
 * without limits and the formula was refused).
 */
function composedSigns(items: Item[], ctx: Ctx): Item[] {
  const eqs = items.filter((it) => it.kind === "glyph" && it.char === "=");
  if (eqs.length === 0) return items;
  const gone = new Set<Item>();
  const made = new Map<Item, Item>();
  for (const eq of eqs) {
    const top = items.find(
      (it) =>
        it.kind === "glyph" &&
        COMPOSED.has(it.char) &&
        !gone.has(it) &&
        Math.abs(centreX(it) - centreX(eq)) <= ctx.tol &&
        it.y < eq.y &&
        eq.y - it.y <= COMPOSED_RISE_EM * ctx.em,
    );
    if (!top) continue;
    gone.add(top);
    made.set(eq, {
      ...eq,
      ...bounds([eq, top]),
      glyphs: [...eq.glyphs, ...top.glyphs],
      char: COMPOSED.get(top.char) as string,
    });
  }
  if (made.size === 0) return items;
  return items.filter((it) => !gone.has(it)).map((it) => made.get(it) ?? it);
}

/**
 * How many levels a tree has, a run one. Kept a node: an item made of a node is taken into the
 * next one built, so a tree grows one level a step without a nested `group` (a fence around a
 * fence around …).
 */
const heights = new Memo<MathNode, number>();
function heightOf(n: MathNode): number {
  let h = heights.get(n);
  if (h === undefined) {
    h = 1;
    for (const c of childNodes(n)) h = Math.max(h, 1 + heightOf(c));
    heights.set(n, h);
  }
  return h;
}

/**
 * Whether a tree has more than `max` levels, by a walk with its own stack: the check of a finished
 * tree, whatever built it, before any writer walks it a call a level.
 */
function tallerThan(root: MathNode, max: number): boolean {
  const stack: Array<[MathNode, number]> = [[root, 1]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [n, level] = top;
    if (level > max) return true;
    for (const c of childNodes(n)) stack.push([c, level + 1]);
  }
  return false;
}

/**
 * An item that is a node already built, with the box of its glyphs and of the bars in it. A node
 * more than MATH_DEPTH_MAX levels deep is refused, as a group nested that deep is: every walk of a
 * tree is a call a level.
 */
function nodeItem(node: MathNode, extra: readonly Box[] = []): Item {
  if (heightOf(node) > MATH_DEPTH_MAX) refuse("a tree deeper than MATH_DEPTH_MAX");
  const own = summaryOf(node);
  const b = bounds([own, ...extra]);
  const script = own.count > 0 && own.allVert;
  return { kind: "node", glyphs: [], node, ...b, y: Number.NaN, script, char: "" };
}

const isLeaf = (it: Item) => it.kind === "glyph" || it.kind === "mark";

/**
 * An item on a baseline: a glyph that does not hang, or an accent over one (it keeps its base's
 * baseline): `M̃` of `‖M̃_{a|x}‖` is a glyph of its group's full size, which the main baseline is
 * read among (arxiv-2611.21759 (A11), whose only unmarked glyph besides it
 * is the `|` of its subscript).
 */
const onBaseline = (it: Item) =>
  (it.kind === "glyph" || (it.kind === "node" && it.node?.t === "accent")) && !Number.isNaN(it.y);

/** The height an item stands at: a glyph's baseline, the middle of anything else. */
const levelY = (it: Item) => (Number.isNaN(it.y) ? (it.y0 + it.y1) / 2 : it.y);

/**
 * The largest size of the glyphs of an item that the reader did not mark (0 when it marked them
 * all): a glyph it marked carries its host's size (`classifyScripts`), so only these are compared.
 */
function ownSize(it: Item): number {
  const gs = it.kind === "node" && it.node ? glyphsOf(it.node) : it.glyphs;
  let size = 0;
  for (const g of gs) if (g.style.vert === "" && g.style.size > size) size = g.style.size;
  return size;
}

/**
 * The size of a group's text: the largest size the reader did not mark of its items that have a
 * baseline (a glyph that hangs has none). A delimiter's size is its fence's, not the text's: Word
 * sets a taller parenthesis in a larger size of the text font, 15 pt around 12 pt letters
 * (nist-sp800-38d p20, `(V_i >> 1) ⊕ R` of a case of `V_{i+1}`).
 */
function textSize(items: readonly Item[]): number {
  let top = 0;
  for (const it of items)
    if (onBaseline(it) && !OPENS.has(it.char) && !CLOSES.has(it.char))
      top = Math.max(top, ownSize(it));
  return top;
}

/**
 * Which items of a group are set at a script's size: the glyphs of it the
 * reader did not mark at most SCRIPT_SIZE_SHARE of its text's size (`textSize`), the reader's own
 * test of a script. It gives a run a host only when the host stands beside it (`BESIDE_EM`), so a
 * script after a sibling script set in another font, or after a script of the script, stays
 * unmarked: `(0,1)` in `‖Z₀‖²_{L²(0,1)}` (7.5 pt, arxiv-2611.24756 p2), `|` in `M_{a|x}` and the
 * parentheses of `r^{(x)}_{∞,τ}` (8 pt beside 7.5 pt letters, arxiv-2611.21759 p2). A group
 * whose text is itself at a script's size of the line the formula stands in (`lineEm`: a part of
 * a fraction set in a line) has its scripts at SCRIPT_OF_SCRIPT_SHARE of it: Word's `k²` of an
 * inline `1/k²`, 7 pt over 6 pt beside 10 pt text (word-eq3-cambria-2col p2).
 */
function smallOf(items: readonly Item[], lineEm: number): (it: Item) => boolean {
  const top = textSize(items);
  const share =
    top > 0 && top <= SCRIPT_SIZE_SHARE * lineEm ? SCRIPT_OF_SCRIPT_SHARE : SCRIPT_SIZE_SHARE;
  return (it) => {
    const size = ownSize(it);
    return size > 0 && size <= share * top;
  };
}

/**
 * Step 1, bars of pieces: glyphs `|` `‖` `∥` whose ink is known, at one x
 * within tolX, each one's ink meeting the next one's (a gap of tolX at most), two or more, are one
 * tall bar. CMEX's `vextendsingle` (0x0C, ink −0.621 … 0.021 em) is read as `|`, and a `\left|`
 * of TeX is drawn as a column of them (arxiv-2611.21759 p2 (1), `‖M_{a|x} − M̃_{a|x}‖₂ ≤ τ`).
 * Pieces whose ink is not known are left as they are.
 */
function barStacks(items: Item[], ctx: Ctx): Item[] {
  const pieces = items.filter(
    (it) =>
      (it.kind === "glyph" || it.kind === "delim") &&
      BAR_PIECES.has(it.char) &&
      it.glyphs.every((g) => ctx.inks.has(g.id)),
  );
  if (pieces.length < 2) return items;
  const columns: Item[][] = [];
  for (const p of [...pieces].sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0)) {
    const col = columns.find((c) => c[0].char === p.char && Math.abs(c[0].x0 - p.x0) <= ctx.tol);
    if (col) col.push(p);
    else columns.push([p]);
  }
  const taken = new Set<Item>();
  const out: Item[] = [];
  for (const col of columns) {
    col.sort((a, b) => a.y0 - b.y0);
    let cur: Item[] = [];
    const close = () => {
      if (cur.length >= 2) {
        const b = bounds(cur);
        out.push({
          kind: "delim",
          glyphs: cur.flatMap((p) => p.glyphs),
          node: null,
          ...b,
          y: Number.NaN,
          script: cur.every((p) => p.script),
          char: BAR_PIECES.get(cur[0].char) as string,
          opens: true,
          closes: true,
        });
        for (const p of cur) taken.add(p);
      }
      cur = [];
    };
    for (const p of col) {
      if (cur.length > 0 && p.y0 - cur[cur.length - 1].y1 > ctx.tol) close();
      cur.push(p);
    }
    close();
  }
  return out.length ? [...items.filter((it) => !taken.has(it)), ...out] : items;
}

/** Step 1: the pieces of a tall delimiter, from its top piece to its bottom piece, are one item. */
function stacks(all: Item[], ctx: Ctx): Item[] {
  const items = barStacks(all, ctx);
  const pieces = items.filter((it) => it.kind === "glyph" && PIECES.has(it.char));
  if (pieces.length === 0) return items;
  const taken = new Set<Item>();
  const out: Item[] = [];
  // Columns of pieces: one x within tolX, in y order.
  const byX = [...pieces].sort((a, b) => a.x0 - b.x0 || levelY(a) - levelY(b));
  const columns: Item[][] = [];
  for (const p of byX) {
    const col = columns.find((c) => Math.abs(c[0].x0 - p.x0) <= ctx.tol);
    if (col) col.push(p);
    else columns.push([p]);
  }
  for (const col of columns) {
    col.sort((a, b) => levelY(a) - levelY(b));
    let cur: Item[] = [];
    const close = () => {
      if (cur.length) out.push(delimiter(cur, ctx));
      for (const p of cur) taken.add(p);
      cur = [];
    };
    for (const p of col) {
      const at = (PIECES.get(p.char) as { at: string }).at;
      if (at === "top") close();
      cur.push(p);
      if (at === "bottom") close();
    }
    close();
  }
  return [...items.filter((it) => !taken.has(it)), ...out];
}

/** The item of one stack of pieces: the delimiter it draws, or the operator ∫. */
function delimiter(pieces: Item[], ctx: Ctx): Item {
  const info = pieces.map((p) => PIECES.get(p.char) as { of: string; at: string });
  const ends = info.filter((i) => i.at !== "ext" && i.at !== "mid");
  let char = ends.length ? ends[0].of : info[0].of === "{}" ? "|" : info[0].of;
  const top = info[0].at === "top";
  const bottom = info[info.length - 1].at === "bottom";
  if (char === "[" && !bottom) char = "⌈";
  if (char === "[" && !top) char = "⌊";
  if (char === "]" && !bottom) char = "⌉";
  if (char === "]" && !top) char = "⌋";
  const b = bounds(pieces);
  // The ends of a stack reach at most an em past the origins of its end pieces: an end piece is
  // under an em tall (CMEX10's 0.9), its origin at its top (TeX) or its foot (OpenType). Where
  // the ink of every piece is known, the stack is its ink.
  const ys = pieces.map(levelY);
  const inked = pieces.every((p) => p.glyphs.every((g) => ctx.inks.has(g.id)));
  const item: Item = {
    kind: char === "∫" ? "op" : "delim",
    glyphs: pieces.flatMap((p) => p.glyphs),
    node: null,
    x0: b.x0,
    x1: b.x1,
    y0: inked ? b.y0 : Math.min(...ys) - ctx.em,
    y1: inked ? b.y1 : Math.max(...ys) + ctx.em,
    y: Number.NaN,
    script: pieces.every((p) => p.script),
    char,
    opens: OPENS.has(char),
    closes: CLOSES.has(char),
  };
  return item;
}

/**
 * Operator names (`OPERATOR_NAMES`): their upright letters, one word, are one item, an operator
 * when the name takes limits (lim, max), else a glyph, so that a script after it is the name's
 * and not its last letter's (word-eq1-calibri p5 (27), `log₂(𝑥𝑦)` had the base `g`). A name ends
 * at a letter of the Mathematical Alphanumeric Symbols (`sin𝑥`, set as one word by Word).
 */
function operatorNames(items: Item[], ctx: Ctx): Item[] {
  const byWord = new Map<Word, Item[]>();
  for (const it of items)
    if (it.kind === "glyph" && it.glyphs.length === 1) {
      const w = ctx.wordOf.get(it.glyphs[0]) as Word;
      const list = byWord.get(w);
      if (list) list.push(it);
      else byWord.set(w, [it]);
    }
  const merged = new Map<Item, Item>();
  for (const list of byWord.values()) {
    list.sort((a, b) => a.x0 - b.x0);
    for (let i = 0; i < list.length; ) {
      let j = i;
      while (
        j < list.length &&
        LETTER.test(list[j].char) &&
        !isMathLetter(list[j].char) &&
        !list[j].glyphs[0].style.italic &&
        list[j].y === list[i].y &&
        list[j].script === list[i].script
      )
        j++;
      // Only a run of letters can be a name.
      const run = j > i ? list.slice(i, j) : [];
      let text = "";
      for (const r of run) text += r.char;
      if (j > i && LIMIT_NAMES.has(text)) {
        const b = bounds(run);
        const op: Item = {
          kind: "op",
          glyphs: run.flatMap((r) => r.glyphs),
          node: null,
          ...b,
          y: run[0].y,
          script: run[0].script,
          char: text,
        };
        for (const r of run) merged.set(r, op);
      } else if (j > i + 1 && OPERATOR_NAMES.has(text)) {
        const name: Item = {
          kind: "glyph",
          glyphs: run.flatMap((r) => r.glyphs),
          node: null,
          ...bounds(run),
          y: run[0].y,
          script: run[0].script,
          char: text,
        };
        for (const r of run) merged.set(r, name);
      }
      i = Math.max(j, i + 1);
    }
  }
  if (merged.size === 0) return items;
  const out: Item[] = [];
  const seen = new Set<Item>();
  for (const it of items) {
    const op = merged.get(it);
    if (!op) out.push(it);
    else if (!seen.has(op)) {
      seen.add(op);
      out.push(op);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * A group: the steps on one set of items
 * ------------------------------------------------------------------ */

/**
 * The tree of one group. `inFence`: the body of a fence, which may be a grid (of a pair of
 * delimiters, or of one with no partner: `lone`). `inScript`: a
 * script, read with every glyph as marked: its main baseline is its
 * leftmost glyph's, whatever the reader marked of it (`L` of `‖Z₀‖²_{L²(0,1)}` marked, `(0,1)`
 * on its baseline not).
 */
function group(
  items: Item[],
  bars: readonly Bar[],
  ctx: Ctx,
  inFence: false | "pair" | "lone",
  inScript = false,
): MathNode {
  if (items.length === 0) return { t: "row", items: [] };
  if (ctx.depth >= MATH_DEPTH_MAX) refuse("nested deeper than MATH_DEPTH_MAX");
  ctx.depth++;
  try {
    let pool = applyBars(items, bars, ctx);
    pool = applyFences(pool, ctx);
    pool = applyAccents(pool, ctx);
    pool = applyLimits(pool, ctx);
    if (inFence) {
      const grid = gridOf(pool, ctx, inFence === "lone");
      if (grid) return grid;
    }
    return rowOf(pool, ctx, inScript);
  } finally {
    ctx.depth--;
  }
}

/** Whether a bar's extent holds an item (within tolX at each end). */
const within = (it: Item, b: Box, tol: number) => it.x0 >= b.x0 - tol && it.x1 <= b.x1 + tol;

/** Step 2: fractions, roots and overlines, widest bar first. */
function applyBars(items: Item[], bars: readonly Bar[], ctx: Ctx): Item[] {
  let pool = items;
  let rest = [...bars].sort(
    (a, b) => b.box.x1 - b.box.x0 - (a.box.x1 - a.box.x0) || a.box.y0 - b.box.y0,
  );
  // The items a bar stands apart from (`partUpTo`): the fractions of the bars over or under it
  // whose part it cut, no part of it whichever bar is read first.
  const apart = new Map<Bar, Set<Item>>();
  while (rest.length > 0) {
    const bar = rest[0];
    rest = rest.slice(1);
    const y = bar.box.y0;
    const notMine = apart.get(bar);
    const inside = pool.filter((it) => within(it, bar.box, ctx.tol) && !notMine?.has(it));
    let above = inside.filter((it) => levelY(it) < y);
    let below = inside.filter((it) => levelY(it) > y);
    // The fraction bars this one's parts end at.
    const others: Bar[] = [];
    if (bar.kind === "fraction") {
      above = partUpTo(above, bar, rest, -1, ctx, others);
      below = partUpTo(below, bar, rest, 1, ctx, others);
    }
    // The bars of a part lie within it (tolX): over the bar, no higher than its part's top; under
    // it, no lower than its part's bottom. A bar further off belongs elsewhere, to a row of a
    // matrix under this one (arxiv-2611.24756 p5, Ψ: the `¼` of the second row's last cell, 1.5 pt
    // right of the end of the first row's `½`, was taken as a bar of its denominator and lost).
    const top = Math.min(...above.map((it) => it.y0)) - ctx.tol;
    const bottom = Math.max(...below.map((it) => it.y1)) + ctx.tol;
    const barsOf = (side: "above" | "below") =>
      rest.filter(
        (b) =>
          centreX(b.box) >= bar.box.x0 - ctx.tol &&
          centreX(b.box) <= bar.box.x1 + ctx.tol &&
          (side === "above" ? b.box.y0 < y && b.box.y0 >= top : b.box.y0 > y && b.box.y0 <= bottom),
      );
    let made: Item | null = null;
    let used: Item[] = [];
    if (bar.kind === "fraction") {
      // A bar with items on one side only is no fraction of these words. In an atom it is passed
      // over (its bars are picked by reach and often hold a neighbour's). In a whole row it
      // refuses the row: the row has lost the other part to the text around
      // it, and what is left reads as a wrong formula that looks right (nist-tn2342 (29),
      // `K_L = 0.275 × (Re/10⁴)^−1.88 + 1.0`, whose numerator `Re` and exponent are prose lines:
      // `K_L = 0.275 × (10⁴) + 1.0`; arxiv-2611.24756 p5, the bar of `E(0)/c₀` with `c₀` read as
      // the operand of `∫₀`).
      if (ctx.whole && (above.length === 0) !== (below.length === 0))
        refuse("a fraction bar with one part");
      if (above.length === 0 || below.length === 0) continue;
      const numBars = barsOf("above");
      const denBars = barsOf("below");
      rest = rest.filter((b) => !numBars.includes(b) && !denBars.includes(b));
      const num = group(above, numBars, ctx, false);
      const den = group(below, denBars, ctx, false);
      made = nodeItem({ t: "frac", num, den, bar: true }, [bar.box]);
      used = [...above, ...below];
    } else if (bar.kind === "radical") {
      if (below.length === 0) continue;
      const sign = pool.find(
        (it) =>
          it.kind === "glyph" &&
          RADICALS.has(it.char) &&
          Math.abs(it.x1 - bar.box.x0) <= ctx.tol &&
          !below.includes(it),
      );
      if (!sign) refuse("a radical bar with no sign");
      const s = sign as Item;
      // The index is a script: marked by the reader, or set at most SCRIPT_SIZE_SHARE of the
      // sign's size (TeX sets it in scriptscript style, Word at script size: word-eq1-calibri (7),
      // (8)). A letter of full size over the sign is of another line (word-eq2-times (2.14), the
      // cases `x², if x < 0; √x, otherwise`: the `x` of the first case over the `√` of the second).
      const index = pool.filter(
        (it) =>
          it !== s &&
          !below.includes(it) &&
          isLeaf(it) &&
          centreX(it) >= s.x0 &&
          centreX(it) <= s.x1 &&
          (it.script || (ownSize(it) > 0 && ownSize(it) <= SCRIPT_SIZE_SHARE * ownSize(s))) &&
          levelY(it) < levelY(s) - ctx.shift,
      );
      const bodyBars = barsOf("below");
      rest = rest.filter((b) => !bodyBars.includes(b));
      const body = group(below, bodyBars, ctx, false);
      made = nodeItem(
        {
          t: "root",
          body,
          index: index.length ? group(index, [], ctx, false) : null,
          sign: wordsOf(s.glyphs, ctx),
        },
        [bar.box],
      );
      used = [...below, s, ...index];
    } else {
      if (below.length === 0) continue;
      const baseBars = barsOf("below");
      rest = rest.filter((b) => !baseBars.includes(b));
      made = nodeItem(
        { t: "accent", mark: "̅", base: group(below, baseBars, ctx, false), sign: [] },
        [bar.box],
      );
      used = below;
    }
    const gone = new Set(used);
    for (const o of others) {
      const set = apart.get(o);
      if (set) set.add(made);
      else apart.set(o, new Set([made]));
    }
    pool = [...pool.filter((it) => !gone.has(it)), made];
  }
  return pool;
}

/**
 * A part of a fraction ends where another fraction's part begins. The nearest fraction bar on
 * the part's side of `bar` (`dir`: −1 above, 1 under), its middle within `bar`'s extent: the
 * baselines of the part's items between the two bars and inside the other bar's extent, in
 * order from `bar`. One line there (with its scripts, within SHIFT_MAX_EM) is the other
 * fraction's numerator or denominator: it is nested in the part (a compound fraction, `a/(b/c)`)
 * and the part is whole. Two lines further apart are two parts, one of each fraction, the two
 * fractions one over the other (the limits `π/2` and `−π/2` of an integral, word-eq4-arial p2
 * (11): the upper limit's bar, 272.3–277.1 at 525.05, took the whole lower limit, its bar
 * 273.7–278.5 at 545.93, for its denominator). The part ends between them, and the other bar is
 * added to `others`. Returns the part's items.
 */
function partUpTo(
  part: Item[],
  bar: Bar,
  rest: readonly Bar[],
  dir: 1 | -1,
  ctx: Ctx,
  others: Bar[],
): Item[] {
  if (part.length === 0) return part;
  const y = bar.box.y0;
  let next: Bar | null = null;
  for (const b of rest) {
    if (b.kind !== "fraction" || (b.box.y0 - y) * dir <= 0) continue;
    const c = centreX(b.box);
    if (c < bar.box.x0 - ctx.tol || c > bar.box.x1 + ctx.tol) continue;
    if (!next || (b.box.y0 - next.box.y0) * dir < 0) next = b;
  }
  if (!next) return part;
  const far = next.box.y0;
  const box = next.box;
  const between = part
    .filter((it) => (levelY(it) - far) * dir < 0 && within(it, box, ctx.tol))
    .map(levelY)
    .sort((a, b) => (a - b) * dir);
  for (let k = 1; k < between.length; k++)
    if ((between[k] - between[k - 1]) * dir > SHIFT_MAX_EM * ctx.em) {
      const cut = (between[k] + between[k - 1]) / 2;
      others.push(next);
      return part.filter((it) => (levelY(it) - cut) * dir < 0);
    }
  return part;
}

/** Step 3: tall delimiters and what they hold. */
function applyFences(items: Item[], ctx: Ctx): Item[] {
  let pool = items;
  const delims = () => pool.filter((it) => it.kind === "delim").sort((a, b) => a.x0 - b.x0);
  const sameHeight = (a: Item, b: Item) =>
    Math.abs(a.y0 - b.y0) <= ctx.shift && Math.abs(a.y1 - b.y1) <= ctx.shift;
  // Pairs, innermost first: an opener and the first closer after it of the same height.
  for (;;) {
    const list = delims();
    let pair: [Item, Item] | null = null;
    for (let i = 0; i < list.length && !pair; i++) {
      const o = list[i];
      if (!o.opens) continue;
      for (let j = i + 1; j < list.length; j++) {
        const c = list[j];
        if (c.opens && !c.closes && sameHeight(c, o)) break;
        if (c.closes && PARTNER[o.char] === c.char && sameHeight(c, o)) {
          // A pair with a pair of the same kind inside is taken after it.
          const inner = list
            .slice(i + 1, j)
            .some((d) => d.opens && d.char === o.char && sameHeight(d, o));
          if (!inner) pair = [o, c];
          break;
        }
      }
    }
    if (!pair) break;
    const [o, c] = pair;
    // Two bars with nothing between them are one `‖`: a fence has a body,
    // so `||M||` is `‖M‖`, never `|​|M|​|` (arxiv-2611.21759 p2 (1), drawn as four columns of
    // `vextendsingle`).
    if (o.char === "|" && !pool.some((it) => it !== o && it !== c && between(it, o, c))) {
      const b = bounds([o, c]);
      const bar: Item = { ...o, ...b, glyphs: [...o.glyphs, ...c.glyphs], char: "‖" };
      pool = [...pool.filter((it) => it !== o && it !== c), bar];
      continue;
    }
    pool = fence(pool, o, c, ctx);
  }
  // A delimiter with no partner holds what lies on its side, on its height: the innermost
  // (an opener nearest the end, a closer nearest the start) first.
  const lone = delims().sort((a, b) => (a.opens ? -a.x0 : a.x0) - (b.opens ? -b.x0 : b.x0));
  for (const d of lone)
    if (pool.includes(d)) pool = fence(pool, d.opens ? d : null, d.opens ? null : d, ctx);
  return pool;
}

/** Whether an item stands between two delimiters, across: its middle right of one, left of the other. */
const between = (it: Item, open: Item, close: Item) =>
  centreX(it) > open.x1 && centreX(it) < close.x0;

/**
 * A fence: what stands between its delimiters, across, and meets their height is its body: the
 * limits and scripts of an item inside it reach past the delimiters' ink, and nothing outside the
 * fence can be their host (arxiv-2611.21759 (3), the limit `a,a′` of `max`
 * 1 pt under the bottom of its `\big(`; arxiv-2611.24756 p7, the lower limit `0` of `∫` under
 * the bottom of `\big[`). Read by its level alone, such an item was left under the fence and the
 * formula refused.
 */
function fence(pool: Item[], open: Item | null, close: Item | null, ctx: Ctx): Item[] {
  const d = (open ?? close) as Item;
  const body = pool.filter((it) => {
    if (it === open || it === close) return false;
    const x = centreX(it);
    return (!open || x > open.x1) && (!close || x < close.x0) && it.y0 < d.y1 && it.y1 > d.y0;
  });
  const node: MathNode = {
    t: "fence",
    open: open?.char ?? "",
    close: close?.char ?? "",
    body: group(body, [], ctx, open && close ? "pair" : "lone"),
    sign: wordsOf([...(open?.glyphs ?? []), ...(close?.glyphs ?? [])], ctx),
  };
  const gone = new Set<Item>([...body, ...(open ? [open] : []), ...(close ? [close] : [])]);
  const boxes = [open, close].filter((x): x is Item => x !== null);
  return [...pool.filter((it) => !gone.has(it)), nodeItem(node, boxes)];
}

/**
 * Step 4: a spacing accent over a glyph, within ACCENT_GAP of its baseline. A fence is no base: a
 * math accent takes an atom (`\tilde b`), and a fence is as tall as its body, so a mark over it
 * stands over its first row (nist-fips197 p21 (5.4), the tilde of `b̃₁` 0.3 pt
 * over the top piece of a bracket whose line was cut off, read as the accent of the whole column).
 */
function applyAccents(items: Item[], ctx: Ctx): Item[] {
  let pool = items;
  for (const m of items.filter((it) => it.kind === "mark")) {
    const x = centreX(m);
    let base: Item | null = null;
    let best = Number.POSITIVE_INFINITY;
    for (const it of pool) {
      if (it === m || it.kind === "mark" || it.kind === "delim") continue;
      if (it.kind === "node" && it.node?.t === "fence") continue;
      if (x < it.x0 || x > it.x1) continue;
      const rise = (Number.isNaN(it.y) ? it.y0 + ctx.em : it.y) - m.y;
      if (rise < -1e-3 || rise > ACCENT_GAP * ctx.em) continue;
      const off = Math.abs(centreX(it) - x);
      if (off < best) {
        best = off;
        base = it;
      }
    }
    if (!base) {
      m.kind = "glyph";
      continue;
    }
    const b = base;
    const node: MathNode = {
      t: "accent",
      mark: COMBINING_OF.get(m.char) ?? m.char,
      base: nodeOf(b, ctx),
      sign: wordsOf(m.glyphs, ctx),
    };
    pool = [...pool.filter((it) => it !== m && it !== b), { ...nodeItem(node), y: b.y }];
  }
  return pool;
}

/** Step 5: the limits of operators, centred over and under them. */
function applyLimits(items: Item[], ctx: Ctx): Item[] {
  let pool = items;
  for (const op of items.filter((it) => it.kind === "op")) {
    const y = Number.isNaN(op.y) ? (op.y0 + op.y1) / 2 : op.y;
    // An operator whose ink is known has its limits over and under its ink, each within a line's
    // reach of its edge (DEFAULT_STEP_EM: TeX clears a limit 0.111-0.6 em from its operator);
    // another over and under its baseline, with no reach: its extent is not
    // known (an extension font's glyph hangs from its top).
    const inked = op.glyphs.length > 0 && op.glyphs.every((g) => ctx.inks.has(g.id));
    const over = inked ? op.y0 : y - ctx.shift;
    const under = inked ? op.y1 : y + ctx.shift;
    const reach = DEFAULT_STEP_EM * ctx.em;
    const take = (side: "upper" | "lower"): Item[] => {
      const seeds = pool.filter(
        (it) =>
          it !== op &&
          it.kind !== "delim" &&
          centreX(it) >= op.x0 &&
          centreX(it) <= op.x1 &&
          (side === "upper" ? levelY(it) < over : levelY(it) > under),
      );
      if (seeds.length === 0) return [];
      // The line nearest the operator, and what stands on it in a chain with the seed: the line
      // of the nearest item the reader did not mark, not a script of the
      // limit's (the prime of `max_{a,a′}`, alone on its line 0.44 em off the limit's centre,
      // arxiv-2611.21759 p2 (3)). Of a limit all marked, the nearest of all.
      const plain = seeds.filter((it) => !it.script);
      const nearest = (plain.length ? plain : seeds).reduce((a, b) =>
        Math.abs(levelY(a) - y) <= Math.abs(levelY(b) - y) ? a : b,
      );
      const line = levelY(nearest);
      if (inked && (side === "upper" ? op.y0 - line > reach : line - op.y1 > reach)) return [];
      const onLine = pool
        .filter((it) => it !== op && it.kind !== "delim" && Math.abs(levelY(it) - line) < ctx.shift)
        .sort((a, b) => a.x0 - b.x0);
      const k = onLine.indexOf(nearest);
      let lo = k;
      let hi = k;
      const gap = COL_STRIP_EM * ctx.em;
      while (lo > 0 && onLine[lo].x0 - onLine[lo - 1].x1 < gap) lo--;
      while (hi < onLine.length - 1 && onLine[hi + 1].x0 - onLine[hi].x1 < gap) hi++;
      // The limit of a stretch of the line, or null: the stretch and its scripts after its last
      // item (their left edge within the stretch or a gap of it), between it and the operator's
      // side: what the reader marked, and what is set at most SCRIPT_SIZE_SHARE of the stretch's
      // size (`max` of `T_max` in `0≤t<T_max` under `sup`, left out, left
      // the limit 0.54 em off its operator's centre; its centre stands 4.8 pt right of `T`, its
      // left edge on it, arxiv-2611.24756 p9). Centred on the operator within tolX; for one whose
      // ink is known, the upper limit may stand right of its centre and the lower one left of it
      // by LIMIT_SLANT_EM, as OpenType sets the limits of a slanted integral
      // (word-eq6-wide p2, `∫_a^b`).
      const limitOf = (chain: Item[]): Item[] | null => {
        const span = bounds(chain);
        let size = 0;
        for (const it of chain) size = Math.max(size, ownSize(it));
        const scripts = pool.filter(
          (it) =>
            !chain.includes(it) &&
            it !== op &&
            (it.script || (ownSize(it) > 0 && ownSize(it) <= SCRIPT_SIZE_SHARE * size)) &&
            it.x0 > span.x0 &&
            it.x0 < span.x1 + gap &&
            Math.abs(levelY(it) - line) < ctx.em,
        );
        const all = [...chain, ...scripts];
        const off = centreX(bounds(all)) - centreX(op);
        const slant = inked ? LIMIT_SLANT_EM * ctx.em : ctx.tol;
        if (side === "upper" ? off < -ctx.tol || off > slant : off > ctx.tol || off < -slant)
          return null;
        return all;
      };
      const whole = limitOf(onLine.slice(lo, hi + 1));
      if (whole) return whole;
      // A line of limits that runs under another large operator of the row too is cut between
      // them: two sums side by side, their limits wider than the signs and nearer than a
      // column's gap (word-eq1-calibri (22), `∑_{i=1}^{m} ∑_{j=1}^{n} a_{ij} x_i y_j`: `𝑖=1` and
      // `𝑗=1` 3 pt apart, one chain centred on neither sum). Of the stretches that hold the item
      // nearest this operator, the widest centred on it is its limit.
      const beside = pool.some(
        (it) =>
          it !== op &&
          it.kind === "op" &&
          Math.abs(levelY(it) - y) < ctx.shift &&
          centreX(it) > onLine[lo].x0 &&
          centreX(it) < onLine[hi].x1,
      );
      if (!beside) return [];
      let best: Item[] | null = null;
      let width = 0;
      for (let a = lo; a <= k; a++)
        for (let b = k; b <= hi; b++) {
          const w = onLine[b].x1 - onLine[a].x0;
          if ((a === lo && b === hi) || w <= width) continue;
          const got = limitOf(onLine.slice(a, b + 1));
          if (got) {
            best = got;
            width = w;
          }
        }
      return best ?? [];
    };
    const upper = take("upper");
    pool = pool.filter((it) => !upper.includes(it));
    const lower = take("lower");
    pool = pool.filter((it) => !lower.includes(it));
    if (upper.length === 0 && lower.length === 0) continue;
    op.upper = upper.length ? group(upper, [], ctx, false) : null;
    op.lower = lower.length ? group(lower, [], ctx, false) : null;
    const b = bounds([op, ...upper, ...lower]);
    op.x0 = b.x0;
    op.x1 = b.x1;
    op.y0 = b.y0;
    op.y1 = b.y1;
  }
  return pool;
}

/* ------------------------------------------------------------------ *
 * Grids, rows and runs
 * ------------------------------------------------------------------ */

/** The baselines of the items the reader did not mark (all of them when it marked every one). */
function lines(items: Item[], ctx: Ctx): Array<{ y: number; width: number; x0: number }> {
  // A glyph that hangs has no baseline.
  const leaves = items.filter(onBaseline);
  const plain = leaves.filter((it) => !it.script);
  const use = (plain.length ? plain : leaves).sort((a, b) => a.y - b.y);
  const out: Array<{ y: number; width: number; x0: number }> = [];
  for (const it of use) {
    const last = out[out.length - 1];
    if (last && it.y - last.y < ctx.shift) {
      last.width += it.x1 - it.x0;
      last.x0 = Math.min(last.x0, it.x0);
    } else out.push({ y: it.y, width: it.x1 - it.x0, x0: it.x0 });
  }
  return out;
}

/**
 * Inside a fence: two or more lines one under another are a grid, its columns cut where every
 * line has a gap of COL_STRIP_EM; two lines of one column are a stack without a bar. The lines
 * are baselines of glyphs of the fence's full size (`smallOf`): a limit or
 * a script is no row. Read by every baseline, the limits of `∫` beside it made a stack of the
 * integral over `0` (arxiv-2611.23459 p4 (2.3), `W₂ = (∫₀¹ … dt)^{1/2}`) and the braces of p3 a
 * 2×3 matrix; they are scripts of the operator now, as outside a fence.
 */
function gridOf(items: Item[], ctx: Ctx, lone: boolean): MathNode | null {
  const small = smallOf(items, ctx.lineEm);
  const ls = lines(
    items.filter((it) => !small(it)),
    ctx,
  );
  if (ls.length < 2) return null;
  // Lines nearer than a script's largest shift (SHIFT_MAX_EM) are a line and its scripts, no
  // rows: a subscript the reader did not mark, in a tall pair of parentheses (`\big(`).
  for (let k = 1; k < ls.length; k++)
    if (ls[k].y - ls[k - 1].y < SHIFT_MAX_EM * ctx.em) return null;
  // Each item goes to the line its glyphs are set against: a script's host line, else its own.
  const lineOf = (it: Item) => {
    const g = it.glyphs[0];
    const y = g?.hostY ?? levelY(it);
    let best = 0;
    for (let k = 1; k < ls.length; k++)
      if (Math.abs(ls[k].y - y) < Math.abs(ls[best].y - y)) best = k;
    return best;
  };
  const rows: Item[][] = ls.map(() => []);
  for (const it of items) rows[lineOf(it)].push(it);
  // Blocks of each row: items closer than COL_STRIP_EM; columns: blocks that overlap in x.
  const gap = COL_STRIP_EM * ctx.em;
  const blocks = rows.map((r) => {
    const sorted = [...r].sort((a, b) => a.x0 - b.x0);
    const out: Array<{ x0: number; x1: number; items: Item[] }> = [];
    for (const it of sorted) {
      const last = out[out.length - 1];
      if (last && it.x0 - last.x1 < gap) {
        last.items.push(it);
        last.x1 = Math.max(last.x1, it.x1);
      } else out.push({ x0: it.x0, x1: it.x1, items: [it] });
    }
    return out;
  });
  const spans = blocks
    .flat()
    .map((b) => ({ x0: b.x0, x1: b.x1 }))
    .sort((a, b) => a.x0 - b.x0);
  const cols: Array<{ x0: number; x1: number }> = [];
  for (const s of spans) {
    const last = cols[cols.length - 1];
    if (last && s.x0 < last.x1) last.x1 = Math.max(last.x1, s.x1);
    else cols.push({ ...s });
  }
  if (lone && cols.length > 2) mergeConditions(cols, blocks);
  // A row with no glyph of the full size is none (C4; M3 holds a grid to it).
  if (rows.some((r) => !r.some((it) => onBaseline(it) && !small(it)))) return null;
  const cells = blocks.map((r) =>
    cols.map((c) => r.filter((b) => b.x0 >= c.x0 && b.x1 <= c.x1).flatMap((b) => b.items)),
  );
  // A stack without a bar stands between a pair of delimiters (`\binom`); a delimiter with no
  // partner holds cases, and its two lines of one column are two rows (the
  // transport equation of arxiv-2611.24756 p2, a brace over two lines).
  const stack = cols.length === 1 && rows.length === 2 && !lone;
  // The rows of an array stand a line apart: an em of their size or more (TeX sets them a
  // \baselineskip apart, 1.2 em, or more; the evidence of B, `textStep`). Nearer lines are a row
  // and a glyph that hangs from its top where its ink is not known (arxiv-2611.23934 p10, `F`:
  // the `\big(` of a case's third line, 0.8 em over it, was a row of its own). A stack without
  // a bar is no array: a text-style binomial's parts are 0.74 em apart (KaTeX's font metrics).
  const size = textSize(items);
  if (!stack) for (let k = 1; k < ls.length; k++) if (ls[k].y - ls[k - 1].y < size) return null;
  if (stack)
    return {
      t: "frac",
      num: group(cells[0][0], [], ctx, false),
      den: group(cells[1][0], [], ctx, false),
      bar: false,
    };
  return { t: "grid", rows: cells.map((r) => r.map((c) => group(c, [], ctx, false))) };
}

/**
 * The columns of cases (a delimiter with no partner), merged where a condition was cut. A case is
 * a value and its condition, and a condition is a phrase with gaps of its own (Word sets a
 * relation with 0.5 em and more around it): a cut between two columns stays only where every
 * line has text on both sides of it, and of the cuts inside one gap of a line only the widest
 * stays; the columns between the cuts dropped are one (nasa-20240015613 p19, `𝚰(…) = {1, t = t
 * and min ‖…‖ < d ∃! i≠j; 0, otherwise`: six columns, the second line two items). A matrix
 * between a pair of delimiters is not read so: an empty cell is a real thing there. Changes
 * `cols` in place; `blocks` are each line's blocks in x order.
 */
function mergeConditions(
  cols: Array<{ x0: number; x1: number }>,
  blocks: ReadonlyArray<ReadonlyArray<{ x0: number; x1: number }>>,
): void {
  // k: the cut between cols[k] and cols[k + 1].
  const drop = new Set<number>();
  const width = (k: number) => cols[k + 1].x0 - cols[k].x1;
  for (const r of blocks) {
    if (r.length === 0) continue;
    const gaps: number[][] = r.slice(1).map(() => []);
    for (let k = 0; k < cols.length - 1; k++) {
      const at = (cols[k].x1 + cols[k + 1].x0) / 2;
      if (at < r[0].x0 || at > r[r.length - 1].x1) {
        drop.add(k);
        continue;
      }
      for (let j = 1; j < r.length; j++) if (at > r[j - 1].x1 && at < r[j].x0) gaps[j - 1].push(k);
    }
    for (const ks of gaps) {
      if (ks.length < 2) continue;
      const widest = ks.reduce((a, b) => (width(b) > width(a) ? b : a));
      for (const k of ks) if (k !== widest) drop.add(k);
    }
  }
  if (drop.size === 0) return;
  const merged = [{ ...cols[0] }];
  for (let k = 1; k < cols.length; k++) {
    if (drop.has(k - 1)) merged[merged.length - 1].x1 = cols[k].x1;
    else merged.push({ ...cols[k] });
  }
  cols.splice(0, cols.length, ...merged);
}

/** Steps 6–8: the main baseline, the scripts of its items, and the row they make. */
function rowOf(items: Item[], ctx: Ctx, inScript: boolean): MathNode {
  const leaves = items.filter((it) => it.kind === "glyph" || onBaseline(it));
  const plain = !inScript && leaves.some((it) => !it.script);
  const small = smallOf(items, ctx.lineEm);
  // The main baseline: of the glyphs the reader did not mark, of the group's full size, the
  // baseline with the most width. Inside a script, or where it marked every glyph, the baseline of
  // the first glyph: a script stands after its base, never before it.
  let main = Number.NaN;
  if (plain) {
    const ls = lines(
      items.filter((it) => !small(it)),
      ctx,
    );
    let best = ls[0];
    for (const l of ls)
      if (l.width > best.width + 1e-9 || (Math.abs(l.width - best.width) <= 1e-9 && l.x0 < best.x0))
        best = l;
    main = best?.y ?? Number.NaN;
  } else if (leaves.length) {
    main = leaves.reduce((a, b) => (b.x0 < a.x0 ? b : a)).y;
  }
  // Two baselines of a script are one within SHIFT_MIN_EM of its own size, the reader's test of a
  // script (`classifyScripts`): `c` of `∫_{r_c}` stands 0.1 em of the formula under `r`, 0.14 em
  // of r's 7 pt (arxiv-2611.12482 (61)). Its own size is its text's (`textSize`); with none (all
  // marked), the formula's.
  let shift = ctx.shift;
  const own = inScript ? textSize(items) : 0;
  if (own > 0) shift = Math.min(shift, SHIFT_MIN_EM * own);
  const on = (it: Item): boolean => {
    if (Number.isNaN(main)) return true;
    // A glyph the reader marked a script is off its host's baseline, whatever its height.
    if (it.kind === "glyph" && !Number.isNaN(it.y))
      return !(plain && it.script) && Math.abs(it.y - main) < shift;
    // A large operator stands on the main baseline wherever its origin is, unless the reader
    // marked it a script among glyphs it did not mark.
    if (it.kind === "op") return !(plain && it.script);
    // A fraction on the main baseline has its numerator over it and its denominator under it
    // (TeX's layout of a fraction in every style); one whose parts both stand over it is raised,
    // a script, whatever its extent, and one whose parts both stand under it is lowered (the
    // exponent `^{1/2}` of `‖v‖^{1/2}`, arxiv-2611.24756 p9, its denominator
    // 1.1 pt over the main baseline and its box, by the size of the host the reader gave its
    // marked `2`, reaching under it). A part stands over or under by the glyph of it nearest the
    // baseline the other way: a glyph whose origin is at its top (a radical sign, a delimiter
    // of a matrix) stands over its own baseline (`√(4J² − ω²)` under a bar, arxiv-2611.21227
    // (16)).
    if (it.kind === "node" && it.node?.t === "frac") {
      let top = Number.POSITIVE_INFINITY;
      for (const g of glyphsOf(it.node.num)) top = Math.min(top, g.y);
      let bottom = Number.NEGATIVE_INFINITY;
      for (const g of glyphsOf(it.node.den)) bottom = Math.max(bottom, g.y);
      if (!(top < main && main < bottom)) return false;
    }
    return it.y0 <= main && main <= it.y1;
  };
  const base = items.filter(on).sort((a, b) => a.x0 - b.x0);
  // Items of one baseline stand side by side: one set back over another by more than TeX's
  // negative thin space (INK_SLACK_EM, M3) is no layout of a formula. Glyphs of one word of the
  // page are as their producer kerned them (`|a⟩\!\!⟨a|`): the words were cut at gaps, so two
  // words over each other are two texts drawn over each other.
  const wordOfItem = (it: Item) => (it.kind === "glyph" ? ctx.wordOf.get(it.glyphs[0]) : undefined);
  for (let k = 1; k < base.length; k++) {
    const a = base[k - 1];
    const b = base[k];
    const wa = wordOfItem(a);
    const same = wa !== undefined && wa === wordOfItem(b);
    if (!same && a.x1 - b.x0 > INK_SLACK_EM * ctx.em) refuse("items over each other");
  }
  // A set only where the row is long: a short list is read faster as it is.
  const onBase = base.length > 16 ? new Set(base) : null;
  const off = items.filter((it) => !(onBase ? onBase.has(it) : base.includes(it)));
  const sup = new Map<Item, Item[]>();
  const sub = new Map<Item, Item[]>();
  for (const it of off) {
    const x = centreX(it);
    let host: Item | null = null;
    const over = base.find((b) => x >= b.x0 && x <= b.x1);
    if (over) {
      if (!cutIn(it, over, ctx, small)) refuse("over or under an item without limits");
      host = over;
    } else for (const b of base) if (b.x1 <= x && b.x0 < it.x0) host = b;
    if (!host) refuse("left of every item of its row");
    const h = host as Item;
    // A script is smaller and shifted: the reader marks it so (`classifyScripts`), or it is set
    // at a script's size and the reader gave it no host (`smallOf`). Anything else off the
    // main baseline is no script, unless it stands beside a large operator: those limits are set
    // by the operator's height, past a script's shift.
    if (plain && !it.script && !small(it) && h.kind !== "op")
      refuse("off the baseline and not a script");
    const map = levelY(it) < main ? sup : sub;
    const list = map.get(h);
    if (list) list.push(it);
    else map.set(h, [it]);
  }
  const nodes: Array<{ node: MathNode; item: Item | null }> = base.map((b) => {
    const p = sup.get(b);
    const s = sub.get(b);
    const supNode = p ? group(p, [], ctx, false, true) : null;
    const subNode = s ? group(s, [], ctx, false, true) : null;
    if (b.kind === "op") {
      if (supNode || subNode) {
        if (b.upper || b.lower) refuse("an operator with limits and scripts");
        return {
          node: opNode(b, subNode, supNode, true, ctx),
          item: null,
        };
      }
      return { node: nodeOf(b, ctx), item: null };
    }
    if (supNode || subNode)
      return {
        node: { t: "script", base: nodeOf(b, ctx), sub: subNode, sup: supNode },
        item: null,
      };
    return { node: b.kind === "glyph" ? leafRun([b], ctx) : nodeOf(b, ctx), item: b };
  });
  return rowNode(operands(nodes, ctx), ctx);
}

/**
 * Whether an item off the main baseline whose centre lies within an operator's box is its script,
 * cut into its advance. OpenType moves an integral's subscript left by the
 * operator's italic correction, into an advance that includes its slant: word-eq1-calibri (16),
 * `∫₀^∞` at 11 pt, the `0` 4.07 pt (Cambria Math's 0.369 em) left of the end of the sign's
 * advance, its centre 7.1 pt into the 8.9. So: the operator's ink is known (its font's program is
 * read: TeX's narrow integrals keep their refusal), it has taken no limit over or under, the
 * item's centre is right of the operator's (the correction is taken off the advance; the sign's
 * lower stroke is in its left half), and the item is a script by the row's own test (marked by
 * the reader, or set at a script's size: `small`).
 */
function cutIn(it: Item, op: Item, ctx: Ctx, small: (it: Item) => boolean): boolean {
  return (
    op.kind === "op" &&
    !op.upper &&
    !op.lower &&
    op.glyphs.length > 0 &&
    op.glyphs.every((g) => ctx.inks.has(g.id)) &&
    centreX(it) > centreX(op) &&
    (it.script || small(it))
  );
}

/** An operator's node, its operand still to come (`operands`). */
function opNode(
  op: Item,
  lower: MathNode | null,
  upper: MathNode | null,
  beside: boolean,
  ctx: Ctx,
): MathNode {
  return {
    t: "nary",
    op: op.char,
    lower,
    upper,
    body: null,
    beside,
    sign: wordsOf(op.glyphs, ctx),
  };
}

/**
 * The operand of each operator: what follows it in its row up to the next relation sign. Operators
 * of one stretch between relations nest, each the body of the one before it (`∑_i ∑_j a_{ij}`), so
 * a stretch of more than MATH_DEPTH_MAX operators is refused: its tree would be taller than any
 * other the parse lets through. Built from the last operator of a stretch back to its first, a
 * loop: the tree grows a level an operator without a call a level.
 */
function operands(
  nodes: Array<{ node: MathNode; item: Item | null }>,
  ctx: Ctx,
): Array<{ node: MathNode; item: Item | null }> {
  const open = (n: { node: MathNode }) => n.node.t === "nary" && n.node.body === null;
  const out: Array<{ node: MathNode; item: Item | null }> = [];
  let i = 0;
  while (i < nodes.length) {
    if (!open(nodes[i])) {
      out.push(nodes[i++]);
      continue;
    }
    let end = i + 1;
    while (end < nodes.length && !(nodes[end].item && isRelation(nodes[end].item?.char ?? "")))
      end++;
    const ops: number[] = [];
    for (let k = i; k < end; k++) if (open(nodes[k])) ops.push(k);
    if (ops.length > MATH_DEPTH_MAX) refuse("more operators in a stretch than MATH_DEPTH_MAX");
    let to = end;
    let made: { node: MathNode; item: Item | null } | null = null;
    for (let j = ops.length - 1; j >= 0; j--) {
      const after = nodes.slice(ops[j] + 1, to);
      if (made) after.push(made);
      const op = nodes[ops[j]].node as MathNode & { t: "nary" };
      made = { node: { ...op, body: after.length ? rowNode(after, ctx) : null }, item: null };
      to = ops[j];
    }
    out.push(made as { node: MathNode; item: Item | null });
    i = end;
  }
  return out;
}

/** A row of nodes, glyphs next to each other made runs. */
function rowNode(nodes: Array<{ node: MathNode; item: Item | null }>, ctx: Ctx): MathNode {
  const out: MathNode[] = [];
  let run: Item[] = [];
  const flush = () => {
    if (run.length) out.push(...runsOf(run, ctx));
    run = [];
  };
  for (const n of nodes) {
    if (n.item && n.item.kind === "glyph") run.push(n.item);
    else {
      flush();
      out.push(n.node);
    }
  }
  flush();
  return out.length === 1 ? out[0] : { t: "row", items: out };
}

/** Of a letter: "i" italic, "u" upright; other characters go with either. */
function slant(it: Item): "i" | "u" | null {
  const c = it.char;
  if (!LETTER.test(c) || isMathLetter(c)) return null;
  return it.glyphs[0].style.italic ? "i" : "u";
}

/** Glyphs in x order cut into runs where the slant of their letters changes. */
function runsOf(items: Item[], ctx: Ctx): MathNode[] {
  const out: MathNode[] = [];
  let cur: Item[] = [];
  let s: "i" | "u" | null = null;
  for (const it of items) {
    const t = slant(it);
    if (t && s && t !== s) {
      out.push(leafRun(cur, ctx));
      cur = [];
      s = null;
    }
    cur.push(it);
    s = s ?? t;
  }
  if (cur.length) out.push(leafRun(cur, ctx));
  return out;
}

/**
 * A run of glyph items: their words, each the part of a word of the page that it holds. A sign of
 * two signs (`composedSigns`) is a word of its own, its text the sign it draws.
 */
function leafRun(items: Item[], ctx: Ctx): MathNode & { t: "run" } {
  const words: Word[] = [];
  let plain: Glyph[] = [];
  for (const it of items) {
    if (!(it.glyphs.length === 2 && COMPOSED.get(it.glyphs[1].c) === it.char)) {
      plain.push(...it.glyphs);
      continue;
    }
    words.push(...wordsOf(plain, ctx));
    plain = [];
    const src = ctx.wordOf.get(it.glyphs[0]) as Word;
    words.push({
      glyphs: it.glyphs,
      x0: it.x0,
      x1: it.x1,
      y: src.y,
      size: src.size,
      text: it.char,
      tag: src.tag,
    });
  }
  words.push(...wordsOf(plain, ctx));
  const upright = items.some((it) => slant(it) === "u") && !items.some((it) => slant(it) === "i");
  return { t: "run", words, upright };
}

/**
 * Glyphs as words: consecutive glyphs of one word of the page are one word, the page's own when
 * they are all of it.
 */
function wordsOf(glyphs: readonly Glyph[], ctx: Ctx): Word[] {
  const out: Word[] = [];
  let cur: Glyph[] = [];
  let src: Word | null = null;
  const flush = () => {
    if (!src || cur.length === 0) return;
    // The page's word when its glyphs of the formula are `cur`, in order.
    let k = 0;
    let whole = true;
    for (const g of src.glyphs) {
      if (!ctx.wordOf.has(g)) continue;
      if (k >= cur.length || g !== cur[k]) {
        whole = false;
        break;
      }
      k++;
    }
    if (whole && k === cur.length) out.push(src);
    else {
      const last = cur[cur.length - 1];
      let x0 = Number.POSITIVE_INFINITY;
      let x1 = Number.NEGATIVE_INFINITY;
      let text = "";
      for (const g of cur) {
        x0 = Math.min(x0, g.x);
        x1 = Math.max(x1, g.x + g.w);
        text += g.c;
      }
      out.push({
        glyphs: cur,
        x0,
        x1,
        y: src.y,
        size: src.size,
        text,
        tag: src.tag ?? last.tag,
      });
    }
    cur = [];
  };
  for (const g of glyphs) {
    const w = ctx.wordOf.get(g) as Word;
    if (w !== src) {
      flush();
      src = w;
    }
    cur.push(g);
  }
  flush();
  return out;
}

/** The node of an item: a glyph is a run of it. */
function nodeOf(it: Item, ctx: Ctx): MathNode {
  if (it.node && it.kind === "node") return it.node;
  if (it.kind === "op") {
    // An operator name with no limits is a name, an upright run ("max" in `λ_max`); a large
    // operator with none still takes its operand.
    if (!it.upper && !it.lower && !isNary(it.char)) return leafRun([it], ctx);
    return opNode(it, it.lower ?? null, it.upper ?? null, false, ctx);
  }
  return leafRun([it], ctx);
}
