/**
 * Text that stands beside the page's text rather than in it: sideways lines (stamps, the
 * printer's slug of US bills), and upright notes in the outer margin (the margin notes of US
 * public laws: "Nov. 10, 2026", "26 USC 7803."). They are not part of the columns; each goes to
 * a place of its own in the document (see `placeAsides` in _pdf-blocks.ts).
 */

import type { Seg } from "./_pdf-lines.js";
import type { Metrics } from "./_pdf-metrics.js";
import { quantile } from "./_pdf-metrics.js";
import type { PageContent, Row, Word } from "./_pdf-page.js";

/**
 * - `slug`: the same text (digits masked) on at least SLUG_SHARE of the pages: it follows the
 *   `running` option like a header or footer.
 * - `margin-note`: upright text in the margin, set beside the body line at `anchorY`.
 * - `stamp`: anything else, sideways; it goes to the end of its page.
 */
export type AsideRole = "slug" | "margin-note" | "stamp";

export interface Aside {
  role: AsideRole;
  page: number;
  /** The words, line after line. */
  words: Word[];
  /** The upright lines it is made of; empty for a sideways row. */
  segs: Seg[];
  /** The sideways row it is, or null. */
  turned: Row | null;
  /** Baseline of its first line: the body line it is set beside. */
  anchorY: number;
  /** Its text with digits masked, lower case: one key for one slug on every page. */
  key: string;
}

/** Lines within this many points of the body size are body text; margin notes are smaller. */
const BODY_SIZE_PT = 0.5;

/** A page that measures no line step is taken to set its lines 1.2 em apart (TeX, Word). */
const LEADING = 1.2;

/** Upright asides are looked for only on pages with at least this many body-size lines. */
const MIN_BODY_SEGS = 8;

/**
 * The text column runs between these quantiles of the body-size lines' left and right edges:
 * a hanging number or a wide table row is no column edge.
 */
const EDGE_QUANTILE = 0.05;

/** An upright aside keeps at least this many character widths off the column. */
const ASIDE_GAP_CW = 1;

/** A margin note has words: line numbers and page numbers stay where they are. */
const MIN_LETTERS = 2;

/** A line of a margin note is at most this share of the column wide. */
const NOTE_MAX_SHARE = 0.4;

/** A note's first line is within this many line steps of a line of the column. */
const ANCHOR_LINES = 0.6;

/** Lines of one margin note follow each other within this many line steps. */
const NOTE_STEP_LINES = 1.6;

/** A line set smaller than the body that a note stands against spans this share of the column. */
const NOTE_AGAINST_SHARE = 0.6;

/** A slug comes back on at least this share of the pages. */
const SLUG_SHARE = 0.5;

/**
 * Documents of fewer pages than this have no upright slugs: twice is no pattern yet. A sideways
 * row in the margin on both pages of a two-page document is one (the printer's slug of a short
 * public law); a one-page document has none: its sideways line is a stamp.
 */
const SLUG_MIN_PAGES = 3;

/** Where a sideways row really stands on the page: outside the text area, or not. */
export function inMargin(row: Row, L: number, R: number): boolean {
  const x = row.words[0].glyphs[0].at?.[0] ?? -1;
  return x < L - 2 || x > R + 2;
}

const letters = (words: Word[]) =>
  words.reduce((n, w) => n + (w.text.match(/\p{L}/gu)?.length ?? 0), 0);

const keyOf = (words: Word[]) =>
  words
    .map((w) => w.text)
    .join(" ")
    .replace(/\d/g, "#")
    .toLowerCase();

/**
 * The asides of one page. `pieces` are the page's upright lines outside zones, as the
 * page's rows give them (before the page is cut into regions: asides take no part in finding
 * columns; footnotes need not be taken out first, as they stand under the column, not beside
 * it); `L` and `R` bound the
 * text area: a sideways row outside them is in the margin (one inside
 * them is text turned with its table or figure, and stays text). Roles are `margin-note` and
 * `stamp`; `markSlugs` finds the slugs among them over the document.
 */
export function classifyAsides(
  page: PageContent,
  pieces: Seg[],
  metrics: Metrics,
  L: number,
  R: number,
): Aside[] {
  const out: Aside[] = [];
  for (const row of page.turned.filter((r) => inMargin(r, L, R)))
    out.push({
      role: "stamp",
      page: page.index,
      words: row.words,
      segs: [],
      turned: row,
      anchorY: row.y,
      key: keyOf(row.words),
    });

  const body = pieces.filter((s) => Math.abs(s.size - metrics.bodySize) < BODY_SIZE_PT);
  if (body.length < MIN_BODY_SEGS) return out;
  const gap = ASIDE_GAP_CW * page.metrics.charWidth;
  const left = quantile(
    body.map((s) => s.x0),
    EDGE_QUANTILE,
  );
  const right = quantile(
    body.map((s) => s.x1),
    1 - EDGE_QUANTILE,
  );
  const column = right - left;
  // A margin is narrower than the column: past a wider one stands another column.
  const side = (s: Seg) =>
    s.x1 < left - gap && left < column
      ? -1
      : s.x0 > right + gap && page.width - right < column
        ? 1
        : 0;
  const beside = pieces
    .filter(
      (s) =>
        side(s) !== 0 &&
        s.size < metrics.bodySize - BODY_SIZE_PT &&
        s.x1 - s.x0 <= NOTE_MAX_SHARE * column &&
        letters(s.words) >= MIN_LETTERS,
    )
    .sort((a, b) => side(a) - side(b) || a.y - b.y);
  const step = NOTE_STEP_LINES * (page.metrics.lineStep || LEADING * metrics.bodySize);
  // A body-size line of the column stands beside the note's first one: a note is set against
  // the text, not against a masthead or a title.
  // Or a full line set smaller than the body, as long as it is no smaller than the note: a note
  // stands beside a title set small (plaw-119publ139 p1, `Nov. 10, 2026` beside the 8 pt title of
  // a 10 pt document), never beside a masthead or a heading set larger, nor beside the short
  // labels of a figure.
  const inColumn = pieces.filter(
    (s) => s.x0 < right && s.x1 > left && side(s) === 0 && s.size < metrics.bodySize + BODY_SIZE_PT,
  );
  const against = (n: Seg) =>
    inColumn.some(
      (s) =>
        (Math.abs(s.size - metrics.bodySize) < BODY_SIZE_PT ||
          (s.size >= n.size && s.x1 - s.x0 >= NOTE_AGAINST_SHARE * column)) &&
        Math.abs(s.y - n.y) <= ANCHOR_LINES * (page.metrics.lineStep || s.size),
    );
  let note: Seg[] = [];
  const flush = () => {
    if (note.length === 0 || !against(note[0])) {
      note = [];
      return;
    }
    const words = note.flatMap((s) => s.words);
    out.push({
      role: "margin-note",
      page: page.index,
      words,
      segs: note,
      turned: null,
      anchorY: note[0].y,
      key: keyOf(words),
    });
    note = [];
  };
  for (const s of beside) {
    const last = note[note.length - 1];
    if (last && (side(last) !== side(s) || s.y - last.y > step)) flush();
    note.push(s);
  }
  flush();
  return out;
}

/**
 * Gives the role `slug` to asides whose key comes back on at least SLUG_SHARE of the pages
 * (sideways or upright alike); in a document of two pages, to sideways rows in the margin with
 * the same key on both.
 */
export function markSlugs(byPage: Aside[][], pages: number): void {
  if (pages < 2) return;
  const two = pages < SLUG_MIN_PAGES;
  const seen = new Map<string, Set<number>>();
  for (const list of byPage)
    for (const a of list) {
      if (two && a.turned === null) continue;
      const on = seen.get(a.key) ?? new Set<number>();
      on.add(a.page);
      seen.set(a.key, on);
    }
  for (const list of byPage)
    for (const a of list) {
      if (two && a.turned === null) continue;
      const on = seen.get(a.key)?.size ?? 0;
      if (two ? on === pages : on >= SLUG_SHARE * pages) a.role = "slug";
    }
}
