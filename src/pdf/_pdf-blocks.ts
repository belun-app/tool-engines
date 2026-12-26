/**
 * Turns the words, grids and pictures of PDF pages (see _pdf-page.ts) into document blocks:
 * paragraphs that flow again, headings, lists, tables, columns, page headers and footers.
 *
 * Everything here is inference. A PDF stores glyphs at coordinates; where a paragraph ends has
 * to be worked out from the geometry, and the central test is the one a typesetter obeys: a line
 * ended early only if the next word would not have fitted.
 */

import { type Aside, classifyAsides, markSlugs } from "./_pdf-asides.js";
import { endsInLatin, readsRtl } from "./_pdf-bidi.js";
import {
  CONTENTS_LEVEL,
  type ContentsEntry,
  type ContentsZone,
  type TocInfo,
  confirmContents,
  findContents,
  levelLists,
  markContents,
  paintsEntries,
} from "./_pdf-contents.js";
import {
  type CaptionCandidate,
  type CaptionSides,
  type Band as FigureBand,
  ICON_EM,
  type PageLines,
  bindCaptions,
  captionCandidates,
  captionOf,
  captionOptions,
  claimedBox,
  closedBox,
  countSides,
  findBands,
  holdsTable,
  inline,
  isFigureLead,
  isPanel,
  mergeOverlapping,
  pageLines,
  pagePieces,
  seedsOf,
  usualSide,
  withFrames,
  withKey,
  withLabels,
  withSides,
} from "./_pdf-figures.js";
import { DISPLAY_RATIO, isFrontPage } from "./_pdf-front.js";
import {
  BASELINE_TOLERANCE_EM,
  type Box,
  ROW_DESCENT_EM,
  SEG_DESCENT_EM,
  boxOf,
  centreInside,
  centreX,
  centreY,
  joinsLine,
  overlaps,
  sameBaselinePt,
  spanOverlap,
  textBottom,
  textTop,
  union,
  wordCentreY,
} from "./_pdf-geom.js";
import { assignHeadings, numberDepth, unlist } from "./_pdf-headings.js";
import {
  type DroppedGlyphs,
  type GlyphIds,
  SYNTHETIC_GLYPH,
  appendIds,
  idsOfWords,
  missingIds,
} from "./_pdf-ids.js";
import {
  type LaidLine,
  checkAtoms,
  checkBaselines,
  checkCaptions,
  checkCellWords,
  checkDisjoint,
  checkEdges,
  checkJoined,
  checkLabels,
  checkLeaves,
  checkLines,
  checkMathZones,
  checkNode,
  checkOrder,
  checkPartition,
  checkStacked,
  checkTiling,
  checkWritten,
  checkZoneShares,
  checkZoneWords,
  checkZonesApart,
  wallOverflows,
} from "./_pdf-invariants.js";
import {
  AXIS_RULED,
  LEADER_RE,
  PAGE_END,
  RUNNING_RULE_MIN,
  type RejectedBox,
  type Rejects,
  TABLE_MIN_ROWS,
  carriedZone,
  cellMarks,
  decimalMark,
  inZone,
  leadMark,
  linesUnder,
  pageZones,
  regionZones,
  runningRules,
  runsAsText,
  tableNotes,
} from "./_pdf-lattice.js";
import { standardTextWidth } from "./_pdf-lib.js";
import { type LineNumbering, findLineNumbers, withoutLabels } from "./_pdf-line-numbers.js";
import {
  BULLET_RE,
  DASH_RE,
  LEFT_MIN_LINES,
  LETTER_RE,
  MEASURE_SIZE_SHARE,
  NUMBER_RE,
  ROMAN_RE,
  type RegionLine,
  type RegionLines,
  type RegionMeasure,
  SECOND_STEP_MAX_EM,
  SEGMENT_GAP_EM,
  type Seg,
  TOL_X_EM,
  TOL_X_RECOGNIZED_EM,
  isMarker,
  isRecognised,
  lineOf,
  measureFor,
  measureSizes,
  partOf,
  piecesInReadingOrder,
  regionLines,
  segmentWords,
  segments,
  withPieces,
} from "./_pdf-lines.js";
import { absorb, sourceWord } from "./_pdf-math-lines.js";
import {
  type StyledText,
  atomRuns,
  equationOmml,
  holdsStack,
  numbersApart,
} from "./_pdf-math-write.js";
import { labelText, mathZones, rowWords } from "./_pdf-math-zones.js";
import {
  type MathAtom,
  type MathPart,
  type MathRow,
  type MathZone,
  lineMath,
} from "./_pdf-math.js";
import { type Metrics, measureDocument, median, quantile } from "./_pdf-metrics.js";
import {
  type Band,
  type BandPath,
  DEFAULT_STEP_EM,
  type Decision,
  type Evidence,
  type Gutter,
  type OrderGraph,
  type PageModel,
  type Region,
  type Segmentation,
  type Span,
  type TableStrip,
  bandPath,
  gutterBoxes,
  toPageModel,
} from "./_pdf-model.js";
import {
  type NotePage,
  attachMarks,
  findNotes,
  findNotices,
  matchNotes,
  opensWithMark,
  withoutMark,
} from "./_pdf-notes.js";
import { orderRegions, tagsTrusted } from "./_pdf-order.js";
import { type NumberFormat, pageToken, romanValue } from "./_pdf-page-numbers.js";
import {
  type Glyph,
  type PageContent,
  type Picture,
  type Row,
  type TextStyle,
  type Word,
  hasRtl,
  rowHangs,
} from "./_pdf-page.js";
import { type StripVerdict, sameGutter, segmentPage, withinGutter } from "./_pdf-segment.js";
import { joinTables } from "./_pdf-tables.js";
import type { OutlineItem, Tag } from "./_pdf-tags.js";
import {
  FALLBACK_SPACE_EM,
  HYPHEN_END,
  LOWER_START,
  SPACE_SHARE,
  type Vocabulary,
  breakHeads,
  brokenWord,
  firstUnit,
  hyphenLink,
  vocabularyOf,
} from "./_pdf-words.js";
import type { Caption, Cell, FigureZone, TableZone, Zone } from "./_pdf-zones.js";
import type { Pagination } from "./pdf-to-jpg.js";

export type Run =
  | { t: "text"; text: string; style: TextStyle }
  /** The mark of footnote `note` (an id of `DocumentBlocks.notes`). */
  | { t: "note"; note: number; text: string; style: TextStyle }
  | { t: "tab" }
  | { t: "br" }
  /** A picture set in the line (an entry of a contents list, or its number, drawn as an image). */
  | { t: "picture"; image: ImageBlock }
  | MathRun;

/**
 * A formula: a Word equation, or without OMML the runs it stands for. `omml` holds
 * the content of an `m:oMath` element a line: one, or the lines of a broken equation, top down.
 * Inline (`display` false): an atom set in its line, written as an `m:oMath` where it stands;
 * `text` is its linear text, `before` and `after` are empty. Displayed: a row of a math zone, the
 * whole of its paragraph; `before`, `text` and `after` are the runs of the paragraph written with
 * tabs (the tab to the centre or a left label and its tab before, the right tab and the label
 * after), `label` the number ("" without), `labelLine` the line it is level with (-1: none, the
 * number of the whole array of lines), `side` its edge, `centred` whether the zone is centred in
 * its column.
 */
export interface MathRun {
  t: "math";
  omml: string[];
  labelLine: number;
  display: boolean;
  text: Run[];
  before: Run[];
  after: Run[];
  label: string;
  side: "left" | "right";
  centred: boolean;
}

/**
 * The runs a run stands for without equations: a formula's, else the run itself. A row of a
 * broken equation holds its lines as printed, the formulas set in them included: those stand
 * for theirs in turn.
 */
export const runsOf = (r: Run): readonly Run[] =>
  r.t === "math" ? [...r.before, ...r.text, ...r.after].flatMap(runsOf) : [r];

/**
 * Runs with every formula replaced by what it stands for (`equations: "text"`, plain
 * mode): text runs of one style merged as they were before the formula was a run of its own.
 */
export function flatRuns(runs: readonly Run[]): Run[] {
  if (!runs.some((r) => r.t === "math")) return runs as Run[];
  const out: Run[] = [];
  for (const r of runs)
    for (const s of runsOf(r)) {
      if (s.t === "text") pushText(out, s.text, s.style);
      else out.push(s);
    }
  return out;
}

export interface ListInfo {
  kind: "bullet" | "number";
  level: number;
  /** The bullet character, or the number's suffix style. */
  marker: string;
  format: "decimal" | "lowerLetter" | "upperLetter" | "lowerRoman" | "upperRoman" | "bullet";
  /** Text pattern of the number, e.g. "%1." or "(%1)". */
  pattern: string;
  value: number;
}

/** Where a paragraph stood in the PDF. */
export interface Source {
  page: number;
  rows: number;
  /** The look of most of its text. */
  style: TextStyle;
  /** Shares of bold and italic characters. */
  bold: number;
  italic: number;
  chars: number;
  x0: number;
  /** The tag nearly all of its text has in common. */
  tag?: Tag;
}

export interface Paragraph {
  t: "p";
  runs: Run[];
  align: "left" | "center" | "right" | "both";
  /** Points from the left edge of the text area. */
  indent: number;
  /** Points from the right edge of the text area. */
  right: number;
  /** First-line indent relative to `indent`; negative hangs. */
  first: number;
  before: number;
  after: number;
  /** Baseline distance as a multiple of the font's own line height; 0 = single. */
  spacing: number;
  /** 1 to 6; 0 is no heading. */
  heading: number;
  /**
   * A heading that a running line names when other headings share its level: its text carries
   * the character style that the line's `STYLEREF` field looks for (`RUNNING_TITLE_STYLE`).
   */
  runningTitle?: boolean;
  /** The title of the document. */
  title: boolean;
  /**
   * Text set apart from the flow: a line at the foot of the page that looks like a note but has
   * no mark in the text, or text beside the columns (an aside or sideways text, `sideParagraph`).
   * A paragraph cut by a column or page break goes on past it (`joinAcross`).
   */
  loose: boolean;
  /** A caption bound to a table or figure zone: no heading, written in style Caption. */
  caption?: boolean;
  /** Kept on one page with what follows (a caption above its zone). */
  keepNext?: boolean;
  /** Its lines kept on one page (a table note). */
  keepLines?: boolean;
  /**
   * Its lines carry the PDF's line numbers, which Word writes (`lines: "keep"`); a paragraph
   * without it is left out of Word's count.
   */
  numbered?: boolean;
  /**
   * Its letters narrowed to this percentage of their width (Word's `w:w`), so that no kept line
   * wraps in the font Word puts in place of the PDF's.
   */
  squeeze?: number;
  /** Baseline distance in points, exact (Word's `exact` rule): kept lines at the PDF's pitch. */
  exact?: number;
  /** Set in a monospaced font (code, typescript): its lines are lines as printed. */
  mono?: boolean;
  /**
   * The sizes its first and last runs of text are printed at, points, when they are written
   * smaller (at the PDF's pitch, `pitchSize`): a paragraph cut by a page goes on by them.
   */
  printed?: { first: number; last: number };
  /**
   * The white after its last line to where a full line of its measure ends (`room`), and what its
   * first word and a space take, with the measure's tolerance (`need`), points: a paragraph cut by
   * a page or column break goes on when the line before had no room for the word that opens it.
   */
  fit?: { room: number; need: number };
  source?: Source;
  /** An entry of a contents list (`contentsParagraph`): its level, 1 to 4, 0 for a head of the list. */
  toc?: TocInfo;
  /** The name of the bookmark on it, which an entry of a contents list leads to (`markContents`). */
  bookmark?: string;
  list: ListInfo | null;
  tabs: Array<{ pos: number; align: "left" | "center" | "right" | "decimal"; leader?: "dot" }>;
  rtl: boolean;
  pageBreak: boolean;
  columnBreak: boolean;
  /**
   * The glyphs of the PDF this paragraph holds (list markers, note marks and hyphens taken out of
   * its text included), page by page: see _pdf-ids.ts.
   */
  glyphIds: GlyphIds;
}

export interface TableCell {
  blocks: Block[];
  colSpan: number;
  /** Rows this cell spans; 0 marks a slot covered from above. */
  rowSpan: number;
  shade: string;
  vAlign: "top" | "center" | "bottom";
  /** A rule under the cell: the head rule of a table whose rows are not ruled. */
  ruleBelow?: boolean;
  /** Its left and right margin, points, when either is under the table's CELL_MARGIN. */
  margin?: { left: number; right: number };
  /**
   * How wide its widest line is set in Word's fonts, points (a table with drawn lines): a grid
   * scaled down leaves the cell no more margin than this line leaves it.
   */
  need?: number;
}

/** Which lines of a table are drawn: each side and each inside axis. */
export interface TableRules {
  top: boolean;
  bottom: boolean;
  left: boolean;
  right: boolean;
  insideH: boolean;
  insideV: boolean;
}

export interface Table {
  t: "table";
  /** Column widths, points. */
  cols: number[];
  rows: Array<{ height: number; cells: TableCell[]; cantSplit?: boolean }>;
  /** The look of the lines drawn: all of them, unless `rules` says which. */
  border: { color: string; width: number } | null;
  rules?: TableRules;
  /** The column widths hold, whatever the text (the grid is the lattice's). */
  fixed?: boolean;
  indent: number;
  before: number;
  pageBreak: boolean;
  /** Rows at the top that are the head of the table. */
  header: number;
  /** Where the table stood, for joining its parts over a page break. */
  source?: TableSource;
}

export interface TableSource {
  top: number;
  bottom: number;
  x0: number;
  /** Table element of a tagged PDF; 0 without one. */
  tag: number;
  /** Row elements of the first and the last row. */
  firstRow: number;
  lastRow: number;
  /** Height the next row would have needed. */
  line: number;
  /**
   * The white strip around each inner edge of the table's lattice, from the furthest the text
   * left of the edge reaches to the nearest the text right of it starts, both from the lattice's
   * left edge `x0`; for columns drawn by rules, the rule's place within tolX. Parts are joined by
   * their lattices (`_pdf-tables.ts`).
   */
  gutters: Array<[number, number]>;
  /** The table's columns were carried from the table at the foot of the page before. */
  carried?: boolean;
}

/** A footnote: its paragraphs hang on a mark in the text. */
export interface Note {
  id: number;
  mark: string;
  page: number;
  /** Page the note ends on, when it runs over. */
  until: number;
  /** Note element of a tagged PDF; 0 without one. */
  tag: number;
  blocks: Paragraph[];
  /** Brackets printed around the mark at the note ("(¹)"), or "". */
  open?: string;
  close?: string;
}

export interface ImageBlock {
  t: "image";
  picture: Picture;
  page: number;
  width: number;
  height: number;
  indent: number;
  before: number;
  align: "left" | "center" | "right";
  /** Anchored to the page instead of sitting in the line. */
  float: null | { x: number; y: number; behind: boolean };
  /** Alternative text: the labels of a figure, line by line. */
  alt?: string;
  /** Kept on one page with what follows (a figure above its caption). */
  keepNext?: boolean;
  pageBreak: boolean;
  columnBreak: boolean;
}

export interface Columns {
  t: "columns";
  cols: Block[][];
  widths: number[];
  gaps: number[];
  /** Column i + 1 starts by itself because column i runs to the bottom. */
  flows: boolean[];
}

export type Block = Paragraph | Table | ImageBlock | Columns;

export interface PageBlocks {
  index: number;
  width: number;
  height: number;
  blocks: Block[];
  /** The text runs down to the bottom margin, so the next page follows on by itself. */
  full: boolean;
  /** Where the text of a full page starts and ends. */
  textTop: number;
  textEnd: number;
  /** The last PDF page in here: more than `index` when a table swallowed pages. */
  lastIndex: number;
  /**
   * The margins of the text area of the page's size, which its blocks are laid out in: a page of
   * another size than the first has its own.
   */
  margins: PageMargins;
}

export interface PageMargins {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface RunningLine {
  blocks: Paragraph[];
  /** Distance of the line from the page edge, points. */
  offset: number;
}

export interface DocumentBlocks {
  pages: PageBlocks[];
  body: TextStyle;
  /** Look of Heading 1, 2, … as far as they are used. */
  headings: TextStyle[];
  title: TextStyle | null;
  notes: Note[];
  /** Page indexes with lines that look like notes but have no mark in the text. */
  looseNotes: number[];
  /** The margins of the first page's size. */
  margins: PageMargins;
  header: RunningLine | null;
  footer: RunningLine | null;
  evenHeader: RunningLine | null;
  evenFooter: RunningLine | null;
  /** Header and footer of the first page alone, when it has lines of its own. */
  firstHeader: RunningLine | null;
  firstFooter: RunningLine | null;
  /** The first page has a header and footer of its own: the first parts, or none. */
  titlePage: boolean;
  /**
   * The parts of the pages before the first numbering run, which print no number (a report's
   * cover, summary and contents before its page 1): the running lines those pages carry, without
   * the page field. Null when the numbering starts on the first page.
   */
  front: {
    header: RunningLine | null;
    footer: RunningLine | null;
    evenHeader: RunningLine | null;
    evenFooter: RunningLine | null;
  } | null;
  /**
   * Stretches of pages, by index from `from` to `to`, that print running lines of their own (front
   * matter numbered at the foot before a body numbered in the head; the last page with a line the
   * PDF marks there alone): their parts, which hold the document's lines they carry too. Each
   * starts a Word section on a new page, and the pages after it go back to the document's parts.
   */
  spans?: PageSpan[];
  /**
   * How the document numbers its pages, run by run (front matter in roman numerals, then the
   * body from 1); empty when the pages are counted from 1 or not at all.
   */
  numbering: NumberingRun[];
  /** The PDF breaks words at line ends often enough for Word to do the same. */
  hyphenated: boolean;
  /** Characters on the pages, and how many of them went into the Word header and footer. */
  read: number;
  moved: number;
  /** Characters of table heads printed again on the next page, which Word does by itself. */
  repeats: number;
  /** Repeating lines that are in neither the text nor a header, each wording once. */
  dropped: string[];
  /** Page indexes with a slug in the margin that is left out (running lines removed). */
  margin: number[];
  /**
   * The numbers printed beside the lines (_pdf-line-numbers.ts), which left the text; null when
   * the document has none.
   */
  lineNumbers: LineNumbers | null;
  /** Measures of the body text of the whole document (running lines left out). */
  metrics: Metrics;
  /** Where the glyphs that are in no block or note went: see _pdf-ids.ts and _pdf-debug.ts. */
  ledger: GlyphLedger;
  /** Pictures of the pages that are in no block, with the reason. */
  omitted: OmittedPicture[];
  /**
   * Present when some of the document's Chinese, Japanese or Korean characters are drawn in a font
   * that is no CJK font Word knows (`TextStyle.eastAsia` absent): the CJK family most of its CJK
   * characters are drawn in, which Word is given for those; null when no CJK font is named.
   */
  eastAsia?: { family: string | null };
}

/**
 * A picture left out of the document: `painted-entry`, it paints again the lines of a contents
 * list, which are written as text (`paintsEntries` of _pdf-contents.ts).
 */
export interface OmittedPicture {
  /** The page's index. */
  page: number;
  box: Box;
  reason: "painted-entry";
}

/** The line numbers of a document as the writer and the report need them. */
export interface LineNumbers extends Omit<LineNumbering, "labels"> {
  /** Word numbers the lines, which are kept (`lines: "keep"`); else the numbers were dropped. */
  kept: boolean;
  /** How far left of the text margin Word sets the numbers, points (`w:distance`). */
  distance: number;
  /** The numbers that left the text, on all the pages. */
  count: number;
}

/** Glyphs that left the pages' text outside the blocks and notes. */
export interface GlyphLedger {
  /** Running lines put into the Word header or footer. */
  running: GlyphIds;
  /** Labels of figure zones: drawn with their figure, its alternative text. */
  figures: GlyphIds;
  /** The words of those labels (`ConvertStats.drawnWords`). */
  figureWords: number;
  /** Left out on purpose by the layout, with the reason. */
  dropped: DroppedGlyphs[];
  /** Line numbers that Word writes again (`lines: "keep"`): out of the text, in Word's count. */
  lineNumbers?: GlyphIds;
}

export interface LayoutOptions {
  /**
   * The converter draws a figure as a picture of its box (it has a rasteriser): without it a
   * drawn figure is written as its raster pictures and its labels.
   */
  drawFigures?: boolean;
  running: "word" | "text" | "remove";
  /**
   * Line numbers (bills, court papers): left out of the text, which flows (`drop`, the default),
   * or kept with their lines for Word to number (`keep`), when every page starts afresh or goes
   * on from the one before and every line is counted; else they are dropped. `text` looks for
   * none: every number stays in the text where it is printed.
   */
  lines?: "drop" | "keep" | "text";
  /**
   * Pages around the pages laid out (a page range with its neighbours, `RUN_NEIGHBOURS` of
   * `_pdf-convert.ts`): evidence for the running lines and rules, the line numbers and the slugs
   * of the pages laid out, and nothing else; no block is made of them.
   */
  context?: PageContent[];
  /**
   * The pages of the whole PDF, when the pages laid out are a range of it: the highest page a
   * contents list may name. Without it, the last page laid out or around them.
   */
  pageCount?: number;
  dehyphenate: boolean;
  /** Join a paragraph that continues on the next page or in the next column. */
  joinPages: boolean;
  /** Recognised text of scanned pages, keyed by page index. */
  ocr?: Map<number, string>;
  /** The bookmarks of the PDF. */
  outline?: OutlineItem[];
  /** Filled with what the layout found, for the debug dump (_pdf-debug.ts); costs nothing unset. */
  trace?: LayoutTrace;
  /**
   * Debug only, for the census of tagged tables (`pdf-to-word-dev.mjs tables`, dev/TABLES.md):
   * false hides the tags of a tagged PDF from the table finders, so that the census says what
   * geometry alone finds. Every conversion reads the tags (default true); `convertPdf` sets it only
   * through its internal `debugLayout`.
   */
  tableTags?: boolean;
  /**
   * Debug only, for the census of pagination marks (`pdf-to-word-dev.mjs running`, dev/RUNNING.md,
   * M2): false hides the pagination artifacts of the PDF (`Glyph.artifact`) from the running
   * finder, so that the census says what geometry alone finds. Every conversion reads them
   * (default true); `convertPdf` sets it only through its internal `debugLayout`.
   */
  artifacts?: boolean;
}

/** What the layout found on the pages, for the debug dump. */
export interface LayoutTrace {
  pages: PageTrace[];
  /** Running headers and footers, by group of lines that repeat. */
  running: RunningTrace[];
  /** The line numbers found (_pdf-line-numbers.ts), with the pages whose column failed. */
  lineNumbers?: LineNumbers;
  /** The running rules of each page laid out (`runningRules`): indices into its `rules`. */
  runningRules?: Map<number, number[]>;
  /** The text area of each page size: the margins of the body. */
  areas?: Array<{ L: number; R: number; T: number; B: number }>;
  /** Boxes handed to `latticeOf` that hold no table, with the tests that said so, by page. */
  rejected?: Array<RejectedBox & { page: number }>;
  /** Pairs of parts of a table joined over a page break, each checked by Z9 (`checkJoined`). */
  joins?: number;
  /**
   * The work bounds a page reached, one line each (`page N: …`): past one, the page is as the
   * bounded loop left it. `pdf-to-word-dump.mjs --check` prints them, counted, not failed.
   */
  bounds?: string[];
}

export interface PageTrace {
  index: number;
  /** Segments of the text outside zones, after the notes were taken out. */
  segs: Seg[];
  /** Notes found at the foot of the page; `matched` when their mark was found in the text. */
  notes: Array<{ mark: string; matched: boolean; segs: Seg[] }>;
  /** Lines at the foot that go on with a note of the page before. */
  lead: Seg[];
  /** Invariants of the region layout the page breaks (see _pdf-invariants.ts). */
  invariants: string[];
  /**
   * Breaches counted, not failed: lines beside a table or figure zone (Z2) and words past a drawn
   * wall (Z5); `pdf-to-word-dump.mjs --check` holds the first to a record per document.
   */
  zoneBreaches?: string[];
  /** The zones laid out in the flows of the page's regions (not those inside cells). */
  zones?: Zone[];
  /** The formulas set in lines of the page's regions (`absorb`). */
  atoms?: MathAtom[];
  /** The displayed formulas of the page's regions (`mathZones`). */
  maths?: MathZone[];
  /**
   * The lines of each flow laid out (a region, a cell) in the order laid out: baseline, top and
   * bottom of each.
   */
  laid?: LaidLine[][];
  /** The page model the segmenter cut, and the text area it measured regions outside bands by. */
  model?: PageModel;
  frame?: Span;
  /** The leaf regions of the page and their bands of columns (see _pdf-model.ts). */
  segmentation?: Segmentation;
  /** The page is a front page: text, but no run of it (_pdf-front.ts). */
  front?: boolean;
  /** The reading order of the regions. */
  graph?: OrderGraph;
  /**
   * Line pairs weighed by the measured paragraph rules: whether the line at (x0, y)
   * starts a paragraph, and the tests.
   */
  breaks?: Array<{ y: number; x0: number; decision: Decision<boolean> }>;
}

export interface RunningTrace {
  side: "top" | "bottom";
  /** Put into the Word header or footer; otherwise left out (or kept as text). */
  inWord: boolean;
  lines: Array<{ page: number; y: number; text: string; words: Word[] }>;
}

/** Placeholder characters for page-number fields inside header and footer text. */
export const FIELD_PAGE = "";
export const FIELD_PAGES = "";
/** Before `FIELD_PAGE`, one for each digit of a number printed with leading zeros ("00005"). */
export const FIELD_DIGIT = "";
/**
 * A field that shows a heading's text in a header or footer: `FIELD_REF`, the field's code,
 * `FIELD_RESULT`, the text it shows until Word updates it, `FIELD_END`.
 */
export const FIELD_REF = "";
export const FIELD_RESULT = "";
export const FIELD_END = "";
/** The character style of the headings a running line's field looks for by name. */
export const RUNNING_TITLE_STYLE = { id: "RunningTitle", name: "Running Title" };

const PLAIN: TextStyle = {
  font: "Arial",
  size: 11,
  bold: false,
  italic: false,
  color: "",
  shade: "",
  underline: false,
  strike: false,
  vert: "",
  link: "",
};

/* ------------------------------------------------------------------ *
 * Styles and runs
 * ------------------------------------------------------------------ */

const styleKey = (s: TextStyle) =>
  [s.font, s.size, s.bold, s.italic, s.color, s.shade, s.underline, s.strike, s.vert, s.link].join(
    "|",
  );

/** Glyphs of one run share their style object, so most comparisons end at the first test. */
export const sameStyle = (a: TextStyle, b: TextStyle) =>
  a === b ||
  (a.font === b.font &&
    a.size === b.size &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.color === b.color &&
    a.shade === b.shade &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    a.vert === b.vert &&
    a.link === b.link);

/**
 * Word sets every CJK character of a run in the run's one East Asian face, so CJK text of two CJK
 * families is two runs even where the Latin family is one; text with no CJK character, or a style
 * with no CJK family, goes with either.
 */
const oneEastAsia = (run: { text: string; style: TextStyle }, text: string, style: TextStyle) =>
  run.style.eastAsia === undefined ||
  style.eastAsia === undefined ||
  run.style.eastAsia === style.eastAsia ||
  !EAST_ASIAN.test(text) ||
  !EAST_ASIAN.test(run.text);

function pushText(runs: Run[], text: string, style: TextStyle): void {
  const last = runs[runs.length - 1];
  if (last?.t === "text" && sameStyle(last.style, style) && oneEastAsia(last, text, style)) {
    // Text of a CJK font joined to a run that began in another font of the same look, or with no
    // CJK character yet: the run takes the CJK font's family for its CJK characters
    // (`TextStyle.eastAsia`).
    if (
      style.eastAsia !== undefined &&
      last.style.eastAsia !== style.eastAsia &&
      (last.style.eastAsia === undefined || !EAST_ASIAN.test(last.text))
    )
      last.style = style;
    last.text += text;
  } else runs.push({ t: "text", text, style });
}

/** Runs of styled text: what a formula is written as without OMML. */
function styledRuns(parts: readonly StyledText[]): Run[] {
  const out: Run[] = [];
  for (const r of parts) pushText(out, r.text, r.style);
  return out;
}

/**
 * A formula set in a line: an inline equation when its tree is read, holds a stack (a fraction, a
 * root, a matrix, an accent, an operator with limits: a flat formula is right as text runs and
 * stays editable as text) and is an equation to write (`equationOmml`); else its text (the
 * degraded form). `asText`: the line
 * is written as text, its formulas too (a row that failed to parse is text, whole).
 */
function pushAtom(runs: Run[], atom: MathAtom, asText = false): void {
  const parts = atomRuns(atom);
  const omml = !asText && atom.node && holdsStack(atom.node) ? equationOmml(atom.node) : null;
  if (omml !== null) {
    const text = styledRuns(parts);
    if (text.length > 0) {
      runs.push({
        t: "math",
        omml: [omml],
        labelLine: 0,
        display: false,
        text,
        before: [],
        after: [],
        label: "",
        side: "right",
        centred: false,
      });
      return;
    }
  }
  for (const r of parts) pushText(runs, r.text, r.style);
}

/** The words of the page that `w` holds pieces of (`partsApart`): its own, or its atom's. */
function sourcesOf(w: Word): Word[] {
  const out: Word[] = [];
  for (const x of w.atom ? w.atom.words : [w]) {
    const src = sourceWord(x);
    if (src) out.push(src);
  }
  return out;
}

/** Signs that close a stretch of text: no space before them after a formula they touch. */
const CLOSING_SIGN = /^[.,;:!?)\]}]/;

/**
 * Whether a formula set in a line and its neighbour join with no space: pieces of one word of the
 * PDF (a fraction set in a line is cut from the words of its glyphs, and what is left of such a
 * word stands beside it: word-eq5-tight p2, `𝑎𝑏 ≤ 1/4, with`, the `,` of the word that held `1`
 * and `4`), or a closing sign after the formula less than SPACE_SHARE of a space of its font
 * away (word-eq3-cambria-2col p2, `𝜋²/6,`: the `,` 0.27 pt after the `2` of `𝜋²`, a word of its
 * own by the reader's break after a script; a space of the font is 2.22 pt).
 */
function atomJoins(a: Word, b: Word): boolean {
  if (!a.atom && !b.atom) return false;
  const left = sourcesOf(a);
  if (left.length > 0 && sourcesOf(b).some((s) => left.includes(s))) return true;
  if (!a.atom || b.atom || !CLOSING_SIGN.test(b.text)) return false;
  const g = b.glyphs[0];
  const space = g.sw > 0 ? g.sw : FALLBACK_SPACE_EM * g.style.size;
  return b.x0 - a.x1 < SPACE_SHARE * space;
}

/** Whether `b` follows `a` on their line with no space between (`Word.tightAfter`). */
const tightJoins = (a: Word, b: Word) =>
  b.tightAfter !== undefined && a.glyphs.some((g) => g.id === b.tightAfter);

/**
 * Appends words to `runs`, with spaces between them (none where a formula of the line joins its
 * neighbour, `atomJoins`, or where CJK white parts two words, `tightJoins`); `asText`: formulas in
 * them as text.
 */
function pushWords(runs: Run[], words: Word[], asText = false): void {
  for (const [i, w] of words.entries()) {
    if (i > 0 && !atomJoins(words[i - 1], w) && !tightJoins(words[i - 1], w)) {
      const prev = words[i - 1].glyphs;
      const left = prev[prev.length - 1].style;
      const right = w.glyphs[0].style;
      // An underline or link carries over the space only when both sides have it.
      const underline = left.underline && right.underline;
      const strike = left.strike && right.strike;
      const link = left.link === right.link ? left.link : "";
      const shade = left.shade === right.shade ? left.shade : "";
      // The space joins the run before it when that run is in the space's style (as `pushText`
      // does); its style object is made only for a run of its own.
      const last = runs[runs.length - 1];
      if (
        last?.t === "text" &&
        last.style.font === left.font &&
        last.style.size === left.size &&
        last.style.bold === left.bold &&
        last.style.italic === left.italic &&
        last.style.color === left.color &&
        last.style.shade === shade &&
        last.style.underline === underline &&
        last.style.strike === strike &&
        last.style.vert === "" &&
        last.style.link === link
      )
        last.text += " ";
      else
        runs.push({
          t: "text",
          text: " ",
          style: { ...left, vert: "", underline, strike, link, shade },
        });
    }
    // A formula set in the line: its linear text, or its lines.
    if (w.atom) {
      pushAtom(runs, w.atom, asText);
      continue;
    }
    for (const g of w.glyphs) {
      const last = runs[runs.length - 1];
      if (g.note === undefined) pushText(runs, g.c, g.style);
      else if (last?.t === "note" && last.note === g.note) last.text += g.c;
      else runs.push({ t: "note", note: g.note, text: g.c, style: g.style });
    }
  }
}

const rowText = (words: Word[]) => words.map((w) => w.text).join(" ");

/** Characters per style object, scripts left out. */
function styleCounts(words: Word[]): Map<TextStyle, number> {
  const counts = new Map<TextStyle, number>();
  // Glyphs side by side mostly share one style object: the characters of a run of one style are
  // counted first and added at once, when the style changes (so the styles still come in the
  // order they are first met).
  let style: TextStyle | null = null;
  let chars = 0;
  for (const w of words)
    for (const g of w.glyphs) {
      if (g.style.vert) continue;
      if (g.style !== style) {
        if (style) counts.set(style, (counts.get(style) ?? 0) + chars);
        style = g.style;
        chars = 0;
      }
      chars += g.c.length;
    }
  if (style) counts.set(style, (counts.get(style) ?? 0) + chars);
  return counts;
}

/**
 * The entries of `counts` (characters per style object) with the styles `alike` holds one look
 * summed into the first of them, in the order the looks first come.
 */
function sumAlike(
  counts: Map<TextStyle, number>,
  alike: (a: TextStyle, b: TextStyle) => boolean,
): Array<[TextStyle, number]> {
  const out: Array<[TextStyle, number]> = [];
  for (const [style, n] of counts) {
    const e = out.find(([s]) => alike(s, style));
    if (e) e[1] += n;
    else out.push([style, n]);
  }
  return out;
}

/** Two styles alike in all that `dominant` keys them by (no underline, strike-out or link). */
const samePlainLook = (a: TextStyle, b: TextStyle) =>
  a.font === b.font &&
  a.size === b.size &&
  a.bold === b.bold &&
  a.italic === b.italic &&
  a.color === b.color &&
  a.shade === b.shade &&
  a.vert === b.vert;

function dominant(words: Word[]): TextStyle {
  // Styles alike have one key: a single look needs none.
  const looks = sumAlike(styleCounts(words), samePlainLook);
  if (looks.length === 1) return looks[0][0];
  const counts = new Map<string, { n: number; s: TextStyle }>();
  for (const [style, n] of looks) {
    const key = styleKey({ ...style, underline: false, strike: false, link: "" });
    const e = counts.get(key) ?? { n: 0, s: style };
    e.n += n;
    counts.set(key, e);
  }
  let best: { n: number; s: TextStyle } | null = null;
  for (const e of counts.values()) if (!best || e.n > best.n) best = e;
  return best?.s ?? words[0]?.glyphs[0]?.style ?? PLAIN;
}

const boldShare = (words: Word[]) => {
  let bold = 0;
  let all = 0;
  for (const w of words)
    for (const g of w.glyphs) {
      all += g.c.length;
      if (g.style.bold) bold += g.c.length;
    }
  return all ? bold / all : 0;
};

/* ------------------------------------------------------------------ *
 * Flow: segments of one column to blocks
 * ------------------------------------------------------------------ */

/** What `buildFlow` lays out for one region: its segments and its zones. */
export interface FlowContent {
  segs: Seg[];
  zones: Zone[];
  /** The region's table zones of stage B, read when the page was prepared. */
  strips?: readonly StripZone[];
  /** The region's displayed formulas, found when the page was prepared. */
  maths?: readonly MathZone[];
}

interface FlowContext {
  page: PageContent;
  body: TextStyle;
  headings: TextStyle[];
  options: LayoutOptions;
  inCell: boolean;
  /** Words of the document, lower case. */
  vocab: Vocabulary;
  /** Words of lines that look like notes but lead nowhere. */
  loose: Set<Word>;
  notes: Note[];
  /** Measures of the document's text; those of the page are `page.metrics`. */
  metrics: Metrics;
  /** Where glyphs that go into no block are recorded. */
  ledger: GlyphLedger;
  /** The page's part of the debug trace, when one is kept. */
  trace?: PageTrace;
  /** Where the captions of each lead word stand in the document. */
  sides: CaptionSides;
  /** Words of the display type of chapter titles that come back at the head of their pages. */
  titles?: ReadonlySet<Word>;
  /** The running rules of each page by index (indices into `page.rules`): no table's border. */
  running: ReadonlyMap<number, ReadonlySet<number>>;
  /** Line numbers that Word writes (`lines: "keep"`): their pages keep their lines. */
  kept?: KeptLines;
  /** The page is a front page (_pdf-front.ts): blocks side by side are read one after the other. */
  front?: boolean;
}

/** The pages whose lines are kept for Word's line numbers, and the words of their labelled rows. */
interface KeptLines {
  /** Page index → the pitch of its labelled lines, points. */
  pages: ReadonlyMap<number, number>;
  words: ReadonlySet<Word>;
}

/**
 * The lines of a region's flow from the pieces `takeNotes` left of it: pieces whose baselines
 * join (`joinsLine`, from the first piece of a line) are one line, top down. The line's baseline
 * is its first piece's, its size the largest.
 */
function flowLines(segs: Seg[]): RegionLine[] {
  const sorted = [...segs].sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const groups: Array<{ y: number; size: number; pieces: Seg[] }> = [];
  for (const s of sorted) {
    const last = groups[groups.length - 1];
    if (last && joinsLine(last.y, last.size, s.y, s.size)) {
      last.pieces.push(s);
      last.size = Math.max(last.size, s.size);
    } else groups.push({ y: s.y, size: s.size, pieces: [s] });
  }
  return groups.map(({ y, size, pieces }) => {
    const read = piecesInReadingOrder(pieces.sort((a, b) => a.x0 - b.x0));
    const words = read.flatMap((s) => s.words);
    const row: Row = { y, size, words };
    return withPieces(row, row, words, read);
  });
}

const wordsIn = (line: RegionLine): Word[] => line.pieces.flatMap((s) => s.words);

/** The heading element most of a line belongs to, or 0. */
function headingTag(line: RegionLine): number {
  let own = 0;
  let all = 0;
  let block = 0;
  for (const s of line.pieces)
    for (const w of s.words) {
      all += w.text.length;
      if (!w.tag?.heading) continue;
      own += w.text.length;
      block = w.tag.block;
    }
  return own > 0.8 * all ? block : 0;
}

export function blankParagraph(): Paragraph {
  return {
    t: "p",
    runs: [],
    align: "left",
    indent: 0,
    right: 0,
    first: 0,
    before: 0,
    after: 0,
    spacing: 0,
    heading: 0,
    title: false,
    loose: false,
    list: null,
    tabs: [],
    rtl: false,
    pageBreak: false,
    columnBreak: false,
    glyphIds: [],
  };
}

/**
 * The `Table` element most of the words of a table's rows carry (when 80% of them carry it), and
 * the `TR` elements of its first and last rows: how its parts are joined over a page break.
 */
function rowTags(words: Word[][]): { tag: number; firstRow: number; lastRow: number } {
  const all = words.flat();
  const id = all.find((w) => w.tag?.table)?.tag?.table ?? 0;
  const same = id > 0 && all.filter((w) => w.tag?.table === id).length >= 0.8 * all.length;
  const rowOf = (list: Word[] | undefined) => list?.find((w) => w.tag?.row)?.tag?.row ?? 0;
  const lines = words.filter((l) => l.length > 0);
  return {
    tag: same ? id : 0,
    firstRow: rowOf(lines[0]),
    lastRow: rowOf(lines[lines.length - 1]),
  };
}

/* ------------------------------------------------------------------ *
 * Tables and figures of zones
 * ------------------------------------------------------------------ */

const decided = <T>(value: T): Decision<T> => ({ value, evidence: [] });

/** A picture that stands in a flow (a region or a cell), as a figure zone of its own. */
function pictureZone(picture: Picture, index: number): FigureZone {
  return {
    kind: "figure",
    box: boxOf(picture),
    found: decided("picture"),
    pictures: [index],
    drawn: false,
    labels: [],
    caption: null,
  };
}

/** A paragraph of a zone's caption: no heading, no title (a bound caption). */
function markCaption(p: Paragraph): void {
  p.caption = true;
  p.heading = 0;
  p.title = false;
}

/** The cell of `zone` that covers each slot of its lattice, row by row. */
function slotOwners(zone: TableZone): Array<Cell | undefined> {
  const cols = zone.xs.length - 1;
  const owners: Array<Cell | undefined> = new Array((zone.ys.length - 1) * cols);
  for (const c of zone.cells)
    for (let r = c.row; r < c.row + c.rowSpan; r++)
      for (let i = c.col; i < c.col + c.colSpan; i++) owners[r * cols + i] = c;
  return owners;
}

/**
 * Breaches of Z3-Z6 by a table zone, invariant breaches of the page in the trace; words past a
 * drawn wall are counted, not failed. The words of a zone are the
 * words of the page whose centre lies in its box.
 */
function countBreaches(zone: TableZone, ctx: FlowContext): void {
  const trace = ctx.trace;
  if (!trace) return;
  const inside = (w: Word) => {
    const y = (textTop(w.y, w.size) + textBottom(w.y, w.size, SEG_DESCENT_EM)) / 2;
    const x = (w.x0 + w.x1) / 2;
    return x > zone.box.x0 && x < zone.box.x1 && y > zone.box.y0 && y < zone.box.y1;
  };
  // The zone's words: its own (cells, notes and caption), and the words of the page in its box that share
  // no glyph with them. The page the flow lays out has rebuilt some words (headings unboxed,
  // note marks joined): they are matched by their glyphs, not by identity.
  const own = [
    ...zone.cells.flatMap((c) => c.lines.flatMap((l) => l.words)),
    ...zone.notes.flatMap((l) => l.words),
    ...(zone.caption?.lines ?? []).flatMap((l) => l.words),
  ];
  const glyphs = new Set(own.flatMap((w) => w.glyphs.map((g) => g.id)));
  const words = [
    ...own,
    ...ctx.page.rows
      .flatMap((r) => r.words)
      .filter((w) => inside(w) && !w.glyphs.some((g) => glyphs.has(g.id))),
  ];
  const found = [
    ...checkZoneWords(zone, words),
    ...checkTiling(zone),
    ...checkCellWords(zone),
    ...checkEdges(zone),
  ];
  trace.invariants.push(
    ...found.map((v) => `${v.invariant} ${zone.found.value} table: ${v.message}`),
  );
  // Words past a drawn wall stay in the cell of their centre: counted, not failed.
  const over = wallOverflows(zone);
  if (over.length) {
    trace.zoneBreaches ??= [];
    for (const v of over)
      trace.zoneBreaches.push(`${v.invariant} ${zone.found.value} table: ${v.message}`);
  }
}

/**
 * The room line spacing adds under the lines of one paragraph and of the paragraph before it
 * are told apart past this many em: a heading set single over text set double, not text at a
 * leading a little over the font's own, which Word's other font sets apart as much.
 */
const SPACING_ROOM_EM = 0.25;

/** A row of at most this many lines is kept on one page. */
export const CANT_SPLIT = 3;
/**
 * The left and right margin of the cells of a table with drawn lines, points, or less where the
 * PDF leaves less white between a cell's text and its wall (`cellMargin`).
 */
export const CELL_MARGIN = 3.5;
/**
 * A cell's margin on a side stays this many points inside the white the PDF leaves there, with
 * half of what its widest line runs past the PDF's in Word's font (`lineOverrun`): Word's widths
 * of a number that fills its cell run up to 0.14 pt (0.5%) past the PDF's in the same font
 * (nist-tn2342), and a word wider than its cell's room is broken inside it.
 */
export const CELL_SLACK_PT = 0.5;

/** The core fonts whose widths Word's fonts of these names have: regular, bold, italic, both. */
const WORD_CORE: Record<string, readonly string[]> = {
  Arial: ["Helvetica", "Helvetica-Bold", "Helvetica", "Helvetica-Bold"],
  "Times New Roman": ["Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic"],
  "Courier New": ["Courier", "Courier", "Courier", "Courier"],
};

/**
 * How much wider than in the PDF a line of words is set in the fonts Word is given, points, none
 * when it is narrower, and the PDF's ends of the line: the Latin-1 characters of Word's Arial,
 * Times New Roman and Courier New are measured with the widths of their core twins, one space
 * between words; any other glyph (another font, a script, a formula) is as wide as the PDF sets
 * it. Arial written for a font with narrower digits widens a column of numbers by a tenth. Dot
 * leaders are no words of the line here (they are dropped from the cell); null for a line of
 * nothing else. One pass over the glyphs, nothing allocated but the answer.
 */
function lineOverrun(words: readonly Word[]): { over: number; x0: number; x1: number } | null {
  let width = 0;
  let x0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let kept = 0;
  for (let k = 0; k < words.length; k++) {
    const w = words[k];
    if (LEADER_RE.test(w.text)) continue;
    x0 = Math.min(x0, w.x0);
    x1 = Math.max(x1, w.x1);
    if (w.atom) width += w.x1 - w.x0;
    else {
      const glyphs = w.glyphs;
      for (let j = 0; j < glyphs.length; j++) {
        const g = glyphs[j];
        const s = g.style;
        const core = s.vert
          ? undefined
          : WORD_CORE[s.font]?.[(s.bold ? 1 : 0) + (s.italic ? 2 : 0)];
        const code = g.c.length === 1 ? g.c.charCodeAt(0) : 0;
        const latin = (code >= 32 && code <= 126) || (code >= 0xa0 && code <= 0xff);
        if (j === 0 && kept > 0) width += core ? standardTextWidth(" ", core, s.size) : g.sw;
        width += core && latin ? standardTextWidth(g.c, core, s.size) : g.w;
      }
    }
    kept++;
  }
  return kept === 0 ? null : { over: Math.max(0, width - (x1 - x0)), x0, x1 };
}

/**
 * The margins of a cell of a table with drawn lines, each side on its own: CELL_MARGIN, or the
 * white the PDF leaves between the cell's text and that wall less the slack (CELL_SLACK_PT and
 * half the overrun of its widest line in Word's fonts) when that is less (a number that fills
 * its cell), down to none; and together no more than the cell leaves beside its widest line in
 * Word with that slack (text that runs past a wall in the PDF). Text that fits its cell in the
 * PDF fits it in Word, whose margins are inside the column's width; the other cells of the table
 * keep their own margins. `margin` is null when both sides keep CELL_MARGIN; `need` is how wide
 * the widest line is set in Word's fonts. Null for a cell without text.
 */
function cellMargin(
  cell: Cell,
  xs: readonly number[],
): { margin: TableCell["margin"] | null; need: number } | null {
  let most = Number.NEGATIVE_INFINITY;
  let ink0 = Number.POSITIVE_INFINITY;
  let ink1 = Number.NEGATIVE_INFINITY;
  let needed = Number.NEGATIVE_INFINITY;
  let lines = 0;
  for (const l of cell.lines) {
    const line = lineOverrun(l.words);
    if (!line) continue;
    lines++;
    most = Math.max(most, line.over);
    ink0 = Math.min(ink0, line.x0);
    ink1 = Math.max(ink1, line.x1);
    needed = Math.max(needed, line.x1 - line.x0 + line.over);
  }
  if (lines === 0) return null;
  const slack = CELL_SLACK_PT + most / 2;
  const white = (d: number) => Math.min(CELL_MARGIN, Math.max(0, d - slack));
  const x0 = xs[cell.col];
  const x1 = xs[cell.col + cell.colSpan];
  let left = white(ink0 - x0);
  let right = white(x1 - ink1);
  const room = Math.max(0, x1 - x0 - needed - 2 * CELL_SLACK_PT);
  if (left + right > room) {
    const share = room / (left + right);
    left *= share;
    right *= share;
  }
  return {
    margin: left < CELL_MARGIN || right < CELL_MARGIN ? { left, right } : null,
    need: needed,
  };
}

/**
 * White above a cell's ink past which its text may stand anything but top, in em of the cell's
 * text (the 2.4 pt of the legacy grid tables at the 10 pt they were set on).
 */
const VALIGN_ROOM_EM = 0.24;
/** Centred: the white above and below differ by less than this share of both. */
const VALIGN_EVEN = 0.35;
/** At the bottom: the white above is this many times the white below (floored at VALIGN_FLOOR_EM)… */
const VALIGN_BOTTOM = 3;
/** …the white below counted as at least this many em (2 pt at 10 pt)… */
const VALIGN_FLOOR_EM = 0.2;
/** …and the white above is more than this many em (8 pt at 10 pt). */
const VALIGN_BOTTOM_EM = 0.8;

/** How the ink of a cell stands in its box: centred or at the bottom when clearly so, else top. */
function inkAlign(segs: readonly Seg[], own: Box): TableCell["vAlign"] {
  if (segs.length === 0) return "top";
  const em = median(segs.map((s) => s.size));
  const above = Math.min(...segs.map((s) => s.y0)) - own.y0;
  const below = own.y1 - Math.max(...segs.map((s) => s.y1));
  if (above > VALIGN_ROOM_EM * em && Math.abs(above - below) < VALIGN_EVEN * (above + below))
    return "center";
  if (
    above > VALIGN_BOTTOM * Math.max(VALIGN_FLOOR_EM * em, below) &&
    above > VALIGN_BOTTOM_EM * em
  )
    return "bottom";
  return "top";
}

/**
 * The lines of a table zone the PDF draws (borders per axis): the inside lines of each
 * ruled axis; the outer box when the zone's lattice is drawn closed (`border`) or a lattice or a
 * frame of the page has its box; else each side where a rule of the page runs along it across
 * AXIS_RULED of the zone, within a step of its text; and, when its rows are not ruled, the rule
 * between its head and its body. Running rules are no border.
 */
function tableRules(
  zone: TableZone,
  page: PageContent,
  running: ReadonlySet<number>,
): { rules: TableRules; head: boolean; border: Table["border"] } {
  const { box } = zone;
  const tol = tolOf(page);
  const step = usualStep(page);
  const same = (b: Box) =>
    Math.abs(b.x0 - box.x0) <= tol &&
    Math.abs(b.x1 - box.x1) <= tol &&
    Math.abs(b.y0 - box.y0) <= tol &&
    Math.abs(b.y1 - box.y1) <= tol;
  const closed = zone.border !== null || [...page.lattices, ...page.frames].some(same);
  const drawn: Box[] = [];
  const across = (r: Box) =>
    spanOverlap(r.x0, r.x1, box.x0, box.x1) >= AXIS_RULED * (box.x1 - box.x0);
  const down = (r: Box) =>
    spanOverlap(r.y0, r.y1, box.y0, box.y1) >= AXIS_RULED * (box.y1 - box.y0);
  const ruleAcross = (from: number, to: number) => {
    const r = page.rules.find(
      (x, k) => !running.has(k) && across(x) && centreY(x) >= from && centreY(x) <= to,
    );
    if (r) drawn.push(r);
    return r !== undefined;
  };
  const ruleDown = (x: number) => {
    const r = page.vrules.find((v) => down(v) && Math.abs(centreX(v) - x) <= tol);
    if (r) drawn.push(r);
    return r !== undefined;
  };
  const lines = zone.cells.flatMap((c) => c.lines);
  const top = Math.min(...lines.map((l) => l.y0));
  const bottom = Math.max(...lines.map((l) => l.y1));
  const rules: TableRules = {
    top: closed || ruleAcross(top - step, top),
    bottom: closed || ruleAcross(bottom, bottom + step),
    left: closed || ruleDown(box.x0),
    right: closed || ruleDown(box.x1),
    insideH: zone.rows.value === "rules",
    insideV: zone.cols.value === "rules",
  };
  const heads = zone.cells.filter((c) => c.head).flatMap((c) => c.lines);
  const bodies = zone.cells.filter((c) => !c.head).flatMap((c) => c.lines);
  const head =
    !rules.insideH &&
    heads.length > 0 &&
    bodies.length > 0 &&
    ruleAcross(Math.max(...heads.map((l) => l.y1)), Math.min(...bodies.map((l) => l.y0)));
  const any = head || Object.values(rules).some(Boolean);
  // A rule's weight is the thinner side of its box.
  const width =
    zone.border?.width ??
    (drawn.length ? median(drawn.map((r) => Math.min(r.x1 - r.x0, r.y1 - r.y0))) : 0);
  return { rules, head, border: any ? { color: zone.border?.color ?? "auto", width } : null };
}

/**
 * A table zone as a Word table, the one builder of tables: the lattice is its grid,
 * and the grid is fixed; the cells and their spans are the zone's; a cell's text is laid out by
 * the paragraph rules with its column as the frame and no indent of the page's, a leader in it
 * left out; the columns stand as `aligns` says (a decimal column on a tab at its marks); the lines
 * the PDF draws are drawn (`tableRules`); a row of CANT_SPLIT lines or fewer stays on one page.
 */
function tableBlock(zone: TableZone, L: number, ctx: FlowContext): Table {
  countBreaches(zone, ctx);
  const { xs, ys } = zone;
  const cols = xs.length - 1;
  const owners = slotOwners(zone);
  const drawn = tableRules(zone, ctx.page, ctx.running.get(ctx.page.index) ?? new Set());
  // The cells' text is read in the frame of the usual margin; Word's margin of a cell is the PDF's
  // white when that is less, and a decimal stop is measured from the text's edge in the cell's
  // own margin, so the marks of a column stand at one place whatever its cells' margins.
  const pad = drawn.border ? CELL_MARGIN : 0;
  const cellCtx = { ...ctx, inCell: true };
  const decimal = zone.aligns.map((a, k) => {
    if (a !== "decimal") return 0;
    const body = zone.cells.filter(
      (c) => c.col === k && c.colSpan === 1 && !c.head && c.lines.length > 0,
    );
    return median(body.map((c) => decimalMark(c.lines.flatMap((l) => l.words)))) - xs[k];
  });
  const cellOf = (cell: Cell): TableCell => {
    const frame: Box = {
      x0: xs[cell.col],
      x1: xs[cell.col + cell.colSpan],
      y0: ys[cell.row],
      y1: ys[cell.row + cell.rowSpan],
    };
    const leaders = cell.lines.flatMap((l) => l.words.filter((w) => LEADER_RE.test(w.text)));
    for (const part of idsOfWords(ctx.page.index, leaders))
      ctx.ledger.dropped.push({ ...part, reason: "leader" });
    const segs: Seg[] = [];
    for (const l of cell.lines)
      for (const s of l.pieces) {
        if (!s.words.some((w) => LEADER_RE.test(w.text))) {
          segs.push(s);
          continue;
        }
        const words = s.words.filter((w) => !LEADER_RE.test(w.text));
        if (words.length) segs.push(...segments({ y: s.y, size: s.size, words }, words));
      }
    const pictures = ctx.page.pictures.flatMap((p, k) =>
      centreInside(p, frame) && !p.behind ? [pictureZone(p, k)] : [],
    );
    const blocks =
      segs.length || pictures.length
        ? // A cell's lines take in the formulas set in them, as a region's do (`absorbed`).
          buildFlow(
            absorb(flowLines(segs), ctx.page),
            pictures,
            frame.x0 + pad,
            frame.x1 - pad,
            cellCtx,
          )
        : [];
    const align = cell.colSpan === 1 && !cell.head ? zone.aligns[cell.col] : "left";
    const fitted = drawn.border ? cellMargin(cell, xs) : null;
    const margin = fitted?.margin ?? null;
    const left = drawn.border ? (margin?.left ?? CELL_MARGIN) : 0;
    for (const b of blocks) {
      if (b.t !== "p") continue;
      b.right = 0;
      if (!b.list) {
        b.indent = 0;
        b.first = 0;
      }
      if (align === "right" || align === "center") b.align = align;
      else if (align === "decimal" && b.tabs.length === 0) {
        b.tabs.push({ pos: decimal[cell.col] - left, align: "decimal" });
        b.runs.unshift({ t: "tab" });
      }
    }
    const first = blocks[0];
    if (first && first.t !== "columns") first.before = 0;
    return {
      blocks,
      colSpan: cell.colSpan,
      rowSpan: cell.rowSpan,
      shade: cell.shade,
      vAlign: inkAlign(segs, frame),
      ...(margin ? { margin } : {}),
      ...(fitted ? { need: fitted.need } : {}),
    };
  };
  const heights = ys.slice(1).map((y, r) => y - ys[r]);
  // The cells that start in each row, in the zone's order.
  const byRow = heights.map((): Cell[] => []);
  for (const c of zone.cells) byRow[c.row]?.push(c);
  const lineCount = (r: number) => Math.max(0, ...byRow[r].map((c) => c.lines.length));
  const rows: Table["rows"] = heights.map((h, r) => ({
    height: zone.rows.value === "rules" ? h : 0,
    cells: [],
    cantSplit: lineCount(r) <= CANT_SPLIT,
  }));
  for (let r = 0; r < rows.length; r++) {
    let c = 0;
    while (c < cols) {
      const own = owners[r * cols + c];
      if (!own) {
        rows[r].cells.push({ blocks: [], colSpan: 1, rowSpan: 1, shade: "", vAlign: "top" });
        c++;
        continue;
      }
      if (own.row !== r)
        rows[r].cells.push({
          blocks: [],
          colSpan: own.colSpan,
          rowSpan: 0,
          shade: own.shade,
          vAlign: "top",
        });
      else rows[r].cells.push(cellOf(own));
      c += own.colSpan;
    }
  }
  const header = zone.headRows < rows.length ? zone.headRows : 0;
  if (drawn.head && header > 0) for (const cell of rows[header - 1].cells) cell.ruleBelow = true;
  // The words of each row top down, for the tags.
  const words = heights.map((_, r) =>
    byRow[r]
      .flatMap((c) => c.lines)
      .sort((a, b) => a.row.y - b.row.y || a.x0 - b.x0)
      .flatMap((l) => l.words),
  );
  // The white around each inner edge: the text of the cells that end at it and start at it. An
  // edge drawn by a rule is where the rule is, to tolX: the white beside it is the cells' padding.
  const tol = tolOf(ctx.page);
  const gutters = xs.slice(1, -1).map((x, i): [number, number] => {
    if (zone.cols.value === "rules") return [x - tol - xs[0], x + tol - xs[0]];
    const ink = (pick: (c: Cell) => boolean) =>
      zone.cells.filter(pick).flatMap((c) => c.lines.flatMap((l) => l.words));
    const left = ink((c) => c.col + c.colSpan - 1 === i);
    const right = ink((c) => c.col === i + 1);
    const lo = left.length ? Math.min(x, Math.max(...left.map((w) => w.x1))) : x;
    const hi = right.length ? Math.max(x, Math.min(...right.map((w) => w.x0))) : x;
    return [lo - xs[0], hi - xs[0]];
  });
  return {
    t: "table",
    cols: xs.slice(1).map((x, i) => x - xs[i]),
    rows,
    border: drawn.border,
    rules: drawn.rules,
    fixed: true,
    indent: xs[0] - L,
    before: 0,
    pageBreak: false,
    header,
    source: {
      top: zone.box.y0,
      bottom: zone.box.y1,
      x0: xs[0],
      ...rowTags(words),
      line: Math.max(...heights.slice(-3)),
      gutters,
      ...(zone.continued ? { carried: true } : {}),
    },
  };
}

/**
 * The picture of a figure zone: its one picture, or, when the figure is drawn (vector drawing,
 * labels, several pictures), a picture of its box, drawn once the layout is done.
 */
function figurePicture(zone: FigureZone, page: PageContent): Picture {
  if (!zone.drawn) return page.pictures[zone.pictures[0]];
  return {
    ...boxOf(zone.box),
    source: null,
    ref: null,
    rotate: 0,
    flip: false,
    crop: null,
    behind: false,
    vector: true,
  };
}

/**
 * The image block of a figure zone that stands in a flow between `L` and `R`. One set with a line
 * (`withLine`: a section number or an entry drawn as an image) keeps its place across the column
 * and stays with the line after it.
 */
function pictureBlock(
  zone: FigureZone,
  L: number,
  R: number,
  ctx: FlowContext,
  withLine = false,
): ImageBlock {
  const p = figurePicture(zone, ctx.page);
  const turned = Math.abs(p.rotate) === 90;
  const w = p.x1 - p.x0;
  const h = p.y1 - p.y0;
  const mid = Math.abs(centreX(p) - (L + R) / 2) < 0.04 * (R - L) + 3;
  const wide = w > 0.92 * (R - L);
  const block: ImageBlock = {
    t: "image",
    picture: p,
    page: ctx.page.index,
    width: turned ? h : w,
    height: turned ? w : h,
    indent: mid || wide ? 0 : Math.max(0, p.x0 - L),
    before: 0,
    align: mid ? "center" : "left",
    float: null,
    pageBreak: false,
    columnBreak: false,
  };
  if (withLine) block.keepNext = true;
  else if (!ctx.inCell) {
    // One picture a figure, centred in its column; its labels are its alternative text.
    block.align = "center";
    block.indent = 0;
    const alt = labelLines(zone.labels).map(lineText).join("; ");
    if (alt) block.alt = alt;
    if (zone.caption?.side === "below") block.keepNext = true;
  }
  return block;
}

const lineText = (l: RegionLine) => l.words.map((w) => w.text).join(" ");

/** The labels of a figure as lines, top down: the pieces of the rows they stand on. */
function labelLines(labels: readonly Word[]): RegionLine[] {
  const rows: Row[] = [];
  for (const w of [...labels].sort((a, b) => a.y - b.y || a.x0 - b.x0)) {
    const last = rows[rows.length - 1];
    if (last && joinsLine(last.y, last.size, w.y, w.size)) last.words.push(w);
    else rows.push({ y: w.y, size: w.size, words: [w] });
  }
  for (const r of rows) r.words.sort((a, b) => a.x0 - b.x0);
  return pagePieces(rows, new Set());
}

/**
 * Table notes as written: kept on one page each, the mark they open with raised.
 * `marks` are the first words of the notes' lines that open with a mark.
 */
function asNotes(paragraphs: readonly Block[], marks: readonly Word[]): void {
  for (const b of paragraphs) {
    if (b.t !== "p") continue;
    b.keepLines = true;
    const first = b.runs[0];
    if (first?.t !== "text" || first.style.vert !== "") continue;
    const mark = marks.find((w) => first.text.startsWith(w.text));
    if (!mark) continue;
    const rest = first.text.slice(mark.text.length);
    b.runs.splice(
      0,
      1,
      { t: "text", text: mark.text, style: { ...first.style, vert: "superscript" } },
      ...(rest ? [{ ...first, text: rest }] : []),
    );
  }
}

/** The first words of a zone's note lines that open with a mark. */
const noteMarks = (zone: TableZone) =>
  zone.notes.flatMap((l) => (l.words.length && leadMark(l.words[0]) ? [l.words[0]] : []));

interface Draft {
  rows: RegionLine[];
  list: ListInfo | null;
  /** Words of the first row without the list marker. */
  firstWords: Word[] | null;
  /** Where the text of a list item starts: its left edge, its right one read right to left. */
  textX: number;
  mono: boolean;
  /** Right edge the lines reach. */
  right: number;
  /** Its first line is a label and its text, set apart by a tab (`labelledLine`). */
  label?: boolean;
  /** Lines that go on with the one before only for the word broken between them (`brokenWord`). */
  broken?: Set<RegionLine>;
  /** `Paragraph.fit`, outside table cells. */
  fit?: { room: number; need: number };
}

/** Recognises "• item", "1. item", "a) item" at the start of a row. */
/** "(C1)", "C1.", "(A.2)": one to three capitals and a number, a label of an enumeration. */
const PREFIXED_RE = /^(\(?)(\p{Lu}{1,3})(\.?)(\d{1,2})(\)|\.)(?=\s)/u;
/** A series of prefixed labels has at least this many members… */
const PREFIXED_MIN = 3;
/** …each paragraph's first line within this of the others' start, points… */
const PREFIXED_TOL_PT = 2;
/** A member in bold has at least this many characters (a shorter one is a heading). */
const PREFIXED_MIN_CHARS = 40;
/** Steps of two a series of prefixed labels may take. */
const PREFIXED_SKIPS = 1;

/**
 * Paragraphs that open with a label of a letter prefix and a number ("(C1) Decay rate. …" to
 * "(C8) On the optimality of λ. …", over three pages) are the items of one numbered list when at
 * least three of them with one prefix count from 1, each a paragraph whose first line starts
 * where the others' do. The prefix goes into the list's number ("(C%1)"); one alone is text.
 * Labels of a bibliography ("[AB12]") are in brackets, and bold short lines are headings.
 */
function prefixedItems(pages: PageBlocks[]): void {
  const paras: Paragraph[] = [];
  const walk = (blocks: Block[]) => {
    for (const b of blocks)
      if (b.t === "columns") for (const c of b.cols) walk(c);
      else if (b.t === "p") paras.push(b);
  };
  for (const page of pages) walk(page.blocks);
  const series = new Map<string, Array<{ p: Paragraph; value: number; label: string }>>();
  for (const p of paras) {
    if (p.list || p.heading > 0 || p.caption || !p.source) continue;
    const first = p.runs.find((r) => r.t === "text");
    if (first?.t !== "text" || p.runs[0] !== first) continue;
    const m = first.text.match(PREFIXED_RE);
    if (!m || (m[1] === "(") !== (m[5] === ")")) continue;
    if (p.source.bold > 0.95 && p.source.chars < PREFIXED_MIN_CHARS) continue;
    const key = [m[1], m[2], m[3], m[5]].join("|");
    series.set(key, [...(series.get(key) ?? []), { p, value: Number(m[4]), label: m[0] }]);
  }
  for (const [key, members] of series) {
    // Counting from 1, each by one, once by two (a label lost inside another line); a member
    // that does not count is left as it is.
    let last = 0;
    let skips = PREFIXED_SKIPS;
    const kept = members.filter((m) => {
      const skip = last > 0 && m.value === last + 2 && skips > 0;
      if (m.value !== 1 && m.value !== last + 1 && !skip) return false;
      if (skip) skips--;
      last = m.value;
      return true;
    });
    if (kept.length < PREFIXED_MIN) continue;
    const starts = kept.map((m) => m.p.indent + m.p.first).sort((a, b) => a - b);
    const mid = starts[starts.length >> 1];
    const at = kept.filter((m) => Math.abs(m.p.indent + m.p.first - mid) <= PREFIXED_TOL_PT);
    if (at.length < PREFIXED_MIN) continue;
    const [open, prefix, dot, close] = key.split("|");
    for (const { p, value, label } of at) {
      const first = p.runs[0];
      if (first.t !== "text") continue;
      first.text = first.text.slice(label.length).replace(/^\s+/, "");
      p.list = {
        kind: "number",
        level: 0,
        marker: label,
        format: "decimal",
        pattern: `${open}${prefix}${dot}%1${close}`,
        value,
      };
    }
  }
}

/** A roman number counts to at most this in a list's markers ("(xxxix)"). */
const ROMAN_MAX = 39;
/** The letters of a roman marker set as words of their own stand less than this apart, em. */
const ROMAN_SPLIT_GAP_EM = 0.5;
/** …and are at most this many words, brackets included. */
const ROMAN_SPLIT_WORDS = 6;
/** Items whose text starts within this of one another are of one list, points. */
const ROMAN_TEXT_TOL_PT = 2;

/** How many words of its line a list marker takes (`listStart`): more than one for "(i i i )". */
const markerWords = new WeakMap<ListInfo, number>();

/**
 * The words that open a line and spell a roman marker together, set as words of their own
 * ("(i i i )", italic letters each a word): their number, or 1.
 */
function romanWords(words: readonly Word[], size: number): number {
  for (let n = Math.min(ROMAN_SPLIT_WORDS, words.length - 1); n >= 2; n--) {
    const part = words.slice(0, n);
    if (!part.every((w) => /^[()ivxlcIVXLC]+$/.test(w.text))) continue;
    if (part.some((w, k) => k > 0 && w.x0 - part[k - 1].x1 >= ROMAN_SPLIT_GAP_EM * size)) continue;
    const text = part.map((w) => w.text).join("");
    if (ROMAN_RE.test(text) || LETTER_RE.test(text)) return n;
  }
  return 1;
}

/** The value of a roman marker's number, when it is one a list counts to. */
const romanOf = (s: string): number | null => {
  const v = romanValue(s);
  return v !== null && v <= ROMAN_MAX ? v : null;
};

function listStart(
  line: RegionLine,
  next: RegionLine | undefined,
  L: number,
): Draft["list"] | null {
  const words = line.pieces[0].words;
  if (words.length < 2 && line.pieces.length < 2) return null;
  const span = romanWords(words, line.row.size);
  const marker = words
    .slice(0, span)
    .map((w) => w.text)
    .join("");
  const rest = words[span] ?? line.pieces[1]?.words[0];
  if (!rest || hasRtl(marker)) return null;
  const info = listInfo(line, next, L, words, marker, rest);
  if (info && span > 1) markerWords.set(info, span);
  return info;
}

function listInfo(
  line: RegionLine,
  next: RegionLine | undefined,
  L: number,
  words: readonly Word[],
  marker: string,
  rest: Word,
): Draft["list"] | null {
  const gap = rest.x0 - words[0].x1;
  const level = Math.max(0, Math.min(8, Math.round((words[0].x0 - L) / 18)));
  // Word's second-level bullet is an "o" in Courier New: a monospaced "o", or one in a font of its
  // own (the subset Word embeds for it has no FixedPitch flag and one glyph).
  const own = words[0].glyphs[0];
  const letterO = own.mono || own.style.font !== rest.glyphs[0].style.font;
  if (BULLET_RE.test(marker) || (marker === "o" && letterO && gap > 3))
    return { kind: "bullet", level, marker, format: "bullet", pattern: marker, value: 0 };
  if (DASH_RE.test(marker)) {
    // A lone dash can open a line of dialogue; a list item is indented or hangs.
    const hangs = next !== undefined && Math.abs(next.x0 - rest.x0) < 2.5;
    if (words[0].x0 - L > 5 || hangs || gap > 0.5 * line.row.size)
      return { kind: "bullet", level, marker, format: "bullet", pattern: marker, value: 0 };
    return null;
  }
  const num = marker.match(NUMBER_RE);
  if (num) {
    const value = Number(num[1] ?? num[2]);
    const pattern = num[1] !== undefined ? "(%1)" : `%1${num[3]}`;
    return { kind: "number", level, marker, format: "decimal", pattern, value };
  }
  const letter = marker.match(LETTER_RE);
  if (letter) {
    const ch = letter[1] ?? letter[2];
    const lower = ch >= "a";
    return {
      kind: "number",
      level,
      marker,
      format: lower ? "lowerLetter" : "upperLetter",
      pattern: letter[1] !== undefined ? "(%1)" : "%1)",
      value: ch.toLowerCase().charCodeAt(0) - 96,
    };
  }
  const roman = marker.match(ROMAN_RE);
  const value = roman ? romanOf(roman[1] ?? roman[2]) : null;
  if (roman && value !== null) {
    const lower = /[a-z]/.test(marker);
    return {
      kind: "number",
      level,
      marker,
      format: lower ? "lowerRoman" : "upperRoman",
      pattern: roman[1] !== undefined ? "(%1)" : "%1)",
      value,
    };
  }
  return null;
}

/**
 * A marker of one letter that is also a roman number ("(i)", "(v)", "(x)") counts in roman when
 * the item before it or after it at its level is the roman number before or after it: "(i)" over
 * "(ii)", "(v)" under "(iv)". Alone, or between letters, it stays a letter.
 */
function romanLetters(drafts: Draft[]): void {
  const items = drafts.filter((d) => d.list?.kind === "number");
  for (const [k, d] of items.entries()) {
    const l = d.list;
    if (!l || (l.format !== "lowerLetter" && l.format !== "upperLetter")) continue;
    const ch = l.marker.replace(/[()]/g, "");
    const v = romanOf(ch);
    if (v === null) continue;
    const roman = l.format === "lowerLetter" ? "lowerRoman" : "upperRoman";
    // At its level, or with its text where the other's starts (markers of unequal width set
    // flush right: "(i)" starts right of "(ii)").
    const near = (o: Draft | undefined, step: number) =>
      o?.list?.format === roman &&
      (o.list.level === l.level || Math.abs(o.textX - d.textX) <= ROMAN_TEXT_TOL_PT) &&
      o.list.pattern === l.pattern &&
      o.list.value === v + step;
    const by = near(items[k + 1], 1) ? items[k + 1] : near(items[k - 1], -1) ? items[k - 1] : null;
    if (by?.list) d.list = { ...l, format: roman, value: v, level: by.list.level };
  }
}

/** A number that labels a note or an item standing alone on its line: "12.", "3)". */
const ITEM_LABEL_RE = /^\d{1,3}[.)]$/;
/** A label stands at most this far left of its item's text, em. */
const ITEM_LABEL_GAP_EM = 3;
/** The lines of one item are at most this far apart, baseline to baseline, em. */
const ITEM_STEP_EM = 1.5;
/** A label is level with the middle of its item's lines to this, em. */
const ITEM_LABEL_MID_EM = 0.6;

/**
 * Labels set level with the middle of their item's lines, in a column of their own: notes or
 * items numbered as a table of two columns lays them out, the number centred beside its text
 * (crs-rs21534-lo p9, "1." between the two lines of note 1). Each such label goes into the first
 * line of its item, where a list item has its marker, and its own line goes. The item's lines are
 * the run of lines at one start right of the label, a line's step apart, that the label stands
 * between, and the label is level with their middle: a label of a one-line item is on that line
 * already. Items set with no white between them make one run of lines: the run of a label ends
 * halfway to the labels of its column above and below it, so that each of three items of two
 * lines takes its own number.
 */
function centredLabels(lines: RegionLine[]): RegionLine[] {
  const isLabel = (l: RegionLine) =>
    l.pieces.length === 1 && l.words.length === 1 && ITEM_LABEL_RE.test(l.words[0].text);
  if (!lines.some(isLabel)) return lines;
  const byY = [...lines].sort((a, b) => a.row.y - b.row.y);
  const labels = byY.filter(isLabel);
  const merged = new Map<RegionLine, RegionLine>();
  const gone = new Set<RegionLine>();
  for (const label of byY) {
    if (!isLabel(label) || gone.has(label)) continue;
    const size = label.row.size;
    const word = label.words[0];
    const tol = TOL_X_EM * size;
    // The labels of its column, one to each side, bound the lines of its item.
    const column = labels.filter((l) => {
      const other = l.words[0];
      return (
        l !== label && (Math.abs(other.x0 - word.x0) <= tol || Math.abs(other.x1 - word.x1) <= tol)
      );
    });
    const up = column.filter((l) => l.row.y < label.row.y).pop();
    const down = column.find((l) => l.row.y > label.row.y);
    const top = up ? (up.row.y + label.row.y) / 2 : Number.NEGATIVE_INFINITY;
    const bottom = down ? (label.row.y + down.row.y) / 2 : Number.POSITIVE_INFINITY;
    // The text starts right of the label, within reach, at the start of the lines around it.
    const text = byY.filter(
      (l) =>
        l !== label &&
        l.row.y > top &&
        l.row.y < bottom &&
        !isLabel(l) &&
        !gone.has(l) &&
        !merged.has(l) &&
        l.x0 > word.x1 &&
        l.x0 - word.x1 <= ITEM_LABEL_GAP_EM * size &&
        Math.abs(l.row.size - size) <= MEASURE_SIZE_SHARE * size,
    );
    const above = text.filter((l) => l.row.y < label.row.y).pop();
    const below = text.find((l) => l.row.y > label.row.y);
    if (!above || !below) continue;
    const step = ITEM_STEP_EM * size;
    if (label.row.y - above.row.y > step || below.row.y - label.row.y > step) continue;
    if (Math.abs(above.x0 - below.x0) > tol) continue;
    const run = text.filter((l) => Math.abs(l.x0 - above.x0) <= tol);
    let a = run.indexOf(above);
    let b = run.indexOf(below);
    while (a > 0 && run[a].row.y - run[a - 1].row.y <= step) a--;
    while (b + 1 < run.length && run[b + 1].row.y - run[b].row.y <= step) b++;
    const mid = (run[a].row.y + run[b].row.y) / 2;
    if (Math.abs(label.row.y - mid) > ITEM_LABEL_MID_EM * size) continue;
    const first = run[a];
    const [piece, ...rest] = first.pieces;
    const words = [word, ...piece.words];
    const row: Row = { y: first.row.y, size: first.row.size, words: [word, ...first.row.words] };
    merged.set(
      first,
      withPieces(
        first.source,
        row,
        [word, ...first.words],
        [{ ...piece, x0: word.x0, words }, ...rest],
      ),
    );
    gone.add(label);
  }
  if (gone.size === 0) return lines;
  return lines.filter((l) => !gone.has(l)).map((l) => merged.get(l) ?? l);
}

/** What the flow of a region or a cell holds: its lines and its zones, top down. */
type FlowItem = RegionLine | Zone;

const isZone = (x: FlowItem): x is Zone => "kind" in x;

/**
 * Each zone with its table notes (`tableNotes`) among the lines under it; the words of the notes
 * join `zoned`, so that no other zone and no part of the page model takes them.
 */
function withNotes(zones: TableZone[], rows: readonly Row[], zoned: Set<Word>): TableZone[] {
  return zones.map((z) => {
    // The lines under a zone are looked for only when its cells hold a mark.
    if (cellMarks(z).length === 0) return z;
    const notes = tableNotes(z, linesUnder(rows, z.box, zoned));
    for (const l of notes) for (const w of l.words) zoned.add(w);
    return notes.length ? { ...z, notes } : z;
  });
}

/** A table zone of stage B with the lines of its region it was read from (its cells' lines). */
export interface StripZone {
  zone: TableZone;
  lines: RegionLine[];
}

/**
 * The table zones of stage B of a region (`regionZones`) from its lines and its table strips. A
 * strip beside a table zone of stage A is that zone's edge, not the gutter of another table: it
 * meets the zone in y and its gutter reaches the zone's side across (within the gutter's own
 * width). A picture or figure has no columns, so a strip beside one is no edge of it.
 */
function stripTables(
  lines: readonly RegionLine[],
  strips: readonly TableStrip[],
  before: readonly TableZone[],
  L: number,
  R: number,
  options: LayoutOptions,
  recognized: boolean,
  rejected?: Rejects,
): StripZone[] {
  const edge = (s: TableStrip, z: TableZone) => {
    if (s.y0 >= z.box.y1 || s.y1 <= z.box.y0) return false;
    const gx0 = Math.max(...s.left.flatMap((p) => p.words.map((w) => w.x1)));
    const gx1 = Math.min(...s.right.flatMap((p) => p.words.map((w) => w.x0)));
    const wide = Math.max(0, gx1 - gx0);
    return gx0 <= z.box.x1 + wide && gx1 >= z.box.x0 - wide;
  };
  const own = strips.filter((s) => !before.some((z) => edge(s, z)));
  if (own.length === 0 || lines.length === 0) return [];
  // The zone spans the width of the region's text, not its frame: the frame of a column beside
  // a table found before segmentation may reach over that table.
  return regionZones(
    lines,
    own,
    Math.max(L, Math.min(...lines.map((l) => l.x0))),
    Math.min(R, Math.max(...lines.map((l) => l.x1))),
    recognized,
    options.tableTags !== false,
    rejected,
  );
}

/**
 * The table zones of stage B of a region, each with its notes and caption: read once, when the
 * page is prepared, from the lines its flow will lay out (`flowLines` of the region's pieces), so
 * that the table carried to the next page, the cut of the page and the table written are one
 * reading. `zones` are the region's zones of stage A.
 */
function stripZonesOf(
  lines: readonly RegionLine[],
  zones: readonly Zone[],
  strips: readonly TableStrip[],
  L: number,
  R: number,
  ctx: FlowContext,
  rejected?: Rejects,
): StripZone[] {
  const before = zones.filter((z): z is TableZone => z.kind === "table");
  const found = stripTables(
    lines,
    strips,
    before,
    L,
    R,
    ctx.options,
    ctx.page.recognized === true,
    rejected,
  );
  const used = new Set<RegionLine>();
  const out: StripZone[] = [];
  for (const { zone, lines: inside } of found) {
    for (const l of inside) used.add(l);
    // Its notes: the lines under it in the flow, up to the next zone.
    const next = Math.min(
      ...[...zones.map((z) => z.box), ...found.map((f) => f.zone.box)]
        .filter((b) => b.y0 > zone.box.y1)
        .map((b) => b.y0),
    );
    const below = lines.filter((l) => !used.has(l) && l.y0 > zone.box.y1 && l.y0 < next);
    const notes = tableNotes(zone, below);
    for (const l of notes) used.add(l);
    const caption = flowCaption(
      zone.box,
      lines.filter((l) => !used.has(l)),
      ctx.sides,
      usualStep(ctx.page),
      ctx.titles,
    );
    for (const l of caption?.lines ?? []) used.add(l);
    out.push({ zone: notes.length || caption ? { ...zone, notes, caption } : zone, lines: inside });
  }
  return out;
}

/** The words of a zone of stage B: its cells', its notes' and its caption's. */
const stripZoneWords = ({ zone, lines }: StripZone): Word[] =>
  [...lines, ...zone.notes, ...(zone.caption?.lines ?? [])].flatMap((l) => l.words);

/**
 * The flow with the table zones of stage B (`stripZonesOf`, read when the page was prepared) in
 * place of their lines: a line of the flow goes when its words are a zone's. `taken` gets the
 * flow's lines of each zone's cells.
 */
function withStripZones(
  flow: FlowItem[],
  found: readonly StripZone[],
  taken: Map<TableZone, RegionLine[]>,
): FlowItem[] {
  if (found.length === 0) return flow;
  const topOf = (u: FlowItem) => (isZone(u) ? u.box.y0 : u.y0);
  const used = new Set<RegionLine>();
  for (const f of found) {
    const words = new Set(stripZoneWords(f));
    const cells = new Set(f.lines.flatMap((l) => l.words));
    const inside: RegionLine[] = [];
    for (const x of flow) {
      if (isZone(x) || !x.words.every((w) => words.has(w))) continue;
      used.add(x);
      if (x.words.some((w) => cells.has(w))) inside.push(x);
    }
    taken.set(f.zone, inside.length ? inside : f.lines);
  }
  return [...flow.filter((x) => isZone(x) || !used.has(x)), ...found.map((f) => f.zone)].sort(
    (a, b) => topOf(a) - topOf(b),
  );
}

/**
 * The caption of a zone found in a region's flow (stage B): the caption candidate of `lines`
 * directly above or below it, or null. A chapter's title (`titles`) is no caption.
 */
function flowCaption(
  box: Box,
  lines: readonly RegionLine[],
  sides: CaptionSides,
  step: number,
  titles?: ReadonlySet<Word>,
): Caption | null {
  const p = pageLines(lines, step);
  const candidates = captionCandidates(p).filter(
    (c) => !titles?.size || !c.lines.some((l) => l.words.some((w) => titles.has(w))),
  );
  const [best] = bindCaptions(captionOptions([box], candidates, p), candidates, sides);
  return best ? captionFrom(candidates[best.candidate], best.side) : null;
}

/**
 * The table zones from `flow[k]` on that stand beside it: zones of stage A (not taken from the
 * flow's lines) whose tops lie above the bottom of those before them and which overlap none of
 * them across. Lines between them (beside them) are passed over.
 */
function sideBySide(
  flow: readonly FlowItem[],
  k: number,
  taken: ReadonlyMap<TableZone, RegionLine[]>,
): TableZone[] {
  const side: TableZone[] = [flow[k] as TableZone];
  for (let j = k + 1; j < flow.length; j++) {
    const x = flow[j];
    const bottom = Math.max(...side.map((z) => z.box.y1));
    if (!isZone(x)) {
      if ((x.y0 + x.y1) / 2 < bottom) continue;
      break;
    }
    if (x.kind !== "table" || taken.has(x) || x.box.y0 >= bottom) break;
    if (side.some((z) => z.box.x0 < x.box.x1 && x.box.x0 < z.box.x1)) break;
    side.push(x);
  }
  return side;
}

/** Table zones side by side as one block of columns, left to right, each with its notes. */
function zoneColumns(
  side: readonly TableZone[],
  ctx: FlowContext,
  measureOf: (list: readonly RegionLine[]) => RowMeasures,
): Columns {
  const sorted = [...side].sort((a, b) => a.box.x0 - b.box.x0);
  const cols = sorted.map((z): Block[] => {
    const table = tableBlock(z, z.box.x0, ctx);
    table.before = 0;
    const paragraphs = (lines: readonly RegionLine[]) =>
      lines.length
        ? paragraphsOf([...lines], z.box.x0, z.box.x1, ctx, measureOf(lines)).map((d) => {
            const size = median(d.rows.map((r) => r.row.size));
            return finishParagraph(d, z.box.x0, z.box.x1, 1.17 * size, ctx);
          })
        : [];
    const caption = (side: Caption["side"]) => {
      const list = z.caption?.side === side ? paragraphs(z.caption.lines) : [];
      for (const p of list) {
        markCaption(p);
        if (side === "above") p.keepNext = true;
      }
      return list;
    };
    const notes = paragraphs(z.notes);
    asNotes(notes, noteMarks(z));
    return [...caption("above"), table, ...caption("below"), ...notes];
  });
  return {
    t: "columns",
    cols,
    widths: sorted.map((z) => z.box.x1 - z.box.x0),
    gaps: sorted.slice(1).map((z, i) => z.box.x0 - sorted[i].box.x1),
    flows: sorted.slice(1).map(() => false),
  };
}

const isMath = (x: FlowItem | MathZone): x is MathZone => "kind" in x && x.kind === "math";

/**
 * The math zones of a flow that are laid out (`zones`) and the flow lines they take (`taken`): a
 * zone whose every word is on a line of the flow that holds only words of that zone. A zone that
 * is not (a word rebuilt on the way: a note mark joined) leaves its lines in the flow as text.
 */
function liveMaths(
  lines: readonly RegionLine[],
  maths: readonly MathZone[],
): { zones: MathZone[]; taken: Set<RegionLine> } {
  const taken = new Set<RegionLine>();
  if (maths.length === 0) return { zones: [], taken };
  const zoneOf = new Map<Word, MathZone>();
  for (const z of maths) for (const w of mathZoneWords(z)) zoneOf.set(w, z);
  const byZone = new Map<MathZone, RegionLine[]>();
  for (const l of lines) {
    const z = l.words.length > 0 ? zoneOf.get(l.words[0]) : undefined;
    if (!z || !l.words.every((w) => zoneOf.get(w) === z)) continue;
    byZone.set(z, [...(byZone.get(z) ?? []), l]);
  }
  const zones: MathZone[] = [];
  for (const [z, list] of byZone) {
    const on = new Set(list.flatMap((l) => l.words));
    if (!mathZoneWords(z).every((w) => on.has(w))) continue;
    zones.push(z);
    for (const l of list) taken.add(l);
  }
  return { zones, taken };
}

/**
 * One row of a math zone as a paragraph: an equation when its tree is read, else its
 * lines top down with a line break between them. Written with tabs (and without OMML) the
 * formula stands on a centre tab when the zone is centred in its column, at its indent when it is
 * not, and its label after a tab at the right edge (before the formula at the left); an equation
 * is one run (`MathRun`) holding those runs, the writer chooses (`_docx.ts`).
 */
function mathParagraph(
  row: MathRow,
  zone: MathZone,
  L: number,
  R: number,
  ctx: FlowContext,
): Paragraph {
  const p = blankParagraph();
  const label = new Set(row.label?.words ?? []);
  const lines = row.lines
    .map((l) => l.words.filter((w) => !label.has(w)))
    .filter((ws) => ws.length);
  const words = lines.flat();
  const labelWords = [...(row.label?.words ?? [])];
  p.glyphIds = idsOfWords(ctx.page.index, [...words, ...labelWords]);
  // A note's mark stays a mark (a reference of Word's, which linear text cannot hold): a row
  // with one is written as its words (nist-sp800-38d p21, "… are complete blocks.²").
  const marked = words.some((w) => w.glyphs.some((g) => g.note !== undefined));
  const node = row.node && words.length > 0 && !marked ? row.node : null;
  // The equation: the row's tree, or a tree a line (a broken equation, written as its lines).
  const parts = row.node ? null : row.parts;
  const trees =
    words.length > 0 && !marked ? (row.node ? [row.node] : (parts ?? []).map((q) => q.node)) : [];
  const omml = trees.map(equationOmml);
  const equation = trees.length > 0 && omml.every((x) => x !== null);
  const before: Run[] = [];
  const text: Run[] = [];
  const after: Run[] = [];
  const formula = () => {
    // A tree with no stack is its words as the page set them, scripts raised and lowered: linear
    // text would show its notation ("inc_s(X)=MSB_(len(X)-s)(X)", nist-sp800-38d p19, a row too
    // wordy to be an equation, checked in Word). An equation keeps its OMML. A tree
    // that sets two numbers apart (`numbersApart`) is its words too: a row of a table, no formula.
    if (node && (!holdsStack(node) || numbersApart(node).length > 0)) {
      for (const [k, ws] of lines.entries()) {
        if (k > 0) text.push({ t: "br" });
        pushWords(text, ws, true);
      }
      return;
    }
    if (node) {
      const atom: MathAtom = {
        box: row.box,
        baseline: row.lines[0].row.y,
        node,
        words: rowWords(row),
        lines: lines,
        bars: [],
      };
      for (const r of atomRuns(atom)) pushText(text, r.text, r.style);
      return;
    }
    // Lines of a row that is no one tree: text, their formulas too, unless they are an equation's
    // (a broken equation, written as its lines).
    for (const [k, ws] of lines.entries()) {
      if (k > 0) text.push({ t: "br" });
      pushWords(text, ws, !equation);
    }
  };
  const done = (centred: boolean) => {
    if (equation && text.length > 0) {
      p.runs.push({
        t: "math",
        omml: omml as string[],
        labelLine: labelLine(parts, labelWords),
        display: true,
        text,
        before,
        after,
        label: labelText(labelWords),
        side: row.label?.side ?? "right",
        centred,
      });
      return p;
    }
    // A tab stands between the parts: no text runs to merge.
    p.runs = [...before, ...text, ...after];
    return p;
  };
  // Centred or set in is decided once for the zone, by its rows' extent without their labels:
  // a short row of a centred display is centred,
  // and the rows of one zone align alike. A row set in keeps its own left end.
  const x0 = Math.min(...words.map((w) => w.x0));
  const own = zone.rows.flatMap((r) => {
    const out = new Set(r.label?.words ?? []);
    return r.lines.flatMap((l) => l.words.filter((w) => !out.has(w)));
  });
  const zx0 = Math.min(...own.map((w) => w.x0));
  const zx1 = Math.max(...own.map((w) => w.x1));
  const em = row.lines[0].row.size;
  const tol = TOL_X_EM * em;
  const centred = Math.abs((zx0 + zx1) / 2 - (L + R) / 2) <= tol;
  if (row.label?.side === "left") {
    pushWords(before, labelWords);
    p.tabs.push(
      centred ? { pos: (R - L) / 2, align: "center" } : { pos: Math.max(0, x0 - L), align: "left" },
    );
    before.push({ t: "tab" });
    formula();
    return done(centred);
  }
  if (centred) {
    p.tabs.push({ pos: (R - L) / 2, align: "center" });
    before.push({ t: "tab" });
  } else p.indent = Math.max(0, x0 - L);
  formula();
  if (row.label) {
    p.tabs.push({ pos: R - L, align: "right" });
    after.push({ t: "tab" });
    pushWords(after, labelWords);
  }
  return done(centred);
}

/**
 * The line of a broken equation its number is level with: the one whose baseline is nearest the
 * number's (a line's box reaches over its stacks); the last
 * of those as near (TeX sets a number of `multline` on the last line). -1 when the number is
 * level with no line (further than BASELINE_TOLERANCE from every baseline): it is centred on the
 * lines, the number of the whole array (Word's own form, word-eq2-times p5 (2.26) and
 * word-eq6-wide (A.4); TeX's `split` and `aligned`, nist-fips197 (4.6)).
 */
function labelLine(parts: readonly MathPart[] | null, label: readonly Word[]): number {
  if (!parts || parts.length < 2 || label.length === 0) return 0;
  const y = label[0].y;
  let best = 0;
  let off = Number.POSITIVE_INFINITY;
  for (const [k, q] of parts.entries()) {
    const d = Math.abs(q.y - y);
    if (d <= off) {
      best = k;
      off = d;
    }
  }
  return off > BASELINE_TOLERANCE_EM * label[0].size ? -1 : best;
}

/** The gaps of a justified line split into pieces differ by at most this, em. */
const SPREAD_TOL_EM = 0.05;
/** …and its end and a neighbour's stand at most this apart, em. */
const SPREAD_END_EM = 0.1;

/**
 * Lines of a justified paragraph set with few words, so wide that the gaps between them cut the
 * line into pieces ("committed   the   unlawful   action   is", bill-119s5813is p30): one piece
 * again when the gaps between the pieces are equal (but a list marker's, the first) and the line
 * ends where the line above or below it, of one piece, ends. Columns of a table stand at gaps
 * their cells' widths set, not equal ones.
 */
function spreadLines(lines: RegionLine[]): RegionLine[] {
  return lines.map((l, k) => {
    if (l.pieces.length < 3) return l;
    const size = l.row.size;
    const gaps = l.pieces
      .slice(1)
      .map((p, j) => Math.max(p.x0 - l.pieces[j].x1, l.pieces[j].x0 - p.x1));
    const marker = l.pieces[0].words.length === 1 && isMarker(l.pieces[0].words[0].text);
    const even = marker ? gaps.slice(1) : gaps;
    if (even.length < 2 || Math.max(...even) - Math.min(...even) > SPREAD_TOL_EM * size) return l;
    const ends = (o: RegionLine | undefined) =>
      o !== undefined &&
      o.pieces.length === 1 &&
      Math.abs(o.row.size - size) <= MEASURE_SIZE_SHARE * size &&
      Math.abs(o.x1 - l.x1) <= SPREAD_END_EM * size;
    if (!ends(lines[k - 1]) && !ends(lines[k + 1])) return l;
    return withPieces(l.source, l.row, l.words, [
      { ...l.pieces[0], words: l.pieces.flatMap((p) => p.words), x0: l.x0, x1: l.x1 },
    ]);
  });
}

/**
 * The paragraph of an entry of a contents list: its title's lines joined, the pieces of a line
 * (a label and its title) apart by tabs, then a right tab to the number column, with dots when
 * the list has leaders, and the number. A head of the list is its words. The leaders are left
 * out (`dropped:leader`). Pictures that lead its first line (its number drawn as an image) stand
 * before the title, each at its tab stop.
 */
function contentsParagraph(
  e: ContentsEntry,
  zone: ContentsZone,
  L: number,
  R: number,
  ctx: FlowContext,
  lead: readonly ImageBlock[] = [],
): Paragraph {
  const p = blankParagraph();
  const title = e.lines.map((l) => l.map((piece) => piece.map((w) => w.text).join(" ")).join("\t"));
  p.toc = { level: e.level, ref: e.ref, to: e.to, title: title.join(" ") };
  const runs: Run[] = pictureRuns(lead, L, p);
  if (lead.length) {
    runs.push({ t: "tab" });
    p.tabs.push({ pos: e.lines[0][0][0].x0 - L, align: "left" });
  }
  const written: Word[] = [];
  const firstLine = e.lines[0];
  const space = (w: Word) => pushText(runs, " ", { ...w.glyphs[0].style, vert: "", link: "" });
  for (const [k, line] of e.lines.entries()) {
    if (k > 0) {
      // The lines of a wrapped title join as a paragraph's lines do: a divided word whole, a
      // compound's hyphen kept, a script set without spaces without one.
      const prev = e.lines[k - 1].flat();
      const tail = prev[prev.length - 1];
      const head = line[0][0];
      const link = hyphenLink(tail.text, head.text, ctx.vocab);
      if (urlBreak(tail.text, head.text)) {
        // Joined as printed.
      } else if (tail.text.endsWith("­") || (link === "join" && ctx.options.dehyphenate))
        trimHyphen(runs);
      else if (link === "none" && !unspacedJoin(tail.text, head.text, title[k - 1], title[k]))
        space(tail);
    }
    for (const [j, piece] of line.entries()) {
      // The pieces of the first line stand at their tab stops; those of a wrapped line, which has
      // none, go on after a space.
      if (j > 0) {
        if (k === 0) runs.push({ t: "tab" });
        else space(line[j - 1][line[j - 1].length - 1]);
      }
      pushWords(runs, piece);
      written.push(...piece);
    }
  }
  // Tabs to the pieces of the first line after its first, and to the number.
  for (const piece of firstLine.slice(1)) p.tabs.push({ pos: piece[0].x0 - L, align: "left" });
  if (e.number) {
    runs.push({ t: "tab" });
    pushWords(runs, [e.number]);
    written.push(e.number);
    p.tabs.push({
      pos: Math.max(1, zone.right - L),
      align: "right",
      ...(zone.leaders ? { leader: "dot" as const } : {}),
    });
    p.right = Math.max(0, R - zone.right);
  }
  for (const part of idsOfWords(ctx.page.index, e.leaders))
    ctx.ledger.dropped.push({ ...part, reason: "leader" });
  p.runs = runs;
  // The first line at its left edge, the lines under it at theirs.
  const x0 = lead.length ? lead[0].picture.x0 : firstLine[0][0].x0;
  const under = e.lines.length > 1 ? e.lines[1][0][0].x0 : x0;
  p.indent = Math.max(0, under - L);
  p.first = x0 - L - p.indent;
  appendIds(p.glyphIds, idsOfWords(ctx.page.index, written));
  return p;
}

/**
 * Pictures of one line set in a paragraph, left to right: each after a tab to where it stands, or
 * right after the one before when it starts within a point of its end (a formula's letters drawn
 * one by one). The tabs go to `p`.
 */
function pictureRuns(images: readonly ImageBlock[], L: number, p: Paragraph): Run[] {
  const runs: Run[] = [];
  let end = Number.NaN;
  for (const image of images) {
    if (runs.length > 0 && image.picture.x0 > end + 1) {
      runs.push({ t: "tab" });
      p.tabs.push({ pos: image.picture.x0 - L, align: "left" });
    }
    runs.push({ t: "picture", image });
    end = image.picture.x1;
  }
  return runs;
}

/** A line is set in a monospaced font when more than this share of its glyphs are (the share
 * `paragraphsOf` asks of a line of code). */
const MONO_SHARE = 0.8;

/**
 * A character set on the square grid of CJK type: Han, Kana, Hangul, Bopomofo, CJK punctuation and
 * symbols (U+2E80–9FFF, U+AC00–D7AF, U+F900–FAFF, U+FE30–FE4F, from U+20000) and full and half
 * widths (U+FF00–FFEF).
 */
function gridChar(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return (
    (cp >= 0x2e80 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xffef) ||
    cp >= 0x20000
  );
}

/**
 * A glyph of a monospaced font that tells of code: a CJK font sets its characters a full em and
 * its Latin a half em apart, and carries the FixedPitch flag or one width for all its half-width
 * forms (SimSun, KaiTi_GB2312, NanSung, DFKaiShu: un-zh-540847, tw-gov-175492-18), so its CJK
 * characters are no sign of code: they count among a line's glyphs, never among its fixed ones.
 */
const fixedPitch = (g: Glyph) => g.mono && !gridChar(g.c);

/** The words are set in a monospaced font: code, or a figure drawn in characters. */
function monospaced(words: readonly Word[]): boolean {
  const glyphs = words.flatMap((w) => w.glyphs);
  return glyphs.filter(fixedPitch).length > MONO_SHARE * glyphs.length;
}

/** How far under the tops of the small lines beside it display type is put (order only). */
const FRONT_AFTER_PT = 0.01;

/**
 * The lines of a front page with blocks side by side cut apart: two pieces of a line are two
 * lines, the left one first, when a row just above or below stands over one of them alone and none
 * stands over both. No tab joins a cover's series name to the title beside it, whose next lines
 * stand under the title alone (nist-sp800-38d p3), or a side head to the text beside it. Rows of a
 * table or a list keep their tabs (the rows around them stand over both pieces), and so do a
 * label with its text (a lone marker or note label on the left), a piece without a letter (the
 * figures of a table, the ticks of a chart) and a monospaced line.
 */
function frontBlocks(lines: readonly RegionLine[], ctx: FlowContext): RegionLine[] {
  const tolX = tolOf(ctx.page);
  const out: RegionLine[] = [];
  const over = (o: RegionLine, s: Seg) => o.pieces.some((u) => u.x1 > s.x0 && u.x0 < s.x1);
  const label = (s: Seg) =>
    s.words.length === 1 && (isMarker(s.words[0].text) || LABEL_RE.test(s.words[0].text));
  // A block holds words: a piece of figures alone is a cell or a label of a drawing.
  const wordy = (s: Seg) => s.words.some((w) => /\p{L}/u.test(w.text));
  for (const line of lines) {
    // A monospaced line keeps its pieces: its white is the spaces of a grid (code, a figure drawn
    // in characters), not the white between blocks.
    if (line.pieces.length < 2 || monospaced(line.words)) {
      out.push(line);
      continue;
    }
    // Rows of the same blocks: no more white than the line's size above or below it (a rule
    // set off by white under both blocks, nist-sp800-38d's `C O M P U T E R   S E C U R I T Y`,
    // is no part of either).
    const others = lines.filter(
      (o) => o.source !== line.source && Math.max(o.y0 - line.y1, line.y0 - o.y1) <= line.row.size,
    );
    const cuts: number[] = [];
    for (let k = 1; k < line.pieces.length; k++) {
      const p = line.pieces[k - 1];
      const q = line.pieces[k];
      if (label(p) || !wordy(p) || !wordy(q)) continue;
      let alone = false;
      let across = false;
      for (const o of others) {
        const l = over(o, p);
        const r = over(o, q);
        if (l && r) across = true;
        else if (l || r) alone = true;
      }
      if (alone && !across) cuts.push(k);
    }
    if (!cuts.length) {
      out.push(line);
      continue;
    }
    // Each part keeps the line's height, so that the parts stay in their order, left first.
    for (const [j, from] of [0, ...cuts].entries()) {
      const pieces = line.pieces.slice(from, cuts[j] ?? line.pieces.length);
      const words = pieces.flatMap((s) => s.words);
      out.push({
        ...withPieces(line.source, partOf(words), words, pieces),
        y0: line.y0,
        y1: line.y1,
      });
    }
  }
  // Display type with smaller lines beside it on its left that all end above its baseline, while
  // its top stands higher, is read after them (a bill's 36 pt number after `119TH CONGRESS` and
  // `2D SESSION`). Lines go in order of their tops; the display line's top is put just under
  // theirs. When a line on its left reaches below its baseline, the small lines are a block that
  // runs on past it, and the display line keeps its place (gao-08-673t's cover title beside the
  // three lines of its release date).
  return out.map((line) => {
    const beside = out.filter(
      (m) =>
        m !== line &&
        m.x1 <= line.x0 + tolX &&
        line.y0 < m.y1 &&
        m.y0 < line.row.y &&
        line.row.size >= DISPLAY_RATIO * m.row.size,
    );
    if (!beside.length || beside.some((m) => m.y1 > line.row.y)) return line;
    const under = Math.max(...beside.map((m) => m.y0));
    return under >= line.y0 ? { ...line, y0: under + FRONT_AFTER_PT } : line;
  });
}

/** Blocks for one column of text between x = L and x = R: its lines and its zones. */
export function buildFlow(
  laidOut: RegionLine[],
  zones: readonly Zone[],
  L: number,
  R: number,
  ctx: FlowContext,
  strips: readonly StripZone[] = [],
  maths: readonly MathZone[] = [],
): Block[] {
  const given = ctx.inCell
    ? laidOut
    : spreadLines(centredLabels(ctx.front ? frontBlocks(laidOut, ctx) : laidOut));
  // Displayed formulas: a zone whose every word is on lines of the flow wholly its
  // own takes those lines out of the flow and stands in it at its top; any other keeps its lines.
  const live = liveMaths(given, maths);
  const lines = live.taken.size > 0 ? given.filter((l) => !live.taken.has(l)) : given;
  // A picture set on a line's row at its left (a section number drawn as an image before its
  // head) goes before that line, whichever top is higher.
  const before = new Map<Zone, number>();
  for (const z of zones) {
    if (z.kind !== "figure" || z.found.value !== "picture" || z.caption || z.labels.length)
      continue;
    const mid = centreY(z.box);
    const l = lines.find((x) => mid > x.y0 && mid < x.y1 && z.box.x1 <= x.x0);
    if (l && l.y0 <= z.box.y0) before.set(z, l.y0);
  }
  // The tops items are laid out by; a picture put before a line comes first on a tie.
  const topOf = (u: FlowItem | MathZone) =>
    "kind" in u
      ? before.has(u as Zone)
        ? (before.get(u as Zone) as number) - 0.01
        : u.box.y0
      : u.y0;
  const sorted: FlowItem[] = [...lines, ...zones].sort((a, b) => topOf(a) - topOf(b));
  const taken = new Map<TableZone, RegionLine[]>();
  const flow = ctx.inCell ? sorted : withStripZones(sorted, strips, taken);
  // Z2: the runs of text lines and the zones of the flow are stacked; zones side by side are
  // laid out as one. A line stands at its middle, as a word belongs to a zone by its centre.
  const flowZones = flow.filter((x): x is Zone => isZone(x));
  // The flow laid out: its lines and zones, and the math zones among them by their tops.
  const items: Array<FlowItem | MathZone> = [...flow, ...live.zones].sort(
    (a, b) => topOf(a) - topOf(b),
  );
  const indexOf = new Map(flow.map((x, k) => [x, k]));
  // A line beside a zone (fewer lines than make a column of their own beside it) is counted
  // apart, not failed: `pdf-to-word-dump.mjs --check` holds the count per document to its record.
  const beside = (l: RegionLine) =>
    flowZones.some((z) => {
      const mid = (l.y0 + l.y1) / 2;
      return (
        mid > z.box.y0 &&
        mid < z.box.y1 &&
        // Each word apart from the zone by its centre, as words are given to zones.
        l.words.every((w) => centreX(w) <= z.box.x0 || centreX(w) >= z.box.x1)
      );
    });
  if (ctx.trace && !ctx.inCell) {
    const parts: Array<{ y0: number; y1: number; text: boolean }> = [];
    const zones = flowZones;
    for (const x of items) {
      if (isMath(x)) {
        const last = parts[parts.length - 1];
        if (last && !last.text && x.box.y0 < last.y1) {
          last.y0 = Math.min(last.y0, x.box.y0);
          last.y1 = Math.max(last.y1, x.box.y1);
        } else parts.push({ y0: x.box.y0, y1: x.box.y1, text: false });
        continue;
      }
      if (!isZone(x) && beside(x)) {
        ctx.trace.zoneBreaches ??= [];
        ctx.trace.zoneBreaches.push(
          `Z2 a line beside a ${zones.find((z) => z.box.y0 < x.y1 && z.box.y1 > x.y0)?.kind ?? "table"} zone: ${rowText(x.words).slice(0, 40)}`,
        );
        continue;
      }
      const mid = isZone(x) ? 0 : (x.y0 + x.y1) / 2;
      const box = isZone(x) ? x.box : { y0: mid, y1: mid };
      const last = parts[parts.length - 1];
      const text = !isZone(x);
      const by = !text && last && !last.text && !taken.has(x as TableZone) && box.y0 < last.y1;
      if (last && ((text && last.text) || by)) {
        last.y0 = Math.min(last.y0, box.y0);
        last.y1 = Math.max(last.y1, box.y1);
      } else parts.push({ y0: box.y0, y1: box.y1, text });
    }
    ctx.trace.invariants.push(
      ...checkStacked(new Map([[0, parts]])).map((v) => `${v.invariant} ${v.message}`),
      // Z1 with the zones of stage B: apart from each other and from the flow's text.
      ...(taken.size > 0
        ? checkZonesApart(
            zones,
            flow.flatMap((x) => (isZone(x) ? [] : x.words)),
          ).map((v) => `${v.invariant} ${v.message}`)
        : []),
    );
    ctx.trace.invariants.push(
      ...checkCaptions(
        flowZones,
        flow.filter((x): x is RegionLine => !isZone(x)),
      ).map((v) => `${v.invariant} ${v.message}`),
    );
    // M1, M4, M6 of the math zones, M2, M3, M7 and M10 of their rows' trees.
    if (live.zones.length > 0)
      ctx.trace.invariants.push(
        ...[
          ...checkMathZones(
            live.zones,
            flowZones.map((z) => z.box),
            flow.flatMap((x) => (isZone(x) ? [] : x.words)),
          ),
          ...live.zones.flatMap((z) => [
            ...checkLabels(z.rows),
            ...checkZoneShares(z, ctx.page.inks),
            ...z.rows.flatMap((r) =>
              r.node
                ? [
                    ...checkLeaves(r.node, rowWords(r)),
                    ...checkNode(r.node),
                    ...checkWritten(r.node),
                  ]
                : [],
            ),
          ]),
        ].map((v) => `${v.invariant} ${v.message}`),
      );
  }

  // Usual distance between baselines of neighbouring lines of the same size.
  const measureOf = (list: readonly RegionLine[]): RowMeasures => {
    const sizes = measureSizes(
      list.map((r, k) => ({
        x0: r.x0,
        x1: r.x1,
        y: r.row.y,
        size: r.row.size,
        single: r.pieces.length === 1,
        script: hasScript(r),
        item: listStart(r, list[k + 1], L) !== null,
      })),
      ctx.page.recognized === true,
    );
    const index = new Map(list.map((r, k) => [r, k]));
    return { sizes, index, hanging: hangingLines([...list], sizes, index, L, R, ctx) };
  };
  const measure = measureOf(lines);
  if (!ctx.inCell) markLinesEdge(lines, R, measure.sizes[0]);
  markNeighbourStarts(lines);

  const blocks: Block[] = [];
  let bottom = Number.NaN;
  let lastBaseline = Number.NaN;
  // The lines in the order they are laid out, for invariant I5.
  const laid: LaidLine[] = [];
  const lay = (rows: RegionLine[]) =>
    laid.push(...rows.map((r) => ({ y: r.row.y, top: r.y0, bottom: r.y1 })));

  const spaceBefore = (firstBaseline: number, lineHeight: number) => {
    const ref = Number.isNaN(lastBaseline) ? bottom : lastBaseline;
    if (Number.isNaN(ref)) return 0;
    const own = Number.isNaN(lastBaseline) ? 0.8 * lineHeight : lineHeight;
    const gap = firstBaseline - ref - own;
    // Big gaps give a little back: Word's lines run slightly taller than the PDF's, and a page
    // that is full to the last point would spill onto the next one.
    if (gap > 40) return Math.min(400, 40 + (gap - 40) * 0.85);
    return gap > 1 ? gap : 0;
  };

  // A table has no space of its own in Word: the paragraph above it carries the gap.
  const pushTable = (table: Table) => {
    const last = blocks[blocks.length - 1];
    if (last?.t === "p") last.after = table.before;
    blocks.push(table);
  };

  // Word sets the room a paragraph's line spacing adds under each of its lines: none of it stands
  // above the first line, and the last line of the paragraph before carries its own.
  const roomUnder = new Map<Paragraph, number>();
  // Paragraphs of one line: a head over what follows.
  const oneLine = new Set<Paragraph>();
  let run: RegionLine[] = [];
  const flushRun = (m: RowMeasures = measure) => {
    if (run.length === 0) return;
    const drafts = paragraphsOf(run, L, R, ctx, m);
    for (const d of drafts) {
      const size = median(d.rows.map((r) => r.row.size));
      const leading =
        d.rows.length > 1
          ? (d.rows[d.rows.length - 1].row.y - d.rows[0].row.y) / (d.rows.length - 1)
          : oneLineHeight(d, 1.17) * size;
      const p = finishParagraph(d, L, R, leading, ctx);
      const room = !p.exact && p.spacing > 1 ? leading - leading / p.spacing : 0;
      const prev = blocks[blocks.length - 1];
      const above = prev?.t === "p" ? (roomUnder.get(prev) ?? 0) : 0;
      const shift = Math.abs(above - room) > SPACING_ROOM_EM * size ? above - room : 0;
      p.before = spaceBefore(d.rows[0].row.y, (p.exact ?? Math.max(leading, 1.1 * size)) + shift);
      if (room > 0) roomUnder.set(p, room);
      if (d.rows.length === 1) oneLine.add(p);
      blocks.push(p);
      lay(d.rows);
      lastBaseline = d.rows[d.rows.length - 1].row.y;
      bottom = d.rows[d.rows.length - 1].y1;
    }
    run = [];
  };

  // Table notes: paragraphs after their table, measured on their own lines.
  const layNotes = (zone: TableZone) => {
    if (zone.notes.length === 0) return;
    const from = blocks.length;
    run = [...zone.notes];
    flushRun(measureOf(zone.notes));
    asNotes(blocks.slice(from), noteMarks(zone));
  };

  // A zone's caption: its own paragraphs above or below it, never a heading.
  const layCaption = (zone: Zone, side: Caption["side"]) => {
    const caption = zone.caption;
    if (!caption || caption.side !== side) return;
    flushRun();
    const from = blocks.length;
    run = [...caption.lines];
    flushRun(measureOf(caption.lines));
    for (const b of blocks.slice(from)) {
      if (b.t !== "p") continue;
      markCaption(b);
      // A caption above its zone stays on the page with it.
      if (side === "above") b.keepNext = true;
    }
  };

  // A drawn figure with no rasteriser: its labels as one caption paragraph.
  const layLabels = (zone: FigureZone) => {
    const lines = labelLines(zone.labels);
    if (lines.length === 0) return;
    const from = blocks.length;
    run = lines;
    flushRun(measureOf(lines));
    // The paragraphs made are joined into the first; any other block stays as laid out.
    const made = blocks.splice(from);
    const [first, ...rest] = made.filter((b): b is Paragraph => b.t === "p");
    if (!first) {
      blocks.push(...made);
      return;
    }
    for (const p of rest) {
      first.runs.push({ t: "br" }, ...p.runs);
      appendIds(first.glyphIds, p.glyphIds);
    }
    markCaption(first);
    blocks.push(first, ...made.filter((b) => b.t !== "p"));
  };

  // A displayed formula: one paragraph a row.
  const layMath = (zone: MathZone) => {
    flushRun();
    for (const row of zone.rows) {
      const p = mathParagraph(row, zone, L, R, ctx);
      const first = row.lines[0];
      const last = row.lines[row.lines.length - 1];
      p.before = spaceBefore(first.row.y, 1.2 * first.row.size);
      blocks.push(p);
      lay([...row.lines]);
      lastBaseline = last.row.y;
      bottom = Math.max(...row.lines.map((l) => l.y1));
    }
  };

  // A contents list: a paragraph an entry, spaced as the PDF spaces them. The line just above
  // it, its head, stays on the page with it. The pictures in its box (entries or their numbers
  // drawn as images) stand where they are among the entries, in lines (pictures whose boxes
  // overlap in height): those level with an entry's first line and left of its text lead the
  // entry's paragraph; any other line of them is a paragraph of its own, before the first entry
  // whose first line it does not stand below.
  const layContents = (zone: ContentsZone, pictures: readonly FigureZone[]) => {
    const head = blocks[blocks.length - 1];
    if (head?.t === "p" && oneLine.has(head)) head.keepNext = true;
    const tolX = tolOf(ctx.page);
    const size = median(zone.entries.map((e) => e.lines[0][0][0].size));
    const lines: FigureZone[][] = [];
    for (const z of [...pictures].sort((a, b) => a.box.y0 - b.box.y0)) {
      const line = lines.find((l) => l.some((o) => o.box.y0 < z.box.y1 && z.box.y0 < o.box.y1));
      if (line) line.push(z);
      else lines.push([z]);
    }
    for (const l of lines) l.sort((a, b) => a.box.x0 - b.box.x0);
    const top = (l: FigureZone[]) => Math.min(...l.map((z) => z.box.y0));
    const low = (l: FigureZone[]) => Math.max(...l.map((z) => z.box.y1));
    const images = (l: FigureZone[]) => l.map((z) => pictureBlock(z, L, R, ctx, true));
    const layLine = (l: FigureZone[]) => {
      const p = blankParagraph();
      p.runs = pictureRuns(images(l), L, p);
      p.indent = Math.max(0, l[0].box.x0 - L);
      p.before = spaceBefore(low(l), 1.2 * size);
      blocks.push(p);
      lastBaseline = low(l);
      bottom = low(l);
    };
    for (const e of zone.entries) {
      const words = e.lines[0].flat();
      const first = words[0];
      const ink = {
        y0: textTop(first.y, first.size),
        y1: textBottom(first.y, first.size, ROW_DESCENT_EM),
      };
      let lead: FigureZone[] = [];
      while (lines.length > 0) {
        const l = lines[0];
        const shared = Math.min(low(l), ink.y1) - Math.max(top(l), ink.y0);
        if (shared >= CONTENTS_LEVEL * Math.min(low(l) - top(l), ink.y1 - ink.y0)) {
          lines.shift();
          lead = l.filter((z) => z.box.x1 <= first.x0 + tolX);
          const rest = l.filter((z) => !lead.includes(z));
          if (rest.length) layLine(rest);
          break;
        }
        if ((top(l) + low(l)) / 2 >= ink.y1) break;
        layLine(lines.shift() as FigureZone[]);
      }
      const p = contentsParagraph(e, zone, L, R, ctx, images(lead));
      const rows = e.lines.map((l) => l.flat());
      const last = e.number ?? rows[rows.length - 1][0];
      p.before = spaceBefore(first.y, 1.2 * first.size);
      blocks.push(p);
      lastBaseline = last.y;
      bottom = textBottom(last.y, last.size, ROW_DESCENT_EM);
    }
    for (const l of lines) layLine(l);
  };

  const grouped = new Set<Zone>();
  for (const at of items) {
    if (isMath(at)) {
      layMath(at);
      continue;
    }
    const k = indexOf.get(at) as number;
    const item = flow[k];
    if (!isZone(item)) {
      run.push(item);
      continue;
    }
    if (grouped.has(item)) continue;
    flushRun();
    if (ctx.trace && !ctx.inCell) {
      ctx.trace.zones ??= [];
      ctx.trace.zones.push(item);
    }
    if (item.kind === "contents") {
      const box = item.box;
      const pictures = flowZones.filter(
        (z): z is FigureZone =>
          z.kind === "figure" &&
          z.found.value === "picture" &&
          z.caption === null &&
          z.labels.length === 0 &&
          !grouped.has(z) &&
          centreInside(z.box, box),
      );
      for (const z of pictures) grouped.add(z);
      layContents(item, pictures);
      continue;
    }
    const used = item.kind === "table" ? taken.get(item) : undefined;
    // Table zones side by side in one region (the segmenter cuts no gutter between obstacles
    // alone) are laid out as columns, each with its notes.
    if (item.kind === "table" && !used) {
      const side = sideBySide(flow, k, taken);
      if (side.length > 1) {
        if (ctx.trace && !ctx.inCell) ctx.trace.zones?.push(...side.slice(1));
        for (const z of side) grouped.add(z);
        const gap = Number.isNaN(bottom) ? Number.NaN : item.box.y0 - bottom;
        const last = blocks[blocks.length - 1];
        if (last?.t === "p" && !Number.isNaN(gap)) last.after = Math.max(0, Math.min(220, gap - 2));
        blocks.push(zoneColumns(side, ctx, measureOf));
        bottom = Math.max(...side.map((z) => z.box.y1));
        lastBaseline = Number.NaN;
        continue;
      }
    }
    layCaption(item, "above");
    if (item.kind === "table" && used) {
      const table = tableBlock(item, L, ctx);
      table.before = spaceBefore(used[0].row.y, 1.2 * used[0].row.size);
      pushTable(table);
      lay(used);
      lastBaseline = used[used.length - 1].row.y;
      bottom = used[used.length - 1].y1;
      layCaption(item, "below");
      layNotes(item);
      continue;
    }
    const gap = Number.isNaN(bottom) ? Number.NaN : item.box.y0 - bottom;
    if (item.kind === "table") {
      const table = tableBlock(item, L, ctx);
      table.before = Number.isNaN(gap) ? 0 : Math.max(0, Math.min(220, gap - 2));
      pushTable(table);
    } else if (item.drawn && !ctx.options.drawFigures) {
      // Nothing draws the figure: its raster pictures and its labels keep what it holds.
      for (const k of item.pictures) {
        const p = ctx.page.pictures[k];
        if (p.vector) continue;
        const image = pictureBlock(pictureZone(p, k), L, R, ctx);
        image.before = Number.isNaN(gap) ? 0 : Math.max(0, Math.min(220, gap));
        blocks.push(image);
      }
      layLabels(item);
    } else {
      const image = pictureBlock(item, L, R, ctx, before.has(item));
      image.before = Number.isNaN(gap) ? 0 : Math.max(0, Math.min(220, gap));
      blocks.push(image);
      appendIds(ctx.ledger.figures, idsOfWords(ctx.page.index, [...item.labels]));
      ctx.ledger.figureWords += item.labels.length;
    }
    bottom = item.box.y1;
    lastBaseline = Number.NaN;
    layCaption(item, "below");
    if (item.kind === "table") layNotes(item);
  }
  flushRun();
  ctx.trace?.laid?.push(laid);
  return blocks;
}

/**
 * "(1)" in a running sentence: the next number is looked for in this many rows below, a count of
 * lines (an item of a list runs a few lines; 30 is more than a column holds of one item).
 */
const LIST_LOOKAHEAD_ROWS = 30;
/**
 * A line is in a heading's size when the sizes differ by at most this share (0.6 pt, the old
 * value, at 15 pt): heading sizes of one document are often 1-2 pt apart.
 */
const HEADING_SIZE_SHARE = 0.04;
/** "(1)" mid-sentence: the line above is full with less room than the marker and this, em. */
const MARKER_ROOM_EM = 0.2;

/**
 * A note mark ("(*)", "(**)", "*1") or a number that no list takes ("‘4.", a number of a quoted
 * act behind its opening quote) standing alone before its text.
 */
const LABEL_RE = /^[‘’'"“”„«]?(?:\(?\*{1,3}\d{0,2}\)?|\d{1,3}[.)])$/u;
/** The label of an entry of a bibliography: "[8]", "[BS94]", "[ABC+20]". */
const ENTRY_LABEL_RE = /^\[[^[\]\s]{1,12}\]$/u;
/** A note's mark, a number no list takes (LABEL_RE) or the label of an entry (ENTRY_LABEL_RE). */
const labelWord = (text: string) => LABEL_RE.test(text) || ENTRY_LABEL_RE.test(text);
/** The white between a label and its text, at most, em: a tab, not a gutter. */
const LABEL_GAP_EM = 3;

/**
 * A line of two pieces, a label (`labelWord`) and its text, a tab apart: the first line of a note
 * of a quoted act, a numbered paragraph or an entry of a bibliography whose lines go on under its
 * text or at the label.
 */
function labelledLine(line: RegionLine): boolean {
  if (line.pieces.length !== 2) return false;
  const [mark, text] = line.pieces;
  return (
    mark.words.length === 1 &&
    labelWord(mark.words[0].text) &&
    text.x0 - mark.x1 <= LABEL_GAP_EM * line.row.size
  );
}

/** A run-in head ends in a stop, a colon or a dash. */
const RUN_IN_END = /[.:—]["”’)]?$/u;

/**
 * A line of two pieces, a head in bold that ends in a stop (RUN_IN_END) and its text in another
 * weight, a tab apart (LABEL_GAP_EM): a paragraph's run-in head set off by a wide space, which
 * cuts the line in two (irs-p15 p11, "sation." / "File with the IRS…" under "File Form 1099-NEC
 * reporting nonemployee compen-"). Its paragraph's lines go on through it as through a line of one
 * piece, and the head and its text are one text.
 */
function runInLine(line: RegionLine): boolean {
  if (line.pieces.length !== 2) return false;
  const [head, text] = line.pieces;
  return (
    boldShare(head.words) > 0.95 &&
    boldShare(text.words.slice(0, 1)) < 0.5 &&
    RUN_IN_END.test(head.words[head.words.length - 1].text) &&
    text.x0 - head.x1 <= LABEL_GAP_EM * line.row.size
  );
}

/** The mark that ends a proof: a square, hollow or filled, as a word of its own. */
const PROOF_END_RE = /^[□∎■◻◼▫▪]$/u;

/**
 * A line of two pieces whose second is an end-of-proof mark alone (PROOF_END_RE) set flush right,
 * ending within `tol` of `edge`, where the line's full lines end: the last line of a proof, its
 * mark further off its text than the white of a piece (arxiv-2611.23934 p11, "admits the junction
 * by Theorem 1." … "□"). It goes on its paragraph as a line of its text alone, and ends it: the
 * line after it is no line of one piece.
 */
function proofEndLine(line: RegionLine, edge: number, tol: number): boolean {
  if (line.pieces.length !== 2) return false;
  const mark = line.pieces[1];
  return mark.words.length === 1 && PROOF_END_RE.test(mark.words[0].text) && mark.x1 >= edge - tol;
}

/**
 * A line cut into pieces only by a stack of scripts: a subscript and a superscript set one over the
 * other, the wider of them read first, so that the white from the narrower one's end to the next
 * word is a piece's while the white from the stack's far end is a word space (arxiv-math-2612.09000
 * p16, "that in this case ‖f‖U(W)3" / "≤ ε, giving us the desired quadratic variety.", "(W)" under
 * "3" and 20 pt from "3" to "≤", 3.8 pt from "(W)"; arxiv-math-2612.07117 p11, "decays like r" /
 * "δ −1−α , and…", the superscript read after the subscript right of it). At each cut the white
 * between the pieces' boxes is narrower than the white from the last word read to the next, which
 * a stack alone makes, and at most SEGMENT_GAP_EM. Its paragraph's lines go on through it as
 * through a line of one piece, and its pieces are one text.
 */
function stackedLine(line: RegionLine): boolean {
  if (line.pieces.length < 2 || line.words.some((w) => hasRtl(w.text))) return false;
  const gap = SEGMENT_GAP_EM * Math.max(6, line.row.size);
  let reach = Number.NEGATIVE_INFINITY;
  for (const [k, piece] of line.pieces.entries()) {
    if (k > 0) {
      const before = line.pieces[k - 1].words;
      const read = piece.words[0].x0 - before[before.length - 1].x1;
      const box = piece.x0 - reach;
      if (box >= read || box > gap) return false;
    }
    for (const w of piece.words) reach = Math.max(reach, w.x1);
  }
  return true;
}

/** The label of a quoted item: opening quotes, then "(2)", "(C)", "(iv)", as a word of its own. */
const QUOTED_LABEL_RE = /^[‘“'"]{1,2}\((?:\d{1,3}|[A-Za-z]{1,4})\)$/u;

/** A line that opens with the label of a quoted item (QUOTED_LABEL_RE). */
const quotedLabel = (line: RegionLine) => QUOTED_LABEL_RE.test(line.pieces[0].words[0].text);

/** Raised or lowered characters push a line away from its neighbours. */
const hasScript = (line: RegionLine) =>
  line.pieces.some((s) => s.words.some((w) => w.glyphs.some((g) => g.style.vert !== "")));

/** A centred line leaves at least this much room on each side, em… */
const CENTRE_MARGIN_EM = 0.8;
/**
 * …and the two differ by at most this share of the width, or CENTRE_TOL_EM, whichever is more
 * (0.3 em is the 3 pt the rule was set with, at the 10 pt it was set on).
 */
const CENTRE_SHARE = 0.02;
const CENTRE_TOL_EM = 0.3;

function centredIn(line: RegionLine, L: number, R: number, tol?: number): boolean {
  const l = line.x0 - L;
  const r = R - line.x1;
  const margin = CENTRE_MARGIN_EM * line.row.size;
  return (
    l > margin &&
    r > margin &&
    Math.abs(l - r) < (tol ?? Math.max(CENTRE_TOL_EM * line.row.size, CENTRE_SHARE * (R - L)))
  );
}

/**
 * Centred in the frame, or between its left edge and the edge its region's lines reach when it
 * starts at none of the region's starts (an indented item or a run-on line is not centred) and
 * its margins agree to EDGE_CENTRE_PT.
 */
function centred(line: RegionLine, L: number, R: number): boolean {
  if (centredIn(line, L, R)) return true;
  const edge = linesEdge.get(line);
  return (
    edge !== undefined &&
    edge.x < R &&
    !edge.lefts.some((x) => Math.abs(line.x0 - x) <= edge.tolX) &&
    centredIn(line, L, edge.x, EDGE_CENTRE_PT)
  );
}

/**
 * The right edge the lines of a flow reach when it is inside its frame: a masthead or a date
 * that stands further right widens the frame, and a line centred on the text is then not centred
 * on the frame (eu-32026d2200-en p1: the text ends at 528, the date at 553). Lines of a table
 * cell are measured against their cell.
 */
const linesEdge = new WeakMap<RegionLine, { x: number; lefts: number[]; tolX: number }>();
/** At least this many lines end at the edge… */
const EDGE_MIN_LINES = 3;
/** …within this many points of it. */
const EDGE_TOL_PT = 1.2;
/**
 * A line centred on that edge has margins equal to this many points: a producer centres to the
 * point, and a line of ragged text or a run-on line only comes near (bill-119s5813is, irs-i1040sc).
 */
const EDGE_CENTRE_PT = 1;

function markLinesEdge(lines: readonly RegionLine[], R: number, m: RegionMeasure): void {
  // The edge where the region's full lines end (`RegionMeasure.right`), set flush by them.
  const x = m.right;
  if (!Number.isFinite(x) || x >= R - CENTRE_TOL_EM * m.em) return;
  if (lines.filter((l) => Math.abs(l.x1 - x) <= EDGE_TOL_PT).length < EDGE_MIN_LINES) return;
  const edge = { x, lefts: m.lefts, tolX: m.tolX };
  for (const l of lines) linesEdge.set(l, edge);
}

/**
 * Lines that start where the lines next above or below them in their flow start, one of which is
 * centred elsewhere: set flush left with them, as lines centred on one axis that start together
 * end together too. A line of them alone is not centred however even its margins are (a contents
 * entry that nearly fills the measure among shorter ones, a ragged line that comes near the right
 * edge); a centred head over a centred title of its width says nothing.
 */
const neighbourStarts = new WeakSet<RegionLine>();

function markNeighbourStarts(lines: readonly RegionLine[]): void {
  const down = [...lines].sort((a, b) => a.row.y - b.row.y);
  for (const [k, line] of down.entries())
    for (const dir of [-1, 1])
      for (let j = k + dir; j >= 0 && j < down.length; j += dir) {
        const other = down[j];
        const tol = TOL_X_EM * Math.max(line.row.size, other.row.size);
        if (Math.abs(other.x0 - line.x0) > tol) break;
        if (Math.abs(other.x0 + other.x1 - line.x0 - line.x1) / 2 > 2 * tol) {
          neighbourStarts.add(line);
          break;
        }
      }
}

/** A heading set on two lines: same large size, tight leading (under both paragraph rules). */
function headingGoesOn(
  rows: RegionLine[],
  i: number,
  cur: Draft,
  style: TextStyle,
  bold: number[],
  full: boolean,
  bothCentred: boolean,
  tolEm: number,
  ctx: FlowContext,
): boolean {
  const line = rows[i];
  const prev = rows[i - 1];
  const dy = line.row.y - prev.row.y;
  const size = Math.max(line.row.size, prev.row.size);
  const big = ctx.headings.some(
    (h) => Math.abs(h.size - style.size) <= HEADING_SIZE_SHARE * style.size,
  );
  if (!big || ctx.inCell || dy <= 0 || dy >= 1.4 * size) return false;
  // Centred on one another, or starting at one x: within the tolerance of the measures (tolEm, in
  // em), taken in the heading's own size.
  const tol = tolEm * size;
  const centre = Math.abs(line.x0 + line.x1 - prev.x0 - prev.x1) / 2 <= tol;
  const flush = Math.abs(line.x0 - prev.x0) <= tol;
  // Two bold lines set tight, or a small letter on the next line: broken by hand.
  const text = rowText(wordsIn(line));
  const heavy = bold[i] > 0.95 && bold[i - 1] > 0.95;
  const tight =
    dy <= 1.3 * size &&
    cur.rows.length < 3 &&
    numberDepth(text) === 0 &&
    (heavy || LOWER_START.test(text));
  return bothCentred || ((centre || flush) && (full || tight));
}

/** How far the atoms of a line rise over the top of its text, points (0 for none). */
function stackOver(line: RegionLine): number {
  let over = 0;
  let top = Number.NaN;
  for (const w of line.words)
    if (w.atom) {
      if (Number.isNaN(top)) top = textTop(line.row.y, line.row.size);
      over = Math.max(over, top - w.atom.box.y0);
    }
  return over;
}

/** How far the atoms of a line reach under the bottom of its text, points (0 for none). */
function stackUnder(line: RegionLine): number {
  let under = 0;
  let bottom = Number.NaN;
  for (const w of line.words)
    if (w.atom) {
      if (Number.isNaN(bottom)) bottom = textBottom(line.row.y, line.row.size, SEG_DESCENT_EM);
      under = Math.max(under, w.atom.box.y1 - bottom);
    }
  return under;
}

/** The measures of a region's rows (`measureSizes`), and where each row is among them. */
interface RowMeasures {
  sizes: RegionMeasure[];
  index: Map<RegionLine, number>;
  /** The lines that hang from the outer of their measure's two starts (`hangingLines`). */
  hanging: HangingLines;
}

/** The tests for line `i` going on with paragraph `cur`, by its region's measures. */
interface JoinTests {
  /** Rule 1: the step from the line before is at most the region's limit. */
  near: boolean;
  /** Rule 4: the line before is full, or both lines are centred. */
  full: boolean;
  /** Rule 5: the line starts where the paragraph's lines start. */
  aligned: boolean;
  /** Both lines are centred in the region. */
  centred: boolean;
  /** The tests behind the three rules, for the trace. */
  evidence: Evidence[];
}

/** On a page read by OCR a line counts as full with this much more room left, em. */
export const OCR_FULL_SLACK_EM = 0.35;
/** Right-to-left lines go on when they end within this many em of the line before. */
export const RTL_ALIGN_EM = 4;

/**
 * The end of a sentence in a script set without spaces: a full stop, an exclamation or a question
 * mark, full width or not, then closing brackets and quotes, or a bracketed note ("…占めています。
 * （図４）"). A point after a digit or a Latin letter is a label's ("問 10．（…のみ）").
 */
const UNSPACED_STOP =
  /(?:[。！？!?]|(?<![\p{N}\p{Script=Latin}])[．.])(?:[」』）)】〕”’"]|[（(][^（）()]*[）)])*$/u;

/**
 * What of a line set without spaces would have fit on the line before (`prev`, its text) when that
 * line ends a sentence: the line's first character and the next, which a character that may not
 * open a line takes with it, about 2 em; no word space stands between. Null for a line that opens
 * otherwise, and in mid-sentence: there the line's first word as printed is the unit, as for
 * spaced text, for a line cut short in mid-sentence is broken by hand or by a typesetter keeping a
 * word whole (jp-gov-cd5f2e0c p13, "…１商店街あたりの" 5 em short of the edge, then "平均会員数は"),
 * and is no paragraph's end.
 */
function unspacedUnit(prev: string, first: Word): number | null {
  const glyphs = first.glyphs.filter((g) => !g.hidden && g.c.trim() !== "");
  if (glyphs.length === 0 || !unspaced(glyphs[0].c)) return null;
  if (!UNSPACED_STOP.test(prev.trimEnd())) return null;
  const last = glyphs[Math.min(1, glyphs.length - 1)];
  return last.x + last.w - glyphs[0].x;
}

/**
 * A line set without spaces that opens with the label of a field: up to ten letters of Han or
 * Kana, spaced out or not, and a colon ("出版機關：", "展 售 處：", "五南文化廣場：").
 */
const FIELD_LABEL =
  /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}](?: ?[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]){0,9} ?[：:]/u;

/** A line that is a field itself: a colon after at most 24 characters and no stop before it. */
const FIELD_LINE = /^[^：:。！？]{1,24}[：:]/u;

/**
 * What of a line that opens with a field's label (`FIELD_LABEL`) would have fit on the line
 * before, when that line is a field too (`FIELD_LINE`) at the same start: its first two
 * characters, as after a sentence's stop (`unspacedUnit`). Fields set one under the other end
 * where their line ends, with no stop (tw-gov-176279-0, an imprint: "…資訊組‧電話：(02)2349-6789"
 * / "國家書店松江門市：104472…" / "五南文化廣場：400002…"); a field's value broken over lines goes
 * on under its value, not at the label's start, and a full line goes on whatever opens the next
 * one. Null otherwise.
 */
function fieldUnit(prev: RegionLine, line: RegionLine, first: Word, tol: number): number | null {
  if (Math.abs(line.x0 - prev.x0) > tol) return null;
  if (!FIELD_LABEL.test(rowText(wordsIn(line))) || !FIELD_LINE.test(rowText(wordsIn(prev))))
    return null;
  const glyphs = first.glyphs.filter((g) => !g.hidden && g.c.trim() !== "");
  if (glyphs.length === 0) return null;
  const last = glyphs[Math.min(1, glyphs.length - 1)];
  return last.x + last.w - glyphs[0].x;
}

function joinTests(
  rows: RegionLine[],
  i: number,
  cur: Draft,
  m: RegionMeasure,
  /** Where the line before would end if full: the edge of its run (`RegionMeasure.ends`). */
  right: number,
  L: number,
  R: number,
  ctx: FlowContext,
  /** The line hangs from the outer of the measure's two starts (`hangingLines`). */
  hanging = false,
  /** The line opens a hanging entry after an entry of one line (`HangingLines.opens`). */
  opens = false,
): JoinTests {
  const line = rows[i];
  const prev = rows[i - 1];
  const dy = line.row.y - prev.row.y;
  // Lines of larger type than the region's (a title) are set further apart in proportion.
  const scale = Math.max(1, Math.max(line.row.size, prev.row.size) / m.em);
  // A line that holds a stack (an atom: a fraction, a matrix) is set further off by what the
  // stack takes over its text, and the line after one by what it takes under it: Word grows the
  // pitch by it, TeX keeps the boxes \lineskip apart (word-eq5-tight p2, steps of 12.5, 15.4 and
  // 13.0 pt beside a pitch of 10.3 in one paragraph with inline fractions). That much of the
  // step is the stack's, no space between paragraphs.
  const stack = stackOver(line) + stackUnder(prev);
  const limit =
    scale * (stack > 0 || hasScript(line) || hasScript(prev) ? m.scriptLimit : m.stepLimit);
  const near = dy > 0 && dy - stack <= limit;
  const step: Evidence = {
    rule: "step",
    value: (dy - stack) / m.step,
    limit: limit / m.step,
    unit: "step",
    pass: near,
  };
  const bothCentred =
    centred(line, L, R) && centred(prev, L, R) && Math.abs(line.x0 - prev.x0) > m.tolX;
  if (bothCentred) {
    const evidence = [
      step,
      { rule: "centred", value: 1, limit: 1, unit: "count" as const, pass: true },
    ];
    return { near, full: true, aligned: true, centred: true, evidence };
  }

  const size = Math.max(line.row.size, prev.row.size);
  const first = line.pieces[0].words[0];
  const gap = (ctx.metrics.wordGap * m.em) / (ctx.metrics.bodySize || m.em);
  // A line goes on a right-to-left paragraph when it holds a right-to-left letter, or when the
  // line before breaks a Latin run of it (the rest of an English title).
  const rtl =
    line.pieces.some((s) => s.words.some((w) => hasRtl(w.text))) || endsInLatin(wordsIn(prev));
  const room = rtl ? Math.max(prev.x0 - L, right - prev.x1) : right - prev.x1;
  const ends = prev.pieces[prev.pieces.length - 1].words;
  const tail = ends[ends.length - 1].text;
  const slack = ctx.page.recognized ? OCR_FULL_SLACK_EM * size : 0;
  // The edge is known to tolX like any other x (P95 of ragged ends falls short of the longest).
  // A sentence ends a paragraph of unspaced script by the room of two characters only before a
  // line that opens at a paragraph's indent: where the paragraph's first line starts, right of the
  // measure's first start (jp-gov-64f73066 p2, "…デザインです。" / "モチーフは…", both set in by
  // one character). At the margin, or under an item's text, the next sentence of an item or of a
  // question goes on in lines broken by hand after its stops (jp-gov-cd5f2e0c p65, "・…迫られて
  // います。" / "商店街として…"; p43, "…増加しています。" / "また、…").
  const indent =
    m.lefts.length > 0 &&
    line.x0 > m.lefts[0] + m.tolX &&
    Math.abs(line.x0 - cur.rows[0].x0) <= m.tolX;
  const pair =
    (indent ? unspacedUnit(rowText(wordsIn(prev)), first) : null) ??
    fieldUnit(prev, line, first, m.tolX);
  const need = (pair ?? firstUnit(first) + gap) + slack + m.tolX;
  const full = room < need || (HYPHEN_END.test(tail) && LOWER_START.test(first.text));

  const at = (a: number, b: number) => Math.abs(a - b) <= m.tolX;
  // A second line back left of the first by at most ITEM_BACK_EM, after a first line that goes on
  // in a sentence, and no new one itself.
  const back = cur.rows[0].x0 - line.x0;
  const goesOn =
    back > 0 &&
    back <= ITEM_BACK_EM * size &&
    !SENTENCE_END.test(tail) &&
    !UPPER_START.test(first.text);
  let aligned: boolean;
  if (rtl) aligned = Math.abs(line.x1 - prev.x1) < RTL_ALIGN_EM * size;
  // Once a paragraph (or list item) has a second line, its lines go on where that one starts, or
  // where a line that went on for a broken word starts.
  else if (cur.rows.length > 1)
    aligned = at(line.x0, cur.rows[1].x0) || [...(cur.broken ?? [])].some((r) => at(line.x0, r.x0));
  // The second line of an item: under its text, under its label, or back at a start of the
  // measure left of its label (an item set in from the margin by its level whose lines go back
  // to the start of a level above it: a bill's "(A)" under "(1)").
  // A start the page holds once will do when the item's first line goes on in a sentence and
  // the line is no new one: the label set in by its level, like a first line's indent.
  else if (cur.list)
    aligned =
      at(line.x0, cur.textX) ||
      at(line.x0, cur.rows[0].x0) ||
      (m.lefts.length > 0 && at(line.x0, m.lefts[0])) ||
      (back > 0 && m.lefts.some((x) => at(line.x0, x))) ||
      goesOn;
  // Entries that hang, by the region's two starts and not by the entry's own lines (an entry of
  // two lines has no third to show its margin): a line at the inner start goes on with one at the
  // outer start, and a line back at the outer start opens the next entry, also after an entry of
  // one line when it goes on at the inner start (`opens`). A line of contents (a leader to its
  // page number) is whole, whatever its start.
  else if (hanging && !contentsLine(prev) && at(prev.x0, m.lefts[0]) && at(line.x0, m.lefts[1]))
    aligned = true;
  else if (hanging && !contentsLine(prev) && at(prev.x0, m.lefts[1]) && at(line.x0, m.lefts[0]))
    aligned = false;
  else if (opens && !contentsLine(prev) && at(prev.x0, m.lefts[0]) && at(line.x0, m.lefts[0]))
    aligned = false;
  else if (at(line.x0, prev.x0)) aligned = true;
  else {
    const margin = m.lefts.some((x) => at(line.x0, x));
    const after = rows[i + 1];
    // First-line indent: the second line goes back to a margin left of the first. Hanging: it
    // starts right of the first, at a margin that the third line keeps. Back to a start the page
    // holds only there, when the words say the sentence goes on (`wordGoesOn`): an indent of the
    // first line all the same (a bill's quoted "‘‘(B)" set in by its level, its rest at the level
    // above; a note's first line set in by its number).
    // Right of a first line that reaches the edge, within its first half, when the words say the
    // sentence goes on: the second line of a title or an item that hangs (bill-119s5813is p6,
    // "‘‘§ 42305. Refunds and other compensation for flight" / "delays and cancellations", set in
    // under the title). Not lines set flush right (a stamp's), which end where the line before does.
    const hangs =
      room <= m.tolX &&
      line.x0 > prev.x0 + m.tolX &&
      !at(line.x1, prev.x1) &&
      line.x0 - prev.x0 <= (prev.x1 - prev.x0) / 2 &&
      wordGoesOn(tail, first.text);
    // Under the text of an entry whose first line opens with a label in brackets: the second line
    // of an entry of a bibliography, whose labels are set flush right or with their text after a
    // space, so that neither the region's starts nor a third line show the margin (arxiv-2611.19326
    // p12, "[8] X. Chen, J. Zi, On the full … Discrete" / "Appl. Math. 391 (2026) 32-44.", the
    // labels at 100.3 and 106.2, the text at 125.2).
    const head = prev.pieces[0].words;
    const entry =
      head.length > 1 &&
      ENTRY_LABEL_RE.test(head[0].text) &&
      !ENTRY_LABEL_RE.test(first.text) &&
      at(line.x0, head[1].x0);
    aligned =
      (margin &&
        (line.x0 < prev.x0 ||
          (after !== undefined && after.pieces.length === 1 && at(after.x0, line.x0)))) ||
      (goesOn && wordGoesOn(tail, first.text)) ||
      hangs ||
      entry;
  }
  const evidence: Evidence[] = [
    step,
    { rule: "room", value: room / m.em, limit: need / m.em, unit: "em", pass: full },
    { rule: "aligned", value: aligned ? 1 : 0, limit: 1, unit: "count", pass: aligned },
  ];
  return { near, full, aligned, centred: false, evidence };
}

/**
 * The lines of one heading element are of one type: the larger under this ratio of the smaller
 * (a chapter's 11-pt label over its 14.5-pt title are two paragraphs).
 */
const HEADING_LINE_RATIO = 1.3;

/**
 * Whether the words at a line's break say that a sentence goes on: the line ends in a letter or a
 * comma, and the next opens with a word in lower case ("possess the" / "funds of"), or with a
 * number after a comma ("January 6," / "2009, https://…"). Not a cell's figures ("0,01 (18)" /
 * "0,0025 (19)"), nor a label's letter run into a word ("PR China" / "bGansu Center").
 */
function wordGoesOn(tail: string, head: string): boolean {
  if (tail.endsWith(",")) return /^[\p{Ll}\p{N}]/u.test(head) && !/^\p{Ll}+\p{Lu}/u.test(head);
  return /\p{L}$/u.test(tail) && /^\p{Ll}/u.test(head) && !/^\p{Ll}+\p{Lu}/u.test(head);
}

/** A line of a table of contents: a leader runs to its page number. */
const contentsLine = (line: RegionLine) => wordsIn(line).some((w) => LEADER_RE.test(w.text));

/** The lines of a region that hang (`hangingLines`). */
interface HangingLines {
  /** The lines whose join with the line before is read by the measure's two starts. */
  lines: Set<RegionLine>;
  /**
   * Of those, the lines at the outer start after a line there (an entry of one line) that go on at
   * the inner start: each opens an entry. A block paragraph's lines at the outer start do not go
   * on so.
   */
  opens: Set<RegionLine>;
}

/**
 * The lines of a region that hang from the outer of their measure's two starts (a bibliography, a
 * glossary): the join of each with the line before is read by the two starts (`joinTests`).
 * Hanging is decided for a run of lines and not for the measure, so that paragraphs with a
 * first-line indent at the same two starts (Word's defaults indent and hang by the same 0.5")
 * before or after the entries keep their lines. Runs are taken per measure, over the pairs of
 * lines of that measure: a pair of another measure, or across a change of size (an index's letter,
 * a heading, a line set larger by a link in it), neither votes nor closes a run. Of the pairs that
 * go on by step and room (`joinTests`), a run opens at one that goes from the outer start to the
 * inner one, and closes before a line at the inner start that goes on at the outer start where the
 * next goes on there again (the shape of a first-line indent), and before two pairs in a row that
 * go on at the outer start (block paragraphs, not entries of one line). Both shapes count only
 * where the lines' full width is measured (`RegionMeasure.ends`): in an index or a list of short
 * entries, measured by the frame, a line is full when the next one's first word would not fit, by
 * chance. A run opened after the first lines of the region, all at the inner start, takes them in
 * when they go back to the outer start (the region starts with the rest of an entry) and the lines
 * from there to the run's first pair neither go from the outer start to the inner one nor close a
 * run. Its lines hang when, of its pairs that go on, those from the outer start to the inner one
 * outnumber those from the inner start back to the outer one, and number LEFT_MIN_LINES at least.
 */
function hangingLines(
  rows: RegionLine[],
  sizes: RegionMeasure[],
  index: Map<RegionLine, number>,
  L: number,
  R: number,
  ctx: FlowContext,
): HangingLines {
  /**
   * Line i against the line before: null across a change of size, or where the measure has other
   * than two starts.
   */
  interface Pair {
    m: RegionMeasure;
    down: boolean;
    back: boolean;
    outer: boolean;
    goes: boolean;
    /** Full lines of the line before end at an edge measured on the region's lines. */
    edge: boolean;
  }
  const pairs: (Pair | null | "skip")[] = [null];
  for (let i = 1; i < rows.length; i++) {
    const line = rows[i];
    const prev = rows[i - 1];
    const size = Math.max(line.row.size, prev.row.size);
    if (Math.abs(line.row.size - prev.row.size) > MEASURE_SIZE_SHARE * size) {
      pairs.push(null);
      continue;
    }
    const m = measureFor(sizes, size);
    if (m.lefts.length !== 2) {
      pairs.push(null);
      continue;
    }
    // Lines of two pieces and lines of contents neither vote nor close a run.
    if (line.pieces.length !== 1 || prev.pieces.length !== 1 || contentsLine(prev)) {
      pairs.push("skip");
      continue;
    }
    const at = (a: number, b: number) => Math.abs(a - b) <= m.tolX;
    const down = at(prev.x0, m.lefts[0]) && at(line.x0, m.lefts[1]);
    const back = at(prev.x0, m.lefts[1]) && at(line.x0, m.lefts[0]);
    const outer = at(prev.x0, m.lefts[0]) && at(line.x0, m.lefts[0]);
    const full = m.ends[index.get(prev) as number];
    let goes = false;
    if (down || back || outer) {
      const end = Math.min(full, R);
      const alone: Draft = {
        rows: [prev],
        list: null,
        firstWords: null,
        textX: prev.x0,
        mono: false,
        right: end,
      };
      const t = joinTests(rows, i, alone, m, end, L, R, ctx);
      goes = t.near && t.full;
    }
    pairs.push({ m, down, back, outer, goes, edge: Number.isFinite(full) });
  }
  const out: HangingLines = { lines: new Set(), opens: new Set() };
  const measures = new Set<RegionMeasure>();
  for (const p of pairs) if (p !== null && p !== "skip") measures.add(p.m);
  for (const m of measures) {
    const own = (p: Pair | null | "skip" | undefined): p is Pair =>
      p != null && p !== "skip" && p.m === m;
    const goesOuter = (k: number) => {
      const p = pairs[k];
      return own(p) && p.outer && p.goes && p.edge;
    };
    // A run closes before pair k: a first-line indent, or two block lines in a row.
    const closes = (k: number) => {
      const p = pairs[k];
      return own(p) && p.edge && (p.back || p.outer) && p.goes && goesOuter(k + 1);
    };
    const inner = (r: RegionLine) => Math.abs(r.x0 - m.lefts[1]) <= m.tolX;
    let start = -1;
    let down = 0;
    let back = 0;
    const close = (end: number) => {
      if (start >= 0 && down > back && down >= LEFT_MIN_LINES)
        for (let k = start; k < end; k++) {
          const p = pairs[k];
          if (p !== "skip" && !own(p)) continue;
          out.lines.add(rows[k]);
          const next = pairs[k + 1];
          if (own(p) && p.outer && own(next) && next.down && next.goes) out.opens.add(rows[k]);
        }
      start = -1;
      down = 0;
      back = 0;
    };
    for (let i = 1; i < rows.length; i++) {
      const p = pairs[i];
      if (!own(p)) continue;
      if (start >= 0 && closes(i)) close(i);
      if (start < 0) {
        if (!(p.down && p.goes)) continue;
        start = i;
        // A region that starts with the rest of an entry (from the column or page before): its
        // first lines, at the inner start, go back to the outer one at the next entry. Lines of
        // two pieces between there and the run's first pair (a justified line) do not tell.
        let k = 0;
        while (k < i && inner(rows[k])) k++;
        const first = pairs[k];
        if (k > 0 && k < i && own(first) && first.back) {
          let votes = 0;
          let whole = true;
          for (let j = k; j < i && whole; j++) {
            const q = pairs[j];
            if (!own(q)) continue;
            if (q.down || closes(j)) whole = false;
            else if (q.back && q.goes) votes++;
          }
          if (whole) {
            start = 1;
            back += votes;
          }
        }
      }
      if (p.goes && p.down) down++;
      else if (p.goes && p.back) back++;
    }
    close(rows.length);
  }
  return out;
}

/** The lines that show a run's edge are at least this many em of its size long… */
const RUN_EDGE_MIN_EM = 12;
/**
 * …and this share of the run's lines end at it: prose set to a measure does, the entries of an
 * index or a list of short lines, whose lines that wrap end at the column's edge, do not.
 */
const RUN_EDGE_SHARE = 0.5;

/**
 * Per row, the edge its run of lines reaches when that run is set narrower than its region: lines
 * of one size whose neighbours stand at most SECOND_STEP_MAX_EM apart, the furthest end of which
 * EDGE_MIN_LINES of them, and RUN_EDGE_SHARE of the run, reach to EDGE_TOL_PT (the measure of
 * `markLinesEdge`) in lines of RUN_EDGE_MIN_EM at least (not the labels of a chart's axis set
 * flush right); infinite elsewhere. Text set beside a picture or a table ends there,
 * short of where the region's other lines end (jp-gov-64f73066 p8: "…となり" / "ました。", the
 * lines of the column at 298 under a frame that ends at 545): a line is full by that edge.
 */
function runEdges(rows: readonly RegionLine[], sizes: RegionMeasure[]): number[] {
  const out = rows.map(() => Number.POSITIVE_INFINITY);
  const together = (a: RegionLine, b: RegionLine) => {
    const size = Math.max(a.row.size, b.row.size);
    const dy = b.row.y - a.row.y;
    return (
      Math.abs(a.row.size - b.row.size) <= MEASURE_SIZE_SHARE * size &&
      dy > 0 &&
      dy <= SECOND_STEP_MAX_EM * measureFor(sizes, size).em
    );
  };
  for (let i = 0; i < rows.length; ) {
    let j = i + 1;
    while (j < rows.length && together(rows[j - 1], rows[j])) j++;
    const run = rows.slice(i, j);
    const edge = Math.max(...run.map((r) => r.x1));
    const em = measureFor(sizes, rows[i].row.size).em;
    const at = run.filter((r) => edge - r.x1 <= EDGE_TOL_PT && r.x1 - r.x0 >= RUN_EDGE_MIN_EM * em);
    if (at.length >= Math.max(EDGE_MIN_LINES, RUN_EDGE_SHARE * run.length))
      for (let k = i; k < j; k++) out[k] = edge;
    i = j;
  }
  return out;
}

/**
 * Splits consecutive rows into paragraphs by the measures of the region, taken per size (see
 * `measureSizes`).
 */
function paragraphsOf(
  rows: RegionLine[],
  L: number,
  R: number,
  ctx: FlowContext,
  measure: RowMeasures,
): Draft[] {
  const drafts: Draft[] = [];
  const lineWords = rows.map(wordsIn);
  const styles = lineWords.map((words) => dominant(words));
  const bold = lineWords.map(boldShare);
  const mono = lineWords.map((words) => {
    let all = 0;
    let fixed = 0;
    for (const w of words)
      for (const g of w.glyphs) {
        all++;
        if (fixedPitch(g)) fixed++;
      }
    return fixed > MONO_SHARE * all;
  });

  // Where full lines end, for row k: its run's edge (`runEdges`) when that stands short of the
  // measured end and the frame.
  const edges = ctx.inCell ? null : runEdges(rows, measure.sizes);
  const reach = (k: number, m: RegionMeasure) => {
    const end = Math.min(m.ends[measure.index.get(rows[k]) as number], R);
    const edge = edges?.[k] ?? Number.POSITIVE_INFINITY;
    return edge < end - m.tolX ? edge : end;
  };
  // Row k is the last line of a proof, its mark at the edge full lines of its size reach.
  const endsProof = (k: number) => {
    const m = measureFor(measure.sizes, rows[k].row.size);
    return proofEndLine(rows[k], reach(k, m), m.tolX);
  };

  let cur: Draft | null = null;
  for (let i = 0; i < rows.length; i++) {
    const line = rows[i];
    const prev = cur ? rows[i - 1] : undefined;
    let list = listStart(line, rows[i + 1], L);
    // "(1)" at the start of a line in the middle of a running sentence is no list item: the
    // line above is full, ends without a stop, and the line starts where the lines above do;
    // also inside an item ("(1) by redesignating paragraphs (6) through" / "(13) as …"), where
    // under the item's first line it starts left of the item's label.
    if (list?.kind === "number" && cur && prev && line.pieces.length === 1) {
      const tail = rowText(wordsIn(prev)).trimEnd();
      const marker = line.pieces[0].words[0];
      const m = measureFor(measure.sizes, Math.max(line.row.size, prev.row.size));
      const room = reach(i - 1, m) - prev.x1;
      const next = rows[i + 1];
      const hangs =
        next !== undefined && next.pieces.length === 1 && Math.abs(next.x0 - line.x0) > m.tolX;
      // The next number further down at the same place makes it a list after all.
      const { value, format, pattern } = list;
      const goesOn = rows.slice(i + 1, i + LIST_LOOKAHEAD_ROWS).some((r, k) => {
        const n = listStart(r, rows[i + 2 + k], L);
        return (
          n?.kind === "number" &&
          n.format === format &&
          n.pattern === pattern &&
          n.value === value + 1 &&
          Math.abs(r.x0 - line.x0) <= m.tolX
        );
      });
      const under =
        cur.list && cur.rows.length === 1
          ? line.x0 < prev.x0 - m.tolX
          : Math.abs(line.x0 - prev.x0) <= m.tolX;
      if (
        !goesOn &&
        !/[.:;!?]$/.test(tail) &&
        room < marker.x1 - marker.x0 + MARKER_ROOM_EM * line.row.size &&
        under &&
        !hangs
      )
        list = null;
    }
    let joins = false;
    // One heading element is one paragraph, and no other text is part of it.
    const own = headingTag(line);
    const above = prev ? headingTag(prev) : 0;
    if (cur && prev && (own || above)) {
      const dy = line.row.y - prev.row.y;
      // Lines of one heading element join when a line apart and of near sizes: display type is
      // no line of a paragraph in smaller type (HEADING_LINE_RATIO).
      const big = Math.max(line.row.size, prev.row.size);
      joins =
        own === above &&
        dy > 0 &&
        dy < 2.2 * big &&
        Math.abs(line.row.size - prev.row.size) < 0.25 * line.row.size &&
        big < HEADING_LINE_RATIO * Math.min(line.row.size, prev.row.size);
    } else if (
      cur &&
      prev &&
      !list &&
      !cur.list &&
      cur.rows.length === 1 &&
      line.pieces.length === 1 &&
      labelledLine(prev)
    ) {
      // The second line of a labelled paragraph: under the label's text (it hangs) or back at the
      // label, when the first line is full and the step is a line's. A line that opens with a
      // label of its own is the next note, its mark set close to its text ("(***) Second
      // note"), and a bold line under a plain one starts a new paragraph, as in the general case.
      const size = Math.max(line.row.size, prev.row.size);
      const sameSize = Math.abs(line.row.size - prev.row.size) <= MEASURE_SIZE_SHARE * size;
      const boldBreak =
        (bold[i - 1] > 0.95 && boldShare(line.pieces[0].words.slice(0, 1)) < 0.5) ||
        (bold[i] > 0.95 && bold[i - 1] < 0.05);
      const labelled = labelWord(line.pieces[0].words[0].text);
      const m = measureFor(measure.sizes, size);
      const t = joinTests(rows, i, cur, m, reach(i - 1, m), L, R, ctx);
      const at = (x: number) => Math.abs(line.x0 - x) <= m.tolX;
      const aligned = at(prev.pieces[1].x0) || at(prev.x0);
      joins = sameSize && !boldBreak && !labelled && t.near && t.full && aligned;
      if (joins) cur.label = true;
      ctx.trace?.breaks?.push({
        y: line.row.y,
        x0: line.x0,
        decision: {
          value: !joins,
          evidence: [
            ...t.evidence.filter((e) => e.rule !== "aligned"),
            { rule: "label", value: aligned ? 1 : 0, limit: 1, unit: "count", pass: aligned },
            {
              rule: "own label",
              value: labelled ? 1 : 0,
              limit: 0,
              unit: "count",
              pass: !labelled,
            },
            {
              rule: "bold break",
              value: boldBreak ? 1 : 0,
              limit: 0,
              unit: "count",
              pass: !boldBreak,
            },
          ],
        },
      });
    } else if (
      cur &&
      prev &&
      !list &&
      (line.pieces.length === 1 || runInLine(line) || stackedLine(line) || endsProof(i)) &&
      (prev.pieces.length === 1 || runInLine(prev) || stackedLine(prev))
    ) {
      // A line in small capitals ("(7) PASSENGER AIR TRANSPORTATION.—The") is of the size of its
      // capitals, most of its letters smaller, when the sentence goes on into or out of it; after
      // a stop it opens a paragraph ("…of this section." / "‘‘(f) NOTIFICATION OF …").
      const plain = Math.abs(line.row.size - prev.row.size);
      const held =
        plain > MEASURE_SIZE_SHARE * Math.max(line.row.size, prev.row.size) &&
        !SENTENCE_END.test(rowText(wordsIn(prev)).trimEnd());
      // The held sizes are read only for lines of unlike sizes.
      const [a, b] = held ? [heldSize(prev), heldSize(line)] : [0, 0];
      const size = held ? Math.max(a, b) : Math.max(line.row.size, prev.row.size);
      const sameSize = held
        ? Math.abs(a - b) <= MEASURE_SIZE_SHARE * size
        : plain <= MEASURE_SIZE_SHARE * size;
      // A bold line, then plain text; or a bold line under a plain one.
      const leadIn = bold[i - 1] > 0.95 && boldShare(line.pieces[0].words.slice(0, 1)) < 0.5;
      const boldBreak = leadIn || (bold[i] > 0.95 && bold[i - 1] < 0.05);
      const m = measureFor(measure.sizes, size);
      const t = joinTests(
        rows,
        i,
        cur,
        m,
        reach(i - 1, m),
        L,
        R,
        ctx,
        measure.hanging.lines.has(line),
        measure.hanging.opens.has(line),
      );
      const code = mono[i] && mono[i - 1];
      // An item's bold lead-in that fills its first line goes on in plain text; a bold line under
      // an item of one line is a line of its own ("4) …" / "Annex to the plan").
      const runIn = leadIn && cur.list !== null && cur.rows.length === 1 && t.full;
      // Two centred lines of unlike sizes are two lines, whatever their capitals ("TABLE I" over
      // its title in small capitals).
      const alike = sameSize && !(held && t.centred);
      // The label of a quoted item ("‘‘(2)") opens an item after another such item or after a
      // sentence's end, wherever it starts (bill-119hr11090ih p45, "‘‘(E) coupled forecast model
      // development." / "‘‘(2) 5-YEAR PLAN.—…"; bill-119s5813is p30, "‘‘(B) …resides; or" /
      // "‘‘(C) the air carrier…").
      const opensItem =
        quotedLabel(line) &&
        (quotedLabel(cur.rows[0]) || SENTENCE_END.test(rowText(wordsIn(prev)).trimEnd()));
      if (opensItem)
        t.evidence.push({ rule: "quoted item", value: 1, limit: 0, unit: "count", pass: false });
      joins =
        !opensItem && alike && (!boldBreak || runIn) && t.near && (code || (t.full && t.aligned));
      if (!joins && !opensItem && alike && !boldBreak)
        joins = headingGoesOn(rows, i, cur, styles[i], bold, t.full, t.centred, m.tolX / m.em, ctx);
      // A word broken at the line's end that the document writes whole elsewhere goes on in the
      // next line, wherever that starts (a cell's lines set ragged, a line moved by an icon in the
      // margin beside it).
      const prevWords = wordsIn(prev);
      const broken =
        !joins &&
        !opensItem &&
        alike &&
        !boldBreak &&
        t.near &&
        brokenWord(prevWords[prevWords.length - 1].text, wordsIn(line)[0].text, ctx.vocab);
      if (broken) {
        joins = true;
        cur.broken ??= new Set();
        cur.broken.add(line);
      }
      ctx.trace?.breaks?.push({
        y: line.row.y,
        x0: line.x0,
        decision: {
          value: !joins,
          evidence: broken
            ? [
                ...t.evidence,
                { rule: "broken word", value: 1, limit: 1, unit: "count", pass: true },
              ]
            : t.evidence,
        },
      });
    }
    if (joins && cur) {
      cur.rows.push(line);
      continue;
    }
    const words = line.pieces[0].words;
    const span = list ? (markerWords.get(list) ?? 1) : 1;
    const rest = words[span] ?? line.pieces[1]?.words[0];
    // Where the text starts: the left edge of its first word, the right one in a line read
    // right to left (its first piece is its rightmost, _pdf-lines.ts).
    const start = (w: Word) => (readsRtl(line.words) ? w.x1 : w.x0);
    cur = {
      rows: [line],
      list,
      firstWords: list ? words.slice(span) : null,
      textX: list && rest ? start(rest) : line.x0,
      mono: mono[i],
      right: Math.min(measureFor(measure.sizes, line.row.size).right, R),
    };
    drafts.push(cur);
  }
  romanLetters(drafts);
  // The room a paragraph's last line leaves and what its first word needs (`Paragraph.fit`).
  if (!ctx.inCell) {
    const at = new Map(rows.map((r, k) => [r, k]));
    for (const d of drafts) {
      const k = at.get(d.rows[d.rows.length - 1]);
      const word = d.rows[0].pieces[0]?.words[0];
      if (k === undefined || !word) continue;
      const last = measureFor(measure.sizes, rows[k].row.size);
      const m = measureFor(measure.sizes, d.rows[0].row.size);
      const gap = (ctx.metrics.wordGap * m.em) / (ctx.metrics.bodySize || m.em);
      d.fit = { room: reach(k, last) - rows[k].x1, need: firstUnit(word) + gap + m.tolX };
    }
  }
  return drafts;
}

/** Single line spacing as a multiple of the font size, per font. */
const LINE_HEIGHTS: Record<string, number> = {
  Arial: 1.15,
  "Times New Roman": 1.15,
  "Courier New": 1.133,
  Calibri: 1.22,
  Cambria: 1.172,
  Georgia: 1.136,
  Verdana: 1.215,
  Tahoma: 1.207,
  Garamond: 1.125,
  "Segoe UI": 1.33,
};

const lineHeight = (font: string) => LINE_HEIGHTS[font] ?? 1.18;

/**
 * Single line spacing of the Chinese, Japanese and Korean families Word is given (`cjkFamily`), as
 * a multiple of the font size: the font's ascender, descender and line gap (hhea), measured on the
 * fonts of Windows and of its supplemental CJK fonts.
 */
const CJK_LINE_HEIGHTS: Record<string, number> = {
  MingLiU: 1.199,
  PMingLiU: 1.199,
  MingLiU_HKSCS: 1.199,
  "DFKai-SB": 1.199,
  "Microsoft JhengHei": 1.33,
  SimSun: 1.141,
  NSimSun: 1.141,
  SimHei: 1.141,
  KaiTi: 1.141,
  FangSong: 1.141,
  "Microsoft YaHei": 1.32,
  DengXian: 1.042,
  "MS Mincho": 1,
  "MS PMincho": 1,
  "MS Gothic": 1,
  "MS PGothic": 1,
  "MS UI Gothic": 1,
  "Yu Mincho": 1.602,
  "Yu Gothic": 1.602,
  Meiryo: 1.5,
  "BIZ UDMincho": 1,
  "BIZ UDPMincho": 1,
  "BIZ UDGothic": 1,
  "BIZ UDPGothic": 1,
  "Malgun Gothic": 1.33,
  Batang: 1.148,
  BatangChe: 1.148,
  Gungsuh: 1.148,
  GungsuhChe: 1.148,
  Gulim: 1.148,
  GulimChe: 1.148,
  Dotum: 1.148,
  DotumChe: 1.148,
};

/** The CJK line height of a style (`CJK_LINE_HEIGHTS`) by its font or its CJK family; else undefined. */
const cjkLineHeight = (style: TextStyle): number | undefined => {
  const own = CJK_LINE_HEIGHTS[style.font];
  const east = style.eastAsia === undefined ? undefined : CJK_LINE_HEIGHTS[style.eastAsia];
  return own === undefined ? east : east === undefined ? own : Math.max(own, east);
};

/**
 * Single line spacing of a style in Word: its font's (`lineHeight`), or its CJK family's where that
 * is taller. A CJK face of a shorter line (MS Mincho's is 1 em) does not shorten Word's line: the
 * paragraph mark and the Latin letters of the line keep the taller one (measured in Word).
 */
const styleLineHeight = (style: TextStyle): number =>
  Math.max(cjkLineHeight(style) ?? 0, lineHeight(style.font));

/**
 * The line of a paragraph of one line in Word, as a multiple of its size: `fallback`, the model's
 * line for any font, or the tallest CJK line of its words' fonts (`cjkLineHeight`) above it.
 */
function oneLineHeight(d: Draft, fallback: number): number {
  let tallest = fallback;
  for (const row of d.rows)
    for (const w of wordsIn(row)) {
      const h = w.glyphs.length ? cjkLineHeight(w.glyphs[0].style) : undefined;
      if (h !== undefined && h > tallest) tallest = h;
    }
  return tallest;
}

/**
 * A web address broken at the end of a line goes on in the next one without a space, and a
 * hyphen in it is part of it: typesetters break addresses, they do not hyphenate them.
 */
function urlBreak(tail: string, head: string): boolean {
  if (!/^(?:\(?[a-z][a-z+.-]*:\/\/|www\.)\S+$/i.test(tail)) return false;
  if (tail.endsWith("-")) return true;
  if (!tail.endsWith("/")) return false;
  // After a slash only what looks like more of the address: a path ("fy2025/report.pdf"), a
  // query, or a file name ("report.pdf"); not a word of the sentence ("U.S.", "e.g.,",
  // "non-profit", "2026-27").
  if (/^\p{L}{1,4}\/\p{L}{1,4}[.,;:]?$/u.test(head)) return false; // "and/or"
  return (
    /^[\w~%.-]*[\w~%-][/?#=&]\S*$/.test(head) || /^[\w~%-]{2,}\.[a-z0-9]{1,5}[.,;)]?$/.test(head)
  );
}

/**
 * The word a paragraph's runs end with, as printed: from the last white on, over the lines that
 * ran it on without a space (an address). Only a word broken by a hyphen (`tail`) is looked for.
 */
function printedWord(runs: readonly Run[], tail: string): string {
  if (!HYPHEN_END.test(tail)) return tail;
  return /\S*$/u.exec(runsText(runs))?.[0] || tail;
}

function trimHyphen(runs: Run[]): void {
  const last = runs[runs.length - 1];
  if (last?.t !== "text") return;
  last.text = last.text.slice(0, -1);
  if (last.text === "") runs.pop();
}

function sourceOf(d: Draft, words: Word[], style: TextStyle, page: number): Source {
  const blocks = new Map<number, { n: number; tag: Tag }>();
  let chars = 0;
  let italic = 0;
  for (const w of words) {
    chars += w.text.length;
    for (const g of w.glyphs) if (g.style.italic) italic += g.c.length;
    if (!w.tag) continue;
    const b = blocks.get(w.tag.block) ?? { n: 0, tag: w.tag };
    b.n += w.text.length;
    blocks.set(w.tag.block, b);
  }
  const tag = [...blocks.values()].find((b) => b.n >= 0.8 * chars)?.tag;
  return {
    page,
    rows: d.rows.length,
    style,
    bold: boldShare(words),
    italic: chars ? italic / chars : 0,
    chars,
    x0: Math.min(...d.rows.map((r) => r.x0)),
    tag,
  };
}

/**
 * Room a line of code gets past the right edge of its measure, as a share of the line's width and
 * at least a fixed amount, points: Word sets each character at its own font's advance, which may
 * be a little wider than the PDF's (Courier New 0.6001 em against 0.5998 em of a Chrome PDF: 0.2 pt
 * on a line of 70), and a kept line that does not fit wraps its last word onto a line of its own.
 */
const CODE_SLACK_SHARE = 0.004;
const CODE_SLACK_PT = 1;
/**
 * A line of code at most this share of the measure past its edge still fills it; one further out
 * runs past the measure in the PDF too and keeps the room it has.
 */
const CODE_OVERHANG_MAX_SHARE = 0.02;

/**
 * How far into the right margin a paragraph of code reaches, points (0: not at all), so that its
 * widest line, `width` points from `base`, keeps its last word in Word: lines that fill the
 * measure from L to R get a little more room than they take in the PDF.
 */
function codeOverhang(width: number, base: number, R: number): number {
  const need = base + width * (1 + CODE_SLACK_SHARE) + CODE_SLACK_PT - R;
  if (need <= 0 || base + width - R > CODE_OVERHANG_MAX_SHARE * (R - base)) return 0;
  return need;
}

/**
 * The advance of every character of the fixed-pitch faces Word is given, em (their `hmtx`:
 * 1229, 1126 and 1234 units of 2048, bold as regular).
 */
const FIXED_ADVANCE_EM: ReadonlyMap<string, number> = new Map([
  ["Courier New", 1229 / 2048],
  ["Consolas", 1126 / 2048],
  ["Lucida Console", 1234 / 2048],
]);
/** Word writes sizes in half points. */
const SIZE_STEP_PT = 0.5;
/** The characters' advances are a pitch when this share of them is within PITCH_TOL of their median. */
const PITCH_AGREE_SHARE = 0.8;
/** How far an advance may lie from the median and still be the pitch, as a share of it. */
const PITCH_TOL = 0.1;
/**
 * Fewer characters than this tell no pitch: a label, a symbol or two of a formula, whose boxes
 * a recogniser sizes one by one.
 */
const PITCH_MIN_CHARS = 10;

/**
 * The size, points, at which Word sets a monospaced paragraph at the PDF's own pitch, when that
 * is smaller than the size of its text (`size`) by more than a step of Word's sizes; else null.
 * A typed page under a recognised text layer gives its words the height of their boxes for a
 * size, not the typewriter's: 11.5 pt where the pitch of 6.1 pt is 10 pt Courier New, and every
 * full line wraps in Word. The pitch is the median pen advance of the fixed-pitch characters,
 * spaces aside: at least PITCH_MIN_CHARS of them, PITCH_AGREE_SHARE of them within PITCH_TOL of
 * it (letters of a proportional face flagged fixed are not), all in faces of one known advance
 * (FIXED_ADVANCE_EM). The size is rounded down to Word's step, so a line comes out no wider than
 * the PDF's but by the share `codeOverhang` gives room for. `em`: the face's advance.
 */
function pitchSize(words: readonly Word[], size: number): { size: number; em: number } | null {
  let em = 0;
  const advances: number[] = [];
  for (const w of words)
    for (const g of w.glyphs) {
      if (!fixedPitch(g) || g.c.trim() === "") continue;
      const own = FIXED_ADVANCE_EM.get(g.style.font);
      if (own === undefined || (em > 0 && own !== em)) return null;
      em = own;
      if (g.adv > 0) advances.push(g.adv);
    }
  if (advances.length < PITCH_MIN_CHARS) return null;
  const pitch = median(advances);
  const agree = advances.filter((a) => Math.abs(a - pitch) <= PITCH_TOL * pitch).length;
  if (agree < PITCH_AGREE_SHARE * advances.length) return null;
  const exact = pitch / em;
  if (size - exact <= SIZE_STEP_PT) return null;
  const step = Math.floor((exact * (1 + CODE_SLACK_SHARE)) / SIZE_STEP_PT) * SIZE_STEP_PT;
  return step > 0 ? { size: step, em } : null;
}

/**
 * Writes no text of `p` larger than `size` points, and keeps the sizes its first and last runs of
 * text are printed at (`Paragraph.printed`).
 */
function sizeAtMost(p: Paragraph, size: number): void {
  const texts = p.runs.filter((r) => r.t === "text");
  if (texts.length === 0) return;
  p.printed = { first: texts[0].style.size, last: texts[texts.length - 1].style.size };
  const out: Run[] = [];
  for (const r of p.runs) {
    const over = (r.t === "text" || r.t === "note") && r.style.size > size;
    if (r.t === "text") pushText(out, r.text, over ? { ...r.style, size } : r.style);
    else if (r.t === "note" && over) out.push({ ...r, style: { ...r.style, size } });
    else out.push(r);
  }
  p.runs = out;
}

function finishParagraph(
  d: Draft,
  L: number,
  R: number,
  leading: number,
  ctx: FlowContext,
): Paragraph {
  const p = blankParagraph();
  const size = median(d.rows.map((r) => r.row.size));
  const all = d.rows.flatMap(wordsIn);
  const text = rowText(all);
  const style = dominant(all);
  // Right to left as its lines were read (_pdf-bidi.ts): by the page's direction, else by its
  // letters, not by a count of words (an Arabic paragraph may hold a long English title).
  p.rtl = readsRtl(all);
  p.glyphIds = idsOfWords(ctx.page.index, all);

  // Heading?
  if (!ctx.inCell && text.length <= 220 && d.rows.length <= 4) {
    const level = ctx.headings.findIndex(
      (h) =>
        Math.abs(h.size - style.size) < 0.6 && (h.bold === style.bold || h.size !== ctx.body.size),
    );
    if (level >= 0 && /[\p{L}\p{N}]/u.test(text)) p.heading = level + 1;
  }
  p.loose = ctx.loose.has(all[0]);
  if (!ctx.inCell) p.source = sourceOf(d, all, style, ctx.page.index);
  if (d.fit) p.fit = d.fit;
  const list = p.heading ? null : d.list;
  p.list = list;

  // Code keeps its line breaks and its indentation.
  if (d.mono && d.rows.length > 1) {
    const charW = median(all.flatMap((w) => w.glyphs.map((g) => g.w))) || size * 0.6;
    const base = Math.min(...d.rows.map((r) => r.x0));
    // The characters of the widest line as written, its indent of spaces included.
    let widest = 0;
    for (const [i, row] of d.rows.entries()) {
      if (i > 0) p.runs.push({ t: "br" });
      const pad = Math.max(0, Math.round((row.x0 - base) / charW));
      if (pad > 0) pushText(p.runs, " ".repeat(pad), row.pieces[0].words[0].glyphs[0].style);
      let chars = pad;
      for (const [k, w] of wordsIn(row).entries()) {
        const prev = wordsIn(row)[k - 1];
        if (prev) {
          const n = Math.max(1, Math.round((w.x0 - prev.x1) / charW));
          pushText(p.runs, " ".repeat(n), prev.glyphs[prev.glyphs.length - 1].style);
          chars += n;
        }
        for (const g of w.glyphs) {
          pushText(p.runs, g.c, g.style);
          chars += [...g.c].length;
        }
      }
      widest = Math.max(widest, chars);
    }
    p.indent = Math.max(0, base - L);
    p.mono = true;
    // At the PDF's pitch (a heading keeps its size) a line is as wide in Word as the face's
    // advance makes it.
    const typed = p.heading ? null : pitchSize(all, size);
    if (typed) sizeAtMost(p, typed.size);
    const width = widest * (typed ? typed.size * typed.em : charW);
    const over = ctx.inCell ? 0 : codeOverhang(width, base, R);
    if (over > 0) p.right = -over;
    return p;
  }

  // Lines that carry the PDF's line numbers are kept as printed, a break at each line end.
  const kept = !ctx.inCell && ctx.kept?.pages.has(ctx.page.index) === true;
  if (kept) p.numbered = all.some((w) => ctx.kept?.words.has(w));
  const pitch = p.numbered ? ctx.kept?.pages.get(ctx.page.index) : undefined;
  const lefts = d.rows.map((r) => r.x0);
  const bothCentred =
    d.rows.every((r) => centred(r, L, R)) &&
    (d.rows.length === 1
      ? !neighbourStarts.has(d.rows[0])
      : Math.max(...lefts) - Math.min(...lefts) > 1.5);
  for (const [i, row] of d.rows.entries()) {
    const words = i === 0 && list && d.firstWords ? d.firstWords : row.pieces[0].words;
    if (i > 0) {
      const prevRow = d.rows[i - 1];
      const prevWords = prevRow.pieces[prevRow.pieces.length - 1].words;
      const tail = prevWords[prevWords.length - 1];
      const head = words[0];
      const soft = tail.text.endsWith("­");
      const link = hyphenLink(tail.text, head.text, ctx.vocab, printedWord(p.runs, tail.text));
      const breaks =
        bothCentred &&
        p.heading > 0 &&
        R - L - (prevRow.x1 - prevRow.x0) > head.x1 - head.x0 + size;
      if (kept) p.runs.push({ t: "br" });
      else if (urlBreak(tail.text, head.text)) {
        // Joined as printed.
      } else if (soft || (link === "join" && ctx.options.dehyphenate)) trimHyphen(p.runs);
      else if (breaks) p.runs.push({ t: "br" });
      else if (
        link === "none" &&
        !unspacedJoin(tail.text, head.text, rowText(wordsIn(prevRow)), rowText(words))
      )
        pushText(p.runs, " ", {
          ...tail.glyphs[tail.glyphs.length - 1].style,
          vert: "",
          underline: false,
          strike: false,
          link: "",
        });
    }
    pushWords(p.runs, words);
    // Wide gaps inside a single line become tab stops; a run-in head in a paragraph of more lines
    // is one text with what follows it, and so are the pieces of a line cut by a stack of scripts.
    const runIn = d.rows.length > 1 && !(i === 0 && list) && (runInLine(row) || stackedLine(row));
    for (let k = 1; k < row.pieces.length; k++) {
      const seg = row.pieces[k];
      if (i === 0 && list && k === 1 && d.firstWords?.length === 0) {
        pushWords(p.runs, seg.words);
        continue;
      }
      if (runIn) {
        const last = words[words.length - 1];
        pushText(p.runs, " ", { ...last.glyphs[last.glyphs.length - 1].style, vert: "", link: "" });
        pushWords(p.runs, seg.words);
        continue;
      }
      // The text of a label that goes on below starts at a left tab, whatever its line's end.
      // A right-to-left paragraph measures its stops from the right, where its lines start.
      const end = p.rtl ? seg.x0 - L : R - seg.x1;
      const right = !d.label && k === row.pieces.length - 1 && end < Math.max(6, 0.03 * (R - L));
      // An end-of-proof mark after its line's text stands flush right where it is printed.
      const mark =
        !right &&
        !p.rtl &&
        k === 1 &&
        row.pieces.length === 2 &&
        seg.words.length === 1 &&
        PROOF_END_RE.test(seg.words[0].text);
      const pos = p.rtl ? R - seg.x1 : seg.x0 - L;
      p.tabs.push(
        right
          ? { pos: R - L, align: "right" }
          : mark
            ? { pos: seg.x1 - L, align: "right" }
            : { pos, align: "left" },
      );
      p.runs.push({ t: "tab" });
      pushWords(p.runs, seg.words);
    }
  }

  // Alignment.
  const single = d.rows.length === 1;
  const x0 = Math.min(...d.rows.map((r) => r.x0));
  const x1 = Math.max(...d.rows.map((r) => r.x1));
  const body = d.rows.slice(0, -1);
  if (p.tabs.length === 0 && !list) {
    if (bothCentred) p.align = "center";
    else if (
      d.rows.every((r) => R - r.x1 < 3) &&
      (single ? x0 - L > 0.25 * (R - L) : d.rows.slice(1).some((r, i) => r.x0 - lefts[i] > size))
    )
      p.align = p.rtl ? "left" : "right";
  }
  if (p.align === "left" && body.length >= 1) {
    const edge = x1;
    const flush = body.filter((r) => edge - r.x1 < 1.2).length;
    // Hanging punctuation makes a justified edge uneven by a point or two.
    const near = body.filter((r) => edge - r.x1 < 3).length;
    if (flush === body.length && (body.length >= 2 || edge > R - 2)) p.align = "both";
    else if (body.length >= 3 && near >= 0.9 * body.length && flush >= 0.3 * body.length)
      p.align = "both";
  }

  if (p.align === "left" || p.align === "both") {
    if (list && kept && p.numbered) {
      // Kept lines start where the PDF's do: the lines after the first at the measure they go
      // back to, the first at its marker, and the text after the marker at a tab stop.
      const measure = d.rows.length > 1 ? Math.min(...lefts.slice(1)) : d.rows[0].x0;
      p.indent = Math.max(0, measure - L);
      p.first = d.rows[0].x0 - L - p.indent;
      p.tabs.push({ pos: d.textX - L, align: "left" });
    } else if (list && p.rtl) {
      // Its text starts at the right (`textX` is its right edge), the marker right of it.
      p.indent = Math.max(6, R - d.textX);
      p.first = Math.min(-4, d.textX - d.rows[0].x1);
    } else if (list) {
      p.indent = Math.max(6, d.textX - L);
      p.first = Math.min(-4, d.rows[0].x0 - d.textX);
    } else if (p.rtl) {
      p.indent = Math.max(0, R - x1) > 3 ? R - x1 : 0;
    } else {
      const rest = d.rows.length > 1 ? Math.min(...d.rows.slice(1).map((r) => r.x0)) : d.rows[0].x0;
      p.indent = Math.max(0, rest - L);
      const first = d.rows[0].x0 - rest;
      if (Math.abs(first) > 2) p.first = first;
    }
    if (p.indent < 2) p.indent = 0;
    // A block set narrower than the text area keeps its right edge too.
    if (!p.rtl && d.rows.length >= 3 && R - x1 > 8 && d.right < R - 8) p.right = R - x1;
  }
  // Kept lines stand at the PDF's pitch whatever font Word sets them in.
  if (pitch) p.exact = pitch;
  else if (d.rows.length > 1) {
    const ratio = leading / (styleLineHeight(style) * size);
    if (ratio > 1.03 || ratio < 0.985) p.spacing = Math.max(0.85, Math.min(3, ratio));
  }
  if (kept && p.numbered) {
    const wide = widestFit(d, L, R, p);
    if (wide > 1) p.squeeze = Math.floor(100 / wide);
  }
  // A line of its own on a page whose text was recognised (its sizes are the recogniser's) at the
  // pitch of the typed lines around it; not a heading, nor a line kept with the PDF's line numbers
  // (fitted to its room by `squeeze`). A line of code set among text keeps its size.
  if (d.mono) {
    p.mono = true;
    const typed = p.heading || kept || !isRecognised(ctx.page) ? null : pitchSize(all, size);
    if (typed) sizeAtMost(p, typed.size);
  }
  return p;
}

/**
 * How much wider than its room the widest kept line of a paragraph is when set in a font that
 * stands in for the PDF's: each word in the wider of the standard sans and serif faces, a space
 * between words. A line starts where Word starts it (the indents of `p`) and ends at the right
 * indent; the first line of a list item after its number.
 */
function widestFit(d: Draft, L: number, R: number, p: Paragraph): number {
  // Each glyph in its own size and weight (small capitals and text share a word).
  const width = (text: string, style: TextStyle) => {
    const { bold, italic, size } = style;
    const sans = bold ? "Helvetica-Bold" : "Helvetica";
    const serif = bold
      ? italic
        ? "Times-BoldItalic"
        : "Times-Bold"
      : italic
        ? "Times-Italic"
        : "Times-Roman";
    return Math.max(standardTextWidth(text, sans, size), standardTextWidth(text, serif, size));
  };
  let wide = 0;
  for (const [i, row] of d.rows.entries()) {
    const words = i === 0 && p.list && d.firstWords ? d.firstWords : wordsIn(row);
    if (words.length === 0) continue;
    const start =
      i === 0 && p.list ? Math.max(L + p.indent, d.textX) : L + p.indent + (i === 0 ? p.first : 0);
    const room = R - p.right - start;
    let need = 0;
    for (const [k, w] of words.entries()) {
      for (const g of w.glyphs) need += width(g.c, g.style);
      if (k > 0) need += width(" ", w.glyphs[0].style);
    }
    if (room > 0) wide = Math.max(wide, need / room);
  }
  return wide;
}

/* ------------------------------------------------------------------ *
 * Page: columns, tables, pictures
 * ------------------------------------------------------------------ */

/** A region ready to be laid out: where it stands, and the segments and obstacles it holds. */
interface Placed extends FlowContent {
  region: Region;
  path: BandPath;
}

const topOfAll = (list: Placed[]) => Math.min(...list.map((p) => p.region.box.y0));
const bottomOfAll = (list: Placed[]) => Math.max(...list.map((p) => p.region.box.y1));

/**
 * Blocks for the regions of a page in reading order `order` (ids of `seg.regions`). A run of
 * regions that are columns of one band, in ascending column order, becomes one `Columns` block;
 * a band inside a column of another is read within that column. Every other region is laid out by
 * itself, as one flow.
 */
export function emitRegions(
  seg: Segmentation,
  order: readonly number[],
  content: (r: Region) => FlowContent,
  ctx: FlowContext,
): Block[] {
  const byId = new Map(seg.regions.map((r) => [r.id, r]));
  const placed: Placed[] = [];
  for (const id of order) {
    const region = byId.get(id);
    if (region) placed.push({ region, path: bandPath(region, seg.bands), ...content(region) });
  }
  return emitSequence(placed, 0, seg.bands, ctx);
}

/** Blocks of regions read one after the other at nesting `level` of the bands. */
function emitSequence(
  list: Placed[],
  level: number,
  bands: readonly Band[],
  ctx: FlowContext,
): Block[] {
  const out: Block[] = [];
  // Bottom of the band of columns just laid out at this level, NaN after anything else.
  let bandEnd = Number.NaN;
  for (let i = 0; i < list.length; ) {
    const step = list[i].path[level];
    if (!step) {
      const { region, segs, zones, strips, maths } = list[i];
      const blocks = buildFlow(
        flowLines(segs),
        zones,
        region.frame.x0,
        region.frame.x1,
        ctx,
        strips ?? [],
        maths ?? [],
      );
      // The text under a band of columns keeps the space it had below the columns.
      const first = blocks[0];
      if (!Number.isNaN(bandEnd) && first?.t === "p")
        first.before = Math.max(0, Math.min(200, topOfAll(list.slice(i)) - bandEnd - 2));
      out.push(...blocks);
      bandEnd = Number.NaN;
      i++;
      continue;
    }
    const run = bandRun(list, i, level, bands[step.band]);
    const j = i + run.length;
    const start = topOfAll(run);
    const columns = emitBand(bands[step.band], run, level, bands, ctx, start);
    // Space above the columns belongs to the paragraph before them, which ends the region just
    // before (after a band of columns there is no such paragraph).
    const prev = out[out.length - 1];
    if (prev?.t === "p" && i > 0)
      prev.after = Math.max(0, Math.min(120, start - list[i - 1].region.box.y1 - 2));
    out.push(columns);
    bandEnd = bottomOfAll(run);
    i = j;
  }
  return out;
}

/** A region's ink stands this far past a column's edges at most to be read in that column. */
const IN_COLUMN_PT = 2;

/**
 * The regions from `list[i]` on that are read as columns of `band`, ascending by column. A region
 * of no band that the reading order puts between two of them and whose ink lies within one
 * column (a head over a column, a box under it, outside the band's height) is read in that
 * column, laid out in its width.
 */
function bandRun(list: Placed[], i: number, level: number, band: Band): Placed[] {
  const id = list[i].path[level].band;
  const run: Placed[] = [list[i]];
  let col = list[i].path[level].col;
  let loose: Placed[] = [];
  for (let j = i + 1; j < list.length; j++) {
    const p = list[j];
    const step = p.path[level];
    if (step) {
      if (step.band !== id || step.col < col) break;
      col = step.col;
      run.push(...loose, p);
      loose = [];
      continue;
    }
    const { x0, x1 } = p.region.box;
    const k = band.spans.findIndex((s) => x0 >= s.x0 - IN_COLUMN_PT && x1 <= s.x1 + IN_COLUMN_PT);
    if (k < col) break;
    col = k;
    const span = band.spans[k];
    loose.push({
      ...p,
      region: { ...p.region, frame: { x0: span.x0, x1: span.x1 } },
      path: [...p.path.slice(0, level), { band: id, col: k }],
    });
  }
  return run;
}

/** The `Columns` block of the regions `run` of `band`, ascending by column. */
function emitBand(
  band: Band,
  run: Placed[],
  level: number,
  bands: readonly Band[],
  ctx: FlowContext,
  start: number,
): Columns {
  const sides: Array<{ col: number; list: Placed[] }> = [];
  for (const p of run) {
    const col = p.path[level].col;
    const last = sides[sides.length - 1];
    if (last?.col === col) last.list.push(p);
    else sides.push({ col, list: [p] });
  }
  const cols: Block[][] = [];
  const spans: Array<[number, number]> = [];
  for (const side of sides) {
    const blocks = emitSequence(side.list, level + 1, bands, ctx);
    const span = band.spans[side.col];
    const only = blocks.length === 1 && blocks[0].t === "columns" ? blocks[0] : null;
    if (only) {
      // A column that is itself nothing but columns adds its columns to the band.
      let x = span.x0;
      for (const [i, c] of only.cols.entries()) {
        cols.push(c);
        spans.push([x, x + only.widths[i]]);
        x += only.widths[i] + (only.gaps[i] ?? 0);
      }
    } else {
      // Nested columns that do not fill their column are read one after the other.
      cols.push(blocks.flatMap((bl) => (bl.t === "columns" ? bl.cols.flat() : [bl])));
      spans.push([span.x0, span.x1]);
    }
  }
  // Inside a column, the space above its first paragraph when the columns start at different
  // heights; when a column brought columns of its own, only the first is set so.
  const own = cols.length === sides.length;
  for (const [i, side] of sides.entries()) {
    if (i > 0 && !own) break;
    const first = cols[i]?.find((bl) => !(bl.t === "image" && bl.float));
    const top = topOfAll(side.list);
    if (first?.t === "p" && top - start > 3) first.before = Math.min(300, top - start);
  }
  const end = bottomOfAll(run);
  const reaches = (list: Placed[]) =>
    end - bottomOfAll(list) < 4 * median(list.flatMap((p) => p.segs).map((s) => s.size));
  const flows = own
    ? sides.slice(0, -1).map((side) => reaches(side.list))
    : cols.slice(1).map(() => reaches(sides[0].list));
  return {
    t: "columns",
    flows,
    cols,
    widths: spans.map(([x0, x1]) => x1 - x0),
    gaps: spans.slice(1).map(([x0], i) => x0 - spans[i][1]),
  };
}

function ocrBlocks(text: string, body: TextStyle): Block[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((part) =>
      part
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .reduce((acc, line) => {
          if (acc === "") return line;
          if (HYPHEN_END.test(acc) && LOWER_START.test(line)) return acc.slice(0, -1) + line;
          return `${acc} ${line}`;
        }, ""),
    )
    .filter(Boolean)
    .map((line) => {
      const p = blankParagraph();
      p.runs = [{ t: "text", text: line, style: { ...body } }];
      p.before = 6;
      p.rtl = hasRtl(line);
      return p;
    });
}

/**
 * The notes of every page, tied to their marks across the document (a note may stand a page
 * after its mark) and numbered; the mark glyphs carry the number from here on. Notes are looked
 * for among the page's region-cut segments (`PreparedPage.segs`), and a note chained by its look
 * never runs across a gutter of the page's bands of columns.
 */
function prepareNotes(prepared: Map<PageContent, PreparedPage>, body: TextStyle): NotePage[] {
  const pages: NotePage[] = [...prepared].map(([page, { seg, segs: pieces, stripWords }]) => {
    const found = findNotes(page, pieces, body, () => gutterBoxes(seg));
    // The lines of a table zone of stage B are its own: no note is made of them (a mark in a
    // cell still refers to a note).
    const zoned = (segs: readonly Seg[]) =>
      segs.some((x) => x.words.some((w) => stripWords.has(w)));
    if (stripWords.size === 0) return { page, pieces, found };
    return {
      page,
      pieces,
      found: {
        ...found,
        notes: found.notes.filter((n) => !zoned(n.segs)),
        ...(zoned(found.lead) ? { lead: [], leadTag: 0 } : {}),
      },
    };
  });
  matchNotes(pages);
  findNotices(pages);
  let id = 0;
  for (const { found } of pages)
    for (const n of found.notes) {
      if (!n.matched) continue;
      n.id = ++id;
      for (const g of n.glyphs) g.note = n.id;
    }
  return pages;
}

/**
 * Takes the footnotes out of the lines of a page, as `prepareNotes` found and tied them. What
 * looks like a note but has no mark in the text is left where it is.
 */
function takeNotes({ page, pieces: segs, found }: NotePage, ctx: FlowContext): Seg[] {
  if (ctx.trace) {
    ctx.trace.lead = found.lead;
    ctx.trace.notes = found.notes.map((n) => ({ mark: n.mark, matched: n.matched, segs: n.segs }));
  }
  const taken = new Set<Seg>();
  const paragraphs = (list: Seg[]): Paragraph[] => {
    const L = Math.min(...list.map((s) => s.x0));
    const R = Math.max(...list.map((s) => s.x1));
    const out: Paragraph[] = [];
    for (const b of buildFlow(flowLines(list), [], L, R, { ...ctx, inCell: true, headings: [] })) {
      if (b.t !== "p") continue;
      unlist(b);
      const p: Block[] = [{ ...b, indent: 0, right: 0, first: 0, before: 0, spacing: 0, tabs: [] }];
      joinAcross(out, p, { vocab: ctx.vocab, dehyphenate: ctx.options.dehyphenate });
      for (const x of p) if (x.t === "p") out.push(x);
    }
    return out;
  };
  // A notice that the note goes on is no text: Word writes its own.
  for (const s of found.notice ?? []) {
    taken.add(s);
    for (const part of idsOfWords(page.index, s.words))
      ctx.ledger.dropped.push({ ...part, reason: "note-continued" });
  }
  const open = ctx.notes[ctx.notes.length - 1];
  // A lead that opens with a mark of its own is no rest of a note: a table's notes, say.
  if (found.lead.length > 0 && !opensWithMark(found.lead[0])) {
    const end = open?.blocks.length ? blockText(open.blocks[open.blocks.length - 1]) : "";
    const same = found.leadTag > 0 && found.leadTag === open?.tag;
    const cut = found.leadTag === 0 && end !== "" && !SENTENCE_END.test(end.trimEnd());
    // A notice said so, whatever the tags: the producer may tag the rest as a note of its own.
    const said = found.continued === true;
    if (open?.until === page.index - 1 && (same || cut || said)) {
      const rest: Block[] = paragraphs(found.lead);
      joinAcross(open.blocks, rest, {
        vocab: ctx.vocab,
        dehyphenate: ctx.options.dehyphenate,
        sure: same || said,
      });
      for (const b of rest) if (b.t === "p") open.blocks.push(b);
      open.until = page.index;
      for (const s of found.lead) taken.add(s);
    }
  }
  for (const n of found.notes) {
    if (!n.matched) {
      for (const s of n.segs) for (const w of s.words) ctx.loose.add(w);
      continue;
    }
    const blocks = paragraphs(withoutMark(n.segs));
    if (blocks.length === 0) {
      // A mark with nothing after it: its reference goes back to text.
      for (const g of n.glyphs) g.note = undefined;
      continue;
    }
    // The glyphs of the mark itself became `mark`: they belong to the note too.
    const held: GlyphIds = [];
    for (const b of blocks) appendIds(held, b.glyphIds);
    const all = n.segs.flatMap((s) => s.words.flatMap((w) => w.glyphs.map((g) => g.id)));
    appendIds(blocks[0].glyphIds, missingIds(page.index, all, held));
    const id = n.id;
    const mark = n.glyphs
      .map((g) => g.c)
      .join("")
      .normalize("NFKC");
    ctx.notes.push({
      id,
      mark,
      page: page.index,
      until: page.index,
      tag: n.tag,
      blocks,
      ...(n.open ? { open: n.open, close: n.close } : {}),
    });
    for (const s of n.segs) taken.add(s);
  }
  return segs.filter((s) => !taken.has(s));
}

/** Segments of the free words of each row (the words outside zones). */
function rowSegments(page: PageContent, zoned: ReadonlySet<Word>): Seg[] {
  const segs: Seg[] = [];
  for (const row of page.rows) {
    const free = row.words.filter((w) => !zoned.has(w));
    if (free.length) segs.push(...segments(row, free));
  }
  return segs;
}

/**
 * Pictures that float: drawn behind the text, or with text beside them and none in a column
 * above. The others stand in the text (pictures inside a drawn cell belong to it).
 */
function floatingPictures(
  page: PageContent,
  segs: Seg[],
  stands?: (p: Picture) => boolean,
  marks?: ReadonlySet<Picture>,
): { floats: ImageBlock[]; floating: Set<Picture> } {
  const floats: ImageBlock[] = [];
  const floating = new Set<Picture>();
  for (const p of page.pictures) {
    if (stands?.(p)) continue;
    // A picture in a drawn cell stands in it.
    if (page.lattices.some((g) => g.cells.some((c) => centreInside(p, c))) && !p.behind) continue;
    // Text beside a picture: the picture floats and the text wraps around it.
    const beside = segs.some(
      (s) => s.y0 < p.y1 - 2 && s.y1 > p.y0 + 2 && (s.x0 >= p.x1 - 2 || s.x1 <= p.x0 + 2),
    );
    const column = segs.some(
      (s) => s.y1 <= p.y0 + 2 && s.x0 < p.x1 && s.x1 > p.x0 && p.y0 - s.y1 < 40,
    );
    // A mark at the side of a paragraph floats, whatever stands above it: the text runs beside.
    if (p.behind || (beside && !column) || marks?.has(p)) {
      const turned = Math.abs(p.rotate) === 90;
      floating.add(p);
      floats.push({
        t: "image",
        picture: p,
        page: page.index,
        width: turned ? p.y1 - p.y0 : p.x1 - p.x0,
        height: turned ? p.x1 - p.x0 : p.y1 - p.y0,
        indent: 0,
        before: 0,
        align: "left",
        float: { x: p.x0, y: p.y0, behind: p.behind },
        pageBreak: false,
        columnBreak: false,
      });
    }
  }
  return { floats, floating };
}

/** The regions of a page, their reading order, and what each holds. */
interface PageLayout {
  seg: Segmentation;
  graph: OrderGraph;
  content: (r: Region) => FlowContent;
  floats: ImageBlock[];
}

/** What the strip layout of a page needs before the page is laid out (see `preparePage`). */
export interface PreparedPage {
  /** The breaches of M2, M3, M5, M7 and M10 by the atoms of its lines (traced pages only). */
  atomBreaches: string[];
  model: PageModel;
  seg: Segmentation;
  floats: ImageBlock[];
  lines: RegionLines;
  /**
   * The segments of the page's free text, cut at the borders of its regions, row by row and left
   * to right in a row, lone note marks joined to their neighbours: the one list the notes and the
   * layout of the page share. The asides' words are not among them.
   */
  segs: Seg[];
  /** The page's asides (_pdf-asides.ts); `markSlugs` gives the slugs their role later. */
  asides: Aside[];
  /** The table zones found before segmentation (`pageZones`): `Obstacle.ref` of kind "table". */
  zones: TableZone[];
  /** The figure zones found before segmentation (`stageA`): `Obstacle.ref` of kind "figure". */
  figures: FigureZone[];
  /** The contents lists found before segmentation (`stageA`): `Obstacle.ref` of kind "contents". */
  contents: ContentsZone[];
  /** The table zones of stage B of each region (by `Region.id`), read once (`stripZonesOf`). */
  strips: Map<number, StripZone[]>;
  /** Their words: no note is made of them (table notes). */
  stripWords: Set<Word>;
  /** The groups of strips stage B refused on the final cut (for the trace). */
  refused: RejectedBox[];
  /** The math zones of each region (by `Region.id`): their lines are no part of stage B's reading. */
  maths: Map<number, MathZone[]>;
}

/**
 * Where a zone stands on the page: its box and the lines of its caption and notes, which it takes
 * out of the page model too. As an obstacle it fills the space they leave, which would otherwise
 * read as white across the page (b-columns p2: the space of a figure's caption beside a short
 * column cut the page into bands, and the text under the figure was read after that column).
 */
function zoneExtent(zone: Zone): Box {
  if (zone.kind === "contents") return boxOf(zone.box);
  const lines = [...(zone.caption?.lines ?? []), ...(zone.kind === "table" ? zone.notes : [])];
  return lines.reduce<Box>((b, l) => union(b, l), boxOf(zone.box));
}

/**
 * The regions of a page by the strip segmenter, before notes and order. The page's
 * asides are found first, on its uncut lines, and stand apart: their words are not in the model,
 * so they take no part in finding columns, notes or lines.
 */
function preparePage(
  page: PageContent,
  L: number,
  R: number,
  ctx: FlowContext,
  zones: TableZone[],
  zoned: ReadonlySet<Word>,
  figures: FigureZone[],
  contents: ContentsZone[],
  gutters: readonly Gutter[] = [],
  marks?: ReadonlySet<Picture>,
): PreparedPage {
  const rows = rowSegments(page, zoned);
  // A picture of a figure does not float: the figure stands in the text.
  const { floats, floating } = floatingPictures(
    page,
    rows,
    (p) => figures.some((f) => centreInside(p, f.box)),
    marks,
  );
  const asides = classifyAsides(page, rows, ctx.metrics, L, R);
  const apart = new Set(asides.flatMap((a) => (a.turned ? [] : a.words)));
  // Table zones: their words are no part of the page model, their boxes obstacles.
  for (const row of page.rows) for (const w of row.words) if (zoned.has(w)) apart.add(w);
  const model = toPageModel(page, ctx.metrics, {
    floating,
    apart,
    freeze: ctx.trace !== undefined,
    zones: zones.map(zoneExtent),
    tol: tolOf(page),
    figures: figures.map(zoneExtent),
    contents: contents.map(zoneExtent),
  });
  // Stage B is read on the cut page; a strip of a table's that holds no table and whose text
  // runs down a side is a gutter after all (`gutterVerdicts`), and the page is cut again with it
  // (`cutUntilSettled`). A page prepared again drops the bound line of its preparation before.
  const trace = ctx.options.trace;
  const boundLine = `page ${page.index + 1}: cut again`;
  if (trace?.bounds) trace.bounds = trace.bounds.filter((l) => !l.startsWith(boundLine));
  return cutUntilSettled<PreparedPage, StripVerdict>(
    (verdicts) => {
      const seg = segmentPage(model, { frame: { x0: L, x1: R }, verdicts, gutters });
      const atomBreaches: string[] = [];
      const lines = absorbed(regionLines(page, seg), page, ctx.trace ? atomBreaches : undefined);
      // Displayed formulas: zones of their regions' flows, which stage B does not read.
      const maths = mathZonesOf(lines, seg.regions, page);
      const mathWords = new Set([...maths.values()].flat().flatMap(mathZoneWords));
      const byRow = new Map<Row, Seg[]>();
      for (const list of lines.lines.values())
        for (const { source, pieces } of list) {
          const known = byRow.get(source);
          if (known) known.push(...pieces);
          else byRow.set(source, [...pieces]);
        }
      const all: Seg[] = [];
      for (const row of page.rows) all.push(...(byRow.get(row) ?? []).sort((a, b) => a.x0 - b.x0));
      const segs = attachMarks(all);
      const refused: RejectedBox[] = [];
      const strips = new Map<number, StripZone[]>();
      const held = heldSegs(segs, lines, seg.regions);
      for (const r of seg.regions) {
        if (!r.strips?.length) continue;
        const found = stripZonesOf(
          flowLines((held.get(r.id) ?? []).filter((s) => !s.words.every((w) => mathWords.has(w)))),
          zonesOfRegion(r, zones, figures, contents, page),
          r.strips,
          r.frame.x0,
          r.frame.x1,
          ctx,
          (b) => refused.push(b),
        );
        if (found.length) strips.set(r.id, found);
      }
      const more = gutterVerdicts(refused, page.recognized === true).filter(
        (v) => !verdicts.some((u) => u.x0 < v.x1 && v.x0 < u.x1 && u.y0 < v.y1 && v.y0 < u.y1),
      );
      const stripWords = new Set([...strips.values()].flat().flatMap(stripZoneWords));
      const result: PreparedPage = {
        atomBreaches,
        model,
        seg,
        floats,
        lines,
        segs,
        asides,
        zones,
        figures,
        contents,
        strips,
        stripWords,
        refused,
        maths,
      };
      return { result, more, strips: seg.regions.reduce((n, r) => n + (r.strips?.length ?? 0), 0) };
    },
    (left, cuts) => traceBound(trace, `${boundLine} ${cuts} times, ${left} verdicts left out`),
  );
}

/** A work bound reached, put in the trace's `bounds` when a trace is kept. */
function traceBound(trace: LayoutTrace | undefined, line: string): void {
  if (!trace) return;
  trace.bounds ??= [];
  trace.bounds.push(line);
}

/**
 * Most cuts of a page again with new gutter verdicts (`cutUntilSettled`): RECUT_BASE, and
 * RECUT_PER_STRIP more for each strip of its first cut (work bound, far from real pages: no page
 * of the benchmark's sets is cut again more than once).
 */
export const RECUT_BASE = 8;
export const RECUT_PER_STRIP = 4;

/**
 * What a page's cut gives once a cut finds no new verdict: `cut` cuts with the verdicts so far
 * and gives what it found, its new verdicts (none overlapping one before them) and how many strips
 * it has. Nothing shown bounds how many verdicts a page can give (a cut with a new gutter may
 * have strips and regions the first did not), so the cuts again are capped: at most RECUT_BASE +
 * RECUT_PER_STRIP × the strips of the first cut. Past the cap the last cut stands with its new
 * verdicts left out, and `bound` is told how many cuts again were made and how many verdicts left.
 */
export function cutUntilSettled<T, V>(
  cut: (verdicts: readonly V[]) => { result: T; more: readonly V[]; strips: number },
  bound: (left: number, cuts: number) => void,
): T {
  const verdicts: V[] = [];
  let allowed = 0;
  for (let cuts = 0; ; cuts++) {
    const { result, more, strips } = cut(verdicts);
    if (cuts === 0) allowed = RECUT_BASE + RECUT_PER_STRIP * strips;
    if (more.length === 0) return result;
    if (cuts >= allowed) {
      bound(more.length, cuts);
      return result;
    }
    verdicts.push(...more);
  }
}

/** The words of a math zone, labels and atoms included. */
const mathZoneWords = (z: MathZone): Word[] =>
  z.rows.flatMap((r) => r.lines.flatMap((l) => l.words));

/**
 * The math zones of each region (`mathZones`) on its lines after `absorb`. Recognised text has
 * none: its baselines are the recogniser's (as `absorb` reads none there).
 */
function mathZonesOf(
  lines: RegionLines,
  regions: readonly Region[],
  page: PageContent,
): Map<number, MathZone[]> {
  const out = new Map<number, MathZone[]>();
  if (page.ocrLayer || page.recognized) return out;
  for (const r of regions) {
    const list = lines.lines.get(r.id);
    if (!list?.length) continue;
    const found = mathZones(list, r.frame, page);
    if (found.length) out.set(r.id, found);
  }
  return out;
}

/**
 * The region lines with the formulas set in them taken in as atoms (`absorb`): an
 * atom is one word of its line, of the region of the words it holds. With `breaches`, the
 * atoms' breaches of M2, M3, M5, M7 and M10 are pushed to it.
 */
function absorbed(lines: RegionLines, page: PageContent, breaches?: string[]): RegionLines {
  for (const [id, list] of lines.lines) {
    const out = absorb(list, page);
    if (out.length === list.length && out.every((l, k) => l === list[k])) continue;
    lines.lines.set(id, out);
    const kept = new Set(out);
    const gone = list.filter((l) => !kept.has(l)).flatMap((l) => l.words);
    // A piece cut from a word (the parts of a fraction set in a line) is of the word's region.
    for (const l of out)
      for (const w of l.words)
        for (const x of w.atom ? [w, ...w.atom.words] : [w]) {
          if (lines.regionOf.has(x)) continue;
          const src = sourceWord(x);
          const region = src && lines.regionOf.get(src);
          if (region) lines.regionOf.set(x, region);
        }
    for (const l of out) {
      const atoms = l.words.flatMap((w) => (w.atom ? [w.atom] : []));
      if (atoms.length === 0) continue;
      for (const w of l.words) {
        if (!w.atom) continue;
        const region = w.atom.words.map((a) => lines.regionOf.get(a)).find((r) => r);
        if (region) lines.regionOf.set(w, region);
      }
      if (!breaches) continue;
      const host = list.find((h) => h.row === l.row)?.words ?? [];
      const found = [
        ...checkAtoms(atoms, host, gone, sourceWord),
        ...atoms.flatMap((a) =>
          a.node
            ? [...checkLeaves(a.node, a.words), ...checkNode(a.node), ...checkWritten(a.node)]
            : [],
        ),
      ];
      breaches.push(...found.map((v) => `${v.invariant} ${v.message}`));
    }
  }
  return lines;
}

/**
 * The document's gutters that page `own` makes known: of the gutters its columns leave
 * (`Segmentation.gutters`), those at one place (`sameGutter`) on RUNNING_RULE_MIN pages or more of
 * `pages` (its own among them), as running rules are counted, and not `known` before.
 */
function newGutters(
  own: readonly Gutter[],
  pages: ReadonlyArray<readonly Gutter[]>,
  known: readonly Gutter[],
): Gutter[] {
  const out: Gutter[] = [];
  for (const g of own) {
    if ([...known, ...out].some((h) => sameGutter(g, h))) continue;
    const on = pages.filter((other) => other.some((h) => sameGutter(g, h))).length;
    if (on >= RUNNING_RULE_MIN) out.push(g);
  }
  return out;
}

/**
 * The segments of a page by region: a segment goes to the region most of its words are in (a
 * note mark joined to its line may stand outside it).
 */
function heldSegs(
  segs: readonly Seg[],
  lines: RegionLines,
  regions: readonly Region[],
): Map<number, Seg[]> {
  const held = new Map<number, Seg[]>(regions.map((r) => [r.id, []]));
  for (const s of segs) {
    const votes = new Map<Region, number>();
    for (const w of s.words) {
      const r = lines.regionOf.get(w);
      if (r) votes.set(r, (votes.get(r) ?? 0) + 1);
    }
    let region: Region | undefined;
    for (const [r, n] of votes) if (!region || n > (votes.get(region) ?? 0)) region = r;
    if (region) held.get(region.id)?.push(s);
  }
  return held;
}

/** The zones of stage A that stand in region `r` (its obstacles). */
function zonesOfRegion(
  r: Region,
  zones: readonly TableZone[],
  figures: readonly FigureZone[],
  contents: readonly ContentsZone[],
  page: PageContent,
): Zone[] {
  return r.obstacles.map((o) =>
    o.kind === "table"
      ? zones[o.ref]
      : o.kind === "figure"
        ? figures[o.ref]
        : o.kind === "contents"
          ? contents[o.ref]
          : pictureZone(page.pictures[o.ref], o.ref),
  );
}

/**
 * What the strips of a table's that hold no table are. "No table"
 * has two meanings: lines that run across a marker column or a label strip are read across
 * rightly, and those strips never reach here (`labelStrip`, `twoColumns`); text that wraps down
 * one side is wrongly read across by the same evidence that refused the table. So each side of
 * each strip of a group `latticeOf` refused is tested on its own (`runsAsText`, against the side's
 * own text edge): a strip with text that runs on both sides is a pair of columns, on one side a
 * sidebar beside that side's column.
 */
function gutterVerdicts(refused: readonly RejectedBox[], recognized: boolean): StripVerdict[] {
  const out: StripVerdict[] = [];
  const runs = (pieces: TableStrip["left"]) => {
    const lines = pieces
      .filter((p) => p.words.length > 0)
      .map((p) => {
        const words = [...p.words].sort((a, b) => a.x0 - b.x0);
        const row = partOf(words);
        return lineOf(row, row, words);
      })
      .sort((a, b) => a.row.y - b.row.y);
    if (lines.length === 0) return false;
    // A side of formula lines runs as text (the stage B hook): displays side by side
    // whose baselines do not pair are columns.
    if (lines.every((l) => lineMath(l.words).formula)) return true;
    const em = median(lines.map((l) => l.row.size));
    return runsAsText(lines, em, (recognized ? TOL_X_RECOGNIZED_EM : TOL_X_EM) * em);
  };
  const test = (rule: string, pass: boolean): Evidence => ({
    rule,
    value: pass ? 1 : 0,
    limit: 1,
    unit: "count",
    pass,
  });
  for (const b of refused)
    for (const s of b.strips ?? []) {
      const left = runs(s.left);
      const right = runs(s.right);
      if (!left && !right) continue;
      out.push({
        x0: s.x0,
        x1: s.x1,
        y0: s.y0,
        y1: s.y1,
        kind: left && right ? "columns" : "sidebar",
        evidence: [test("left runs as text", left), test("right runs as text", right)],
      });
    }
  return out;
}

/** The tag block most of a line's characters belong to, 0 for none. */
function lineBlock(words: Word[]): number {
  const n = new Map<number, number>();
  for (const w of words) if (w.tag) n.set(w.tag.block, (n.get(w.tag.block) ?? 0) + w.text.length);
  let best = 0;
  let most = 0;
  for (const [b, c] of n)
    if (c > most) {
      best = b;
      most = c;
    }
  return best;
}

/** Whether the document's tags follow the lines of its regions (_pdf-order.ts `tagsTrusted`). */
function trustTags(prepared: Iterable<PreparedPage>): boolean {
  const lines: number[][] = [];
  for (const p of prepared)
    for (const list of p.lines.lines.values()) lines.push(list.map((l) => lineBlock(l.words)));
  return tagsTrusted(lines);
}

/**
 * The strip layout: the segments `takeNotes` leaves, each in its region; the regions ordered by
 * the order graph.
 */
function stripsLayout(
  page: PageContent,
  prepared: PreparedPage,
  notes: NotePage,
  tags: boolean,
  ctx: FlowContext,
): PageLayout {
  const { seg, lines, model } = prepared;
  const segs = takeNotes(notes, ctx);
  if (ctx.trace) ctx.trace.segs = segs;
  const held = heldSegs(segs, lines, seg.regions);
  const content = (r: Region): FlowContent => ({
    segs: held.get(r.id) ?? [],
    zones: zonesOfRegion(r, prepared.zones, prepared.figures, prepared.contents, page),
    strips: prepared.strips.get(r.id) ?? [],
    maths: prepared.maths.get(r.id) ?? [],
  });
  // Regions that held nothing but notes are left out of the order.
  const kept = seg.regions.filter(
    (r) => (held.get(r.id)?.length ?? 0) > 0 || r.obstacles.length > 0,
  );
  const live: Segmentation = { ...seg, regions: kept };
  // Tags the geometry of a page contradicts (a tag edge in a cycle) are not trusted on that page:
  // its regions are ordered by geometry alone, not by the tag edges left after the cycles break.
  const sheet = { width: page.width, vrules: page.vrules };
  let graph = orderRegions(live, { tags, ...sheet });
  if (tags && graph.removed.some((d) => d.value.kind === "tag"))
    graph = orderRegions(live, { tags: false, ...sheet });
  if (ctx.trace) {
    ctx.trace.invariants = [
      ...checkPartition(seg.regions, model.words),
      ...checkDisjoint(seg.regions),
      ...checkOrder(graph),
      ...checkLines(
        new Map(
          [...lines.lines].map(([id, list]) => [
            id,
            list.map((l) => ({ y: l.row.y, size: l.row.size, words: l.words })),
          ]),
        ),
        isRecognised(page),
      ),
      ...checkZonesApart(
        [...prepared.zones, ...prepared.figures, ...prepared.contents],
        model.words,
      ),
    ].map((v) => `${v.invariant} ${v.message}`);
    ctx.trace.invariants.push(...prepared.atomBreaches);
    ctx.trace.maths = [...prepared.maths.values()].flat();
    ctx.trace.atoms = [...lines.lines.values()].flatMap((list) =>
      list.flatMap((l) => l.words.flatMap((w) => (w.atom ? [w.atom] : []))),
    );
    ctx.trace.laid = [];
  }
  return { seg: live, graph, content, floats: prepared.floats };
}

function pageBlocks(
  page: PageContent,
  L: number,
  R: number,
  base: FlowContext,
  prepared: PreparedPage,
  notes: NotePage,
  asides: Aside[],
  tags: boolean,
): Block[] {
  const ctx: FlowContext = { ...base, page };
  const layout = stripsLayout(page, prepared, notes, tags, ctx);
  if (ctx.trace) {
    ctx.trace.model = prepared.model;
    ctx.trace.frame = { x0: L, x1: R };
    ctx.trace.segmentation = layout.seg;
    ctx.trace.graph = layout.graph;
  }
  const blocks = emitRegions(layout.seg, layout.graph.order, layout.content, ctx);
  if (ctx.trace?.laid)
    ctx.trace.invariants.push(
      ...checkBaselines(ctx.trace.laid).map((v) => `${v.invariant} ${v.message}`),
    );
  const sideways = new Set(asides.map((a) => a.turned));
  for (const row of page.turned) {
    if (sideways.has(row)) continue;
    const last = blocks[blocks.length - 1];
    const p = sideParagraph(page.index, row.words, base.body);
    if (last?.t === "columns") last.cols[last.cols.length - 1].push(p);
    else blocks.push(p);
  }
  placeAsides(blocks, asides, page, base.body);
  return [...layout.floats, ...blocks];
}

/** Space before an aside's paragraph (pt): it stands apart from the text around it. */
const ASIDE_BEFORE_PT = 6;

/** Distance of a footer made for slugs alone from the page edge (pt): Word's default, half an inch. */
const SLUG_FOOTER_PT = 36;

/** A paragraph of its own for text set apart from the columns, in body size at most. */
function sideParagraph(page: number, words: Word[], body: TextStyle): Paragraph {
  const p = blankParagraph();
  pushWords(p.runs, words);
  p.glyphIds = idsOfWords(page, words);
  for (const r of p.runs)
    if (r.t === "text" && r.style.size > body.size) r.style = { ...r.style, size: body.size };
  p.before = ASIDE_BEFORE_PT;
  p.rtl = readsRtl(words);
  // It stands apart: the text of the page goes on past it into the next column or page.
  p.loose = true;
  return p;
}

/**
 * Puts the page's asides into its blocks: a margin note after the paragraph that holds the body
 * line it stands beside (the nearest one when none holds it), a stamp at the end of the page.
 * Slugs are left to the running lines (see `layoutDocument`).
 */
function placeAsides(blocks: Block[], asides: Aside[], page: PageContent, body: TextStyle): void {
  const lists: Block[][] = [blocks];
  for (const b of blocks) if (b.t === "columns") lists.push(...b.cols);
  const spans: Array<{ list: Block[]; p: Paragraph; y0: number; y1: number }> = [];
  for (const list of lists)
    for (const b of list) {
      if (b.t !== "p") continue;
      const ys = b.glyphIds
        .filter((part) => part.page === page.index)
        .flatMap((part) => part.ids.map((id) => page.glyphs[id]?.y ?? Number.NaN))
        .filter((y) => !Number.isNaN(y));
      if (ys.length) spans.push({ list, p: b, y0: Math.min(...ys), y1: Math.max(...ys) });
    }
  // The last block placed after each paragraph: notes beside one paragraph keep their order.
  const placed = new Map<Paragraph, Block>();
  for (const a of asides) {
    if (a.role === "slug") continue;
    const p = sideParagraph(page.index, a.words, body);
    const last = blocks[blocks.length - 1];
    if (a.role === "stamp" || spans.length === 0) {
      if (last?.t === "columns") last.cols[last.cols.length - 1].push(p);
      else blocks.push(p);
      continue;
    }
    const off = (s: (typeof spans)[number]) => Math.max(s.y0 - a.anchorY, a.anchorY - s.y1, 0);
    const at = spans.reduce((best, s) => (off(s) < off(best) ? s : best));
    at.list.splice(at.list.indexOf(placed.get(at.p) ?? at.p) + 1, 0, p);
    placed.set(at.p, p);
  }
}

/* ------------------------------------------------------------------ *
 * Page headers and footers
 * ------------------------------------------------------------------ */

interface Candidate {
  page: PageContent;
  order: number;
  row: Row;
  words: Word[];
  text: string;
  key: string;
  /** Every word of the piece is inside a pagination artifact of the PDF (`markOf`). */
  marked: boolean;
}

/**
 * Running lines are looked for in the three outermost rows within this share of the page height
 * from each edge…
 */
const BAND = 0.115;
/**
 * …and, on a page whose band holds no row, deeper: in the outermost row within EDGE_BAND, when
 * it stands apart from the text (the white between it and the next row towards the middle of the
 * page is RUN_APART line steps of the page or more, on the median of the pages that carry the
 * line) and is the same on every page or only counts them (rfc9562, A4: its footer
 * at 0.129 of the height under 3.1 steps of white; plaw-119publ139: the head at 0.129). Rows that
 * no text row touches; the notes at the foot of a page stand apart too, but change from page to
 * page. Rows inside BAND are tried whatever stands beside them. A piece marked as a pagination
 * artifact is looked for anywhere within EDGE_BAND.
 */
const EDGE_BAND = 0.2;
const RUN_APART = 1.5;
/**
 * …or, when its numbers count the pages one by one (`countsAlone`), this many line steps: a
 * blank line's white, which no line of a paragraph has under it.
 */
const RUN_APART_COUNTED = 1;
/**
 * …and on this share of the pages at least: a deep line on fewer (the initials of a lease on every
 * second page) stays where it stands. Every deep line of our test set is on all its document's pages.
 */
const RUN_DEEP_SHARE = 0.8;
/**
 * A running line is set no larger than the text: a piece of its key more than this many times
 * larger than both the line (the median of its key) and the body is display type, a cover's
 * title, and no page of the line (nist-fips197 p1: `FIPS 197` at 20.5 pt, the line at 11 pt, 1.86
 * times; gao-08-673t's cover number at 12 pt under a foot of 8 pt in a body of 11 pt stays one).
 * A smaller piece stays: a masthead's language code (the EU journals' `EN` at 9.5 pt on page 1,
 * 16 pt over the pages after it) is in the line's place.
 */
const RUN_SIZE = 1.3;

/**
 * The PDF's own pagination marks are evidence of a running line, vetted by place and share: false
 * makes the finder read the geometry alone, as `LayoutOptions.artifacts: false` does for the
 * census.
 */
const READ_MARKS = true;

/** The pagination artifact a word is drawn in, when every glyph of it is (`Glyph.artifact`). */
function markOf(w: Word): Pagination | undefined {
  const mark = w.glyphs[0]?.artifact;
  return mark !== undefined && w.glyphs.every((g) => g.artifact !== undefined) ? mark : undefined;
}

/**
 * Pieces of rows at the top and the bottom of the pages that come back (their text, every number
 * masked, on enough pages at one height), and the pieces the PDF marks as pagination artifacts
 * (`marks`: on any number of pages, one too). Groups of lines, outermost first.
 */
function findRunning(
  pages: PageContent[],
  zoned: ReadonlySet<Word>,
  marks: boolean,
): { top: Candidate[][]; bottom: Candidate[][] } {
  const result = { top: [] as Candidate[][], bottom: [] as Candidate[][] };
  if (pages.length < (marks ? 1 : 2)) return result;
  const total = Math.max(...pages.map((p) => p.index + 1));
  const free = (r: Row) => r.words.every((w) => !zoned.has(w));
  const bodySize = median(pages.flatMap((p) => p.rows.flatMap((r) => r.words.map((w) => w.size))));
  for (const side of ["top", "bottom"] as const) {
    // Rows inside BAND, rows deeper that may stand apart, and other rows with marked pieces are
    // grouped apart: a deep row or a marked piece never changes the group of a line in the band.
    const groups = new Map<string, Candidate[]>();
    // White between a deep row and the next row towards the middle, in line steps of its page.
    const apart = new Map<Candidate, number>();
    for (const [order, page] of pages.entries()) {
      const rows = page.rows.filter(free);
      const depth = (r: Row) => (side === "top" ? r.y : page.height - r.y) / page.height;
      const outward = side === "top" ? rows : [...rows].reverse();
      const edge = outward.filter((r) => depth(r) < BAND).slice(0, 3);
      // Deeper only where the band holds no row: the outermost row of the page. A line of two
      // rows there would have one of them touch the text.
      const deep = edge.length ? [] : outward.filter((r) => depth(r) < EDGE_BAND).slice(0, 1);
      const step = usualStep(page);
      // Piece by piece: a chapter title may change beside a page number that repeats.
      const pieces = rows
        .filter((r) => depth(r) < EDGE_BAND)
        .flatMap((row) =>
          segments(row, row.words).map((seg) => {
            const text = rowText(seg.words);
            return { row, words: seg.words, text, key: runningKey(text) };
          }),
        );
      // Pieces of one key with digits in two rows of the page that start at one place across it
      // are a column (the line numbers of pleading paper), not a line, in every tier. A letter
      // that spells a numeral (a formula's `x`, an OCR's `v`) makes none.
      const column = (p: (typeof pieces)[number]) =>
        /\d/.test(p.text) &&
        pieces.some(
          (q) =>
            q.key === p.key &&
            /\d/.test(q.text) &&
            q.row !== p.row &&
            Math.abs(q.words[0].x0 - p.words[0].x0) <= tolOf(page),
        );
      for (const piece of pieces) {
        const { row, words, text, key } = piece;
        const tier = edge.includes(row) ? "band" : deep.includes(row) ? "deep" : "mark";
        const marked = marks && words.every((w) => markOf(w) !== undefined);
        if ((tier === "mark" && !marked) || column(piece)) continue;
        const c: Candidate = { page, order, row, words, text, key, marked };
        const at = `${tier} ${key}`;
        groups.set(at, [...(groups.get(at) ?? []), c]);
        if (tier !== "deep") continue;
        const next = outward[outward.indexOf(row) + 1];
        const white = !next
          ? Number.POSITIVE_INFINITY
          : side === "top"
            ? textTop(next.y, next.size) - textBottom(row.y, row.size, ROW_DESCENT_EM)
            : textTop(row.y, row.size) - textBottom(next.y, next.size, ROW_DESCENT_EM);
        apart.set(c, white / step);
      }
    }
    admitLetters(groups, total);
    for (const [at, list] of groups) {
      const y = median(list.map((c) => c.row.y));
      // A page with other margins (contents, a page set in landscape) carries the line a little
      // higher or lower, but still as its outermost line.
      const outermost = (c: Candidate) => {
        const rows = c.page.rows.filter(free);
        return c.row === (side === "top" ? rows[0] : rows[rows.length - 1]);
      };
      const sizeOf = (c: Candidate) => median(c.words.map((w) => w.size));
      const size = median(list.map(sizeOf));
      const small = (c: Candidate) => sizeOf(c) <= RUN_SIZE * Math.max(size, bodySize);
      const near = movedLine(
        list.filter((c) => (Math.abs(c.row.y - y) < 8 || outermost(c)) && small(c)),
        list.filter(small),
        total,
      );
      // Two pages are enough only when both carry the line; of three, two.
      const enoughOf = (lines: Candidate[]) => {
        const seen = new Set(lines.map((c) => c.order)).size;
        return pages.length === 2
          ? seen === 2
          : pages.length === 3
            ? seen >= 2
            : seen >= 3 && seen >= 0.4 * pages.length;
      };
      // A roman page number alone that counts pages in a row is a numbering of its own on fewer
      // pages (front matter numbered at the head, the body at the foot).
      const counts = (lines: Candidate[]) => {
        const seen = [...new Set(lines.map((c) => c.order))].sort((m, n) => m - n);
        if (seen.length < 3 || seen.length !== lines.length) return false;
        if (seen.some((o, i) => i > 0 && o !== seen[i - 1] + 1)) return false;
        const roman = (c: Candidate) =>
          c.words.length === 1 && (pageToken(c.text)?.fmt ?? "decimal") !== "decimal";
        if (!lines.every(roman)) return false;
        const f = lineFields(lines, total);
        return fitsAll(f) && f.runs.length === 1;
      };
      const enough = enoughOf(near) || (at.startsWith("band") && counts(near));
      // A deep line is on most pages, stands apart, and is the same on every page or only counts
      // them: the notes at the foot of a page stand apart from the text too. A line whose numbers
      // count the pages one by one is on enough pages and stands RUN_APART_COUNTED apart, as no
      // line of a paragraph does (the public laws' `140 STAT. 1024` at 0.129 of the height, 1.2
      // steps over the text, and missing on a cover).
      const white = median(near.map((c) => apart.get(c) ?? 0));
      const deepOk =
        !at.startsWith("deep") ||
        (countsAlone(near, total) && white >= RUN_APART_COUNTED) ||
        (new Set(near.map((c) => c.order)).size >= RUN_DEEP_SHARE * pages.length &&
          white >= RUN_APART &&
          (new Set(near.map((c) => c.text)).size === 1 || fitsAll(lineFields(near, total))));
      if (pages.length >= 2 && enough && deepOk) result[side].push(near);
      else {
        // What the PDF marks needs no place of its own, and on one page alone no other page. On
        // some pages of several it is not taken: Word prints a header on every page, on the
        // first, or on the pages of a section, which the last page alone may be at its foot (a
        // marked line at the head of the last page alone is mostly a table's head carried over);
        // a line it could not print would be lost.
        const marked = list.filter((c) => c.marked);
        const first = marked.every((c) => c.order === 0);
        const last = side === "bottom" && marked.every((c) => c.order === pages.length - 1);
        if (marked.length && (pages.length === 1 || first || last || enoughOf(marked)))
          result[side].push(marked);
      }
    }
    result[side].sort((a, b) => a[0].row.y - b[0].row.y);
  }
  return result;
}

/** Fewest pages of a stretch that sets a running line at a height of its own (`movedLine`). */
const MOVED_PAGES = 3;

/**
 * The pieces of a line in its place (`near`, in page order) with those of the same key that a
 * stretch of the pages sets at another height (`all`: every piece of the key, in page order): front
 * matter with other margins carries its foot 9 pt higher than the body does (uk-gov
 * baseline-evaluat: `London Economics - … ii` at 786 pt on pages 3-45, at 795 pt from page 46). A
 * height of its own on MOVED_PAGES pages or more joins the line when no page of the line lies
 * among its pages, each page holds one piece, and the line stays what it was: one text, or numbers
 * that count the pages.
 */
function movedLine(near: Candidate[], all: Candidate[], total: number): Candidate[] {
  if (near.length === 0) return near;
  const mine = new Set(near);
  const others = all.filter((c) => !mine.has(c)).sort((a, b) => a.row.y - b.row.y);
  const heights: Candidate[][] = [];
  for (const c of others) {
    const last = heights[heights.length - 1];
    if (last && c.row.y - last[last.length - 1].row.y < 8) last.push(c);
    else heights.push([c]);
  }
  const one = new Set(near.map((c) => c.text)).size === 1;
  const counts = !one && fitsAll(lineFields(near, total));
  if (!one && !counts) return near;
  let line = near;
  for (const h of heights) {
    const orders = h.map((c) => c.order);
    if (new Set(orders).size !== h.length || h.length < MOVED_PAGES) continue;
    const lo = Math.min(...orders);
    const hi = Math.max(...orders);
    if (line.some((c) => c.order >= lo && c.order <= hi)) continue;
    const joined = [...line, ...h].sort((a, b) => a.order - b.order);
    if (one ? h.some((c) => c.text !== near[0].text) : !fitsAll(lineFields(joined, total)))
      continue;
    line = joined;
  }
  return line;
}

/** The numbers of a line count its pages one by one, in one run, on three pages or more. */
function countsAlone(list: Candidate[], total: number): boolean {
  if (new Set(list.map((c) => c.order)).size < 3) return false;
  const f = lineFields(list, total);
  return fitsAll(f) && f.runs.length === 1 && f.fields.includes("page");
}

/**
 * A page number of one letter (`I`, `V`, `X` of front matter in capitals) keeps its own key, as a
 * letter alone does (`runningKey`). It joins the line of bare page numbers of its tier at its
 * place when that line misses its page and counts on through it: with the piece the line's numbers
 * still count the pages, in no more runs than without it.
 */
function admitLetters(groups: Map<string, Candidate[]>, total: number): void {
  for (const [at, list] of groups) {
    const [tier, key] = at.split(" ");
    if (!/^[ivxlcdm]$/.test(key)) continue;
    const numbers = groups.get(`${tier} #`);
    if (!numbers || numbers.length < 2) continue;
    const before = lineFields(numbers, total);
    if (!fitsAll(before)) continue;
    const y = median(numbers.map((c) => c.row.y));
    for (const c of [...list]) {
      if (!pageToken(c.text) || Math.abs(c.row.y - y) >= 8) continue;
      if (numbers.some((d) => d.page === c.page)) continue;
      const tried = [...numbers, c].sort((a, b) => a.order - b.order);
      const f = lineFields(tried, total);
      if (!fitsAll(f) || f.runs.length > lineFields(numbers, total).runs.length) continue;
      numbers.splice(0, numbers.length, ...tried);
      list.splice(list.indexOf(c), 1);
    }
    if (list.length === 0) groups.delete(at);
  }
}

/*
 * Chapter titles at the head of the page. A chapter's title printed small at the top of each of
 * its pages but the first, which prints it in display type (GAO reports: `Appendix I` and the
 * title's rows at 8 pt over every page of the appendix, at 11 and 27 pt on its first page), comes
 * back on too few of the document's pages to be a running line. It is found as a run: the same
 * block of top rows on pages in a row, set no larger than the body, whose words the page before
 * the run, or the run's first page, prints in display type. A block of several rows is one title.
 */
/** Most rows of one title at the head of a page. */
const TITLE_ROWS = 4;
/** The rows of a title are this many times their size apart at most. */
const TITLE_STEP = 1.6;
/** The display type that names the title prints at least this share of its letters, else all. */
const TITLE_SHOWN = 0.5;

/** Letters and digits alone, folded: how a title is compared in any type and spacing. */
const titleLetters = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** A run of a chapter title at the head of its pages (`findTitleRuns`). */
interface TitleRun {
  /** Its rows, each a group of candidates over the run's pages (in page order). */
  rows: Candidate[][];
  /** The words of the display type that prints the title, on the page before the run or its first. */
  display: Word[];
}

/** Runs of a chapter title at the head of the pages. */
function findTitleRuns(
  pages: readonly PageContent[],
  excluded: ReadonlySet<Word>,
  bodySize: number,
): TitleRun[] {
  interface Piece {
    row: Row;
    words: Word[];
    text: string;
    size: number;
  }
  interface Block {
    order: number;
    pieces: Piece[];
    key: string;
  }
  const sizeOf = (words: Word[]) => median(words.map((w) => w.size));
  const piecesOf = (rows: Row[]) =>
    rows.map((row) =>
      segments(row, row.words).map(
        (seg): Piece => ({
          row,
          words: seg.words,
          text: rowText(seg.words),
          size: sizeOf(seg.words),
        }),
      ),
    );
  const blocks: Block[] = [];
  const display: Array<{ pieces: Piece[]; free: Piece[][] }> = [];
  for (const [order, page] of pages.entries()) {
    const rows = page.rows.filter((r) => r.words.every((w) => !excluded.has(w)));
    const depth = (r: Row) => r.y / page.height;
    const pieces = piecesOf(rows);
    const top = rows.filter((r) => depth(r) < 0.5).length;
    display.push({ pieces: pieces.flat(), free: pieces.slice(0, top) });
    const tol = tolOf(page);
    // A row of a block is no start of another: a title of several rows is read as one.
    const inBlock = new Set<Piece>();
    for (let k = 0; k < Math.min(3, rows.length) && depth(rows[k]) < BAND; k++) {
      for (const first of pieces[k]) {
        if (first.size > bodySize + 0.5 || inBlock.has(first)) continue;
        const block = [first];
        for (let j = k + 1; j < rows.length && block.length < TITLE_ROWS; j++) {
          const last = block[block.length - 1];
          if (depth(rows[j]) >= EDGE_BAND || rows[j].y - last.row.y > TITLE_STEP * last.size) break;
          const next = pieces[j].find(
            (q) =>
              Math.abs(q.words[0].x0 - first.words[0].x0) <= tol &&
              Math.abs(q.size - first.size) <= 0.5,
          );
          if (!next) break;
          block.push(next);
        }
        for (const q of block) inBlock.add(q);
        const key = titleLetters(block.map((b) => b.text).join(" "));
        if (key.length >= 4 && /\p{L}.*\p{L}/u.test(key))
          blocks.push({ order, pieces: block, key });
      }
    }
  }
  // Display type on page `order` that prints the title `key` set at `size`, as the words that
  // print it: the page's first rows down to the last display piece among them read as the title,
  // or the display pieces hold most of the title (or it most of them). Null when none does.
  const shows = (
    order: number,
    key: string,
    size: number,
    own: ReadonlySet<Word>,
  ): Word[] | null => {
    const at = display[order];
    if (!at) return null;
    const big = (q: Piece) => q.size >= RUN_SIZE * Math.max(bodySize, size) && !own.has(q.words[0]);
    const lead: Piece[] = [];
    for (const row of at.free) {
      const rest = row.filter((q) => !own.has(q.words[0]));
      lead.push(...rest);
      if (rest.some(big) && titleLetters(lead.map((q) => q.text).join(" ")) === key)
        return lead.flatMap((q) => q.words);
    }
    const bigs = at.pieces.filter(big).filter((q) => at.free.some((row) => row.includes(q)));
    const shown = titleLetters(bigs.map((q) => q.text).join(" "));
    if (!shown) return null;
    const [short, long] = shown.length <= key.length ? [shown, key] : [key, shown];
    return long.includes(short) && short.length >= TITLE_SHOWN * long.length
      ? bigs.flatMap((q) => q.words)
      : null;
  };
  const byKey = new Map<string, Block[]>();
  for (const b of blocks) byKey.set(b.key, [...(byKey.get(b.key) ?? []), b]);
  const runs: TitleRun[] = [];
  const used = new Set<Word>();
  for (const list of byKey.values()) {
    list.sort((a, b) => a.order - b.order);
    let start = 0;
    for (let i = 1; i <= list.length; i++) {
      const prev = list[i - 1];
      const cur = list[i];
      const goesOn =
        cur !== undefined &&
        pages[cur.order].index === pages[prev.order].index + 1 &&
        cur.pieces.length === prev.pieces.length;
      if (goesOn) continue;
      const run = list.slice(start, i);
      start = i;
      const first = run[0];
      if (run.some((b) => b.pieces.some((q) => q.words.some((w) => used.has(w))))) continue;
      const own = new Set(run.flatMap((b) => b.pieces.flatMap((q) => q.words)));
      const size = first.pieces[0].size;
      // The display type is on the page before the run or on its first page; a title on one page
      // alone has it on that page (the head of a table carried over to the next page is no title).
      const before =
        run.length > 1 &&
        first.order > 0 &&
        pages[first.order - 1].index === pages[first.order].index - 1;
      const shown =
        (before ? shows(first.order - 1, first.key, size, own) : null) ??
        shows(first.order, first.key, size, own);
      if (!shown) continue;
      for (const w of own) used.add(w);
      runs.push({
        rows: first.pieces.map((_, j) =>
          run.map((b): Candidate => {
            const q = b.pieces[j];
            return {
              page: pages[b.order],
              order: b.order,
              row: q.row,
              words: q.words,
              text: q.text,
              key: runningKey(q.text),
              marked: false,
            };
          }),
        ),
        display: shown,
      });
    }
  }
  return runs;
}

const lettersIn = (words: Word[]) => words.filter((w) => /\p{L}/u.test(w.text));
const charsIn = (words: Word[]) => words.reduce((n, w) => n + w.text.length, 0);

/** "3-14" or "Page 2 of 5": numbers that count pages, though not from the first page on. */
function countsPages(list: Candidate[]): boolean {
  const tokens = list.map((c) =>
    atomsOf(c.text).map((a) => (/\d/.test(a.text) ? Number(a.text) : (romanValue(a.text) ?? 0))),
  );
  const n = tokens[0].length;
  if (tokens.some((t) => t.length !== n)) return false;
  const before = list[0].key.split("#");
  let counting = false;
  for (let k = 0; k < n; k++) {
    const values = tokens.map((t) => t[k]);
    if (values.every((v) => v === values[0])) continue;
    // Pages of one document among several: "of 5" follows the document.
    if (k > 0 && /(^|\P{L})(of|из|von|de|di|sur|\/)\s*$/u.test(before[k])) continue;
    const steps = list.slice(1).map((c, i) => ({
      by: values[i + 1] - values[i],
      pages: c.order - list[i].order,
      value: values[i + 1],
    }));
    if (steps.every((s) => s.by === s.pages || s.value <= s.pages)) counting = true;
    // A chapter number stays or goes up by one.
    else if (!steps.every((s) => s.by >= 0 && s.by <= s.pages) || values.some((v) => v > 99))
      return false;
  }
  return counting;
}

/**
 * Keeps the lines that really are headers and footers. A line whose numbers change in a way that
 * is not page counting (an invoice number, a date) is content, and so are a numbered heading, a
 * line that is most of its page, and everything at the edges of a page that holds little else.
 */
function vetRunning(
  running: { top: Candidate[][]; bottom: Candidate[][] },
  pages: PageContent[],
): { numbering: NumberingRun[]; printers: Set<Candidate[]> } {
  const printed = new Set<Candidate[]>();
  if (running.top.length + running.bottom.length === 0) return { numbering: [], printers: printed };
  const total = pages.length ? Math.max(...pages.map((p) => p.index + 1)) : 0;
  const read = new Map(pages.map((p) => [p, p.rows.flatMap((r) => r.words)]));
  const even = (c: Candidate) => c.page.index % 2 === 0;
  // One PAGE field, one numbering: the line that is little but a number decides it.
  const numbering = new Map<Candidate[], NumberingRun[]>();
  const bodySize = median(pages.flatMap((p) => p.rows.flatMap((r) => r.words.map((w) => w.size))));

  // A line whose text varies beside a number that counts pages (a printer's line): it holds its
  // place, comes back on RUN_VARY_SHARE of the pages, is set smaller than the body, and its
  // letters are the same on every page. A line in the body's size is content (a statement's
  // balance beside its page number).
  const printerPlace = (g: Candidate[]): boolean => {
    if (new Set(g.map((c) => c.order)).size < RUN_VARY_SHARE * pages.length) return false;
    const x = median(g.map((c) => c.words[0].x0));
    if (g.some((c) => Math.abs(c.words[0].x0 - x) > tolOf(c.page))) return false;
    if (median(g.map((c) => median(c.words.map((w) => w.size)))) > bodySize - 0.5) return false;
    return (g[0].key.match(/\p{L}/gu)?.length ?? 0) > RUN_VARY_LETTERS;
  };
  // …and most of it is common: the characters of the numbers that vary otherwise than by the
  // count are under 1 - PRINTER_KEEP of its first line.
  const printers = (g: Candidate[]): boolean => {
    const f = lineFields(g, total);
    if (f.runs.length === 0 || fitsAll(f) || !printerPlace(g)) return false;
    const varies = atomsOf(g[0].text).filter((_, k) => f.fields[k] === "varies");
    const gone = varies.reduce((n, a) => n + a.text.length, 0);
    return 1 - gone / Math.max(1, charsIn(g[0].words)) >= PRINTER_KEEP;
  };

  const good = (g: Candidate[]): boolean => {
    const letters = g.some((c) => /\p{L}/u.test(c.text));
    const varies = new Set(g.map((c) => c.text)).size > 1;
    // What the PDF marks as pagination is furniture whatever its text does; it is only kept from
    // taking most of a page.
    const marked = g.every((c) => c.marked);
    if (varies) {
      const halves = [g.filter(even), g.filter((c) => !even(c))].filter((h) => h.length > 0);
      const fits = (l: Candidate[]) => {
        if (new Set(l.map((c) => c.text)).size === 1) return true;
        const f = lineFields(l, total);
        if (fitsAll(f)) numbering.set(g, f.runs);
        return fitsAll(f);
      };
      // A printer's line is one before its halves are: a half of one page fits whatever it holds.
      if (!fits(g)) {
        if (printers(g)) printed.add(g);
        else if (!halves.every(fits) && !countsPages(g) && !marked) return false;
      }
    }
    if (!letters) return true;
    const share = g.map((c) => charsIn(c.words) / Math.max(1, charsIn(read.get(c.page) ?? [])));
    if (median(share) >= 0.5) return false;
    if (!varies || marked) return true;
    // "Chapter 3", "Invoice 17" in large type: larger than the text around it and the document's
    // body (a page of small print does not make the head above it large).
    const own = median(g.map((c) => c.words[0].size));
    const rest = g.flatMap((c) => {
      const mine = new Set(c.words);
      return (read.get(c.page) ?? []).filter((w) => !mine.has(w)).slice(0, 200);
    });
    return rest.length === 0 || own < 1.3 * Math.max(median(rest.map((w) => w.size)), bodySize);
  };
  // The first page of a line whose other pages count is no page of it when its number breaks the
  // count (a bill's `II` mark above its page 2), or is in another dress than the numbering after it,
  // which counted back reaches it with the same value (a bill's `I`): it stays in the text.
  const stray = (g: Candidate[]): Candidate[] => {
    if (g.length < 3) return g;
    // A word that spells a numeral (an OCR's `I` for a `1`) among pages counted in digits that
    // breaks the count: the pages with digits make the line, if they are most of it.
    const digits = g.filter((c) => atomsOf(c.text).every((a) => /\d/.test(a.text)));
    if (
      digits.length < g.length &&
      digits.length >= 2 &&
      digits.length >= 0.5 * g.length &&
      !fitsAll(lineFields(g, total)) &&
      fitsAll(lineFields(digits, total))
    )
      return digits;
    const rest = g.slice(1);
    const f = lineFields(rest, total);
    if (!fitsAll(f)) return g;
    if (!fitsAll(lineFields(g, total))) return rest;
    const run = f.runs[0];
    const back = run.start - (run.from - g[0].page.index);
    const v = countValue(atomsOf(g[0].text)[f.fields.indexOf("page")]?.text ?? "");
    return v && v.fmt !== run.fmt && v.value === back ? rest : g;
  };
  for (const side of ["top", "bottom"] as const) running[side] = running[side].map(stray);
  for (const side of ["top", "bottom"] as const) running[side] = running[side].filter(good);

  const sparse = (groups: Candidate[][]) => {
    const taken = new Map<PageContent, number>();
    for (const g of groups)
      for (const c of g) taken.set(c.page, (taken.get(c.page) ?? 0) + charsIn(lettersIn(c.words)));
    const share = [...taken].map(
      ([p, n]) => n / Math.max(1, charsIn(lettersIn(read.get(p) ?? []))),
    );
    return share.length > 0 && median(share) >= 0.5;
  };
  const worded = (g: Candidate[]) => g.some((c) => /\p{L}/u.test(c.text));
  for (const side of ["top", "bottom"] as const)
    if (sparse(running[side])) running[side] = running[side].filter((g) => !worded(g));
  if (sparse([...running.top, ...running.bottom]))
    for (const side of ["top", "bottom"] as const)
      running[side] = running[side].filter((g) => !worded(g));

  const lines = [...running.top, ...running.bottom];
  const fitting = lines.filter((g) => numbering.has(g));
  // When no line that fits numbers the pages, a printer's line does: its count is then the
  // document's, and is written as the page field.
  const all = fitting.length
    ? fitting
    : lines.filter((g) => printed.has(g) && lineFields(g, total).runs.length > 0);
  const runsOf = (g: Candidate[]) => numbering.get(g) ?? lineFields(g, total).runs;
  const bare = all.find((g) => !worded(g));
  const natural = all.find((g) => {
    const runs = runsOf(g);
    return runs.length === 1 && runs[0].start === runs[0].from + 1;
  });
  const first = bare ?? natural ?? all[0];
  if (!first) return { numbering: [], printers: printed };
  const chosen = mergeNumbering(
    all.map(runsOf).filter((runs) => sameNumbering(runs, runsOf(first))),
  );
  // A line that counts the pages its own way goes back to the text, unless it is a printer's line:
  // its number is then left out of what is written.
  const other = (g: Candidate[]) =>
    numbering.has(g) && !sameNumbering(numbering.get(g) ?? [], chosen);
  for (const side of ["top", "bottom"] as const)
    running[side] = running[side].filter((g) => {
      if (!other(g)) return true;
      if (!printerPlace(g)) return false;
      printed.add(g);
      return true;
    });
  return { numbering: chosen, printers: printed };
}

/** Pages that print running lines of their own (`DocumentBlocks.spans`). */
export interface PageSpan {
  from: number;
  to: number;
  header: RunningLine | null;
  footer: RunningLine | null;
  evenHeader: RunningLine | null;
  evenFooter: RunningLine | null;
}

/** A numbering of the document: from page `from` (its index) on, printed in `fmt`, the page `from`
 * showing `start`. */
export interface NumberingRun {
  from: number;
  fmt: NumberFormat;
  start: number;
  /**
   * The last page (its index) the line that counts so was seen on. A run without it goes on to the
   * next run or the end of the document, as a numbering of the document does.
   */
  to?: number;
}

/** Most numbering runs a document may have: front matter and body are two, annexes a few more. */
const RUNS_MAX = 8;
/** A line whose text varies beside its page number comes back on this share of the pages. */
const RUN_VARY_SHARE = 0.8;
/** …and has more letters than this, the same on every page. */
const RUN_VARY_LETTERS = 8;
/**
 * …and keeps this share of its characters once the numbers that vary are left out (the nine GPO
 * lines of our test set keep 0.886 to 0.949); a line of which less is common stays in the text.
 */
const PRINTER_KEEP = 0.8;
/**
 * What becomes of a printer's line (its text varies beside a number that counts pages): written
 * once with what its pages have in common ("common"), or removed and reported ("remove").
 */
const PRINTER_LINES: "common" | "remove" = "common";

/**
 * The numbers of a running line's text: runs of digits, and roman numerals that are words of
 * their own. Masked, they make the key of the line (one key for every page of it).
 */
const ATOM = /\d+|(?<![\p{L}\p{N}])(?:[ivxlcdm]+|[IVXLCDM]+)(?![\p{L}\p{N}])/gu;

function atomsOf(text: string): Array<{ at: number; text: string }> {
  const out: Array<{ at: number; text: string }> = [];
  for (const m of text.matchAll(ATOM))
    if (/\d/.test(m[0]) || romanValue(m[0]) !== null) out.push({ at: m.index ?? 0, text: m[0] });
  return out;
}

function runningKey(text: string): string {
  // A letter alone is a letter (a bill's `I`, an OCR's `c`) more often than a page number: it keeps
  // its key, unless it is the `i`, `v` or `x` of front matter.
  const t = text.trim();
  if (/^\p{L}$/u.test(t) && !/^[ivx]$/.test(t)) return t.toLowerCase();
  let out = "";
  let at = 0;
  for (const a of atomsOf(text)) {
    out += `${text.slice(at, a.at)}#`;
    at = a.at + a.text.length;
  }
  return (out + text.slice(at)).toLowerCase();
}

/** A number that may count pages: digits (`00041` too), or a roman numeral. */
function countValue(text: string): { value: number; fmt: NumberFormat } | null {
  if (/^\d{1,6}$/.test(text)) {
    const value = Number(text);
    return value > 0 ? { value, fmt: "decimal" } : null;
  }
  return pageToken(text);
}

/**
 * The numbering runs of the `k`th number of a group's lines (in page order): the stretches of
 * pages on which it keeps one format and one offset from the page index. A run of one page is
 * taken only beside another run, and when its number is the format's first or follows on from the
 * run before; more than RUNS_MAX runs is no numbering Word can hold (`3-14`). Null when the
 * number does not count pages.
 */
function countingRuns(list: Candidate[], numbers: string[][], k: number): NumberingRun[] | null {
  const runs: Array<NumberingRun & { pages: Set<number>; last: number; to: number }> = [];
  for (const [i, c] of list.entries()) {
    const v = countValue(numbers[i][k]);
    if (!v) return null;
    const index = c.page.index;
    const last = runs[runs.length - 1];
    if (last && last.fmt === v.fmt && last.start - last.from === v.value - index) {
      last.pages.add(index);
      last.last = v.value;
      last.to = index;
      continue;
    }
    // Two numbers on one page.
    if (last?.pages.has(index)) return null;
    runs.push({
      from: index,
      fmt: v.fmt,
      start: v.value,
      pages: new Set([index]),
      last: v.value,
      to: index,
    });
  }
  if (runs.length > RUNS_MAX) return null;
  for (const [i, r] of runs.entries()) {
    if (r.pages.size > 1) continue;
    const before = runs[i - 1];
    const follows = before !== undefined && before.fmt === r.fmt && r.start === before.last + 1;
    // A first run of roman numbers after unnumbered pages may begin past its format's first
    // value: a lone `ii` after an unnumbered title page counts back to the first page as `i`. A
    // lone figure is no such page (a year on page 3 would count back to 2024).
    const back = i === 0 && r.fmt !== "decimal" && r.from > 0 && r.start - r.from >= 1;
    if (runs.length === 1 || !(r.start === 1 || follows || back)) return null;
  }
  return runs.map(({ from, fmt, start, to }) => ({ from, fmt, start, to }));
}

/** What each number of a running line is in Word. */
type NumberField = "same" | "page" | "pages" | "varies";

interface LineFields {
  /** One a number of the line's text (`atomsOf`). */
  fields: NumberField[];
  /** The numbering runs of the number that is the page field; empty when none is. */
  runs: NumberingRun[];
}

/**
 * The fields of a group of running lines, number by number: the same on every page, the page
 * number (the first number that counts pages, `countingRuns`), the page count (a number after it
 * that equals the last page), or a number that varies otherwise.
 */
function lineFields(list: Candidate[], total: number): LineFields {
  const numbers = list.map((c) => atomsOf(c.text).map((a) => a.text));
  const n = numbers[0]?.length ?? 0;
  if (numbers.some((t) => t.length !== n)) return { fields: [], runs: [] };
  const fields: NumberField[] = [];
  let runs: NumberingRun[] = [];
  for (let k = 0; k < n; k++) {
    const values = numbers.map((t) => t[k]);
    // The page count after the page number is the same on every page.
    if (runs.length && values.every((v) => Number(v) === total)) {
      fields.push("pages");
      continue;
    }
    if (values.every((v) => v === values[0])) {
      fields.push("same");
      continue;
    }
    const counting = runs.length === 0 && list.length > 1 ? countingRuns(list, numbers, k) : null;
    if (counting) {
      runs = counting;
      fields.push("page");
    } else fields.push("varies");
  }
  return { fields, runs };
}

/** Every number of the line is the same on every page, or counts them. */
const fitsAll = (f: LineFields) => f.runs.length > 0 && !f.fields.includes("varies");

/**
 * The number a numbering prints on page `index`; null before its first run, and past the last
 * page of a run that has one (`to`).
 */
export function numberAt(
  runs: readonly NumberingRun[],
  index: number,
): { fmt: NumberFormat; value: number } | null {
  let run: NumberingRun | null = null;
  for (const r of runs) if (r.from <= index) run = r;
  if (!run || (run.to !== undefined && index > run.to)) return null;
  return { fmt: run.fmt, value: run.start + index - run.from };
}

/**
 * A numbering found over more pages than are laid out (a range with the pages around it), as it
 * prints on the pages laid out: each run starts on one of them.
 */
function numberingWithin(runs: NumberingRun[], pages: readonly PageContent[]): NumberingRun[] {
  const out: NumberingRun[] = [];
  for (const p of pages) {
    const v = numberAt(runs, p.index);
    if (!v) continue;
    const last = out[out.length - 1];
    if (last && last.fmt === v.fmt && last.start - last.from === v.value - p.index) continue;
    out.push({ from: p.index, fmt: v.fmt, start: v.value });
  }
  return out;
}

/**
 * Two lines count the pages alike where both count them: a head may start a page later, and
 * front matter numbered at the foot ends before the body's numbers in the head begin.
 */
export const sameNumbering = (a: NumberingRun[], b: NumberingRun[]) =>
  [...a.map((r) => [r, b] as const), ...b.map((r) => [r, a] as const)].every(([r, other]) => {
    const v = numberAt(other, r.from);
    return !v || (v.fmt === r.fmt && v.value === r.start);
  });

/**
 * One numbering of the runs of lines that count alike: a run that goes on from one before goes.
 * Each run of it lasts until the next, as Word's sections hold it.
 */
export function mergeNumbering(lists: NumberingRun[][]): NumberingRun[] {
  const out: NumberingRun[] = [];
  for (const { from, fmt, start } of lists.flat().sort((a, b) => a.from - b.from)) {
    const v = numberAt(out, from);
    if (!v || v.fmt !== fmt || v.value !== start) out.push({ from, fmt, start });
  }
  return out;
}

/** The page field of a page number as printed: as many digits as it has when it pads with zeros. */
function padded(printed: string): string {
  return /^0\d+$/.test(printed) ? FIELD_DIGIT.repeat(printed.length) + FIELD_PAGE : FIELD_PAGE;
}

/** A group of running lines as it is written: whole, or with what its pages have in common. */
interface Written {
  g: Candidate[];
  common: boolean;
  /** The whole group, whose pages give the numbers their fields (`g` may be one parity of it). */
  all?: Candidate[];
  /**
   * A running title (`titleSlots`): its pieces are no group of the running lines. With a field
   * code, the first piece is written as that field; without, as the text all its pieces share.
   */
  title?: { field: string | null };
}

/**
 * The words of a group's first line as Word prints them on every page: each number as its field
 * says (`lineFields`): the same number, a `PAGE` field, the page count. With `common`, a number
 * that varies is left out, and so is a page number that does not count as the document does
 * (`numbering`). `left` holds the glyphs left out, line by line; `share` the characters kept. Null
 * when the numbers of the words are not those of the line.
 */
function writtenWords(
  w: Written,
  total: number,
  numbering: NumberingRun[],
): { words: Word[]; share: number; left: Map<Candidate, Set<number>> } | null {
  const { g, common } = w;
  const f = lineFields(w.all ?? g, total);
  const ours = !common || (numbering.length > 0 && sameNumbering(f.runs, numbering));
  // What each number of the line becomes; null: left out.
  const as = f.fields.map((field, k) =>
    field === "same"
      ? (atomsOf(g[0].text)[k]?.text ?? "")
      : field === "page"
        ? ours
          ? padded(atomsOf(g[0].text)[k]?.text ?? "")
          : null
        : field === "pages" && ours
          ? FIELD_PAGES
          : null,
  );
  const left = new Map<Candidate, Set<number>>();
  let words: Word[] = [];
  let all = 0;
  let gone = 0;
  // The part is printed on the pages of the whole group (`all`), one parity's too when odd and
  // even pages share it: the numbers are left out there as well.
  const mine = new Set(g);
  lines: for (const c of w.all ?? g) {
    let k = 0;
    const out: Word[] = [];
    const ids = new Set<number>();
    for (const word of c.words) {
      const atoms = atomsOf(word.text);
      if (atoms.length === 0 || f.fields.length === 0) {
        out.push(word);
        continue;
      }
      let text = "";
      let at = 0;
      // The glyphs under each character of the word, where they spell it.
      const spelt = word.glyphs.map((x) => x.c).join("") === word.text;
      for (const a of atoms) {
        if (k >= as.length) {
          if (mine.has(c)) return null;
          continue lines;
        }
        const to = as[k++];
        text += word.text.slice(at, a.at) + (to ?? "");
        at = a.at + a.text.length;
        if (to !== null) continue;
        if (c === g[0]) gone += a.text.length;
        let pos = 0;
        for (const x of word.glyphs) {
          const end = pos + x.c.length;
          if (!spelt || (end > a.at && pos < at)) ids.add(x.id);
          pos = end;
        }
      }
      text += word.text.slice(at);
      if (!text.trim()) {
        // The label of a number left out whole goes with it (`Frm`, `Sfmt`).
        const label = out[out.length - 1];
        if (label && /^\p{L}+$/u.test(label.text) && word.glyphs.every((x) => ids.has(x.id))) {
          out.pop();
          for (const x of label.glyphs) ids.add(x.id);
        }
        continue;
      }
      const style = word.glyphs[0].style;
      const g0 = word.glyphs[0];
      out.push({ ...word, text, glyphs: [{ ...g0, c: text, w: word.x1 - word.x0, style }] });
    }
    if (k !== as.length) {
      if (mine.has(c)) return null;
      continue;
    }
    if (ids.size) left.set(c, ids);
    if (c === g[0]) {
      words = out;
      all = charsIn(c.words);
    }
  }
  return { words, share: all ? 1 - gone / all : 1, left };
}

function runningLine(
  groups: Written[],
  side: "top" | "bottom",
  L: number,
  R: number,
  total: number,
  ctx: Omit<FlowContext, "page">,
  numbering: NumberingRun[],
): { line: RunningLine | null; written: Written[]; left: Map<Candidate, Set<number>> } {
  const left = new Map<Candidate, Set<number>>();
  const written: Written[] = [];
  const blocks: Paragraph[] = [];
  // Groups on one baseline form one line with tab stops.
  const lines: Array<Array<{ w: Written; words: Word[] }>> = [];
  for (const w of groups) {
    const made = w.title?.field
      ? {
          words: fieldWords(w.g[0], w.title.field),
          share: 1,
          left: new Map<Candidate, Set<number>>(),
        }
      : writtenWords(w, total, numbering);
    // A printer's line of which less is common, once its page number too is left out, is only
    // removed.
    if (!made || made.words.length === 0 || (w.common && made.share < PRINTER_KEEP)) continue;
    written.push(w);
    for (const [c, ids] of made.left) left.set(c, ids);
    const last = lines[lines.length - 1];
    if (last && sameBaselinePt(last[0].w.g[0].row.y, w.g[0].row.y))
      last.push({ w, words: made.words });
    else lines.push([{ w, words: made.words }]);
  }
  for (const line of lines) {
    const row = line[0].w.g[0].row;
    // A running line keeps the colour it was printed in, white too (a printer's line meant to
    // be unseen): the body's white text is made readable, a header's is not.
    const words = line
      .flatMap((x) => x.words)
      .sort((a, b) => a.x0 - b.x0)
      .map((w) =>
        w.glyphs.some((g) => g.white)
          ? {
              ...w,
              glyphs: w.glyphs.map((g) =>
                g.white ? { ...g, style: { ...g.style, color: "FFFFFF" } } : g,
              ),
            }
          : w,
      );
    const segs = segments({ ...row, words }, words);
    const page = line[0].w.g[0].page;
    const built = buildFlow(flowLines(segs), [], L, R, {
      ...ctx,
      page,
      headings: [],
      inCell: true,
    });
    for (const b of built) {
      if (b.t !== "p") continue;
      b.list = null;
      blocks.push(b);
    }
  }
  if (written.length === 0) return { line: null, written, left };
  const page = written[0].g[0].page;
  const ys = written.map((w) => w.g[0].row.y);
  const size = written[0].g[0].row.size;
  const at = side === "top" ? Math.min(...ys) - size : page.height - Math.max(...ys) - 0.3 * size;
  return {
    line: blocks.length ? { blocks, offset: Math.max(8, at) } : null,
    written,
    left,
  };
}

/**
 * The document's numbering as Word's sections hold it: the first run reaches back to the first
 * page when its numbers would be 1 or more there; Word's own numbering (decimal from 1 on the
 * first page) is none.
 */
/** A running line without its page fields, as the pages before the numbering print it. */
function unnumbered(line: RunningLine | null): RunningLine | null {
  if (!line) return null;
  const blocks = line.blocks
    .map((p) => ({
      ...p,
      runs: p.runs.map((r) =>
        r.t === "text"
          ? {
              ...r,
              text: r.text
                .replaceAll(FIELD_DIGIT, "")
                .replaceAll(FIELD_PAGE, "")
                .replaceAll(FIELD_PAGES, ""),
            }
          : r,
      ),
    }))
    .filter((p) => runsText(p.runs).trim() !== "");
  return blocks.length ? { ...line, blocks } : null;
}

function sectionRuns(runs: NumberingRun[], first: number): NumberingRun[] {
  if (runs.length === 0) return [];
  const out = runs.map((r) => ({ ...r }));
  const back = out[0].start - (out[0].from - first);
  if (out[0].from > first && back >= 1) {
    out[0].start = back;
    out[0].from = first;
  }
  const own = out.length === 1 && out[0].from <= first && out[0].fmt === "decimal";
  return own && out[0].start - (out[0].from - first) === 1 ? [] : out;
}

/*
 * Running titles. A piece of a running line whose text changes from chapter to chapter (`Tax
 * Withholding for 2026` on the pages of one chapter, `Estimated Tax for 2026` on those of the
 * next) is the title of the chapter the page is in. Word prints such a line with a `STYLEREF`
 * field, which shows on each page the text of a heading of one style: the first on the page (the
 * last with `\l`), else the last before it, else the first after it. The piece is written as that
 * field when the heading the field would show, page by page, is the piece's text on
 * RUN_TITLE_SHARE of the pages that carry it: the style of a heading level, or, when other
 * headings share the level of the ones it names, a character style that only those carry.
 */
const RUN_TITLE_SHARE = 0.8;
/**
 * A piece written into a part as text is on this share of the pages the part is printed on, as
 * every written line is (`make` in `layoutDocument`)…
 */
const RUN_TITLE_PAGES = 0.6;
/**
 * …and as a field on the same share: Word shows the field on every page the part is printed on,
 * so a page that printed no title gains one (irs-p505: 4 of the 24 pages of each parity). On the
 * share that makes a running line (0.4) up to 0.6 of the pages would.
 */
const RUN_FIELD_PAGES = RUN_TITLE_PAGES;

/** A heading of the document as a `STYLEREF` field finds it. */
interface HeadingRef {
  page: number;
  level: number;
  /** Its text compared as `titleKey`; with its list number too when it has one. */
  keys: string[];
  p: Paragraph;
}

const titleKey = (s: string) =>
  s.normalize("NFKC").replaceAll("\u00ad", "").replace(/\s+/g, " ").trim().toLowerCase();

/** The headings of the laid-out pages, in the order of the document. */
function headingRefs(pages: readonly PageBlocks[]): HeadingRef[] {
  const out: HeadingRef[] = [];
  const walk = (blocks: Block[], page: number) => {
    for (const b of blocks) {
      if (b.t === "columns") for (const col of b.cols) walk(col, page);
      else if (b.t === "p" && b.heading > 0) {
        const text = runsText(b.runs);
        const keys = [titleKey(text)];
        if (b.list) keys.push(titleKey(`${b.list.marker} ${text}`));
        out.push({ page, level: b.heading, keys, p: b });
      }
    }
  };
  for (const page of pages) walk(page.blocks, page.index);
  return out;
}

/** The heading of `hs` (in document order) that a `STYLEREF` field shows on page `page`. */
function shownOn(hs: readonly HeadingRef[], page: number, last: boolean): HeadingRef | undefined {
  const on = hs.filter((h) => h.page === page);
  if (on.length) return last ? on[on.length - 1] : on[0];
  const before = hs.filter((h) => h.page < page);
  return before.length ? before[before.length - 1] : hs.find((h) => h.page > page);
}

/**
 * The field that prints a running title (`list`: its pieces, one a page, in page order): its
 * code, the pieces whose text it shows, and the headings that are to carry the character style
 * it looks for (none when it looks for a heading level). Null when no field shows the pieces'
 * text on RUN_TITLE_SHARE of their pages.
 */
function titleField(
  list: readonly Candidate[],
  heads: readonly HeadingRef[],
): { code: string; matched: Set<Candidate>; named: Paragraph[] } | null {
  const need = Math.max(2, RUN_TITLE_SHARE * list.length);
  const best = (hs: readonly HeadingRef[]) => {
    let found: { last: boolean; matched: Set<Candidate> } | null = null;
    for (const last of [false, true]) {
      const matched = new Set(
        list.filter((c) => shownOn(hs, c.page.index, last)?.keys.includes(titleKey(c.text))),
      );
      if (matched.size >= need && (!found || matched.size > found.matched.size))
        found = { last, matched };
    }
    return found;
  };
  // A heading level by its number, which Word reads as the built-in style in every language (its
  // name is shown translated); the running title's own style by its name.
  const code = (style: string | number, last: boolean) =>
    `STYLEREF ${typeof style === "number" ? style : `"${style}"`}${last ? " \\l" : ""}`;
  for (const level of [...new Set(heads.map((h) => h.level))].sort((a, b) => a - b)) {
    const found = best(heads.filter((h) => h.level === level));
    if (found) return { code: code(level, found.last), matched: found.matched, named: [] };
  }
  const texts = new Set(list.map((c) => titleKey(c.text)));
  const named = heads.filter((h) => h.keys.some((k) => texts.has(k)));
  const found = named.length ? best(named) : null;
  return found
    ? {
        code: code(RUNNING_TITLE_STYLE.name, found.last),
        matched: found.matched,
        named: named.map((h) => h.p),
      }
    : null;
}

/**
 * Pieces of running lines that hold letters, gathered into the places a part prints them in:
 * one side, one parity of pages when odd and even pages have parts of their own (`split`), one
 * baseline, and the span of the first piece across the page. One piece a page each.
 */
function titleSlots(
  pieces: ReadonlyArray<{ c: Candidate; side: "top" | "bottom" }>,
  split: boolean,
): Array<{ side: "top" | "bottom"; odd: boolean; list: Candidate[] }> {
  const slots: Array<{
    side: "top" | "bottom";
    odd: boolean;
    y: number;
    x0: number;
    x1: number;
    list: Candidate[];
  }> = [];
  const sorted = [...pieces].sort((a, b) => a.c.page.index - b.c.page.index);
  for (const { c, side } of sorted) {
    if (!/\p{L}/u.test(c.text)) continue;
    const odd = !split || c.page.index % 2 === 0;
    const x0 = c.words[0].x0;
    const x1 = c.words[c.words.length - 1].x1;
    const slot = slots.find(
      (s) =>
        s.side === side && s.odd === odd && Math.abs(s.y - c.row.y) < 8 && x0 < s.x1 && x1 > s.x0,
    );
    if (!slot) slots.push({ side, odd, y: c.row.y, x0, x1, list: [c] });
    else if (!slot.list.some((d) => d.page === c.page)) slot.list.push(c);
  }
  return slots.map(({ side, odd, list }) => ({ side, odd, list }));
}

/** A running title's piece as the one word of a field that shows it (`FIELD_REF`). */
function fieldWords(c: Candidate, code: string): Word[] {
  const first = c.words[0];
  const last = c.words[c.words.length - 1];
  const text = `${FIELD_REF}${code}${FIELD_RESULT}${c.text}${FIELD_END}`;
  return [
    {
      ...first,
      x1: last.x1,
      text,
      glyphs: [{ ...first.glyphs[0], c: text, w: last.x1 - first.x0 }],
    },
  ];
}

/* ------------------------------------------------------------------ *
 * Document
 * ------------------------------------------------------------------ */

/** Body text and up to three heading styles, by how much text is set in each size. */
function measureStyles(pages: PageContent[]): { body: TextStyle; headings: TextStyle[] } {
  const bySize = new Map<
    number,
    { chars: number; styles: Map<string, { n: number; s: TextStyle }> }
  >();
  // Styles of a row alike in size and in what the key reads count once, as their first.
  const alike = (a: TextStyle, b: TextStyle) =>
    a.size === b.size &&
    a.font === b.font &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.color === b.color;
  for (const page of pages) {
    for (const row of page.rows) {
      for (const [style, n] of sumAlike(styleCounts(row.words), alike)) {
        const e = bySize.get(style.size) ?? { chars: 0, styles: new Map() };
        const key = `${style.font}|${style.bold}|${style.italic}|${style.color}`;
        const st = e.styles.get(key) ?? { n: 0, s: style };
        st.n += n;
        e.styles.set(key, st);
        e.chars += n;
        bySize.set(style.size, e);
      }
    }
  }
  const top = (e: { styles: Map<string, { n: number; s: TextStyle }> }): TextStyle => {
    let best: { n: number; s: TextStyle } | null = null;
    for (const s of e.styles.values()) if (!best || s.n > best.n) best = s;
    return {
      ...(best?.s ?? PLAIN),
      shade: "",
      underline: false,
      strike: false,
      vert: "",
      link: "",
    };
  };
  let bodySize = 0;
  let most = -1;
  for (const [size, e] of bySize)
    if (e.chars > most) {
      most = e.chars;
      bodySize = size;
    }
  if (most < 0) return { body: { ...PLAIN }, headings: [] };
  const entry = bySize.get(bodySize);
  const body: TextStyle = {
    ...(entry ? top(entry) : PLAIN),
    bold: false,
    italic: false,
    color: "",
  };
  const headings = [...bySize.entries()]
    .filter(([size, e]) => size >= bodySize * 1.15 && size >= bodySize + 1 && e.chars >= 3)
    .sort((a, b) => b[0] - a[0])
    .filter(([size], i, list) => i === 0 || list[i - 1][0] - size > 0.6)
    .slice(0, 6)
    .map(([, e]) => top(e));
  return { body, headings };
}

/**
 * Characters Word sets in a run's East Asian face (`w:eastAsia`): Han, Kana, Hangul and Bopomofo,
 * CJK punctuation (U+3000–303F) and the full- and half-width forms (U+FF00–FFEF).
 */
export const EAST_ASIAN =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Bopomofo}\u3000-\u303f\uff00-\uffef]/u;

/**
 * Whether some CJK characters of the pages are drawn in no CJK font Word knows, and the CJK family
 * most of them are drawn in (`DocumentBlocks.eastAsia`); null when every CJK character has its
 * family, or the pages hold none.
 */
function orphanEastAsian(pages: PageContent[]): { family: string | null } | null {
  const families = new Map<string, number>();
  let orphans = 0;
  for (const page of pages)
    for (const row of page.rows)
      for (const w of row.words)
        for (const g of w.glyphs) {
          if (g.c.charCodeAt(0) < 0x1100 || !EAST_ASIAN.test(g.c)) continue;
          const family = g.style.eastAsia;
          if (family === undefined) orphans++;
          else families.set(family, (families.get(family) ?? 0) + 1);
        }
  if (orphans === 0) return null;
  let family: string | null = null;
  let most = 0;
  for (const [f, n] of families)
    if (n > most) {
      most = n;
      family = f;
    }
  return { family };
}

/**
 * The end of a sentence: a stop, then any closing quotes and brackets ("…as follows:’’.", "(see
 * below.)"). A bracket or a quote alone ends none: "section 41712(c)(1)(C)" goes on at the next
 * page's "of title 49".
 */
const SENTENCE_END = /[.!?:;…]["”’»)\]]*$/;
/** A closing bracket or quote at the end of a line. */
const CLOSER_END = /["”’»)\]]$/;

export interface JoinOptions {
  vocab: Vocabulary;
  dehyphenate: boolean;
  /** It is known to be one paragraph. */
  sure?: boolean;
}

/** One paragraph element of a tagged PDF, and nothing else of the two pages belongs to it. */
function sameElement(prev: Block[], a: Paragraph, next: Block[], b: Paragraph): boolean {
  const id = a.source?.tag?.block ?? 0;
  if (id === 0 || id !== b.source?.tag?.block || a.source?.tag?.table) return false;
  const uses = [...prev, ...next].filter((x) => x.t === "p" && x.source?.tag?.block === id).length;
  return uses === 2;
}

/** The second line of an item goes back left of its label by at most this, em of the line. */
const ITEM_BACK_EM = 3;
const UPPER_START = /^\p{Lu}/u;

/** Glyphs of one size a line holds at least, for that size to be its largest (`heldSize`). */
const HELD_GLYPHS = 2;

/**
 * The largest size at least two letters of a line are set in, or the line's size when it is
 * larger: a line in small capitals is of the size of its capitals, a stray large glyph does not
 * count.
 */
function heldSize(line: RegionLine): number {
  const counts = new Map<number, number>();
  for (const w of line.row.words)
    for (const g of w.glyphs)
      if (g.c.trim() !== "") counts.set(g.style.size, (counts.get(g.style.size) ?? 0) + 1);
  let held = line.row.size;
  for (const [size, n] of counts) if (n >= HELD_GLYPHS && size > held) held = size;
  return held;
}

/** Han, Hiragana, Katakana, CJK punctuation (U+3000–303F), full and half widths (U+FF00–FFEF). */
function unspaced(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return (
    (cp >= 0x3000 && cp <= 0x303f) ||
    (cp >= 0xff00 && cp <= 0xffef) ||
    /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u.test(ch)
  );
}

/** Of the letters of two lines set without spaces, at least this share is of such a script. */
const UNSPACED_SHARE = 0.5;

/**
 * Two lines of a script set without spaces join with none (jp-gov-cd5f2e0c p3, "…担い⼿」である" /
 * "とともに…"): the last character of the one or the first of the other is of such a script, they are
 * not two Latin letters (full-width ones are both), and the lines are set in such a script:
 * UNSPACED_SHARE of the letters of the two lines' text, `before` then `after`, are of it. A name in
 * Latin prose keeps the space it was broken at (RFC 9110 of the benchmark, "奥" / "一穂 (Kazuho
 * Oku)"). Two such characters meet with no space when one of the lines is set in such a script by
 * itself and neither holds Hangul: a word broken before Latin text (wipo-ko-40413 p56, "…真摯に取り" /
 * "組んでいます。UN System-Wide Action Plan…"). Hangul is set with spaces.
 */
function unspacedJoin(tail: string, head: string, before: string, after: string): boolean {
  const a = [...tail].pop() ?? "";
  const b = [...head][0] ?? "";
  if (!unspaced(a) && !unspaced(b)) return false;
  if (/\p{Script=Latin}/u.test(a) && /\p{Script=Latin}/u.test(b)) return false;
  const x = unspacedShare(before);
  const y = unspacedShare(after);
  if (x.set + y.set >= UNSPACED_SHARE * (x.letters + y.letters)) return true;
  return (
    unspaced(a) &&
    unspaced(b) &&
    !x.hangul &&
    !y.hangul &&
    (x.set >= UNSPACED_SHARE * x.letters || y.set >= UNSPACED_SHARE * y.letters)
  );
}

/** The letters of `text`, those of a script set without spaces, and whether one is Hangul. */
function unspacedShare(text: string): { letters: number; set: number; hangul: boolean } {
  let letters = 0;
  let set = 0;
  let hangul = false;
  for (const ch of text) {
    if (!/\p{L}/u.test(ch)) continue;
    letters++;
    if (unspaced(ch)) set++;
    else if (/\p{Script=Hangul}/u.test(ch)) hangul = true;
  }
  return { letters, set, hangul };
}

/** At most this many short paragraphs at the foot of a page stand between an item and its rest. */
const ITEM_FOOT_MAX = 8;
/** The rest of an item starts at the item's text to this, points. */
const ITEM_REST_TOL_PT = 1.5;

/**
 * The list item a page ends with whose rest opens the next page, whether the page is full or not:
 * the next page's first paragraph is no list item, starts with a lower-case letter, is indented
 * with no first-line indent, at the item's text and in its size and font, and the item does not
 * end a sentence (crs-lsb11503 p2→p3, "The mother had been" / "admitted to the United States").
 * Short paragraphs at the foot of the page in a font or size other than the body's (a stamp,
 * an address) may stand between the item and the page's end: the rest joins the item, and they
 * keep their place after it.
 */
function itemGoesOn(ends: Block[], opens: Block[], body: TextStyle): Paragraph | null {
  const b = opens.find((x) => !(x.t === "p" && x.loose));
  if (b?.t !== "p" || b.list || b.heading || b.title || !b.source || b.first !== 0) return null;
  if (b.indent <= 0) return null;
  const start = b.runs[0];
  if (start?.t !== "text" || !LOWER_START.test(start.text)) return null;
  let passed = 0;
  for (let k = ends.length - 1; k >= 0; k--) {
    const a = ends[k];
    if (a.t !== "p" || !a.source) return null;
    if (a.loose) continue;
    if (a.list) {
      const style = a.source.style;
      if (Math.abs(a.indent - b.indent) > ITEM_REST_TOL_PT) return null;
      if (style.font !== b.source.style.font || Math.abs(style.size - b.source.style.size) > 0.6)
        return null;
      const said = [...a.runs].reverse().find((r) => r.t === "text");
      if (said?.t !== "text" || SENTENCE_END.test(said.text.trimEnd())) return null;
      return a;
    }
    // A line of the page's foot: one or two rows, not in the body's font and size.
    const s = a.source.style;
    const bodyLike = s.font === body.font && Math.abs(s.size - body.size) <= 0.6;
    if (a.source.rows > 2 || bodyLike || ++passed > ITEM_FOOT_MAX) return null;
  }
  return null;
}

/**
 * A paragraph whose one tab is a right tab that sets its end-of-proof mark flush right after its
 * last line (`proofEndLine`): its start goes on the paragraph before as any other's, with its tab.
 */
function proofMarkTab(p: Paragraph): boolean {
  const n = p.runs.length;
  const mark = p.runs[n - 1];
  return (
    p.tabs.length === 1 &&
    p.tabs[0].align === "right" &&
    n >= 3 &&
    p.runs[n - 2].t === "tab" &&
    mark.t === "text" &&
    PROOF_END_RE.test(mark.text.trim()) &&
    p.runs.filter((r) => r.t === "tab").length === 1
  );
}

/**
 * The lead of a caption that no zone bound, read beside a picture or a table: a capitalised word
 * of 2 to 12 letters with its number, then a stop, a colon or a dash, or the caption's first word
 * ("Fig. 5 The three vanishing points…", "Table 1 What junctions reveal…", "TABLE I.").
 */
const CAPTION_LEAD_RE =
  /^\p{Lu}\p{L}{1,11}\.?\s*(?:(?:\p{Lu}[-–.]?)?\d+(?:[-–.]\d+)*|[IVXLC]+)(?:\s*[.:–—-](?=\s|$)|\s+\p{Lu}|$)/u;

/** The paragraph's text up to its first tab or break. */
function leadText(p: Paragraph): string {
  let text = "";
  for (const r of p.runs) {
    if (r.t !== "text") break;
    text += r.text;
  }
  return text;
}

type FloatPart = "body" | "note" | "above" | "below" | "either";

/**
 * What a block is to a float, a figure or a table that the PDF sets apart from the text around
 * it with its caption: the picture (in the flow) or the table itself, a note of a table, the
 * caption a zone bound above it (kept with what follows) or below it, a paragraph that opens as a
 * caption and that no zone bound (either side), or nothing of a float.
 */
function floatPart(b: Block): FloatPart | null {
  // A picture anchored to the page stands out of the flow, beside text: no float of the flow.
  if (b.t === "image") return b.float ? null : "body";
  if (b.t === "table") return "body";
  if (b.t !== "p" || b.loose || b.heading || b.title || b.list || b.toc) return null;
  if (b.caption) return b.keepNext ? "above" : "below";
  if (b.keepLines) return "note";
  return CAPTION_LEAD_RE.test(leadText(b)) ? "either" : null;
}

const isLoose = (b: Block) => b.t === "p" && b.loose;

/**
 * Where the floats that start at `list[from]` end, before `to`. A float is pictures or tables, the
 * notes of a table after them, and one caption: a paragraph above them or one below. A caption
 * no zone bound counts where it is the only one there; beside a bound caption it is text. Loose
 * lines between them are passed. The index after the last whole float, `from` when none starts
 * there.
 */
function floatsFrom(list: readonly Block[], from: number, to = list.length): number {
  const part = (k: number) => (k < to ? floatPart(list[k]) : null);
  const skip = (k: number) => {
    let i = k;
    while (i < to && isLoose(list[i])) i++;
    return i;
  };
  let end = from;
  let k = skip(from);
  for (;;) {
    const lead = part(k);
    const above = lead === "above" || lead === "either";
    let g = above ? skip(k + 1) : k;
    const body = g;
    let table = false;
    while (part(g) === "body") {
      table ||= list[g].t === "table";
      g = skip(g + 1);
    }
    if (g === body) return end;
    while (table && part(g) === "note") g = skip(g + 1);
    const tail = part(g);
    const below = tail === "below" || tail === "either";
    if (above && below && lead === "either") return end;
    if (!above && !below) return end;
    // One caption: one no zone bound under a caption above is the text after the float.
    const under = below && !(above && tail === "either");
    if (under && captionRunsOn(list[g], list, skip(g + 1), to)) return end;
    end = under ? g + 1 : g;
    k = skip(end);
  }
}

/** The size of the first or the last text of a paragraph, as printed. */
function edgeSize(p: Paragraph, side: "first" | "last"): number | undefined {
  const texts = p.runs.filter((r) => r.t === "text");
  const run = side === "first" ? texts[0] : texts[texts.length - 1];
  return p.printed?.[side] ?? run?.style.size;
}

/**
 * Whether a caption under a float stops mid-sentence and goes on in the paragraph after it, one
 * of its size (arxiv-physics-2612.08500 p13: "…and frequency (ω," / "bottom) for Case 1…"); at the
 * end of the list, whether it stops mid-sentence. A caption set smaller than the text after it
 * ends there, stop or none ("Fig. 5 The three vanishing points … condition (18)").
 */
function captionRunsOn(caption: Block, list: readonly Block[], k: number, to: number): boolean {
  if (caption.t !== "p" || SENTENCE_END.test(runsText(caption.runs).trimEnd())) return false;
  let next = k < to ? list[k] : undefined;
  while (next?.t === "columns") next = next.cols[0]?.find((b) => !isLoose(b));
  if (next === undefined) return true;
  if (next.t !== "p") return false;
  const a = edgeSize(caption, "last");
  const b = edgeSize(next, "first");
  return a === undefined || b === undefined || Math.abs(a - b) <= 0.6;
}

/** Where a join meets the text of a list: the block, its list, and whether floats were passed. */
interface TextEdge {
  list: Block[];
  at: number;
  passed: boolean;
}

/**
 * The block a join takes at the start (`side` "start") or the end of `list[from..to)`, past loose
 * lines; with `floats`, past whole floats too (`floatsFrom`) and into the first or last column of a
 * band of columns found there. Null when nothing else is there.
 */
function textEdge(
  list: Block[],
  side: "start" | "end",
  floats: boolean,
  from = 0,
  to = list.length,
): TextEdge | null {
  let k: number;
  let passed = false;
  if (side === "start") {
    k = from;
    while (k < to && isLoose(list[k])) k++;
    const e = floats ? floatsFrom(list, k, to) : k;
    if (e > k) {
      passed = true;
      k = e;
      while (k < to && isLoose(list[k])) k++;
    }
    if (k >= to) return null;
  } else {
    k = to - 1;
    while (k >= from && isLoose(list[k])) k--;
    if (k < from) return null;
    if (floats) {
      // The earliest start of whole floats that run on to the end; the text stands before them.
      let s = k;
      while (s > from && (floatPart(list[s - 1]) !== null || isLoose(list[s - 1]))) s--;
      while (s <= k) {
        const e = floatsFrom(list, s, k + 1);
        if (e === k + 1) break;
        s = Math.max(s, e) + 1;
      }
      if (s <= k) {
        passed = true;
        k = s - 1;
        while (k >= from && isLoose(list[k])) k--;
        if (k < from) return null;
      }
    }
  }
  const b = list[k];
  if (floats && b.t === "columns" && b.cols.length > 0) {
    const inner = textEdge(side === "start" ? b.cols[0] : b.cols[b.cols.length - 1], side, true);
    return inner && { ...inner, passed: inner.passed || passed };
  }
  return { list, at: k, passed };
}

/** Every block of `list` is part of a whole float or a loose line, and a float is there. */
function onlyFloats(list: readonly Block[]): boolean {
  let k = 0;
  while (k < list.length && isLoose(list[k])) k++;
  let e = floatsFrom(list, k);
  if (e === k) return false;
  while (e < list.length && isLoose(list[e])) e++;
  return e === list.length;
}

/**
 * Joins the two halves of a paragraph that floats stand between inside one list of blocks (a
 * figure set in the middle of a column, a table between two bands of columns), when they are one
 * sentence as `joinAcross` reads them. The paragraph keeps the place of its first half and the
 * floats follow it. The columns of a band are lists of their own.
 */
export function joinAroundFloats(list: Block[], options: JoinOptions): void {
  for (const b of list) if (b.t === "columns") for (const c of b.cols) joinAroundFloats(c, options);
  for (let k = 1; k < list.length; k++) {
    if (floatPart(list[k - 1]) !== null || isLoose(list[k - 1])) continue;
    const e = floatsFrom(list, k);
    if (e === k) continue;
    const from = textEdge(list, "end", true, 0, k);
    const into = textEdge(list, "start", true, k);
    const joined =
      from !== null &&
      into !== null &&
      joinEdges({ ...from, passed: true }, { ...into, passed: true }, list, [], options);
    // After a join, more of the same sentence may stand past the floats that followed the part
    // just taken; text that followed it directly was parted from it by the page itself.
    const more = joined && into !== null && floatsFrom(into.list, into.at) > into.at;
    k = more ? k - 1 : e - 1;
  }
}

/**
 * Moves the start of `next` into the paragraph `prev` ends with, when it is one sentence; whether
 * it did.
 */
export function joinAcross(
  prev: Block[],
  next: Block[],
  options: JoinOptions & { floats?: boolean },
): boolean {
  // Loose lines (unmarked notes at the foot of the page, asides) do not cut the paragraph they
  // stand after or before; with `floats`, a figure or a table with its caption does not either.
  const floats = options.floats === true;
  const from = textEdge(prev, "end", floats);
  const into = textEdge(next, "start", floats);
  return from !== null && into !== null && joinEdges(from, into, prev, next, options);
}

/**
 * `joinAcross` of the paragraphs at two edges, `prev` and `next` the lists the edges were looked
 * for in; whether they were joined.
 */
function joinEdges(
  from: TextEdge,
  into: TextEdge,
  prev: Block[],
  next: Block[],
  options: JoinOptions,
): boolean {
  const { vocab, dehyphenate } = options;
  const a = from.list[from.at];
  const at = into.at;
  const b = into.list[at];
  if (a?.t !== "p" || b?.t !== "p" || a === b) return false;
  // Past a float, a caption that is no part of one is no text to go on.
  if ((from.passed || into.passed) && (a.caption || b.caption)) return false;
  // Past a float, a last line goes on only when it had no room for the next part's first word.
  if ((from.passed || into.passed) && !(a.fit && b.fit && a.fit.room < b.fit.need)) return false;
  if (a.heading || b.heading || a.title || b.title || b.list || a.toc || b.toc) return false;
  if (a.tabs.length || (b.tabs.length && !proofMarkTab(b)) || a.rtl !== b.rtl) return false;
  const texts = a.runs.filter((r) => r.t === "text" || r.t === "note");
  const end = texts[texts.length - 1];
  const said = [...texts].reverse().find((r) => r.t === "text");
  const start = b.runs[0];
  if (end === undefined || said?.t !== "text" || start?.t !== "text") return false;
  if (end.t === "note" && end !== a.runs[a.runs.length - 1]) return false;
  if (Math.abs((a.printed?.last ?? said.style.size) - (b.printed?.first ?? start.style.size)) > 0.6)
    return false;
  const tail = end.t === "text" ? (end.text.split(/\s+/).pop() ?? "") : "";
  const head = start.text.split(/\s+/)[0] ?? "";
  const sure = options.sure || sameElement(prev, a, next, b);
  const link = hyphenLink(tail, head, vocab, printedWord(a.runs, tail));
  // A word broken by a hyphen goes on, whatever case its second half starts with.
  const goesOn = link === "join" || LOWER_START.test(head);
  // In lines kept as printed (code, typescript), a closing bracket or quote ends a statement.
  const kept = a.runs.some((r) => r.t === "br");
  const ended =
    SENTENCE_END.test(said.text.trimEnd()) || (kept && CLOSER_END.test(said.text.trimEnd()));
  if (!sure && (ended || !goesOn)) return false;
  // Lines of code go on in a line of their own, as printed (`finishParagraph`).
  if (a.mono && b.mono) a.runs.push({ t: "br" });
  else if (urlBreak(tail, head)) {
    // Joined as printed.
  } else if (tail.endsWith("­") || (link === "join" && dehyphenate)) trimHyphen(a.runs);
  else if (link === "none" && !unspacedJoin(tail, head, runsText(a.runs), runsText(b.runs)))
    pushText(a.runs, " ", { ...said.style, vert: "", link: "" });
  if (a.printed || b.printed) {
    const last = [...b.runs].reverse().find((r) => r.t === "text");
    a.printed = {
      first: a.printed?.first ?? a.runs.find((r) => r.t === "text")?.style.size ?? 0,
      last: b.printed?.last ?? (last?.t === "text" ? last.style.size : 0),
    };
  }
  for (const r of b.runs) {
    if (r.t === "text") pushText(a.runs, r.text, r.style);
    else a.runs.push(r);
  }
  a.tabs.push(...b.tabs);
  if (a.align === "left" && b.align === "both") a.align = "both";
  // Code whose lines fill the measure on the next page reaches into the margin as they need.
  if (b.right < Math.min(0, a.right)) a.right = b.right;
  if (a.source && b.source) a.source = { ...a.source, page: b.source.page };
  // Its last line is the last line of `b` now.
  if (a.fit && b.fit) a.fit = { room: b.fit.room, need: a.fit.need };
  appendIds(a.glyphIds, b.glyphIds);
  into.list.splice(at, 1);
  return true;
}

function isHyphenated(pages: PageContent[]): boolean {
  let split = 0;
  let lines = 0;
  for (const p of pages)
    for (const r of p.rows) {
      lines++;
      if (HYPHEN_END.test(r.words[r.words.length - 1].text)) split++;
    }
  return lines > 20 && split / lines > 0.025;
}

/** Heading tags that cover whole passages are some other use of the element. */
function checkTags(pages: PageContent[]): void {
  const blocks = new Map<number, { chars: number; tags: Set<Tag> }>();
  let all = 0;
  let headed = 0;
  for (const page of pages)
    for (const row of page.rows)
      for (const w of row.words) {
        all += w.text.length;
        if (!w.tag?.heading) continue;
        headed += w.text.length;
        const b = blocks.get(w.tag.block) ?? { chars: 0, tags: new Set<Tag>() };
        b.chars += w.text.length;
        b.tags.add(w.tag);
        blocks.set(w.tag.block, b);
      }
  for (const b of blocks.values())
    if (b.chars > 260 || headed > 0.4 * all) for (const t of b.tags) t.heading = 0;
}

/** A note whose mark did not make it into the text goes back to the foot of its page. */
function restoreNotes(pages: PageBlocks[], notes: Note[], loose: number[]): void {
  const shown = new Set<number>();
  const walk = (list: Block[]) => {
    for (const b of list) {
      if (b.t === "p") {
        for (const r of b.runs) if (r.t === "note") shown.add(r.note);
      } else if (b.t === "table") for (const r of b.rows) for (const c of r.cells) walk(c.blocks);
      else if (b.t === "columns") for (const c of b.cols) walk(c);
    }
  };
  for (const page of pages) walk(page.blocks);
  for (const n of notes) {
    if (shown.has(n.id) || n.blocks.length === 0) continue;
    const [first] = n.blocks;
    const start = first.runs.find((r) => r.t === "text");
    if (start?.t === "text")
      first.runs.unshift({ t: "text", text: `${n.mark} `, style: start.style });
    const page = pages.find((p) => p.index <= n.page && n.page <= p.lastIndex);
    for (const p of n.blocks) page?.blocks.push({ ...p, loose: true });
    if (!loose.includes(n.page)) loose.push(n.page);
    n.blocks = [];
  }
  loose.sort((a, b) => a - b);
}

/** A new trace of page `index` in `trace`, or undefined when no trace is kept. */
function tracePage(trace: LayoutTrace | undefined, index: number): PageTrace | undefined {
  if (!trace) return undefined;
  const page: PageTrace = {
    index,
    segs: [],
    notes: [],
    lead: [],
    invariants: [],
    breaks: [],
  };
  trace.pages.push(page);
  return page;
}

/* ------------------------------------------------------------------ *
 * Zones before segmentation (stage A)
 * ------------------------------------------------------------------ */

/** The zones of the pages found before segmentation, and the words they take from the text. */
interface StageA {
  tables: Map<number, TableZone[]>;
  figures: Map<number, FigureZone[]>;
  /** The contents lists (_pdf-contents.ts), found before the tables. */
  contents: Map<number, ContentsZone[]>;
  /** Each page's pictures, the drawings that are no figure left out. */
  pictures: Map<number, Picture[]>;
  /** Pictures left out of the document, with the reason. */
  omitted: OmittedPicture[];
  /** Words of zones (cells, captions, notes, labels): no running text, no part of the model. */
  zoned: Set<Word>;
  /** Characters of the figures' labels: drawn, not read as text. */
  labelChars: number;
  /** Where the captions of each lead word stand, over the document. */
  sides: CaptionSides;
  /** The boxes of drawn lattices that hold text and no table: panels of the page (`frames`). */
  frames: Map<number, Box[]>;
  /** The running rules of each page (`runningRules`), by page index. */
  running: Map<number, Set<number>>;
  /** Drawings set at the side of a paragraph (`seedsOf`): they float, the text runs beside them. */
  marks: Set<Picture>;
}

/** What the figure finder holds of a page between its two passes. */
interface FigureWork {
  page: PageContent;
  running: Set<number>;
  tables: TableZone[];
  lines: PageLines;
  candidates: CaptionCandidate[];
  bands: FigureBand[];
  /** The pictures that are seeds of figures. */
  seeds: Set<number>;
}

/** How far apart two x positions of a page may be and still be one: `tolX` of its text. */
const tolOf = (page: PageContent) =>
  (page.recognized ? TOL_X_RECOGNIZED_EM : TOL_X_EM) * (page.metrics.em || 10);

/** The usual step between the baselines of a page (its measure, else the default of its em). */
const usualStep = (page: PageContent) =>
  page.metrics.lineStep > 0 ? page.metrics.lineStep : DEFAULT_STEP_EM * (page.metrics.em || 10);

const tableWordsOf = (page: PageContent, tables: readonly TableZone[]) => {
  const out = new Set<Word>();
  for (const row of page.rows)
    for (const w of row.words) if (tables.some((z) => inZone(w, z.box))) out.add(w);
  return out;
};

/** The caption of `option` as the zone keeps it. */
function captionFrom(c: CaptionCandidate, side: "above" | "below"): Caption {
  return { lines: c.lines, lead: c.lead, number: c.number, side };
}

/**
 * The words of the outermost rows of each page, within EDGE_BAND of its top or bottom, that come
 * back on a page next to it at the same height (within a line's size; their text with every number
 * masked, `runningKey`): headers and footers, before the running finder has vetted them. Taken row
 * by row from the edge inwards while they come back; a piece of a row counts alone when it holds
 * a letter (a page number beside a title that changes is no evidence by itself). No contents list
 * takes them: a footer under a list that fills its page is no entry of it.
 */
function edgeRepeats(pages: readonly PageContent[]): Set<Word> {
  type Line = { key: string; y: number; size: number };
  type Keyed = { words: Word[]; key: string };
  const keyed = (words: Word[]): Keyed => ({ words, key: runningKey(rowText(words)) });
  // Each edge row and its pieces (`segmentWords`) with their keys, read once.
  const edgeRows = new Map<Row, { whole: Keyed; pieces: Keyed[] }>();
  const linesOf = (page: PageContent) =>
    page.rows
      .filter((r) => Math.min(r.y, page.height - r.y) / page.height < EDGE_BAND)
      .flatMap((row): Line[] => {
        const whole = keyed(row.words);
        const pieces = segmentWords(row, row.words).map(keyed);
        edgeRows.set(row, { whole, pieces });
        return [whole, ...pieces].map(({ key }) => ({ key, y: row.y, size: row.size }));
      });
  const byIndex = new Map(pages.map((p) => [p.index, linesOf(p)]));
  const out = new Set<Word>();
  for (const page of pages) {
    const near = [...(byIndex.get(page.index - 1) ?? []), ...(byIndex.get(page.index + 1) ?? [])];
    if (near.length === 0) continue;
    const back = (key: string, row: Row) =>
      near.some((l) => l.key === key && Math.abs(l.y - row.y) <= Math.max(l.size, row.size));
    for (const side of ["top", "bottom"] as const) {
      const rows = page.rows.filter(
        (r) => (side === "top" ? r.y : page.height - r.y) / page.height < EDGE_BAND,
      );
      for (const row of side === "top" ? rows : [...rows].reverse()) {
        const edge = edgeRows.get(row) as { whole: Keyed; pieces: Keyed[] };
        if (back(edge.whole.key, row)) {
          for (const w of row.words) out.add(w);
          continue;
        }
        const pieces = edge.pieces.filter(
          (s) => s.words.some((w) => /\p{L}/u.test(w.text)) && back(s.key, row),
        );
        if (pieces.length === 0) break;
        for (const s of pieces) for (const w of s.words) out.add(w);
      }
    }
  }
  return out;
}

/**
 * The table and figure zones of every page before segmentation (stage A). Tables by
 * `pageZones`, figures in two passes over the document: the first finds each page's bands of
 * seeds and the captions next to them, which tell where the captions of each lead word
 * stand; the second lets a caption of a figure lead word with no seed claim the drawn space on
 * its figure side, drops the table zones such a figure takes in, and binds one caption to
 * each zone.
 */
function stageA(all: PageContent[], options: LayoutOptions): StageA {
  const out: StageA = {
    tables: new Map(),
    figures: new Map(),
    contents: new Map(),
    pictures: new Map(),
    omitted: [],
    zoned: new Set(),
    labelChars: 0,
    sides: new Map(),
    frames: new Map(),
    running: new Map(),
    marks: new Set(),
  };
  const framesOf = (page: PageContent) => {
    const list: Box[] = [];
    out.frames.set(page.index, list);
    return list;
  };
  const { zoned } = out;
  const tags = options.tableTags !== false;
  const rejectsOf = (page: PageContent) => rejectsFor(options.trace, page.index);
  // A join of the figure finder stopped by its cap, in the trace (none kept: nothing to tell).
  const trace = options.trace;
  const boundOf = (page: PageContent) =>
    trace && ((line: string) => traceBound(trace, `page ${page.index + 1}: ${line}`));
  // The pages around a range count towards a running rule; their own rules are not kept.
  const ruled = runningRules(
    [...all, ...(options.context ?? [])].map((p) => p.rules),
    TOL_X_EM * median(all.map((p) => p.metrics.em || 10)),
  );
  for (const [k, page] of all.entries()) out.running.set(page.index, ruled[k]);
  if (trace)
    trace.runningRules = new Map(all.map((p, k) => [p.index, [...ruled[k]].sort((a, b) => a - b)]));
  const usable = (page: PageContent) => !(page.scanned && options.ocr?.get(page.index));
  // The size of the document's running text: the body size of most glyphs' pages. A page that is
  // a chart has its labels' size for its own.
  const glyphsBySize = new Map<number, number>();
  for (const p of all)
    glyphsBySize.set(
      p.metrics.bodySize,
      (glyphsBySize.get(p.metrics.bodySize) ?? 0) + p.metrics.glyphs,
    );
  const body = [...glyphsBySize].reduce((a, b) => (b[1] > a[1] ? b : a), [0, -1])[0];

  // Contents lists first: their words are no table's, and no other zone's. No list takes a header
  // or footer, nor names a page the document cannot have.
  const listed = new Map<number, PageContent>();
  const around = [...all, ...(options.context ?? [])];
  const edges = edgeRepeats(around);
  // The running lines of mirrored pages come back two pages on: the edges of the even pages and
  // of the odd ones, each read as a run of pages. No figure takes them as its key.
  const mirrored = (odd: number) =>
    edgeRepeats(
      around.filter((p) => p.index % 2 === odd).map((p) => ({ ...p, index: (p.index - odd) / 2 })),
    );
  const runningWords = new Set([...edges, ...mirrored(0), ...mirrored(1)]);
  const pageCount = options.pageCount ?? Math.max(...around.map((p) => p.index + 1));
  for (const page of all) {
    if (!usable(page) || page.recognized) continue;
    const lists = findContents(page, (w) => zoned.has(w) || edges.has(w), pageCount);
    if (lists.length === 0) continue;
    out.contents.set(page.index, lists);
    const taken = new Set(lists.flatMap((z) => z.words));
    for (const w of taken) zoned.add(w);
    listed.set(page.index, {
      ...page,
      rows: page.rows
        .map((r) => ({ ...r, words: r.words.filter((w) => !taken.has(w)) }))
        .filter((r) => r.words.length > 0),
    });
  }
  levelLists(all.map((p) => ({ zones: out.contents.get(p.index) ?? [], tolX: tolOf(p) })));

  // Pass 1: bands of seeds, caption candidates, and the side each lead word's captions take.
  const work: FigureWork[] = [];
  const figureSides: CaptionSides = new Map();
  // The captions each page binds to its zones by nearness alone, by lead word: to figures (with
  // their side) and to tables.
  const boundSides: CaptionSides = new Map();
  const boundTables = new Map<string, number>();
  for (const [k, read] of all.entries()) {
    if (!usable(read)) continue;
    // A page with a contents list is read without its words.
    const page = listed.get(read.index) ?? read;
    const em = page.metrics.em || 10;
    // A table zone with no tags that a drawing (ICON_EM a side) stands in or overlaps is part of
    // that drawing: the rules of a plot's panel, the boxes of a diagram (a lattice with
    // no text is a drawing; findDrawings joins the small lattices a drawing overlaps).
    const drawing = (p: Picture) =>
      p.vector && !p.behind && (p.x1 - p.x0 >= ICON_EM * em || p.y1 - p.y0 >= ICON_EM * em);
    const found = pageZones(page, ruled[k], tags, framesOf(page), rejectsOf(page));
    const framed = found.filter(
      (z) => z.tag === 0 && page.pictures.some((p) => drawing(p) && overlaps(p, z.box)),
    );
    let tables = found.filter((z) => !framed.includes(z));
    const tableWords = tableWordsOf(page, tables);
    let lines = pageLines(pagePieces(page.rows, tableWords), usualStep(page), body);
    let candidates = captionCandidates(lines);
    const captionLines = new Set(candidates.flatMap((c) => c.lines));
    const boxes = tables.map((z) => z.box);
    const listBoxes = (out.contents.get(page.index) ?? []).map((z) => z.box);
    let bands: FigureBand[] = [];
    const seeded = new Set<number>();
    if (!page.scanned) {
      const { floating } = floatingPictures(page, rowSegments(page, tableWords));
      const marks = new Set<number>();
      const seeds = [
        ...seedsOf(
          page.pictures,
          (i) => {
            const p = page.pictures[i];
            // Every drawing is a seed; a picture is one unless it floats. A picture in a table or
            // a contents list is no figure's.
            return (
              (p.vector || !floating.has(p)) &&
              !p.behind &&
              ![...boxes, ...listBoxes].some((b) => centreInside(p, b))
            );
          },
          candidates,
          lines,
          em,
          marks,
        ),
        ...framed.map((z) => ({ box: z.box, picture: null, drawing: true })),
      ];
      for (const k of marks) out.marks.add(page.pictures[k]);
      for (const s of seeds) if (s.picture !== null) seeded.add(s.picture);
      bands = findBands(seeds, lines, captionLines, boxes, boundOf(page));
      const frames = tables.filter((z) => z.tag === 0);
      const joined = withFrames(
        bands,
        frames.map((z) => z.box),
        frames.map((z) => z.ys.length - 1 < TABLE_MIN_ROWS),
        lines,
        captionLines,
        tables.filter((z) => z.tag !== 0).map((z) => z.box),
        boundOf(page),
      );
      if (joined.taken.size > 0) {
        bands = joined.bands;
        tables = tables.filter((z) => !frames.some((f, k) => f === z && joined.taken.has(k)));
        lines = pageLines(pagePieces(page.rows, tableWordsOf(page, tables)), usualStep(page), body);
        candidates = captionCandidates(lines);
      }
    }
    const options1 = captionOptions([...boxes, ...bands.map((b) => b.box)], candidates, lines);
    countSides(options1, candidates, out.sides);
    countSides(
      options1.filter((o) => o.zone >= boxes.length),
      candidates,
      figureSides,
    );
    for (const o of bindCaptions(options1, candidates, new Map())) {
      const lead = candidates[o.candidate].lead.toLowerCase();
      if (o.zone < boxes.length) boundTables.set(lead, (boundTables.get(lead) ?? 0) + 1);
      else {
        const n = boundSides.get(lead) ?? { above: 0, below: 0 };
        n[o.side]++;
        boundSides.set(lead, n);
      }
    }
    work.push({ page, running: ruled[k], tables, lines, candidates, bands, seeds: seeded });
  }
  // Which lead words are a figure's (`isFigureLead`); its figures stand on the side its captions
  // do not.
  const numbers = new Map<string, string[]>();
  for (const w of work)
    for (const c of w.candidates) {
      const key = c.lead.toLowerCase();
      numbers.set(key, [...(numbers.get(key) ?? []), c.number]);
    }
  const figureLead = (lead: string) =>
    isFigureLead(lead, { near: figureSides, bound: boundSides, tables: boundTables, numbers });
  const figureSide = (lead: string) => usualSide(figureSides, lead) ?? usualSide(boundSides, lead);

  // Pass 2: claims, caption binding, the zones and their words.
  for (const w of work) {
    const { page } = w;
    let { tables, lines, candidates, bands } = w;
    const bandBoxes = () => bands.map((b) => b.box);
    const near = captionOptions(bandBoxes(), candidates, lines);
    const pageBox: Box = { x0: 0, y0: 0, x1: page.width, y1: page.height };
    const paths: Box[] = [
      ...page.rules.filter((_, i) => !w.running.has(i)),
      ...page.vrules,
      ...page.frames,
      ...page.lattices.map(boxOf),
      ...page.pictures.filter((p) => p.vector && !p.behind).map(boxOf),
    ];
    const claims: Box[] = [];
    const claimSides: Array<"above" | "below"> = [];
    // A tagged table is a table: no claim takes it in, as no frame or drawing does (`framed`,
    // `withFrames`), and the claimed space ends at it as at another caption. A table of its own
    // (filled rows, `holdsTable`) ends it when drawing stands between it and the caption, and is
    // else a part of the figure. A caption a band takes claims nothing, and that band is its own;
    // a band with no caption is a part of the claimed figure (a panel found by its drawing beside
    // panels drawn as grids). A table reaches to the rule that closes a row it left out
    // (`closedBox`).
    const closed = (z: TableZone) => closedBox(z, paths, tolOf(page));
    const tagged = tables.filter((z) => z.tag > 0).map(closed);
    const own = tables.filter((z) => z.tag === 0 && holdsTable(z)).map(closed);
    const nearBound = bindCaptions(near, candidates, out.sides);
    const withCaption = bandBoxes().filter((_, z) => nearBound.some((o) => o.zone === z));
    if (!page.scanned)
      for (const [k, c] of candidates.entries()) {
        if (nearBound.some((o) => o.candidate === k) || !figureLead(c.lead)) continue;
        // The figure stands where the captions of its lead word do not.
        const usual = figureSide(c.lead);
        if (!usual) continue;
        const side = usual === "below" ? "above" : "below";
        const walls = [...candidates.filter((x) => x !== c).map((x) => x.box), ...tagged];
        const box = claimedBox(c, side, lines, paths, pageBox, walls, own);
        if (!box) continue;
        const apart = own.filter((t) => !centreInside(t, box));
        if (![...withCaption, ...claims, ...tagged, ...apart].some((b) => overlaps(b, box))) {
          claims.push(box);
          claimSides.push(side);
        }
      }
    if (claims.length) {
      // A figure takes in the table zones its claim overlaps: their rules are its drawing.
      tables = tables.filter((z) => z.tag > 0 || !claims.some((b) => overlaps(b, z.box)));
      lines = pageLines(pagePieces(page.rows, tableWordsOf(page, tables)), usualStep(page), body);
      candidates = captionCandidates(lines);
      const captionLines = new Set(candidates.flatMap((c) => c.lines));
      const boxes = tables.map((z) => z.box);
      // A claim takes in its labels beside it and between it and its caption; past its far edge
      // only lines within its width, an em to spare (its panels' titles), not a line of the text
      // column that reaches out past it (the sentence that leads to the figure).
      const beyond = (b: Box, k: number) =>
        lines.lines.filter(
          (l) =>
            (claimSides[k] === "above" ? l.y1 <= b.y0 : l.y0 >= b.y1) &&
            (l.x0 < b.x0 - l.row.size || l.x1 > b.x1 + l.row.size),
        );
      bands = mergeOverlapping(
        [
          ...bands,
          ...claims.map((b, k) => ({
            box: withLabels(b, lines, new Set([...captionLines, ...beyond(b, k)]), boxes, true),
            pictures: [],
            drawing: true,
          })),
        ],
        boundOf(page),
      );
    }
    const boxes = [...tables.map((z) => z.box), ...bandBoxes()];
    const bound = bindCaptions(captionOptions(boxes, candidates, lines), candidates, out.sides);
    const captionOfZone = new Map<number, Caption>(
      bound.map((o) => [o.zone, captionFrom(candidates[o.candidate], o.side)]),
    );
    for (const o of bound)
      for (const l of candidates[o.candidate].lines) for (const word of l.words) zoned.add(word);
    // A captioned drawing takes in its key and title on its far side.
    const skip = new Set([
      ...candidates.flatMap((c) => c.lines),
      ...lines.lines.filter((l) => l.words.some((word) => runningWords.has(word))),
    ]);
    // A captioned figure takes in what stands beside it within its caption's width: its other
    // panels, their labels and its panel letters.
    const ink = [...paths, ...page.pictures.map(boxOf)];
    for (const o of bound) {
      const i = o.zone - tables.length;
      if (i < 0) continue;
      const c = candidates[o.candidate];
      const others = [
        ...tables.map((z) => z.box),
        ...bands.filter((_, j) => j !== i).map((b) => b.box),
      ];
      const box = withSides(bands[i].box, c, o.side, lines, skip, ink, others);
      if (box === bands[i].box) continue;
      bands = bands.map((b, j) => (j === i ? { ...b, box } : b));
    }
    for (const o of bound) {
      const i = o.zone - tables.length;
      if (i < 0 || !bands[i].drawing) continue;
      const others = [
        ...tables.map((z) => z.box),
        ...bands.filter((_, j) => j !== i).map((b) => b.box),
      ];
      const box = withKey(bands[i].box, o.side, lines, page.metrics.bodySize || 10, skip, others);
      if (box !== bands[i].box) bands = bands.map((b, j) => (j === i ? { ...b, box } : b));
    }
    for (const word of tableWordsOf(page, tables)) zoned.add(word);
    const captioned = tables.map((z, i) => {
      const caption = captionOfZone.get(i);
      return caption ? { ...z, caption } : z;
    });

    // The figures: their labels, their pictures, and the pictures of the page left.
    const turned = page.turned.flatMap((r) => r.words);
    const labelsOf = (b: FigureBand) =>
      [...page.rows.flatMap((r) => r.words), ...turned].filter(
        (word) => !zoned.has(word) && inZone(word, b.box),
      );
    // A band of drawings with no caption whose words are running text is a panel of the page:
    // a frame for the segmenter, its words text. A drawing of it that its words stand on (a
    // banner's box) is the frame, and one set beside a line of it is that line's mark (the pencil
    // at a worksheet banner's `Keep for Your Records`): no picture. One that stands apart from its
    // text, over or under its lines (the seal of a letterhead over the agency's name), is a
    // picture of the page.
    const panels = bands.filter(
      (b, i) =>
        b.drawing &&
        b.pictures.length > 0 &&
        b.pictures.every((k) => page.pictures[k].vector) &&
        !captionOfZone.has(tables.length + i) &&
        isPanel(b.box, new Set(labelsOf(b)), candidates, lines),
    );
    const frames = out.frames.get(page.index);
    for (const b of panels) frames?.push(b.box);
    const figureBands = bands.filter((b) => !panels.includes(b));
    const inPanel = new Set(panels.flatMap((b) => b.pictures));
    const pageWords = [...page.rows.flatMap((r) => r.words), ...turned];
    const ownText = (p: Picture) =>
      pageWords.some((word) => {
        const y = wordCentreY(word);
        return y > p.y0 && y < p.y1;
      });
    // A contents list is written as text: a picture that paints its lines again (the masks over
    // nist-tn2342's entries) is left out, and reported; any other picture in its box stays. A
    // scanned page keeps its picture.
    const lists = out.contents.get(page.index) ?? [];
    const painted = (p: Picture) => !page.scanned && lists.some((z) => paintsEntries(p, z));
    for (const p of page.pictures)
      if (painted(p)) out.omitted.push({ page: page.index, box: p, reason: "painted-entry" });
    const kept: Picture[] = page.pictures.filter(
      (p, i) =>
        !painted(p) &&
        (!p.vector ||
          page.scanned ||
          figureBands.some((b) => b.pictures.includes(i) || centreInside(p, b.box)) ||
          tables.some((z) => centreInside(p, z.box)) ||
          // A drawing that is no seed stays an inline picture, unless it is set in a line of body
          // text (`inline`: the ORCID marks of an author list, whose drawn regions join the marks of
          // lines next to each other and stand taller than a line).
          (!w.seeds.has(i) && !inPanel.has(i) && !inline(p, lines)) ||
          (inPanel.has(i) && !ownText(p))),
    );
    const figures: FigureZone[] = bands.flatMap((b, i) => {
      if (panels.includes(b)) return [];
      const inside = labelsOf(b);
      for (const word of inside) zoned.add(word);
      // A word the reader made of a drawn mark (a key's dot, a tick box) is the drawing's.
      const labels = inside.filter(
        (word) => word.glyphs.length === 0 || word.glyphs.some((g) => g.id !== SYNTHETIC_GLYPH),
      );
      out.labelChars += labels.reduce((n, word) => n + word.text.length, 0);
      const pictures = kept.flatMap((p, k) => (centreInside(p, b.box) ? [k] : []));
      const single = pictures.length === 1 && !kept[pictures[0]].vector && labels.length === 0;
      return {
        kind: "figure",
        box: b.box,
        found: {
          value: b.pictures.length === 0 ? "caption" : b.drawing ? "drawing" : "picture",
          evidence: [
            { rule: "seeds", value: b.pictures.length, limit: 1, unit: "count", pass: true },
          ],
        },
        pictures,
        drawn: !single,
        labels,
        caption: captionOfZone.get(tables.length + i) ?? null,
      } satisfies FigureZone;
    });
    out.tables.set(page.index, withNotes(captioned, page.rows, zoned));
    out.figures.set(page.index, figures);
    out.pictures.set(page.index, kept);
  }
  return out;
}

/**
 * Where the boxes of page `index` that hold no table go in the trace (`LayoutTrace.rejected`), or
 * undefined when no trace is kept.
 */
function rejectsFor(trace: LayoutTrace | undefined, index: number): Rejects | undefined {
  if (!trace) return undefined;
  trace.rejected ??= [];
  const list = trace.rejected;
  return (b) => list.push({ ...b, page: index });
}

/** Lines start at the text area's left edge at this quantile of their starts (outliers aside). */
const TEXT_LEFT_Q = 0.03;
/** A page size's text area is measured on at least this many lines (or tables) of its pages. */
const AREA_MIN_LINES = 5;

/**
 * The table zones of stage B in the regions of a cut page that reach to within PAGE_END steps of
 * `end` (where the text of a full page ends): the tables that may go on over the page break.
 */
function stripZonesAtFoot(prepared: PreparedPage, end: number): TableZone[] {
  const out: TableZone[] = [];
  for (const region of prepared.seg.regions) {
    const found = prepared.strips.get(region.id);
    if (!found?.length) continue;
    const lines = prepared.lines.lines.get(region.id) ?? [];
    if (lines.length === 0) continue;
    const size = median(lines.map((l) => l.row.size));
    if (Math.max(...lines.map((l) => l.y1)) < end - PAGE_END * 1.2 * size) continue;
    // A table with notes under it ended on its page.
    for (const { zone } of found) if (zone.notes.length === 0) out.push(zone);
  }
  return out;
}

/**
 * `zoned` and the words of the rows that hold a line number's label: a numbered line is no
 * running line, though it comes back on every page (a left column's line).
 */
function withLabelled(
  zoned: ReadonlySet<Word>,
  sets: Array<[readonly PageContent[], LineNumbering | null]>,
): ReadonlySet<Word> {
  let out: Set<Word> | null = null;
  for (const [pages, numbering] of sets) {
    if (!numbering) continue;
    for (const p of pages) {
      const labels = numbering.labels.get(p.index);
      if (!labels) continue;
      for (const r of p.rows) {
        if (!r.words.some((w) => labels.has(w))) continue;
        out ??= new Set(zoned);
        for (const w of r.words) out.add(w);
      }
    }
  }
  return out ?? zoned;
}

/**
 * The least `w:distance` of kept line numbers, points: none (0) may be read as the application's
 * own distance, a quarter of an inch, which moves the numbers further from where they were.
 */
const LN_DISTANCE_MIN = 2;

/**
 * The rows of each numbered page that are lines of the PDF's count, when a label stands beside
 * every `countBy`-th line: the rows from the first label's to the last label's, those before the
 * first label that the count gives (its value less one on a page that starts afresh, else up to
 * a step's rows less one) and those after the last label (up to a step's rows less one, less the
 * rows the next page counts before its first label when the count goes on). Rows of running
 * lines (`taken`) are no lines. With a step of one the labelled rows are the lines.
 */
function countedRows(
  numbering: LineNumbering,
  read: readonly PageContent[],
  taken: ReadonlySet<Word>,
): Map<number, Row[]> {
  const by = numbering.countBy;
  const spans = new Map<number, { rows: Row[]; at: number[]; value: number }>();
  for (const [index, labels] of numbering.labels) {
    const page = read.find((p) => p.index === index);
    if (!page) continue;
    const rows = page.rows.filter((r) => r.words.some((w) => !taken.has(w)));
    const at = rows.flatMap((r, k) => (r.words.some((w) => labels.has(w)) ? [k] : []));
    if (at.length === 0) continue;
    const label = rows[at[0]].words.find((w) => labels.has(w));
    spans.set(index, { rows, at, value: Number(label?.text) });
  }
  const before = (index: number) => {
    const s = spans.get(index);
    if (!s) return 0;
    const want = numbering.restart === "newPage" ? s.value - 1 : by - 1;
    return Math.max(0, Math.min(s.at[0], want));
  };
  const out = new Map<number, Row[]>();
  for (const [index, s] of spans) {
    if (by <= 1) {
      out.set(
        index,
        s.at.map((k) => s.rows[k]),
      );
      continue;
    }
    const last = s.at[s.at.length - 1];
    const on = numbering.restart === "continuous" && spans.has(index + 1);
    const after = Math.min(s.rows.length - 1 - last, by - 1 - (on ? before(index + 1) : 0));
    out.set(index, s.rows.slice(s.at[0] - before(index), last + Math.max(0, after) + 1));
  }
  return out;
}

/** Lays out every page. */
export function layoutDocument(read: PageContent[], given: LayoutOptions): DocumentBlocks {
  // Line numbers leave the rows before any finder sees them, those of the pages around too.
  const near = given.context ?? [];
  const numbered = given.lines === "text" ? null : findLineNumbers(read, near);
  const all = numbered ? withoutLabels(read, numbered) : read;
  const nearNumbers = numbered && near.length > 0 ? findLineNumbers(near, read) : null;
  const around = nearNumbers ? withoutLabels(near, nearNumbers) : near;
  // A file that marks the breaks of its words with soft hyphens prints a hyphen at the end of
  // a line only where the word has one.
  let soft = 0;
  for (const p of all)
    for (const r of p.rows) if (r.words[r.words.length - 1]?.text.endsWith("­")) soft++;
  let hard = 0;
  for (const p of all)
    for (const r of p.rows) if (/\p{L}-$/u.test(r.words[r.words.length - 1]?.text ?? "")) hard++;
  // Only where soft hyphens make most of the breaks: a few of them in a file that breaks its
  // words with plain hyphens say nothing.
  const options = soft >= 2 && soft >= 3 * hard ? { ...given, dehyphenate: false } : given;
  // Zones of stage A, on the pages as read: their words are no running text, no part
  // of the text area's measure and no part of the page model.
  const found = stageA(all, options);
  const zonesOf = found.tables;
  const figuresOf = found.figures;
  const contentsOf = found.contents;
  const zoned = found.zoned;
  // Running lines are found and vetted over the pages around too, then kept on the pages laid out.
  const both = around.length ? [...all, ...around].sort((a, b) => a.index - b.index) : all;
  const fenced = withLabelled(zoned, [
    [read, numbered],
    [near, nearNumbers],
  ]);
  const running: ReturnType<typeof findRunning> =
    options.running === "text"
      ? { top: [], bottom: [] }
      : findRunning(both, fenced, READ_MARKS && options.artifacts !== false);
  const vetted = vetRunning(running, both);
  const nearTaken = new Set<Word>();
  // Each group as found over the pages around too: what it is (one text, a count, which side of
  // the spread) is told by all of it.
  const seenAs = new Map<Candidate[], Candidate[]>();
  if (around.length) {
    const order = new Map(all.map((p, k) => [p.index, k]));
    for (const side of ["top", "bottom"] as const) {
      for (const g of running[side]) {
        seenAs.set(g, [...g]);
        // In place: `vetted.printers` holds the groups themselves.
        for (let k = g.length - 1; k >= 0; k--) {
          const at = order.get(g[k].page.index);
          if (at !== undefined) g[k].order = at;
          else {
            for (const w of g[k].words) nearTaken.add(w);
            g.splice(k, 1);
          }
        }
      }
      running[side] = running[side].filter((g) => g.length > 0);
    }
  }
  // Chapter titles at the head of the pages laid out, each row a group of the running lines at the
  // top; a line found over more of the pages than a chapter's is the document's, and a piece of
  // another group that a title holds is the title's.
  const chapterRows = new Set<Candidate[]>();
  // The words of the display type that prints such a title: the chapter's title in the text, which
  // no zone takes for its caption (gao-08-447sp p37: `Appendix II: Forum Agenda` over the agenda).
  const chapterTitles = new Set<Word>();
  if (options.running !== "text" && all.length > 1) {
    const bodySize = median(all.flatMap((p) => p.rows.flatMap((r) => r.words.map((w) => w.size))));
    const found = findTitleRuns(all, fenced, bodySize).filter(
      (run) => run.rows[0].length < RUN_TITLE_PAGES * all.length,
    );
    for (const run of found) for (const w of run.display) chapterTitles.add(w);
    const runs = found.map((run) => run.rows);
    const words = new Set(runs.flat(2).flatMap((c) => c.words));
    // In place, as above.
    for (const side of ["top", "bottom"] as const) {
      for (const g of running[side])
        for (let k = g.length - 1; k >= 0; k--)
          if (g[k].words.some((w) => words.has(w))) g.splice(k, 1);
      running[side] = running[side].filter((g) => g.length > 0);
    }
    for (const g of runs.flat()) {
      running.top.push(g);
      chapterRows.add(g);
    }
    running.top.sort((a, b) => a[0].row.y - b[0].row.y);
  }
  const taken = new Set<Word>();
  for (const g of [...running.top, ...running.bottom])
    for (const c of g) for (const w of c.words) taken.add(w);
  // What is left of such a line goes with it when it comes back on other pages (chapter titles).
  const rest = new Map<string, Word[][]>();
  const restPage = new Map<Word[], number>();
  // The running piece each rest stands beside, and its side: a rest may be a chapter's title.
  const restBy = new Map<Word[], { c: Candidate; side: "top" | "bottom" }>();
  for (const [side, g] of [
    ...running.top.map((g) => ["top", g] as const),
    ...running.bottom.map((g) => ["bottom", g] as const),
  ])
    for (const c of chapterRows.has(g) ? [] : g) {
      const words = c.row.words.filter((w) => !taken.has(w));
      if (words.length === 0) continue;
      restPage.set(words, c.page.index);
      restBy.set(words, { c, side });
      const key = rowText(words).toLowerCase();
      rest.set(key, [...(rest.get(key) ?? []), words]);
    }
  const again = [...rest].filter(([, lists]) => lists.length > 1);
  // Names that differ on most pages are not chapter titles.
  const titles = again.reduce((n, [, l]) => n + l.length, 0);
  const beside = new Map<string, string>();
  if (titles >= 0.6 * [...rest.values()].reduce((n, l) => n + l.length, 0))
    for (const [key, lists] of again) {
      beside.set(key, rowText(lists[0]));
      for (const words of lists) for (const w of words) taken.add(w);
    }
  // Pages that hold nothing but such lines (labels, tickets) have no header: it is the text.
  const free = all.some(
    (p) => p.pictures.length > 0 || p.rows.some((r) => r.words.some((w) => !taken.has(w))),
  );
  if (!free) {
    taken.clear();
    beside.clear();
    running.top = [];
    running.bottom = [];
  }
  checkTags(all);
  const outline = options.outline ?? [];
  const pages = all.map((p) => ({
    ...p,
    rows: p.rows
      .map((r) => ({ ...r, words: r.words.filter((w) => !taken.has(w)) }))
      .filter((r) => r.words.length > 0),
    // Drawn lattices with text and no table are panels.
    ...(found.frames.get(p.index)?.length
      ? { frames: [...p.frames, ...(found.frames.get(p.index) ?? [])] }
      : {}),
    // The drawings that are no figure go, and sideways labels are the figures'.
    ...(found.pictures.has(p.index)
      ? {
          pictures: found.pictures.get(p.index) ?? [],
          turned: p.turned.filter((r) => !r.words.some((w) => zoned.has(w))),
        }
      : {}),
  }));

  const { body, headings } = measureStyles(pages);
  const eastAsia = orphanEastAsian(pages);
  const metrics = measureDocument(
    pages.map((p) => ({ rows: p.rows.filter((r) => !rowHangs(r, p.inks)) })),
  );

  // Text area: shared by the pages of one size.
  const sizeKey = (p: PageContent) => `${Math.round(p.width)}x${Math.round(p.height)}`;
  interface Area {
    L: number;
    R: number;
    T: number;
    B: number;
    /** Where the text of a full page ends. */
    end: number;
  }
  const areas = new Map<string, Area>();
  // The lines each size's left and right are measured on, and its width.
  const measured = new Map<string, { lines: number; W: number }>();
  for (const key of new Set(pages.map(sizeKey))) {
    const group = pages.filter((p) => sizeKey(p) === key);
    const W = group[0].width;
    const H = group[0].height;
    const lefts: number[] = [];
    const rights: number[] = [];
    const tops: number[] = [];
    const bottoms: number[] = [];
    for (const p of group) {
      const rows = p.rows;
      const tables = (zonesOf.get(p.index) ?? []).map((z) => z.box);
      const figures = (figuresOf.get(p.index) ?? []).map((z) => z.box);
      for (const r of rows) {
        const free = r.words.filter((w) => !zoned.has(w));
        if (!free.length) continue;
        lefts.push(Math.min(...free.map((w) => w.x0)));
        rights.push(Math.max(...free.map((w) => w.x1)));
      }
      for (const g of tables) {
        lefts.push(g.x0);
        rights.push(g.x1);
      }
      const boxes = [
        ...rows.map((r) => ({
          y0: textTop(r.y, r.size),
          y1: textBottom(r.y, r.size, ROW_DESCENT_EM),
        })),
        ...tables,
        ...figures,
        ...p.pictures.filter((x) => !x.behind),
      ];
      if (boxes.length) {
        tops.push(Math.min(...boxes.map((b) => b.y0)));
        bottoms.push(H - Math.max(...boxes.map((b) => b.y1)));
      }
    }
    const ends = bottoms.map((b) => H - b);
    const L = lefts.length
      ? Math.max(14, Math.min(0.18 * W, quantile(lefts, TEXT_LEFT_Q)))
      : 0.1 * W;
    const R = rights.length
      ? Math.min(W - 14, Math.max(0.82 * W, quantile(rights, 0.98)))
      : 0.9 * W;
    areas.set(key, {
      L,
      R,
      T: tops.length ? Math.max(14, Math.min(0.3 * H, Math.min(...tops))) : 0.08 * H,
      B: bottoms.length ? Math.max(14, Math.min(0.2 * H, Math.min(...bottoms) - 28)) : 0.06 * H,
      end: ends.length ? Math.max(0.75 * H, quantile(ends, 0.85)) : H,
    });
    measured.set(key, { lines: lefts.length, W });
  }
  // A size with too few lines to measure (a cover, a page of a figure turned) takes the margins
  // of the size measured on the most lines; one with none, a page of a picture alone, keeps its
  // own (a tenth of its width).
  const best = [...measured.entries()].sort((a, b) => b[1].lines - a[1].lines)[0];
  const ref = best && best[1].lines >= AREA_MIN_LINES ? areas.get(best[0]) : undefined;
  if (best && ref)
    for (const [key, m] of measured) {
      const area = areas.get(key);
      if (!area || m.lines === 0 || m.lines >= AREA_MIN_LINES) continue;
      const R = m.W - (best[1].W - ref.R);
      if (R - ref.L > 0.5 * m.W) areas.set(key, { ...area, L: ref.L, R });
    }
  const vocab = vocabularyOf(
    pages.flatMap((p) => p.rows.map((r) => r.words.map((w) => w.text))),
    pages.flatMap((p) => breakHeads(p.rows)),
  );
  const notes: Note[] = [];
  const loose = new Set<Word>();
  const ledger: GlyphLedger = { running: [], figures: [], figureWords: 0, dropped: [] };
  // Word numbers the lines only where its count is the PDF's: every page from its first value or
  // on from the page before, every line counted; then the lines are kept as printed.
  const keep =
    options.lines === "keep" &&
    numbered !== null &&
    numbered.restart !== null &&
    numbered.everyLine &&
    !numbered.furniture;
  let labelChars = 0;
  const gaps: number[] = [];
  // The right edges of the labels that stand left of their lines.
  const labelEnds: number[] = [];
  const keptPages = new Map<number, number>();
  const keptWords = new Set<Word>();
  // Word counts every line of a paragraph it numbers: the lines between the labels are kept too.
  if (keep && numbered)
    for (const [index, rows] of countedRows(numbered, read, taken)) {
      const labels = numbered.labels.get(index);
      for (const r of rows) for (const w of r.words) if (!labels?.has(w)) keptWords.add(w);
    }
  for (const [index, labels] of numbered?.labels ?? []) {
    for (const w of labels) labelChars += w.text.length;
    const ids = idsOfWords(index, [...labels]);
    if (keep) {
      ledger.lineNumbers ??= [];
      appendIds(ledger.lineNumbers, ids);
    } else for (const part of ids) ledger.dropped.push({ ...part, reason: "line-number" });
    const steps: number[] = [];
    let last: { y: number; value: number } | null = null;
    let top = Number.NaN;
    const page = read.find((p) => p.index === index);
    for (const row of page?.rows ?? []) {
      const k = row.words.findIndex((w) => labels.has(w));
      if (k < 0) continue;
      const value = Number(row.words[k].text);
      if (last && value > last.value) steps.push((row.y - last.y) / (value - last.value));
      if (Number.isNaN(top)) top = row.y;
      last = { y: row.y, value };
      const label = row.words[k];
      const next = k === 0 ? row.words[1] : row.words[k - 1];
      if (next) gaps.push(k === 0 ? next.x0 - label.x1 : label.x0 - next.x1);
      if (next && k === 0) labelEnds.push(label.x1);
    }
    // Word sets a line's baseline a pitch below the line before, the first one too: a pitch a
    // little under the PDF's ends the page's lines where the PDF does.
    const pitch = steps.length ? median(steps) : 0;
    const T = page ? (areas.get(sizeKey(page))?.T ?? 72) : 72;
    const fit = last && pitch > 0 ? (last.y - T) / (last.y - top + pitch) : 1;
    keptPages.set(index, pitch * Math.min(1, fit));
  }
  // Word sets its numbers `w:distance` left of the text margin, however far in the lines
  // start: labels left of their lines stand where the PDF prints them, or as near as Word lets
  // them when the margin is left of them; labels on the right, which Word sets on the left, keep
  // their white to the text. The margin is that of the pages that carry the labels, which a
  // cover of another size does not share.
  const labelled = pages.find((p) => numbered?.labels.has(p.index));
  const wordMargin = labelled ? (areas.get(sizeKey(labelled))?.L ?? 72) : 72;
  const lineNumbers: LineNumbers | null = numbered
    ? {
        pages: numbered.pages,
        restart: numbered.restart,
        countBy: numbered.countBy,
        everyLine: numbered.everyLine,
        furniture: numbered.furniture,
        failed: numbered.failed,
        kept: keep,
        count: [...numbered.labels.values()].reduce((n, s) => n + s.size, 0),
        distance: labelEnds.length
          ? Math.max(LN_DISTANCE_MIN, wordMargin - median(labelEnds))
          : gaps.length
            ? median(gaps)
            : 0,
      }
    : null;
  if (options.trace && lineNumbers) options.trace.lineNumbers = lineNumbers;
  const base = {
    body,
    headings,
    options,
    inCell: false,
    vocab,
    loose,
    notes,
    metrics,
    ledger,
    sides: found.sides,
    ...(chapterTitles.size ? { titles: chapterTitles } : {}),
    running: found.running,
    ...(keep ? { kept: { pages: keptPages, words: keptWords } } : {}),
  };
  if (options.trace)
    options.trace.areas = [...areas.values()].map(({ L, R, T, B }) => ({ L, R, T, B }));
  const main = pages.length ? areas.get(sizeKey(pages[0])) : undefined;
  const L0 = main?.L ?? 72;
  const R0 = main?.R ?? 523;

  const areaOf = (page: PageContent) =>
    areas.get(sizeKey(page)) ?? { L: L0, R: R0, T: 72, B: 72, end: page.height };
  // Where the text of a page starts: its lines' starts as the text area takes them.
  const textLeft = (page: PageContent) => {
    const lefts = page.rows.flatMap((r) => {
      const free = r.words.filter((w) => !zoned.has(w));
      return free.length ? [Math.min(...free.map((w) => w.x0))] : [];
    });
    return lefts.length ? quantile(lefts, TEXT_LEFT_Q) : 0;
  };
  // A table that runs to the foot of a page carries its columns to the next: the
  // lowest table zone of the page before, found before segmentation or, once that page is cut,
  // from its strips (stage B). The table goes on where it stood, or where the page's text moved
  // (mirrored margins). A caption or a line in a heading's type (not the table's own) at the top
  // of the next page closes the claim.
  const carry = (before: PageContent, page: PageContent, cut: PreparedPage | undefined) => {
    const area = areaOf(before);
    const stageB = cut ? stripZonesAtFoot(cut, area.end) : [];
    const last = [
      ...(zonesOf.get(before.index) ?? []).filter((z) => z.notes.length === 0),
      ...stageB,
    ].sort((a, b) => b.box.y1 - a.box.y1)[0];
    if (!last) return;
    const size = median(last.cells.flatMap((c) => c.lines.map((l) => l.row.size))) || 10;
    // Short of the foot, a table still runs on when nothing of the page's text stands under it:
    // its next rows did not fit.
    // Its first rows on the next page must not fit in the white it left (`carriedZone`).
    const under = before.rows.some((r) => r.y > last.box.y1 && r.words.some((w) => !zoned.has(w)));
    const short = last.box.y1 < area.end - PAGE_END * 1.2 * size;
    if (short && under) return;
    const room = short ? area.end - last.box.y1 : 0;
    const near = (a: number, b: number) => Math.abs(a - b) <= HEADING_SIZE_SHARE * b;
    const ends = (l: RegionLine) =>
      captionOf(l) !== null ||
      (!near(l.row.size, size) && headings.some((h) => near(h.size, l.row.size)));
    const zones = zonesOf.get(page.index) ?? [];
    const held = [
      ...zones,
      ...(figuresOf.get(page.index) ?? []),
      ...(contentsOf.get(page.index) ?? []),
    ].map((z) => z.box);
    const shift = textLeft(page) - textLeft(before);
    const rejected = rejectsFor(options.trace, page.index);
    const zone =
      carriedZone(last, page, page.rows, zoned, { held, rejected, room, ends }) ??
      (shift !== 0
        ? carriedZone(last, page, page.rows, zoned, { held, shift, rejected, room, ends })
        : null);
    if (!zone || held.some((b) => overlaps(b, zone.box))) return;
    const added: Word[] = [];
    for (const row of page.rows)
      for (const w of row.words)
        if (!zoned.has(w) && inZone(w, zone.box)) {
          zoned.add(w);
          added.push(w);
        }
    carried.set(page.index, { zones, words: added });
    zonesOf.set(page.index, [...zones, ...withNotes([zone], page.rows, zoned)]);
  };
  // What each carry changed, to undo it when the pages after a page are cut again.
  const carried = new Map<number, { zones: TableZone[]; words: Word[] }>();
  const uncarry = (index: number) => {
    const done = carried.get(index);
    if (!done) return;
    zonesOf.set(index, done.zones);
    for (const w of done.words) zoned.delete(w);
    carried.delete(index);
    if (options.trace?.rejected)
      options.trace.rejected = options.trace.rejected.filter(
        (b) => !(b.page === index && b.stage === "carried"),
      );
  };
  // The strip segmenter cuts every page first: whether the tags give the reading order is
  // decided on the lines of all regions of the document, notes are tied to their marks across
  // pages, and slugs are found over the whole document. Pages are cut in order, so that a table
  // of stage B at the foot of one carries to the next before that one is cut.
  // The document's gutters are those seen between columns on
  // RUNNING_RULE_MIN pages or more; a page cut before one of them was known, with a strip of a
  // table's there, is cut again, and so are the pages after it (the tables they carry may change).
  const prepared = new Map<PageContent, PreparedPage>();
  const gutters: Gutter[] = [];
  const { marks } = found;
  const atGutter = (cut: PreparedPage, list: readonly Gutter[]) =>
    cut.seg.regions.some((r) =>
      (r.strips ?? []).some((s) =>
        list.some((g) => withinGutter(g, { x0: s.x0, x1: s.x1, em: r.scale.em })),
      ),
    );
  for (let k = 0; k < pages.length; k++) {
    const page = pages[k];
    const before = pages[k - 1];
    // A scanned page that recognised text replaces is laid out from that text: it takes no table
    // over the break, and gives none.
    const replaced = (p: PageContent) => p.scanned && Boolean(options.ocr?.get(p.index));
    if (replaced(page)) continue;
    if (before && before.index === page.index - 1 && !replaced(before))
      carry(before, page, prepared.get(before));
    const area = areaOf(page);
    const cut = preparePage(
      page,
      area.L,
      area.R,
      { ...base, page },
      zonesOf.get(page.index) ?? [],
      zoned,
      figuresOf.get(page.index) ?? [],
      contentsOf.get(page.index) ?? [],
      gutters,
      marks,
    );
    prepared.set(page, cut);
    const found = newGutters(
      cut.seg.gutters,
      [...prepared.values()].map((p) => p.seg.gutters),
      gutters,
    );
    if (found.length === 0) continue;
    gutters.push(...found);
    const again = pages.findIndex((p, j) => {
      const done = j <= k ? prepared.get(p) : undefined;
      return done !== undefined && atGutter(done, found);
    });
    if (again < 0) continue;
    for (let j = k; j >= again; j--) uncarry(pages[j].index);
    for (let j = again; j <= k; j++) prepared.delete(pages[j]);
    k = again - 1;
  }
  const rejects = (page: PageContent) => rejectsFor(options.trace, page.index);
  for (const [page, cut] of prepared) {
    const sink = rejects(page);
    if (sink) for (const b of cut.refused) sink(b);
  }
  const tags = prepared.size > 0 && trustTags(prepared.values());
  const notePages = prepareNotes(prepared, body);
  const notesOf = new Map(notePages.map((p) => [p.page, p]));
  const asides = new Map([...prepared].map(([page, p]) => [page, p.asides]));
  if (options.running !== "text") {
    // The asides of the pages around count towards a slug, outside their running lines.
    const nearAsides = around.map((cp) => {
      const page = {
        ...cp,
        rows: cp.rows
          .map((r) => ({ ...r, words: r.words.filter((w) => !nearTaken.has(w)) }))
          .filter((r) => r.words.length > 0),
      };
      const { L, R } = areaOf(page);
      return classifyAsides(page, rowSegments(page, new Set()), metrics, L, R);
    });
    markSlugs([...asides.values(), ...nearAsides], asides.size + nearAsides.length);
  }

  let out: PageBlocks[] = [];
  const readOf = new Map(read.map((p) => [p.index, p]));
  const margin: number[] = [];
  const looseNotes: number[] = [];
  for (const page of pages) {
    const area = areaOf(page);
    const ocr = options.ocr?.get(page.index);
    let blocks: Block[];
    if (page.scanned && ocr) {
      blocks = ocrBlocks(ocr, body);
      const words = [...page.rows, ...page.turned].flatMap((r) => r.words);
      for (const part of idsOfWords(page.index, words))
        ledger.dropped.push({ ...part, reason: "ocr-replaced" });
    } else
      blocks = pageBlocks(
        page,
        area.L,
        area.R,
        {
          ...base,
          page,
          trace: tracePage(options.trace, page.index),
          // Classed on the page as read: a bill's line numbers make its lines full ones. Recognised
          // text is no front page: its sizes and places are the recogniser's, not set type's.
          front:
            !(page.ocrLayer || page.recognized) &&
            isFrontPage(readOf.get(page.index) ?? page, body, area.R - area.L),
        },
        prepared.get(page) as PreparedPage,
        notesOf.get(page) as NotePage,
        asides.get(page) ?? [],
        tags,
      );
    // Where the page's text starts below the top margin.
    const first = blocks.find((b) => !(b.t === "image" && b.float));
    const firstRow = page.rows[0];
    if (first && first.t === "p" && firstRow && !ocr) {
      const drop = textTop(firstRow.y, firstRow.size) - area.T;
      if (drop > 3) first.before = Math.min(0.5 * page.height, drop);
    }
    const lowest = Math.max(
      0,
      ...page.rows.map((r) => textBottom(r.y, r.size, ROW_DESCENT_EM)),
      ...page.pictures.filter((p) => !p.behind).map((p) => p.y1),
      ...(figuresOf.get(page.index) ?? []).map((z) => z.box.y1),
    );
    const full = !page.scanned && lowest > area.end - 3.2 * Math.max(9, body.size);
    if (page.rows.some((r) => r.words.some((w) => loose.has(w)))) looseNotes.push(page.index);
    out.push({
      index: page.index,
      lastIndex: page.index,
      width: page.width,
      height: page.height,
      blocks,
      full,
      textTop: area.T,
      textEnd: area.end,
      margins: { left: area.L, right: page.width - area.R, top: area.T, bottom: area.B },
    });
  }
  // Word restarts or counts on the numbers page by page: every page with kept lines starts a page,
  // and each of its columns holds its own lines.
  if (keep)
    for (const [k, page] of out.entries()) {
      const first = page.blocks[0];
      if (k > 0 && keptPages.has(page.index) && first && first.t !== "columns")
        first.pageBreak = true;
      if (!keptPages.has(page.index)) continue;
      // A line of a point, out of the count, carries the break: Word sets the break on a line of
      // its own, LibreOffice moves the whole paragraph.
      for (const b of page.blocks)
        if (b.t === "columns")
          for (const col of b.cols.slice(1))
            col.unshift({ ...blankParagraph(), columnBreak: true, exact: 1 });
    }
  prefixedItems(out);
  // The document's numbering as its sections will hold it: the contents lists' printed numbers
  // are read through it.
  const runs =
    options.running === "word" && (running.top.length || running.bottom.length)
      ? sectionRuns(
          around.length ? numberingWithin(vetted.numbering, all) : vetted.numbering,
          pages[0]?.index ?? 0,
        )
      : [];
  // The entries of the contents lists confirmed by the paragraphs they name are outline items for
  // the headings; their bookmarks are written once the pages are joined.
  const confirmed = confirmContents(out, (index) => numberAt(runs, index));
  const contents = confirmed.flatMap((c) =>
    c.entry.toc
      ? [
          {
            title: c.entry.toc.title,
            level: c.entry.toc.level,
            p: c.target as Paragraph,
            page: c.page,
          },
        ]
      : [],
  );
  const named = assignHeadings({ pages: out, body, outline, contents });
  const joined = options.joinPages
    ? joinTables(out)
    : { pages: out, repeats: 0, removed: [], parts: [] };
  for (const part of joined.removed) ledger.dropped.push({ ...part, reason: "repeated-head" });
  // Z9: the parts of each joined table have one lattice of columns.
  if (options.trace) {
    options.trace.joins = joined.parts.length;
    for (const { page, parts } of joined.parts) {
      const t = options.trace.pages.find((p) => p.index === page);
      t?.invariants.push(...checkJoined(parts).map((v) => `${v.invariant} ${v.message}`));
    }
  }
  out = joined.pages;
  restoreNotes(out, notes, looseNotes);
  if (options.joinPages) {
    const join = { vocab, dehyphenate: options.dehyphenate };
    // Past figures and tables with their captions too, which the PDF sets where they fit.
    const past = { ...join, floats: true };
    // Kept lines are joined over no column and no page: Word's count is the PDF's page by page.
    const keptOn = (index: number) => keep && keptPages.has(index);
    for (const page of out) if (!keptOn(page.index)) joinAroundFloats(page.blocks, join);
    for (const [i, page] of out.entries()) {
      for (const b of page.blocks) {
        if (b.t !== "columns" || keptOn(page.index)) continue;
        for (let c = 1; c < b.cols.length; c++) joinAcross(b.cols[c - 1], b.cols[c], past);
      }
      // The page the text goes on on: the next, or the one after a page of floats alone (figures
      // and tables with their captions).
      const on = (k: number) => {
        const p = out[k];
        const after = out[k + 1];
        if (!p || p.index !== out[k - 1].lastIndex + 1 || keptOn(p.index)) return -1;
        if (!onlyFloats(p.blocks) || after?.index !== p.lastIndex + 1 || keptOn(after.index))
          return k;
        return k + 1;
      };
      const opensOf = (p: PageBlocks) => {
        const first = p.blocks[0];
        return first?.t === "columns" ? first.cols[0] : p.blocks;
      };
      let k = keptOn(page.index) ? -1 : on(i + 1);
      if (k < 0) continue;
      const last = page.blocks[page.blocks.length - 1];
      const ends = last?.t === "columns" ? last.cols[last.cols.length - 1] : page.blocks;
      const opens = opensOf(out[k]);
      let joined = page.full && joinAcross(ends, opens, past);
      const item = joined ? null : itemGoesOn(ends, opens, body);
      if (item) joinAcross([item], opens, join);
      // The text of that page went into this one's paragraph and floats alone are left there:
      // the paragraph goes on where that page's text did.
      while (joined && out[k].full && onlyFloats(out[k].blocks)) {
        k = on(k + 1);
        joined = k >= 0 && joinAcross(ends, opensOf(out[k]), past);
      }
    }
  }

  // Odd and even pages may carry different running lines.
  const total = pages.length ? Math.max(...pages.map((p) => p.index + 1)) : 0;
  const whole = (g: Candidate[]) => seenAs.get(g) ?? g;
  const seenTotal = Math.max(total, ...both.map((p) => p.index + 1));
  const parity = (groups: Candidate[][], odd: boolean) =>
    groups.filter((g) => {
      const seen = whole(g);
      const hits = seen.filter((c) => (c.page.index % 2 === 0) === odd).length;
      return hits >= 0.75 * seen.length || (hits >= 0.25 * seen.length && hits > 0);
    });
  let header: RunningLine | null = null;
  let footer: RunningLine | null = null;
  let evenHeader: RunningLine | null = null;
  let evenFooter: RunningLine | null = null;
  let firstHeader: RunningLine | null = null;
  let firstFooter: RunningLine | null = null;
  let titlePage = false;
  let front: DocumentBlocks["front"] = null;
  let numbering: NumberingRun[] = [];
  const shown = new Set<Candidate>();
  // Pieces written as running titles (`titleSlots`), and their words.
  const pieceTitled = new Set<Candidate>();
  const titleWords = new Set<Word>();
  // Glyphs of the numbers left out of a printer's line, by line.
  const left = new Map<Candidate, Set<number>>();
  // A line the PDF marks on its first page alone goes into the first page's parts.
  const firstOnly = (g: Candidate[]) => all.length > 1 && g.every((c) => c.order === 0);
  // …and a line it marks on its last page alone into the parts of that page.
  const lastOnly = (g: Candidate[]) => all.length > 1 && g.every((c) => c.order === all.length - 1);
  const spans: PageSpan[] = [];
  if (options.running === "word" && (running.top.length || running.bottom.length)) {
    const ctx = {
      body,
      headings,
      options,
      inCell: true,
      vocab,
      loose,
      notes,
      metrics,
      ledger,
      sides: found.sides,
      running: found.running,
    };
    const write = (groups: Written[], side: "top" | "bottom") => {
      const made = runningLine(groups, side, L0, R0, seenTotal, ctx, vetted.numbering);
      for (const w of made.written)
        for (const c of w.g) {
          if (!w.title) shown.add(c);
          else {
            pieceTitled.add(c);
            for (const x of c.words) titleWords.add(x);
          }
        }
      for (const [c, ids] of made.left) left.set(c, ids);
      return made;
    };
    // The lines a part prints: over the document, or over the pages of `span` (first and last
    // index) with every page of the line among them.
    const select = (
      side: "top" | "bottom",
      odd: boolean,
      span?: readonly [number, number],
    ): Written[] => {
      const here = (c: Candidate) => (c.page.index % 2 === 0) === odd;
      const inside = (index: number) => !span || (index >= span[0] && index <= span[1]);
      return (
        parity(
          running[side].filter((g) => !firstOnly(g) && !lastOnly(g) && !chapterRows.has(g)),
          odd,
        )
          // On most of the pages it would be printed on, or its name would head other chapters.
          .filter((g) => {
            if (!g.every((c) => inside(c.page.index))) return false;
            const seen = whole(g).filter((c) => inside(c.page.index));
            const own = seen.filter(here).length >= 0.75 * seen.length;
            const of = both.filter(
              (p) => inside(p.index) && (!own || (p.index % 2 === 0) === odd),
            ).length;
            return (
              new Set((own ? seen.filter(here) : seen).map((c) => c.page.index)).size >= 0.6 * of
            );
          })
          .flatMap((g): Written[] => {
            // The part prints the line as its own pages carry it, one page of them too (a line
            // set left on even pages and right on odd ones).
            const same = g.filter(here);
            const line = same.length > 0 ? same : g;
            const seen = whole(g);
            const seenSame = seen.filter(here);
            const seenLine = seenSame.length > 1 ? seenSame : seen;
            // A line that changes from page to page cannot be one Word header: it is only removed,
            // or, a printer's line, written with what its pages have in common.
            if (new Set(seenLine.map((c) => c.text)).size === 1)
              return [{ g: line, common: false }];
            if (vetted.printers.has(g))
              return PRINTER_LINES === "common" ? [{ g: line, common: true, all: seen }] : [];
            // The numbers count on the pages of the whole line: a parity alone may hold one page
            // of a run.
            if (fitsAll(lineFields(seen, seenTotal)))
              return [{ g: line, common: false, all: seen }];
            return fitsAll(lineFields(seenLine, seenTotal)) ? [{ g: line, common: false }] : [];
          })
      );
    };
    // The same text on the other side of the page is a different line too.
    const keys = (side: "top" | "bottom", odd: boolean) =>
      parity(
        running[side].filter((g) => !firstOnly(g) && !lastOnly(g) && !chapterRows.has(g)),
        odd,
      )
        .map((g) => {
          const xs = whole(g)
            .filter((c) => (c.page.index % 2 === 0) === odd)
            .map((c) => c.words[0].x0);
          return `${g[0].key}@${Math.round(median(xs) / 40)}`;
        })
        .join("\n");
    const split =
      both.length > 3 &&
      (keys("top", true) !== keys("top", false) || keys("bottom", true) !== keys("bottom", false));
    const chosen = new Map<string, Written[]>();
    for (const side of ["top", "bottom"] as const)
      for (const odd of split ? [true, false] : [true])
        chosen.set(`${side} ${odd}`, select(side, odd));
    // Running titles: the pieces of lines no part prints and the rests beside the running lines
    // that come back (`beside`), by the place a part prints them in.
    const inParts = new Set([...chosen.values()].flat().flatMap((w) => w.g));
    const pieces: Array<{ c: Candidate; side: "top" | "bottom" }> = [];
    for (const side of ["top", "bottom"] as const)
      for (const g of running[side])
        if (!firstOnly(g) && !lastOnly(g) && !chapterRows.has(g) && !g.some((c) => inParts.has(c)))
          for (const c of g) pieces.push({ c, side });
    const seenRest = new Set<Word>();
    for (const key of beside.keys())
      for (const words of rest.get(key) ?? []) {
        const by = restBy.get(words);
        if (!by || seenRest.has(words[0])) continue;
        seenRest.add(words[0]);
        for (const seg of segments(by.c.row, words)) {
          const text = rowText(seg.words);
          const c: Candidate = {
            ...by.c,
            words: seg.words,
            text,
            key: runningKey(text),
            marked: false,
          };
          pieces.push({ c, side: by.side });
        }
      }
    const heads = pieces.length ? headingRefs(out) : [];
    for (const slot of titleSlots(pieces, split)) {
      const printedOn = all.filter((p) => !split || (p.index % 2 === 0) === slot.odd).length;
      if (slot.list.length < RUN_FIELD_PAGES * printedOn) continue;
      const own = chosen.get(`${slot.side} ${slot.odd}`) ?? [];
      // In the order of the part's lines, top to bottom.
      const add = (w: Written) => {
        const at = own.findIndex((x) => x.g[0].row.y > w.g[0].row.y);
        own.splice(at < 0 ? own.length : at, 0, w);
      };
      // One text on every page is a line like any other, whatever heading it equals.
      const field =
        new Set(slot.list.map((c) => c.text)).size > 1 ? titleField(slot.list, heads) : null;
      if (field) {
        for (const p of field.named) p.runningTitle = true;
        add({
          g: slot.list.filter((c) => field.matched.has(c)),
          common: false,
          title: { field: field.code },
        });
        continue;
      }
      // A text the place holds on most of its pages (the report's title, on some pages with the
      // country after it) is written as text; the pages that hold another are left out.
      const texts = new Map<string, Candidate[]>();
      for (const c of slot.list) texts.set(c.text, [...(texts.get(c.text) ?? []), c]);
      const most = [...texts.values()].sort((a, b) => b.length - a.length)[0];
      if (
        most.length >= RUN_TITLE_SHARE * slot.list.length &&
        most.length >= RUN_TITLE_PAGES * printedOn
      )
        add({ g: most, common: false, title: { field: null } });
    }
    const make = (side: "top" | "bottom", odd: boolean) =>
      write(chosen.get(`${side} ${odd}`) ?? [], side);
    const ht = make("top", true);
    const fb = make("bottom", true);
    header = ht.line;
    footer = fb.line;
    const eh = split ? make("top", false) : null;
    const ef = split ? make("bottom", false) : null;
    evenHeader = eh?.line ?? null;
    evenFooter = ef?.line ?? null;
    numbering = runs;
    // The group a written line is a piece of, as found on the pages laid out (`written` may hold
    // one parity's pages of it); a running title's pieces are their own.
    const groupOf = (side: "top" | "bottom", w: Written) =>
      (w.title ? undefined : running[side].find((g) => g.includes(w.g[0]))) ?? w.g;
    const carries = (side: "top" | "bottom", w: Written, from: number, to: number) =>
      groupOf(side, w).some((c) => c.page.index >= from && c.page.index <= to);
    const places = (split ? [true, false] : [true]).flatMap((odd) =>
      (["top", "bottom"] as const).map((side) => ({ side, odd, key: `${side} ${odd}` })),
    );
    // Lines of their own, page by page: those of a numbering run that no part of the document
    // prints (front matter numbered at the foot before a body numbered in the head), a chapter's
    // title at the head of its pages (`findTitleRuns`), and a line the PDF marks on the last page
    // alone. Pages in a row with the same lines of their own have parts of their own: those lines,
    // and the document's lines the pages carry.
    const inMain = new Set(
      places.flatMap(({ side, key }) => (chosen.get(key) ?? []).map((w) => groupOf(side, w))),
    );
    const extra = new Map<number, Map<string, Written[]>>();
    const apart = new Map<number, string>();
    const addOwn = (index: number, key: string, ws: Written[]) => {
      if (ws.length === 0) return;
      const at = extra.get(index) ?? new Map<string, Written[]>();
      at.set(key, [...(at.get(key) ?? []), ...ws]);
      extra.set(index, at);
    };
    const indexes = all.map((p) => p.index);
    // The runs as the sections hold them; where they hold Word's own numbering and no run, as the
    // lines that count them were found, from the first page that prints a number (eu-pub-254a1913:
    // `EN 5 EN` from page 5 to 12 of 14, which Word's count from 1 numbers alike).
    const seenRuns = runs.length
      ? runs
      : around.length
        ? numberingWithin(vetted.numbering, all)
        : vetted.numbering;
    for (const [k, r] of seenRuns.entries()) {
      const next = seenRuns[k + 1]?.from ?? Number.POSITIVE_INFINITY;
      const idx = indexes.filter((i) => i >= r.from && i < next);
      if (idx.length === 0) continue;
      for (const { side, odd, key } of places) {
        const mine = select(side, odd, [idx[0], idx[idx.length - 1]]).filter(
          (w) => !inMain.has(groupOf(side, w)),
        );
        // Up to the last page that carries one of them: the pages after it print none.
        const end = Math.max(
          ...mine.flatMap((w) => groupOf(side, w).map((c) => c.page.index)),
          Number.NEGATIVE_INFINITY,
        );
        for (const i of idx) if (i <= end) addOwn(i, key, mine);
      }
      // A numbering run on whose pages a line of the document's parts is not printed (roman
      // front matter with the mark of the head alone) has parts of its own too.
      const lacks = places.some(({ side, key }) =>
        (chosen.get(key) ?? []).some((w) => !carries(side, w, idx[0], idx[idx.length - 1])),
      );
      if (seenRuns.length > 1 && lacks) for (const i of idx) apart.set(i, `run ${k}`);
    }
    for (const g of running.top)
      if (chapterRows.has(g)) {
        const w: Written = { g, common: false };
        for (const c of g)
          for (const { side, key } of places) if (side === "top") addOwn(c.page.index, key, [w]);
      }
    // A chapter's title on the last page alone is in that page's parts already (above).
    const last = indexes[indexes.length - 1] ?? 0;
    for (const { side, key } of places)
      addOwn(
        last,
        key,
        running[side]
          .filter((g) => lastOnly(g) && !chapterRows.has(g))
          .flatMap((g) => g.map((c) => ({ g: [c], common: false }))),
      );
    // A page that a table joined to the page before it is printed with that page: its lines of
    // their own are that page's too.
    const printed = out.map((p) => p.index);
    const reach = (k: number) =>
      indexes.filter((i) => i >= printed[k] && (k + 1 >= printed.length || i < printed[k + 1]));
    for (const [k, at] of printed.entries())
      for (const i of reach(k)) {
        if (i === at) continue;
        for (const [key, ws] of extra.get(i) ?? [])
          addOwn(
            at,
            key,
            ws.filter((w) => !extra.get(at)?.get(key)?.includes(w)),
          );
      }
    const ids = new Map<Written, number>();
    const signature = (index: number) =>
      [
        ...[...(extra.get(index) ?? new Map<string, Written[]>())].map(
          ([key, ws]) => `${key}:${ws.map((w) => ids.get(w) ?? ids.set(w, ids.size).size - 1)}`,
        ),
        ...(apart.has(index) ? [apart.get(index)] : []),
      ]
        .sort()
        .join("|");
    const byPlace = (a: Written, b: Written) => a.g[0].row.y - b.g[0].row.y;
    // The pages before the first numbering run print no number.
    const firstRun = numbering[0]?.from ?? 0;
    const madeOf = new Map<PageSpan, Map<string, { written: Written[] }>>();
    for (let k = 0; k < printed.length; ) {
      const sig = signature(printed[k]);
      let e = k;
      while (e + 1 < printed.length && signature(printed[e + 1]) === sig) e++;
      const from = printed[k];
      const to = reach(e).at(-1) ?? printed[e];
      k = e + 1;
      if (!sig) continue;
      const mine = extra.get(from) ?? new Map<string, Written[]>();
      const made = new Map<string, ReturnType<typeof write>>();
      for (const { side, key } of places) {
        const carried = (chosen.get(key) ?? []).filter((w) => carries(side, w, from, to));
        made.set(key, write([...carried, ...(mine.get(key) ?? [])].sort(byPlace), side));
      }
      const line = (key: string) => {
        const l = made.get(key)?.line ?? null;
        return from < firstRun ? unnumbered(l) : l;
      };
      const span: PageSpan = {
        from,
        to,
        header: line("top true"),
        footer: line("bottom true"),
        evenHeader: line("top false"),
        evenFooter: line("bottom false"),
      };
      spans.push(span);
      madeOf.set(span, made);
    }
    // The lines of the parts in force on the first page.
    const firstIndex = all[0]?.index ?? 0;
    const firstSpan = spans.find((s) => s.from <= firstIndex && firstIndex <= s.to);
    const firstMade = firstSpan ? madeOf.get(firstSpan) : undefined;
    const atFirst = {
      top: firstMade?.get("top true") ?? ht,
      bottom: firstMade?.get("bottom true") ?? fb,
    };
    const firstOwn = [...running.top, ...running.bottom].some(firstOnly);
    // Whether the first page carries a written line: its group does.
    const onFirstPage = (side: "top" | "bottom", w: Written) =>
      groupOf(side, w).some((c) => c.order === 0);
    // A line that the first page does not carry (a head over every page but the first) gives it
    // parts of its own too.
    const lacks =
      atFirst.top.written.some((w) => !onFirstPage("top", w)) ||
      atFirst.bottom.written.some((w) => !onFirstPage("bottom", w));
    if (firstOwn || lacks) {
      // The first page's parts hold its own lines and the running lines it carries too: none, a
      // first page without running lines has empty parts. A chapter's title on the first page
      // alone is among the lines its span's parts carry.
      const onFirst = (side: "top" | "bottom", made: { written: Written[] }) =>
        [
          // Each piece apart: two pieces of one key on the first page are two lines of its parts.
          ...running[side]
            .filter((g) => firstOnly(g) && !chapterRows.has(g))
            .flatMap((g) => g.map((c) => ({ g: [c], common: false }))),
          ...made.written.filter((w) => onFirstPage(side, w)),
        ].sort((a, b) => a.g[0].row.y - b.g[0].row.y);
      firstHeader = write(onFirst("top", atFirst.top), "top").line;
      firstFooter = write(onFirst("bottom", atFirst.bottom), "bottom").line;
      titlePage = true;
    } else
      titlePage = ![...running.top, ...running.bottom].some((g) =>
        g.some((c) => c.page.index === all[0]?.index),
      );
    // The pages before the first numbering run print no number: their parts hold the lines
    // they carry, without the page field.
    const from = numbering[0]?.from ?? 0;
    if (from > (pages[0]?.index ?? 0)) {
      // A line is on a front page when its group is (`written` holds one parity's pages of it).
      const frontOf = (
        made: { written: Written[] } | null,
        side: "top" | "bottom",
        odd: boolean | null,
      ) => {
        if (!made) return null;
        const before = (c: Candidate) =>
          c.page.index < from &&
          (c.order > 0 || !titlePage) &&
          (odd === null || (c.page.index % 2 === 0) === odd);
        const carried = made.written.filter((w) =>
          (running[side].find((g) => g.includes(w.g[0])) ?? w.g).some(before),
        );
        return unnumbered(write(carried, side).line);
      };
      front = {
        header: frontOf(ht, "top", split ? true : null),
        footer: frontOf(fb, "bottom", split ? true : null),
        evenHeader: frontOf(eh, "top", false),
        evenFooter: frontOf(ef, "bottom", false),
      };
    }
  }

  let moved = 0;
  const dropped = new Map<string, string>();
  for (const g of [...running.top, ...running.bottom]) {
    if (g.some((c) => shown.has(c))) {
      moved += g.reduce((n, c) => n + charsIn(c.words) - (left.get(c)?.size ?? 0), 0);
      // A printer's line with numbers left out is reported page by page: those numbers are in no
      // part.
      for (const c of g) if (left.has(c)) dropped.set(c.text.toLowerCase(), c.text);
    } else if (options.running === "word")
      for (const c of g) if (!pieceTitled.has(c)) dropped.set(c.text.toLowerCase(), c.text);
  }
  for (const c of pieceTitled) moved += charsIn(c.words);
  if (options.running === "word")
    for (const [key, text] of beside)
      if (!(rest.get(key) ?? []).every((ws) => ws.every((w) => titleWords.has(w))))
        dropped.set(key, text);

  // Where the glyphs of the running lines went: a group is in the Word header or footer when one
  // of its lines is (as `moved` counts it), otherwise it is left out.
  for (const side of ["top", "bottom"] as const)
    for (const g of running[side])
      options.trace?.running.push({
        side,
        inWord: g.some((c) => shown.has(c) || pieceTitled.has(c)),
        lines: g.map((c) => ({ page: c.page.index, y: c.row.y, text: c.text, words: c.words })),
      });
  for (const g of [...running.top, ...running.bottom]) {
    const inWord = g.some((c) => shown.has(c));
    for (const c of g) {
      const ids = idsOfWords(c.page.index, c.words);
      const out = left.get(c);
      if (pieceTitled.has(c)) appendIds(ledger.running, ids);
      else if (inWord && out) {
        for (const part of ids) {
          const kept = part.ids.filter((id) => !out.has(id));
          const gone = part.ids.filter((id) => out.has(id));
          if (kept.length) appendIds(ledger.running, [{ page: part.page, ids: kept }]);
          if (gone.length)
            ledger.dropped.push({ page: part.page, ids: gone, reason: "running-varies" });
        }
      } else if (inWord) appendIds(ledger.running, ids);
      else for (const part of ids) ledger.dropped.push({ ...part, reason: "running-removed" });
    }
  }
  // Slugs follow the running lines: once in the footer, or left out.
  const slugs = [...asides.values()].flat().filter((a) => a.role === "slug");
  if (slugs.length && options.running === "word") {
    for (const a of slugs) appendIds(ledger.running, idsOfWords(a.page, a.words));
    const line = sideParagraph(slugs[0].page, slugs[0].words, body);
    line.glyphIds = [];
    line.before = 0;
    footer = {
      blocks: [...(footer?.blocks ?? []), line],
      offset: footer?.offset ?? SLUG_FOOTER_PT,
    };
    if (evenFooter) evenFooter = { ...evenFooter, blocks: [...evenFooter.blocks, line] };
  } else
    for (const a of slugs) {
      for (const part of idsOfWords(a.page, a.words))
        ledger.dropped.push({ ...part, reason: "running-removed" });
      if (!margin.includes(a.page)) margin.push(a.page);
    }
  margin.sort((a, b) => a - b);

  // A row cut into several running pieces lists what is left beside them once per piece.
  const titled = new Set<Word>();
  for (const key of beside.keys())
    for (const words of rest.get(key) ?? []) {
      const fresh = words.filter((w) => !titled.has(w));
      for (const w of fresh) titled.add(w);
      const page = restPage.get(words) ?? -1;
      // Those written as a running title are in the part.
      appendIds(
        ledger.running,
        idsOfWords(
          page,
          fresh.filter((w) => titleWords.has(w)),
        ),
      );
      const gone = fresh.filter((w) => !titleWords.has(w));
      for (const part of idsOfWords(page, gone))
        ledger.dropped.push({ ...part, reason: "running-title" });
    }

  // The entries of the contents lists led to the paragraphs they name.
  markContents(out, confirmed);

  return {
    pages: out,
    body,
    headings: named.headings,
    title: named.title,
    notes,
    looseNotes,
    margins: {
      left: L0,
      right: (pages[0]?.width ?? 595) - R0,
      top: main?.T ?? 72,
      bottom: main?.B ?? 72,
    },
    header,
    footer,
    evenHeader,
    evenFooter,
    firstHeader,
    firstFooter,
    titlePage,
    front,
    ...(spans.length ? { spans } : {}),
    numbering,
    hyphenated: isHyphenated(pages),
    read: all.reduce((n, p) => n + p.chars, 0) - found.labelChars - labelChars,
    moved,
    repeats: joined.repeats,
    dropped: [...dropped.values()],
    margin,
    lineNumbers,
    metrics,
    ledger,
    omitted: found.omitted,
    ...(eastAsia ? { eastAsia } : {}),
  };
}

/* ------------------------------------------------------------------ *
 * Plain text of blocks (preview and word counts)
 * ------------------------------------------------------------------ */

/** The text of runs: a formula's linear text, a tab as a tab, a break as a new line. */
export function runsText(runs: readonly Run[]): string {
  let out = "";
  for (const r of runs)
    for (const s of runsOf(r))
      out +=
        s.t === "text" || s.t === "note"
          ? s.text
          : s.t === "tab"
            ? "\t"
            : s.t === "picture"
              ? ""
              : "\n";
  return out;
}

export function blockText(block: Block): string {
  if (block.t === "p") {
    const text = runsText(block.runs);
    if (block.list) return `${"  ".repeat(block.list.level)}${block.list.marker} ${text}`;
    return text;
  }
  if (block.t === "table")
    return block.rows
      .map((r) =>
        r.cells
          .filter((c) => c.rowSpan > 0)
          .map((c) => c.blocks.map(blockText).join(" ").replace(/\s+/g, " ").trim())
          .join("\t"),
      )
      .join("\n");
  if (block.t === "columns") return block.cols.map((c) => c.map(blockText).join("\n")).join("\n");
  return "";
}
