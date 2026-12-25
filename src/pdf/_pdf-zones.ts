/**
 * Zones of the PDF → Word layout: the boxes of a page whose content is not running text, tables and
 * figures. A zone is an atom of the page model: the segmenter cuts around it, and the region that
 * holds it reads it at its place in the flow, between its lines of text.
 *
 * Every table, ruled or not, is a `TableZone` (a lattice of column and row edges and the cells on
 * it), and every figure a `FigureZone` (pictures, drawings and the words drawn with them). Each
 * says what found it and where each axis of a table came from, so that a dump shows why. A contents
 * list is a `ContentsZone` (_pdf-contents.ts): its entries are written as paragraphs.
 */

import type { ContentsZone } from "./_pdf-contents.js";

import type { Box } from "./_pdf-geom.js";
import type { RegionLine } from "./_pdf-lines.js";
import type { Decision } from "./_pdf-model.js";
import type { Word } from "./_pdf-page.js";

/** Where an axis of a table comes from: drawn rules, the PDF's tags, or white space. */
export type AxisSource = "rules" | "tags" | "space";

/** What found a zone. */
export type ZoneEvidence =
  | "lattice"
  | "frame"
  | "tags"
  | "carried"
  | "strips"
  | "drawing"
  | "picture"
  | "caption";

/** How the text of a column stands in its cells. */
export type ColumnAlign = "left" | "right" | "center" | "decimal";

/** A cell of a table zone: its slot on the lattice and its lines of text. */
export interface Cell {
  readonly row: number;
  readonly col: number;
  readonly rowSpan: number;
  readonly colSpan: number;
  readonly box: Box;
  readonly lines: readonly RegionLine[];
  /** Fill colour, "" for none. */
  readonly shade: string;
  /** A cell of the head rows. */
  readonly head: boolean;
}

/** A caption bound to a zone: "Figure 2.", "Table A-1.", "Рисунок 3 –". */
export interface Caption {
  readonly lines: readonly RegionLine[];
  /** The lead word as printed: "Table", "Fig.". */
  readonly lead: string;
  /** The label after it: "2", "A-1", "III". */
  readonly number: string;
  readonly side: "above" | "below";
}

export interface TableZone {
  readonly kind: "table";
  readonly box: Box;
  readonly found: Decision<ZoneEvidence>;
  /** Column edges, left to right: one more than the columns. */
  readonly xs: readonly number[];
  /** Row edges, top down: one more than the rows. */
  readonly ys: readonly number[];
  readonly cols: Decision<AxisSource>;
  readonly rows: Decision<AxisSource>;
  readonly cells: readonly Cell[];
  /** The rows of the head, from the top. */
  readonly headRows: number;
  readonly aligns: readonly ColumnAlign[];
  readonly border: { readonly color: string; readonly width: number } | null;
  /** Table notes under it: lines that start with a mark found in its cells. */
  readonly notes: readonly RegionLine[];
  readonly caption: Caption | null;
  /** The Table element of a tagged PDF, 0 without. */
  readonly tag: number;
  /** Read on the columns of the table at the end of the page before: its part on this page. */
  readonly continued?: boolean;
}

export interface FigureZone {
  readonly kind: "figure";
  readonly box: Box;
  readonly found: Decision<ZoneEvidence>;
  /** Indices in `PageContent.pictures`. */
  readonly pictures: readonly number[];
  /** It holds vector drawing or labels: drawn as one picture of its box. */
  readonly drawn: boolean;
  /** Words inside: the figure's alternative text, not text of the flow. */
  readonly labels: readonly Word[];
  readonly caption: Caption | null;
}

export type Zone = TableZone | FigureZone | ContentsZone;
