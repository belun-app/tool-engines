/**
 * Reads a .docx into a document model with every property resolved: styles (based-on chains,
 * toggles, table styles), numbering, theme fonts, sections, headers and footers, footnotes,
 * tables, pictures and text boxes. Page layout is in _docx-layout.ts.
 *
 * All lengths are in points. Nothing here needs a DOM; inflating the ZIP parts is injected.
 */
import { hasRtl } from "./_bidi.js";
import {
  linearAccent,
  linearFence,
  linearFrac,
  linearGrid,
  linearNary,
  linearRoot,
  linearRun,
  linearScript,
} from "./_math-linear.js";
import { type XmlNode, child, childrenOf, find, findAll, parseXml } from "./_xml.js";

export type Inflate = (data: Uint8Array) => Promise<Uint8Array>;

/* ------------------------------------------------------------------ model */

export interface RunProps {
  /** Font for ASCII characters and for everything else (Word keeps them apart). */
  ascii: string;
  other: string;
  size: number;
  bold: boolean;
  italic: boolean;
  underline: "" | "single" | "double" | "thick" | "dotted" | "dash";
  strike: boolean;
  color: string;
  /** Background colour (highlight or run shading). */
  back: string;
  vert: "base" | "super" | "sub";
  caps: boolean;
  smallCaps: boolean;
  hidden: boolean;
  /** Extra space after every character. */
  spacing: number;
  raise: number;
  /** Horizontal scale of the letters, 1 = 100 %. */
  scale: number;
  /** Marked as right-to-left: spaces and punctuation of the run go with the letters. */
  rtl: boolean;
}

export interface Border {
  width: number;
  color: string;
  style: "solid" | "dashed" | "dotted" | "double";
  space: number;
}

export interface TabStop {
  pos: number;
  align: "left" | "center" | "right" | "decimal" | "clear";
  leader: string;
}

export interface ParaProps {
  before: number;
  after: number;
  lineRule: "auto" | "exact" | "atLeast";
  /** Multiplier for "auto", points otherwise. */
  line: number;
  left: number;
  right: number;
  /** Positive: first-line indent; negative: hanging. */
  first: number;
  align: "left" | "center" | "right" | "justify";
  keepNext: boolean;
  keepLines: boolean;
  pageBreakBefore: boolean;
  widow: boolean;
  contextual: boolean;
  bidi: boolean;
  tabs: TabStop[];
  borders: Partial<Record<"top" | "left" | "bottom" | "right" | "between", Border>>;
  shade: string;
  /** 1-9 for headings, 0 for body text. */
  outline: number;
  /** Lines a drop cap takes, 0 for an ordinary paragraph. */
  dropCap: number;
  styleId: string;
}

export interface ImageRef {
  /** ZIP path of the media part. */
  part: string;
  /** Cropped fractions: left, top, right, bottom. */
  crop: [number, number, number, number];
  rotate: number;
  alt: string;
}

export interface FloatBox {
  w: number;
  h: number;
  wrap: "none" | "square" | "topBottom";
  behind: boolean;
  hRel: string;
  hAlign: string;
  hPos: number;
  vRel: string;
  vAlign: string;
  vPos: number;
  dist: [number, number, number, number];
  image?: ImageRef;
  blocks?: Block[];
  fill?: string;
  stroke?: Border;
  inset?: [number, number, number, number];
}

export type Inline =
  | { t: "text"; text: string; rp: RunProps; href?: string }
  | { t: "tab"; rp: RunProps; to?: "left" | "center" | "right" }
  | { t: "br"; kind: "line" | "page" | "column"; rp: RunProps }
  | { t: "field"; kind: "PAGE" | "NUMPAGES"; rp: RunProps }
  | { t: "image"; w: number; h: number; image: ImageRef; rp: RunProps; href?: string }
  | { t: "box"; w: number; h: number; box: FloatBox; rp: RunProps }
  | { t: "float"; box: FloatBox }
  | { t: "note"; id: string; rp: RunProps }
  | { t: "mark"; name: string }
  /** A direction control character (w:dir, w:bdo). */
  | { t: "dir"; ch: string };

export interface ListLabel {
  text: string;
  rp: RunProps;
  suffix: "tab" | "space" | "nothing";
  align: "left" | "center" | "right";
}

export interface Para {
  t: "p";
  pp: ParaProps;
  inlines: Inline[];
  label?: ListLabel;
  /** Run properties of the paragraph mark: they set the height of an empty line. */
  mark: RunProps;
}

export interface Cell {
  span: number;
  vMerge: "none" | "start" | "cont";
  blocks: Block[];
  borders: Partial<Record<"top" | "left" | "bottom" | "right", Border>>;
  shade: string;
  margin: [number, number, number, number]; // top right bottom left
  vAlign: "top" | "center" | "bottom";
  width: number;
}

export interface Row {
  cells: Cell[];
  skip: number;
  height: number;
  exact: boolean;
  header: boolean;
  cantSplit: boolean;
}

export interface Table {
  t: "table";
  grid: number[];
  rows: Row[];
  indent: number;
  align: "left" | "center" | "right";
  /** Preferred width: points, or a share of the available width. */
  width: { kind: "auto" | "pt" | "pct"; value: number };
  /** Column widths are final, text never widens them. */
  fixed: boolean;
  /** Columns run from right to left. */
  rtl: boolean;
  /** A floating table: text goes around it. "" when the table is in line with the text. */
  float: "" | "left" | "right";
}

export type Block = Para | Table;

export interface PageSetup {
  widthPt: number;
  heightPt: number;
  marginTopPt: number;
  marginRightPt: number;
  marginBottomPt: number;
  marginLeftPt: number;
}

export interface Section {
  page: PageSetup;
  headerPt: number;
  footerPt: number;
  type: "nextPage" | "continuous" | "evenPage" | "oddPage" | "nextColumn";
  cols: { gap: number; widths: number[] };
  colLine: boolean;
  headers: Partial<Record<"default" | "first" | "even", Block[]>>;
  footers: Partial<Record<"default" | "first" | "even", Block[]>>;
  titlePage: boolean;
  pageStart: number | null;
  pageFormat: string;
  blocks: Block[];
}

export interface EmbeddedFont {
  family: string;
  bold: boolean;
  italic: boolean;
  part: string;
  key: string;
}

/** What the document holds, and what the converter could not carry over. */
export interface DocxReport {
  paragraphs: number;
  headings: number;
  tables: number;
  images: number;
  lists: number;
  footnotes: number;
  links: number;
  headers: boolean;
  lost: Partial<Record<DocxLoss, number>>;
}

export type DocxLoss =
  | "chart"
  | "smartart"
  | "shape"
  | "equation"
  | "ole"
  | "watermark"
  | "picture"
  | "rtl";

export interface DocxModel {
  title: string;
  author: string;
  sections: Section[];
  notes: Map<string, Block[]>;
  /** Number shown for each note reference ("1", "2", "i" for endnotes). */
  noteLabels: Map<string, string>;
  endnotes: string[];
  evenOdd: boolean;
  defaultTab: number;
  /** Word's compatibility mode: 15 = Word 2013 and later, 12 when the file does not say. */
  compat: number;
  media: Map<string, Uint8Array>;
  fonts: EmbeddedFont[];
  fontData: Map<string, Uint8Array>;
  /** Generic class of each font named in fontTable.xml. */
  fontClass: Map<string, "serif" | "sans" | "mono" | "script" | "symbol">;
  report: DocxReport;
}

export type DocxError =
  | "empty"
  | "notZip"
  | "oldDoc"
  | "encrypted"
  | "otherOffice"
  | "broken"
  | "noDocument"
  | "unreadable"
  | "tooBig"
  | "blank";

/* ------------------------------------------------------------------ units */

const TWIP = 1 / 20;
const EMU = 1 / 12700;

export const A4_PAGE: PageSetup = {
  widthPt: 595.28,
  heightPt: 841.89,
  marginTopPt: 72,
  marginRightPt: 72,
  marginBottomPt: 72,
  marginLeftPt: 72,
};

function num(v: string | undefined): number | null {
  if (v === undefined) return null;
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

/** A "measure": twips, or a number with a unit (the strict form: "1.5cm"). */
function measure(v: string | undefined, unit = TWIP): number | null {
  const n = num(v);
  if (n === null || v === undefined) return null;
  const u = v.match(/(pt|cm|mm|in|pc|pi)$/)?.[1];
  if (!u) return n * unit;
  const factor: Record<string, number> = { pt: 1, cm: 72 / 2.54, mm: 72 / 25.4, in: 72, pc: 12 };
  return n * (factor[u] ?? 12);
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/* ------------------------------------------------------------------ ZIP */

const u16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number): number =>
  (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] * 0x1000000)) >>> 0;

/** Unpacked size allowed for one XML part and for one media part. */
const MAX_XML = 80 * 1024 * 1024;
const MAX_MEDIA = 120 * 1024 * 1024;

export interface ZipPart {
  name: string;
  method: number;
  compSize: number;
  size: number;
  offset: number;
}

export function readZip(buf: Uint8Array): Map<string, ZipPart> | null {
  let eocd = -1;
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i--) {
    if (u32(buf, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = u16(buf, eocd + 10);
  let p = u32(buf, eocd + 16);
  const parts = new Map<string, ZipPart>();
  const utf8 = new TextDecoder();
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (u32(buf, p) !== 0x02014b50) break;
    const nameLen = u16(buf, p + 28);
    const name = utf8.decode(buf.subarray(p + 46, p + 46 + nameLen));
    const key = name.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
    if (!parts.has(key)) {
      parts.set(key, {
        name,
        method: u16(buf, p + 10),
        compSize: u32(buf, p + 20),
        size: u32(buf, p + 24),
        offset: u32(buf, p + 42),
      });
    }
    p += 46 + nameLen + u16(buf, p + 30) + u16(buf, p + 32);
  }
  return parts;
}

async function unzip(buf: Uint8Array, part: ZipPart, inflate: Inflate): Promise<Uint8Array | null> {
  const lo = part.offset;
  if (lo + 30 > buf.length || u32(buf, lo) !== 0x04034b50) return null;
  const start = lo + 30 + u16(buf, lo + 26) + u16(buf, lo + 28);
  const comp = buf.subarray(start, start + part.compSize);
  if (part.method === 0) return comp.slice();
  if (part.method !== 8) return null;
  try {
    return await inflate(comp);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ properties */

type RunPatch = Partial<RunProps>;
type ParaPatch = Partial<ParaProps> & { numId?: string; ilvl?: number };

const TOGGLES = ["bold", "italic", "strike", "caps", "smallCaps", "hidden"] as const;

const HIGHLIGHT: Record<string, string> = {
  black: "000000",
  blue: "0000FF",
  cyan: "00FFFF",
  darkBlue: "00008B",
  darkCyan: "008B8B",
  darkGray: "A9A9A9",
  darkGreen: "006400",
  darkMagenta: "800080",
  darkRed: "8B0000",
  darkYellow: "808000",
  green: "00FF00",
  lightGray: "D3D3D3",
  magenta: "FF00FF",
  red: "FF0000",
  white: "FFFFFF",
  yellow: "FFFF00",
};

function on(node: XmlNode): boolean {
  const v = node.attrs["w:val"];
  return v === undefined || !/^(0|false|off|none)$/i.test(v);
}

function hexColor(v: string | undefined): string | null {
  if (!v) return null;
  return /^[0-9a-fA-F]{6}$/.test(v) ? v.toUpperCase() : null;
}

/** A shading fill, honouring the "pct" patterns Word uses for grey backgrounds. */
function shadeColor(node: XmlNode | undefined): string | null {
  if (!node) return null;
  const val = node.attrs["w:val"] ?? "clear";
  const fill = hexColor(node.attrs["w:fill"]);
  if (val === "nil") return "";
  if (val === "solid") return hexColor(node.attrs["w:color"]) ?? "000000";
  const pct = val.match(/^pct(\d+)$/);
  if (pct) {
    const k = Number(pct[1]) / 100;
    const fg = hexColor(node.attrs["w:color"]) ?? "000000";
    const bg = fill ?? "FFFFFF";
    let out = "";
    for (let i = 0; i < 6; i += 2) {
      const f = Number.parseInt(fg.slice(i, i + 2), 16);
      const b = Number.parseInt(bg.slice(i, i + 2), 16);
      out += Math.round(f * k + b * (1 - k))
        .toString(16)
        .padStart(2, "0");
    }
    return out.toUpperCase();
  }
  return fill ?? "";
}

function borderOf(node: XmlNode | undefined): Border | null | undefined {
  if (!node) return undefined;
  const val = node.attrs["w:val"] ?? "single";
  if (val === "nil" || val === "none") return null;
  const eighths = num(node.attrs["w:sz"]) ?? 4;
  const style: Border["style"] =
    val === "double" || val === "triple"
      ? "double"
      : /^dot/i.test(val) && val !== "dotDash" && val !== "dotDotDash"
        ? "dotted"
        : /dash/i.test(val)
          ? "dashed"
          : "solid";
  return {
    width: clamp(eighths / 8, 0.25, 12),
    color: hexColor(node.attrs["w:color"]) ?? "000000",
    style,
    space: clamp(num(node.attrs["w:space"]) ?? 0, 0, 31),
  };
}

interface Theme {
  major: string;
  minor: string;
  colors: Record<string, string>;
}

function readRunProps(node: XmlNode | undefined, theme: Theme): RunPatch {
  const out: RunPatch = {};
  if (!node) return out;
  for (const c of node.children) {
    const val = c.attrs["w:val"];
    switch (c.name) {
      case "w:rFonts": {
        const pick = (t?: string, n?: string) => {
          if (t) return /^major/.test(t) ? theme.major : theme.minor;
          return n;
        };
        const ascii = pick(c.attrs["w:asciiTheme"], c.attrs["w:ascii"]);
        const other = pick(c.attrs["w:hAnsiTheme"], c.attrs["w:hAnsi"]);
        if (ascii) out.ascii = ascii;
        if (other) out.other = other;
        if (ascii && !other) out.other = ascii;
        if (other && !ascii) out.ascii = other;
        break;
      }
      case "w:sz": {
        const n = num(val);
        if (n !== null && n > 0) out.size = clamp(n / 2, 1, 1638);
        break;
      }
      case "w:b":
        out.bold = on(c);
        break;
      case "w:i":
        out.italic = on(c);
        break;
      case "w:strike":
      case "w:dstrike":
        out.strike = on(c);
        break;
      case "w:caps":
        out.caps = on(c);
        break;
      case "w:smallCaps":
        out.smallCaps = on(c);
        break;
      case "w:vanish":
      case "w:webHidden":
        if (c.name === "w:vanish") out.hidden = on(c);
        break;
      case "w:u": {
        const v = val ?? "single";
        out.underline =
          v === "none"
            ? ""
            : v === "double" || v === "wavyDouble"
              ? "double"
              : /thick|heavy/i.test(v)
                ? "thick"
                : /^dotted/i.test(v)
                  ? "dotted"
                  : /dash/i.test(v)
                    ? "dash"
                    : "single";
        break;
      }
      case "w:color": {
        const hex = hexColor(val) ?? theme.colors[c.attrs["w:themeColor"] ?? ""];
        if (hex) out.color = hex;
        else if (val === "auto") out.color = "000000";
        break;
      }
      case "w:highlight":
        out.back = Object.hasOwn(HIGHLIGHT, val ?? "") ? HIGHLIGHT[val ?? ""] : "";
        break;
      case "w:shd": {
        const s = shadeColor(c);
        if (s !== null && out.back === undefined) out.back = s;
        break;
      }
      case "w:vertAlign":
        out.vert = val === "superscript" ? "super" : val === "subscript" ? "sub" : "base";
        break;
      case "w:spacing": {
        const n = measure(val);
        if (n !== null) out.spacing = clamp(n, -20, 100);
        break;
      }
      case "w:position": {
        const n = num(val);
        if (n !== null) out.raise = clamp(n / 2, -200, 200);
        break;
      }
      case "w:w": {
        const n = num(val);
        if (n !== null) out.scale = clamp(n / 100, 0.1, 6);
        break;
      }
      case "w:rtl":
        out.rtl = on(c);
        break;
    }
  }
  return out;
}

function readTabs(node: XmlNode): TabStop[] {
  const out: TabStop[] = [];
  for (const c of childrenOf(node, "w:tab")) {
    const pos = measure(c.attrs["w:pos"]);
    if (pos === null) continue;
    const v = c.attrs["w:val"] ?? "left";
    const align: TabStop["align"] =
      v === "clear"
        ? "clear"
        : v === "center"
          ? "center"
          : v === "right" || v === "end"
            ? "right"
            : v === "decimal"
              ? "decimal"
              : "left";
    const leaders: Record<string, string> = {
      dot: ".",
      hyphen: "-",
      underscore: "_",
      heavy: "_",
      middleDot: "\u00b7",
    };
    const leader = c.attrs["w:leader"] ?? "";
    out.push({ pos, align, leader: Object.hasOwn(leaders, leader) ? leaders[leader] : "" });
  }
  return out;
}

function mergeTabs(base: TabStop[], add: TabStop[]): TabStop[] {
  const out = base.filter((t) => !add.some((a) => Math.abs(a.pos - t.pos) < 0.5));
  for (const a of add) if (a.align !== "clear") out.push(a);
  return out.sort((a, b) => a.pos - b.pos);
}

function readParaProps(node: XmlNode | undefined): ParaPatch {
  const out: ParaPatch = {};
  if (!node) return out;
  for (const c of node.children) {
    const val = c.attrs["w:val"];
    switch (c.name) {
      case "w:pStyle":
        if (val) out.styleId = val;
        break;
      case "w:jc":
        out.align =
          val === "center"
            ? "center"
            : val === "right" || val === "end"
              ? "right"
              : val === "both" || val === "distribute"
                ? "justify"
                : "left";
        break;
      case "w:ind": {
        const left = measure(c.attrs["w:left"] ?? c.attrs["w:start"]);
        const right = measure(c.attrs["w:right"] ?? c.attrs["w:end"]);
        const first = measure(c.attrs["w:firstLine"]);
        const hanging = measure(c.attrs["w:hanging"]);
        if (left !== null) out.left = left;
        if (right !== null) out.right = right;
        if (hanging !== null) out.first = -hanging;
        else if (first !== null) out.first = first;
        break;
      }
      case "w:spacing": {
        const auto = (k: string) => {
          const v = c.attrs[k];
          return v !== undefined && !/^(0|false|off)$/i.test(v);
        };
        const before = measure(c.attrs["w:before"]);
        const after = measure(c.attrs["w:after"]);
        if (auto("w:beforeAutospacing")) out.before = 14;
        else if (before !== null) out.before = clamp(before, 0, 1600);
        if (auto("w:afterAutospacing")) out.after = 14;
        else if (after !== null) out.after = clamp(after, 0, 1600);
        const line = num(c.attrs["w:line"]);
        const rule = c.attrs["w:lineRule"];
        if (line !== null && line > 0) {
          if (rule === "exact" || rule === "atLeast") {
            out.lineRule = rule;
            out.line = clamp(measure(c.attrs["w:line"]) ?? 12, 1, 1600);
          } else {
            out.lineRule = "auto";
            out.line = clamp(line / 240, 0.06, 132);
          }
        }
        break;
      }
      case "w:framePr":
        if (c.attrs["w:dropCap"] === "drop") {
          out.dropCap = clamp(Math.trunc(num(c.attrs["w:lines"]) ?? 3), 1, 10);
        }
        break;
      case "w:keepNext":
        out.keepNext = on(c);
        break;
      case "w:keepLines":
        out.keepLines = on(c);
        break;
      case "w:pageBreakBefore":
        out.pageBreakBefore = on(c);
        break;
      case "w:widowControl":
        out.widow = on(c);
        break;
      case "w:contextualSpacing":
        out.contextual = on(c);
        break;
      case "w:bidi":
        out.bidi = on(c);
        break;
      case "w:tabs":
        out.tabs = readTabs(c);
        break;
      case "w:pBdr": {
        out.borders = {};
        for (const side of ["top", "left", "bottom", "right", "between"] as const) {
          const b = borderOf(child(c, `w:${side}`));
          if (b) out.borders[side] = b;
        }
        break;
      }
      case "w:shd": {
        const s = shadeColor(c);
        if (s !== null) out.shade = s;
        break;
      }
      case "w:outlineLvl": {
        const n = num(val);
        if (n !== null) out.outline = n >= 0 && n < 9 ? n + 1 : 0;
        break;
      }
      case "w:numPr": {
        const id = child(c, "w:numId")?.attrs["w:val"];
        const lvl = num(child(c, "w:ilvl")?.attrs["w:val"]);
        if (id !== undefined) out.numId = id;
        if (lvl !== null) out.ilvl = clamp(Math.trunc(lvl), 0, 8);
        break;
      }
    }
  }
  return out;
}

function mergePara(base: ParaPatch, add: ParaPatch): ParaPatch {
  const out: ParaPatch = { ...base, ...add };
  if (add.tabs) out.tabs = mergeTabs(base.tabs ?? [], add.tabs);
  return out;
}

/* ------------------------------------------------------------------ styles */

interface Style {
  id: string;
  type: string;
  name: string;
  basedOn?: string;
  rp: RunPatch;
  pp: ParaPatch;
  node: XmlNode;
}

type TableCond = "firstRow" | "lastRow" | "firstCol" | "lastCol" | "band1Horz" | "band2Horz";

interface Styles {
  byId: Map<string, Style>;
  defaults: { rp: RunPatch; pp: ParaPatch };
  defaultPara?: string;
  defaultTable?: string;
}

function readStyles(root: XmlNode | null, theme: Theme): Styles {
  const out: Styles = { byId: new Map(), defaults: { rp: {}, pp: {} } };
  if (!root) return out;
  const dd = child(root, "w:docDefaults");
  out.defaults.rp = readRunProps(child(child(dd, "w:rPrDefault"), "w:rPr"), theme);
  out.defaults.pp = readParaProps(child(child(dd, "w:pPrDefault"), "w:pPr"));
  for (const s of childrenOf(root, "w:style")) {
    const id = s.attrs["w:styleId"];
    if (!id) continue;
    const type = s.attrs["w:type"] ?? "paragraph";
    const style: Style = {
      id,
      type,
      name: child(s, "w:name")?.attrs["w:val"] ?? id,
      basedOn: child(s, "w:basedOn")?.attrs["w:val"],
      rp: readRunProps(child(s, "w:rPr"), theme),
      pp: readParaProps(child(s, "w:pPr")),
      node: s,
    };
    out.byId.set(id, style);
    const isDefault = s.attrs["w:default"];
    if (isDefault !== undefined && !/^(0|false|off)$/i.test(isDefault)) {
      if (type === "paragraph") out.defaultPara = id;
      else if (type === "table") out.defaultTable = id;
    }
  }
  return out;
}

/** The style and its ancestors, farthest first; a based-on loop is cut. */
function styleChain(styles: Styles, id: string | undefined): Style[] {
  const chain: Style[] = [];
  const seen = new Set<string>();
  for (let cur = id; cur && !seen.has(cur) && chain.length < 32; ) {
    seen.add(cur);
    const s = styles.byId.get(cur);
    if (!s) break;
    chain.unshift(s);
    cur = s.basedOn;
  }
  return chain;
}

function outlineFromName(name: string): number {
  const h = name.match(/^heading\s*([1-9])$/i);
  if (h) return Number(h[1]);
  return /^title$/i.test(name) ? 1 : 0;
}

/* ------------------------------------------------------------------ numbering */

interface Level {
  start: number;
  format: string;
  text: string;
  suffix: ListLabel["suffix"];
  align: ListLabel["align"];
  restart: number | null;
  legal: boolean;
  pp: ParaPatch;
  rp: RunPatch;
  symbolFont: string;
}

interface Numbering {
  nums: Map<string, { abstract: string; overrides: Map<number, { start?: number; lvl?: Level }> }>;
  abstracts: Map<string, Level[]>;
  /** Lists that only point to a numbering style. */
  links: Map<string, string>;
}

function readLevel(node: XmlNode, theme: Theme): Level {
  const rp = readRunProps(child(node, "w:rPr"), theme);
  return {
    start: Math.trunc(num(child(node, "w:start")?.attrs["w:val"]) ?? 1),
    format: child(node, "w:numFmt")?.attrs["w:val"] ?? "decimal",
    text: child(node, "w:lvlText")?.attrs["w:val"] ?? "",
    suffix: (child(node, "w:suff")?.attrs["w:val"] as ListLabel["suffix"]) ?? "tab",
    align: (() => {
      const v = child(node, "w:lvlJc")?.attrs["w:val"];
      return v === "right" || v === "end" ? "right" : v === "center" ? "center" : "left";
    })(),
    restart: num(child(node, "w:lvlRestart")?.attrs["w:val"]),
    legal: (() => {
      const n = child(node, "w:isLgl");
      return n ? on(n) : false;
    })(),
    pp: readParaProps(child(node, "w:pPr")),
    rp,
    symbolFont: rp.ascii ?? "",
  };
}

function readNumbering(root: XmlNode | null, theme: Theme): Numbering {
  const out: Numbering = { nums: new Map(), abstracts: new Map(), links: new Map() };
  if (!root) return out;
  for (const a of childrenOf(root, "w:abstractNum")) {
    const id = a.attrs["w:abstractNumId"];
    if (id === undefined) continue;
    const levels: Level[] = [];
    for (const l of childrenOf(a, "w:lvl")) {
      const i = num(l.attrs["w:ilvl"]) ?? 0;
      if (i >= 0 && i < 9) levels[i] = readLevel(l, theme);
    }
    out.abstracts.set(id, levels);
    const link = child(a, "w:numStyleLink")?.attrs["w:val"];
    if (link && levels.length === 0) out.links.set(id, link);
  }
  for (const n of childrenOf(root, "w:num")) {
    const id = n.attrs["w:numId"];
    const abstract = child(n, "w:abstractNumId")?.attrs["w:val"];
    if (id === undefined || abstract === undefined) continue;
    const overrides = new Map<number, { start?: number; lvl?: Level }>();
    for (const o of childrenOf(n, "w:lvlOverride")) {
      const i = num(o.attrs["w:ilvl"]) ?? 0;
      const start = num(child(o, "w:startOverride")?.attrs["w:val"]);
      const lvl = child(o, "w:lvl");
      overrides.set(i, {
        start: start === null ? undefined : Math.trunc(start),
        lvl: lvl ? readLevel(lvl, theme) : undefined,
      });
    }
    out.nums.set(id, { abstract, overrides });
  }
  return out;
}

function roman(n: number): string {
  if (n <= 0 || n >= 4000) return String(n);
  const map: Array<[number, string]> = [
    [1000, "M"],
    [900, "CM"],
    [500, "D"],
    [400, "CD"],
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let out = "";
  let rest = n;
  for (const [v, s] of map) {
    while (rest >= v) {
      out += s;
      rest -= v;
    }
  }
  return out;
}

function letters(n: number, alphabet: string): string {
  if (n <= 0) return String(n);
  // Word repeats the letter: 27 is "aa", 28 is "bb"
  const i = (n - 1) % alphabet.length;
  return alphabet[i].repeat(Math.min(20, Math.floor((n - 1) / alphabet.length) + 1));
}

const LATIN = "abcdefghijklmnopqrstuvwxyz";
/** Word's Russian list letters skip ё, й, ъ, ы and ь. */
const RUSSIAN =
  "\u0430\u0431\u0432\u0433\u0434\u0435\u0436\u0437\u0438\u043a\u043b\u043c\u043d\u043e\u043f\u0440\u0441\u0442\u0443\u0444\u0445\u0446\u0447\u0448\u0449\u044d\u044e\u044f";

/** A number in one of Word's list formats ("lowerRoman", "russianLower", …). */
export function formatListNumber(n: number, format: string): string {
  switch (format) {
    case "decimalZero":
      return n >= 0 && n < 10 ? `0${n}` : String(n);
    case "upperRoman":
      return roman(n);
    case "lowerRoman":
      return roman(n).toLowerCase();
    case "upperLetter":
      return letters(n, LATIN).toUpperCase();
    case "lowerLetter":
      return letters(n, LATIN);
    case "russianUpper":
      return letters(n, RUSSIAN).toUpperCase();
    case "russianLower":
      return letters(n, RUSSIAN);
    case "ordinal": {
      const tail = n % 100;
      const s = tail > 10 && tail < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
      return `${n}${s}`;
    }
    case "none":
      return "";
    default:
      return String(n);
  }
}

/** Adobe Symbol encoding: Greek letters and mathematical signs by code. */
function symbolTable(): Record<number, string> {
  const out: Record<number, string> = {};
  const put = (from: number, chars: string) => {
    [...chars].forEach((c, i) => {
      if (c !== ".") out[from + i] = c;
    });
  };
  put(0x22, "\u2200.\u2203..\u220b..\u2217..\u2212");
  put(0x40, "\u2245");
  put(
    0x41,
    "\u0391\u0392\u03a7\u0394\u0395\u03a6\u0393\u0397\u0399\u03d1\u039a\u039b\u039c\u039d\u039f\u03a0\u0398\u03a1\u03a3\u03a4\u03a5\u03c2\u03a9\u039e\u03a8\u0396",
  );
  put(0x5c, "\u2234.\u22a5");
  put(
    0x61,
    "\u03b1\u03b2\u03c7\u03b4\u03b5\u03c6\u03b3\u03b7\u03b9\u03d5\u03ba\u03bb\u03bc\u03bd\u03bf\u03c0\u03b8\u03c1\u03c3\u03c4\u03c5\u03d6\u03c9\u03be\u03c8\u03b6",
  );
  put(0x7e, "\u223c");
  put(
    0xa1,
    "\u03d2\u2032\u2264\u2044\u221e\u0192\u2663\u2666\u2665\u2660\u2194\u2190\u2191\u2192\u2193\u00b0\u00b1\u2033\u2265\u00d7\u221d\u2202\u2022\u00f7\u2260\u2261\u2248\u2026",
  );
  put(
    0xc0,
    "\u2135\u2111\u211c\u2118\u2297\u2295\u2205\u2229\u222a\u2283\u2287\u2284\u2282\u2286\u2208\u2209\u2220\u2207\u00ae\u00a9\u2122\u220f\u221a\u22c5\u00ac\u2227\u2228\u21d4\u21d0\u21d1\u21d2\u21d3\u25ca\u2329",
  );
  put(0xe5, "\u2211");
  put(0xf1, "\u232a\u222b");
  return out;
}

/** Symbol-font codes that list bullets and w:sym use, as ordinary Unicode characters. */
const SYMBOL_MAP: Record<string, Record<number, string>> = {
  symbol: symbolTable(),
  wingdings: {
    108: "\u25cf",
    109: "\u274d",
    110: "\u25a0",
    111: "\u25a1",
    113: "\u25a1",
    114: "\u25a1",
    117: "\u25c6",
    118: "\u25c6",
    119: "\u25c6",
    159: "\u2022",
    167: "\u25aa",
    168: "\u25fb",
    216: "\u27a2",
    224: "\u2192",
    240: "\u2192",
    251: "\u2717",
    252: "\u2713",
    253: "\u2612",
    254: "\u2611",
    70: "\u261e",
    42: "\u2709",
    40: "\u260e",
  },
};

export function symbolChar(code: number, font: string): string {
  const c = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code;
  const f = font.toLowerCase();
  const map = f.startsWith("wingdings") ? SYMBOL_MAP.wingdings : SYMBOL_MAP.symbol;
  if (map[c]) return map[c];
  if (code >= 0xf000 && code <= 0xf0ff) {
    // an unknown private-use symbol: a plain bullet says more than an empty box
    return f.startsWith("symbol") && c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : "\u2022";
  }
  return String.fromCodePoint(code);
}

const isSymbolFont = (font: string): boolean => /^(symbol|wingdings|webdings)/i.test(font);

/* ------------------------------------------------------------------ parsing the story */

interface Rel {
  target: string;
  external: boolean;
  type: string;
}

interface Ctx {
  theme: Theme;
  styles: Styles;
  numbering: Numbering;
  /** Current counters, per abstract list. */
  counters: Map<string, number[]>;
  startedNums: Set<string>;
  rels: Map<string, Rel>;
  report: DocxReport;
  listNums: Set<string>;
  mediaUsed: Set<string>;
  noteLabels: Map<string, string>;
  footnoteFormat: string;
  endnoteFormat: string;
  endnotes: string[];
  fields: Array<{
    instr: string;
    phase: "instr" | "result";
    done: boolean;
    href?: string;
    /** State of a legacy form checkbox. */
    checked?: boolean;
  }>;
  /** Field marks do not pair up: ignore them rather than swallow the text. */
  brokenFields: boolean;
  depth: number;
  tableStyle?: { rp: RunPatch; pp: ParaPatch };
}

const lose = (ctx: Ctx, what: DocxLoss, by = 1): void => {
  ctx.report.lost[what] = (ctx.report.lost[what] ?? 0) + by;
};

const BASE_RUN: RunProps = {
  ascii: "Times New Roman",
  other: "Times New Roman",
  size: 10,
  bold: false,
  italic: false,
  underline: "",
  strike: false,
  color: "000000",
  back: "",
  vert: "base",
  caps: false,
  smallCaps: false,
  hidden: false,
  spacing: 0,
  raise: 0,
  scale: 1,
  rtl: false,
};

const BASE_PARA: ParaProps = {
  before: 0,
  after: 0,
  lineRule: "auto",
  line: 1,
  left: 0,
  right: 0,
  first: 0,
  align: "left",
  keepNext: false,
  keepLines: false,
  pageBreakBefore: false,
  widow: true,
  contextual: false,
  bidi: false,
  tabs: [],
  borders: {},
  shade: "",
  outline: 0,
  dropCap: 0,
  styleId: "",
};

function chainRun(chain: Style[]): RunPatch {
  return Object.assign({}, ...chain.map((s) => s.rp)) as RunPatch;
}

/** Run properties: document defaults, table style, paragraph style, character style, direct. */
function resolveRun(
  ctx: Ctx,
  paraChain: Style[],
  charStyle: string | undefined,
  direct: RunPatch,
): RunProps {
  const table = ctx.tableStyle?.rp ?? {};
  const para = chainRun(paraChain);
  // entries of a table of contents are links, but Word does not paint them as such
  const toc = paraChain.some((s) => /^toc \d$/i.test(s.name));
  const link =
    toc && /hyperlink|^гиперссылка/i.test(ctx.styles.byId.get(charStyle ?? "")?.name ?? "");
  const char = link ? {} : chainRun(styleChain(ctx.styles, charStyle));
  const out: RunProps = { ...BASE_RUN, ...ctx.styles.defaults.rp, ...table, ...para, ...char };
  // toggle properties: each style level that sets the property flips it
  for (const k of TOGGLES) {
    let v = false;
    for (const level of [table, para, char]) if (level[k]) v = !v;
    out[k] = v || (ctx.styles.defaults.rp[k] ?? false);
  }
  return { ...out, ...direct };
}

function nextNumber(ctx: Ctx, numId: string, ilvl: number): { level: Level; label: string } | null {
  const n = ctx.numbering.nums.get(numId);
  if (!n) return null;
  let { abstract } = n;
  for (let hops = 0; hops < 4; hops++) {
    const link = ctx.numbering.links.get(abstract);
    const target = link ? ctx.styles.byId.get(link)?.pp.numId : undefined;
    const next = target ? ctx.numbering.nums.get(target)?.abstract : undefined;
    if (!next) break;
    abstract = next;
  }
  const levels = ctx.numbering.abstracts.get(abstract) ?? [];
  const levelAt = (i: number): Level | undefined => n.overrides.get(i)?.lvl ?? levels[i];
  const level = levelAt(ilvl);
  if (!level) return null;
  let counters = ctx.counters.get(abstract);
  if (!counters) {
    counters = [];
    ctx.counters.set(abstract, counters);
  }
  if (!ctx.startedNums.has(numId)) {
    ctx.startedNums.add(numId);
    for (const [i, o] of n.overrides) {
      if (o.start !== undefined) counters[i] = o.start - 1;
    }
  }
  counters[ilvl] = (counters[ilvl] ?? (n.overrides.get(ilvl)?.start ?? level.start) - 1) + 1;
  // deeper levels start again, unless the level says it never restarts
  for (let i = ilvl + 1; i < 9; i++) {
    const r = levelAt(i)?.restart;
    if (r === 0) continue;
    if (r !== null && r !== undefined && ilvl + 1 > r) continue;
    delete counters[i];
  }
  if (level.format === "bullet") {
    const ch = level.text;
    const label = [...ch]
      .map((c) => {
        const cp = c.codePointAt(0) ?? 0;
        if (isSymbolFont(level.symbolFont) || (cp >= 0xf000 && cp <= 0xf0ff)) {
          return symbolChar(cp, level.symbolFont);
        }
        // Courier New "o" is Word's hollow second-level bullet
        return c === "o" && /courier/i.test(level.symbolFont) ? "\u25cb" : c;
      })
      .join("");
    return { level, label };
  }
  const label = level.text.replace(/%([1-9])/g, (_, d: string) => {
    const i = Number(d) - 1;
    const l = levelAt(i);
    if (!l || i > ilvl) return "";
    const value = counters[i] ?? l.start;
    return formatListNumber(value, level.legal && i < ilvl ? "decimal" : l.format);
  });
  return { level, label };
}

function pickAlternate(node: XmlNode): XmlNode | undefined {
  const choice = childrenOf(node, "mc:Choice").find((c) =>
    /^(wps|wpg|w14|wp14|w15|w16\S*|wpi|wne|a14|v)$/.test((c.attrs.Requires ?? "").split(/\s+/)[0]),
  );
  return choice ?? child(node, "mc:Fallback") ?? child(node, "mc:Choice");
}

function imageFrom(ctx: Ctx, pic: XmlNode): ImageRef | null {
  const blip = find(pic, "a:blip");
  const id = blip?.attrs["r:embed"];
  const rel = id ? ctx.rels.get(id) : undefined;
  if (!rel || rel.external) return null;
  const src = find(pic, "a:srcRect");
  const frac = (k: string) => {
    const n = num(src?.attrs[k]);
    return n === null ? 0 : clamp(n / 100000, 0, 0.99);
  };
  const xfrm = find(pic, "a:xfrm");
  ctx.mediaUsed.add(rel.target);
  return {
    part: rel.target,
    crop: [frac("l"), frac("t"), frac("r"), frac("b")],
    rotate: (num(xfrm?.attrs.rot) ?? 0) / 60000,
    alt: "",
  };
}

function drawingColor(ctx: Ctx, node: XmlNode | undefined): string {
  if (!node) return "";
  const srgb = find(node, "a:srgbClr")?.attrs.val;
  if (srgb) return hexColor(srgb) ?? "";
  const scheme = find(node, "a:schemeClr")?.attrs.val;
  return scheme ? (ctx.theme.colors[scheme] ?? "") : "";
}

const MAX_SIDE = 2000;
const side = (v: string | undefined): number => clamp((num(v) ?? 0) * EMU, 0, MAX_SIDE);

/** Pictures and shapes of a drawing, not those inside its text boxes. */
function drawingMembers(node: XmlNode): XmlNode[] {
  const out: XmlNode[] = [];
  for (const c of node.children) {
    if (c.name === "pic:pic" || c.name === "wps:wsp") out.push(c);
    else if (c.name !== "w:txbxContent") out.push(...drawingMembers(c));
  }
  return out;
}

/** A w:drawing: an inline or floating picture, text box, group or chart. */
function readDrawing(ctx: Ctx, node: XmlNode, rp: RunProps, href?: string): Inline[] {
  const holder = child(node, "wp:inline") ?? child(node, "wp:anchor");
  if (!holder) return [];
  const extent = child(holder, "wp:extent");
  const w = side(extent?.attrs.cx);
  const h = side(extent?.attrs.cy);
  if (w <= 0 || h <= 0) return [];
  const inline = holder.name === "wp:inline";
  const alt = child(holder, "wp:docPr")?.attrs.descr ?? "";

  const make = (box: FloatBox, bw: number, bh: number, dx: number, dy: number): Inline => {
    if (inline) {
      if (box.image) return { t: "image", w: bw, h: bh, image: box.image, rp, href };
      return { t: "box", w: bw, h: bh, box, rp };
    }
    return { t: "float", box: { ...box, hPos: box.hPos + dx, vPos: box.vPos + dy } };
  };

  const base = readAnchor(holder, w, h);
  const out: Inline[] = [];
  const members = drawingMembers(holder);
  if (members.length === 0) {
    if (find(holder, "c:chart")) lose(ctx, "chart");
    else if (find(holder, "dgm:relIds")) lose(ctx, "smartart");
    else lose(ctx, "shape");
    return [];
  }
  const group = members.some((m) => m.name === "wps:wsp" && find(m, "wpg:wgp"))
    ? undefined
    : find(holder, "wpg:wgp");
  const gx = group ? find(child(group, "wpg:grpSpPr") ?? group, "a:xfrm") : undefined;
  const chOff = child(gx, "a:chOff");
  const chExt = child(gx, "a:chExt");
  const sx = chExt ? w / Math.max(1e-6, side(chExt.attrs.cx) || w) : 1;
  const sy = chExt ? h / Math.max(1e-6, side(chExt.attrs.cy) || h) : 1;
  for (const m of group ? members : members.slice(0, 1)) {
    let bw = w;
    let bh = h;
    let dx = 0;
    let dy = 0;
    if (group) {
      const xf = find(m, "a:xfrm");
      const off = child(xf, "a:off");
      const ext = child(xf, "a:ext");
      bw = side(ext?.attrs.cx) * sx;
      bh = side(ext?.attrs.cy) * sy;
      dx = ((num(off?.attrs.x) ?? 0) - (num(chOff?.attrs.x) ?? 0)) * EMU * sx;
      dy = ((num(off?.attrs.y) ?? 0) - (num(chOff?.attrs.y) ?? 0)) * EMU * sy;
      if (bw <= 0 || bh <= 0) continue;
    }
    if (m.name === "pic:pic") {
      const image = imageFrom(ctx, m);
      if (!image) {
        lose(ctx, "picture");
        continue;
      }
      image.alt = alt;
      ctx.report.images++;
      out.push(make({ ...base, w: bw, h: bh, image }, bw, bh, dx, dy));
      continue;
    }
    const content = find(m, "w:txbxContent");
    const spPr = child(m, "wps:spPr");
    const fillNode = child(spPr, "a:solidFill");
    const ln = child(spPr, "a:ln");
    const lnFill = child(ln, "a:solidFill");
    const fill = fillNode ? drawingColor(ctx, fillNode) : "";
    const geom = child(spPr, "a:prstGeom")?.attrs.prst ?? "";
    const box: FloatBox = { ...base, w: bw, h: bh };
    if (fill) box.fill = fill;
    if (lnFill) {
      box.stroke = {
        width: clamp((num(ln?.attrs.w) ?? 9525) * EMU, 0.25, 12),
        color: drawingColor(ctx, lnFill) || "000000",
        style: "solid",
        space: 0,
      };
    }
    const bodyPr = child(m, "wps:bodyPr");
    const inset = (k: string, d: number) => {
      const n = num(bodyPr?.attrs[k]);
      return n === null ? d : n * EMU;
    };
    box.inset = [inset("tIns", 3.6), inset("rIns", 7.2), inset("bIns", 3.6), inset("lIns", 7.2)];
    if (content) box.blocks = readNested(ctx, content);
    const plain = geom === "" || geom === "rect" || geom === "roundRect";
    if (!content && !plain) {
      lose(ctx, "shape"); // arrows, stars, lines: no text to keep
      continue;
    }
    if (!content && !fill && !box.stroke) {
      lose(ctx, "shape"); // drawn by a theme style
      continue;
    }
    out.push(make(box, bw, bh, dx, dy));
  }
  return out;
}

function readAnchor(holder: XmlNode, w: number, h: number): FloatBox {
  const posH = child(holder, "wp:positionH");
  const posV = child(holder, "wp:positionV");
  const d = (k: string) => clamp((num(holder.attrs[k]) ?? 0) * EMU, 0, 200);
  const wrap: FloatBox["wrap"] =
    child(holder, "wp:wrapSquare") ||
    child(holder, "wp:wrapTight") ||
    child(holder, "wp:wrapThrough")
      ? "square"
      : child(holder, "wp:wrapTopAndBottom")
        ? "topBottom"
        : "none";
  return {
    w,
    h,
    wrap,
    behind: /^(1|true|on)$/i.test(holder.attrs.behindDoc ?? "0"),
    hRel: posH?.attrs.relativeFrom ?? "column",
    hAlign: child(posH, "wp:align")?.text.trim() ?? "",
    hPos: (num(child(posH, "wp:posOffset")?.text) ?? 0) * EMU,
    vRel: posV?.attrs.relativeFrom ?? "paragraph",
    vAlign: child(posV, "wp:align")?.text.trim() ?? "",
    vPos: (num(child(posV, "wp:posOffset")?.text) ?? 0) * EMU,
    dist: [d("distT"), d("distR"), d("distB"), d("distL")],
  };
}

function cssLength(style: string, key: string): number {
  const m = style.match(new RegExp(`(?:^|;)\\s*${key}\\s*:\\s*(-?[\\d.]+)(pt|in|cm|mm|px)?`, "i"));
  if (!m) return 0;
  const f: Record<string, number> = { pt: 1, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, px: 0.75 };
  return Number(m[1]) * (f[(m[2] ?? "px").toLowerCase()] ?? 1);
}

function vmlBox(style: string, w: number, h: number): FloatBox {
  const word = (key: string) =>
    style.match(new RegExp(`(?:^|;)\\s*${key}\\s*:\\s*([a-z-]+)`, "i"))?.[1].toLowerCase() ?? "";
  const rel = (v: string, text: string) => (v === "margin" || v === "page" ? v : text);
  const align = (v: string) => (v === "absolute" ? "" : v);
  return {
    w,
    h,
    wrap: "none",
    behind: cssNumber(style, "z-index") < 0,
    hRel: rel(word("mso-position-horizontal-relative"), "column"),
    hAlign: align(word("mso-position-horizontal")),
    hPos: cssLength(style, "margin-left"),
    vRel: rel(word("mso-position-vertical-relative"), "paragraph"),
    vAlign: align(word("mso-position-vertical")),
    vPos: cssLength(style, "margin-top"),
    dist: [0, 0, 0, 0],
  };
}

const cssNumber = (style: string, key: string): number =>
  Number(style.match(new RegExp(`(?:^|;)\\s*${key}\\s*:\\s*(-?\\d+)`, "i"))?.[1] ?? 0);

/** Legacy VML pictures and text boxes (w:pict, w:object). */
function readPict(ctx: Ctx, node: XmlNode, rp: RunProps, href?: string): Inline[] {
  const out: Inline[] = [];
  const ole = node.name === "w:object" || find(node, "o:OLEObject") !== undefined;
  const shapes = [
    ...findAll(node, "v:shape"),
    ...findAll(node, "v:rect"),
    ...findAll(node, "v:roundrect"),
  ];
  for (const s of shapes) {
    const style = s.attrs.style ?? "";
    const w = clamp(cssLength(style, "width"), 0, MAX_SIDE);
    const h = clamp(cssLength(style, "height"), 0, MAX_SIDE);
    const data = child(s, "v:imagedata");
    const id = data?.attrs["r:id"];
    const rel = id ? ctx.rels.get(id) : undefined;
    const absolute = /position\s*:\s*absolute/i.test(style);
    if (rel && !rel.external && w > 0 && h > 0) {
      // a washed-out watermark in full colour would cover the text
      if (data?.attrs.gain !== undefined || data?.attrs.blacklevel !== undefined) {
        lose(ctx, "watermark");
        continue;
      }
      ctx.mediaUsed.add(rel.target);
      ctx.report.images++;
      const image: ImageRef = { part: rel.target, crop: [0, 0, 0, 0], rotate: 0, alt: "" };
      if (absolute) out.push({ t: "float", box: { ...vmlBox(style, w, h), image } });
      else out.push({ t: "image", w, h, image, rp, href });
      continue;
    }
    if (find(s, "v:textpath")) {
      lose(ctx, "watermark");
      continue;
    }
    const content = find(s, "w:txbxContent");
    if (content && w > 0 && h > 0) {
      const fill = /^(f|false|0)$/i.test(s.attrs.filled ?? "t")
        ? ""
        : (hexColor(s.attrs.fillcolor?.replace("#", "")) ?? "");
      const box: FloatBox = {
        ...vmlBox(style, w, h),
        blocks: readNested(ctx, content),
        inset: [3.6, 7.2, 3.6, 7.2],
      };
      if (fill) box.fill = fill;
      if (!/^(f|false|0)$/i.test(s.attrs.stroked ?? "t")) {
        box.stroke = { width: 0.75, color: "000000", style: "solid", space: 0 };
      }
      if (absolute) out.push({ t: "float", box });
      else out.push({ t: "box", w, h, box, rp });
    } else if (!ole && !/visibility\s*:\s*hidden/i.test(style)) lose(ctx, "shape");
  }
  if (out.length === 0) {
    if (ole) lose(ctx, "ole");
    else if (shapes.length === 0) lose(ctx, "shape");
  }
  return out;
}

/** Text boxes have their own field state, so an unfinished field outside cannot swallow them. */
function readNested(ctx: Ctx, node: XmlNode): Block[] {
  if (ctx.depth > 8) return [];
  const saved = ctx.fields;
  const table = ctx.tableStyle;
  ctx.fields = [];
  ctx.tableStyle = undefined;
  ctx.depth++;
  const blocks = readBlocks(ctx, node.children);
  ctx.depth--;
  ctx.fields = saved;
  ctx.tableStyle = table;
  return blocks;
}

/**
 * An equation as one line of text, in the notation of `_math-linear.ts` (the one PDF → Word
 * writes a formula in): a fraction (a)/(b), a power a^b, a root √(a).
 */
export function mathText(node: XmlNode): string {
  const part = (name: string) => {
    const c = child(node, name);
    return c ? mathText(c) : "";
  };
  const prop = (pr: string, name: string) => child(child(node, pr), name)?.attrs["m:val"];
  switch (node.name) {
    case "m:t":
      return linearRun(node.text);
    case "m:f":
      return linearFrac(part("m:num"), part("m:den"), prop("m:fPr", "m:type") !== "noBar");
    case "m:sSup":
      return linearScript(part("m:e"), "", part("m:sup"));
    case "m:sSub":
      return linearScript(part("m:e"), part("m:sub"), "");
    case "m:sSubSup":
      return linearScript(part("m:e"), part("m:sub"), part("m:sup"));
    case "m:limLow":
      return linearScript(part("m:e"), part("m:lim"), "");
    case "m:limUpp":
      return linearScript(part("m:e"), "", part("m:lim"));
    case "m:rad":
      return linearRoot(part("m:e"), part("m:deg"));
    case "m:d":
      return linearFence(
        prop("m:dPr", "m:begChr") ?? "(",
        prop("m:dPr", "m:endChr") ?? ")",
        childrenOf(node, "m:e").map(mathText),
      );
    case "m:nary":
      return linearNary(
        prop("m:naryPr", "m:chr") ?? "∫",
        part("m:sub"),
        part("m:sup"),
        part("m:e"),
      );
    case "m:func":
      return `${part("m:fName")} ${part("m:e")}`;
    case "m:acc":
      return linearAccent(part("m:e"), prop("m:accPr", "m:chr") ?? "̂");
    case "m:bar":
      return linearAccent(part("m:e"), prop("m:barPr", "m:pos") === "top" ? "̅" : "̲");
    case "m:m":
      return linearGrid(childrenOf(node, "m:mr").map((r) => childrenOf(r, "m:e").map(mathText)));
    case "m:eqArr":
      // The lines of an equation array, one after another; Word's `#` sets the number that
      // follows it at the right margin: two spaces before it.
      return childrenOf(node, "m:e")
        .map((e) =>
          e.children
            .map((c) => (c.name === "m:r" && mathText(c) === "#" ? "  " : mathText(c)))
            .join(""),
        )
        .join(" ");
    default:
      return node.children.map(mathText).join("");
  }
}

function noteLabel(ctx: Ctx, kind: "f" | "e", id: string): string {
  const key = `${kind}${id}`;
  const known = ctx.noteLabels.get(key);
  if (known) return known;
  const count = [...ctx.noteLabels.keys()].filter((k) => k[0] === kind).length + 1;
  const label = formatListNumber(count, kind === "f" ? ctx.footnoteFormat : ctx.endnoteFormat);
  ctx.noteLabels.set(key, label);
  if (kind === "e") ctx.endnotes.push(key);
  else ctx.report.footnotes++;
  return label;
}

/** Reads the runs of one paragraph into inline items. */
function readInlines(
  ctx: Ctx,
  nodes: XmlNode[],
  paraChain: Style[],
  out: Inline[],
  href?: string,
): void {
  for (const n of nodes) {
    switch (n.name) {
      case "w:r":
        readRun(ctx, n, paraChain, out, href);
        break;
      case "w:hyperlink": {
        const id = n.attrs["r:id"];
        const rel = id ? ctx.rels.get(id) : undefined;
        const anchor = n.attrs["w:anchor"];
        const target = rel?.external
          ? safeUrl(withAnchor(rel.target, anchor))
          : anchor
            ? `#${anchor}`
            : undefined;
        if (target) ctx.report.links++;
        readInlines(ctx, n.children, paraChain, out, target ?? href);
        break;
      }
      case "w:fldSimple": {
        const instr = n.attrs["w:instr"] ?? "";
        const kind = pageField(instr);
        if (kind) {
          const first = find(n, "w:rPr");
          const rp = resolveRun(
            ctx,
            paraChain,
            child(first, "w:rStyle")?.attrs["w:val"],
            readRunProps(first, ctx.theme),
          );
          out.push({ t: "field", kind, rp });
        } else readInlines(ctx, n.children, paraChain, out, fieldHref(ctx, instr) ?? href);
        break;
      }
      case "w:bookmarkStart": {
        const name = n.attrs["w:name"];
        if (name && name !== "_GoBack") out.push({ t: "mark", name });
        break;
      }
      case "w:ins":
      case "w:moveTo":
      case "w:smartTag":
      case "w:customXml":
        readInlines(ctx, n.children, paraChain, out, href);
        break;
      case "w:dir":
      case "w:bdo": {
        const rtl = n.attrs["w:val"] === "rtl";
        const open = n.name === "w:dir" ? (rtl ? "\u202b" : "\u202a") : rtl ? "\u202e" : "\u202d";
        out.push({ t: "dir", ch: open });
        readInlines(ctx, n.children, paraChain, out, href);
        out.push({ t: "dir", ch: "\u202c" });
        break;
      }
      case "w:sdt":
        readInlines(ctx, child(n, "w:sdtContent")?.children ?? [], paraChain, out, href);
        break;
      case "mc:AlternateContent": {
        const pick = pickAlternate(n);
        if (pick) readInlines(ctx, pick.children, paraChain, out, href);
        break;
      }
      case "m:oMath":
      case "m:oMathPara": {
        const text = mathText(n).trim();
        if (!text) break;
        lose(ctx, "equation");
        const rp = resolveRun(ctx, paraChain, undefined, {
          ascii: "Cambria Math",
          other: "Cambria Math",
          italic: true,
        });
        out.push({ t: "text", text, rp });
        break;
      }
    }
  }
}

function pageField(instr: string): "PAGE" | "NUMPAGES" | null {
  const name = instr
    .trim()
    .split(/[\s\\]+/)[0]
    ?.toUpperCase();
  return name === "PAGE" ? "PAGE" : name === "NUMPAGES" ? "NUMPAGES" : null;
}

/** Only web and mail links are kept; a local file path means nothing to the reader of the PDF. */
export function safeUrl(url: string): string | undefined {
  // a PDF link is ASCII: everything else is percent-encoded
  const u = url.trim().replace(/[^!-~]+/g, (s) => {
    try {
      return encodeURIComponent(s);
    } catch {
      return ""; // half of a surrogate pair
    }
  });
  if (/^(https?|mailto|tel|ftp):/i.test(u)) return u;
  return /^www\./i.test(u) ? `http://${u}` : undefined;
}

/** Word keeps "page.html" and "section" of a link apart. */
const withAnchor = (url: string, anchor: string | undefined): string =>
  anchor && !url.includes("#") ? `${url}#${anchor}` : url;

function fieldHref(ctx: Ctx, instr: string): string | undefined {
  const m = instr.match(/^\s*HYPERLINK\s+(.*)$/is);
  if (!m) return undefined;
  const anchor = m[1].match(/\\l\s+"([^"]+)"/)?.[1];
  const url = m[1].match(/^"([^"]+)"/)?.[1];
  const target = url ? safeUrl(withAnchor(url, anchor)) : anchor ? `#${anchor}` : undefined;
  if (target) ctx.report.links++;
  return target;
}

function readRun(ctx: Ctx, run: XmlNode, paraChain: Style[], out: Inline[], href?: string): void {
  const rPr = child(run, "w:rPr");
  const charStyle = child(rPr, "w:rStyle")?.attrs["w:val"];
  const rp = resolveRun(ctx, paraChain, charStyle, readRunProps(rPr, ctx.theme));
  for (const n of run.children) {
    if (ctx.brokenFields && (n.name === "w:fldChar" || n.name === "w:instrText")) continue;
    if (n.name === "w:ruby") {
      for (const rr of childrenOf(child(n, "w:rubyBase"), "w:r")) {
        readRun(ctx, rr, paraChain, out, href);
      }
      continue;
    }
    if (n.name === "w:fldChar") {
      const type = n.attrs["w:fldCharType"];
      const top = ctx.fields[ctx.fields.length - 1];
      if (type === "begin") {
        const box = find(n, "w:checkBox");
        const state = child(box, "w:checked") ?? child(box, "w:default");
        ctx.fields.push({
          instr: "",
          phase: "instr",
          done: false,
          checked: box ? state !== undefined && on(state) : undefined,
        });
      } else if (type === "separate" && top) {
        top.phase = "result";
        top.href = fieldHref(ctx, top.instr);
      } else if (type === "end" && top) {
        ctx.fields.pop();
        const kind = pageField(top.instr);
        if (top.checked !== undefined && /FORMCHECKBOX/i.test(top.instr)) {
          out.push({ t: "text", text: top.checked ? "\u2612" : "\u2610", rp });
        }
        // a field without a cached result still shows its number
        if (kind && !top.done && !ctx.fields.some((f) => f.phase === "instr")) {
          out.push({ t: "field", kind, rp });
        }
      }
      continue;
    }
    if (n.name === "w:instrText") {
      const top = ctx.fields[ctx.fields.length - 1];
      if (top) top.instr += n.text;
      continue;
    }
    if (ctx.fields.some((f) => f.phase === "instr")) continue;
    const top = ctx.fields[ctx.fields.length - 1];
    const kind = top ? pageField(top.instr) : null;
    if (top && kind) {
      if (!top.done && (n.name === "w:t" || n.name === "w:rPr")) {
        if (n.name === "w:t") {
          top.done = true;
          out.push({ t: "field", kind, rp });
        }
      }
      continue;
    }
    const link = ctx.fields.reduce<string | undefined>((a, f) => f.href ?? a, undefined) ?? href;
    readRunItem(ctx, n, rp, out, link);
  }
}

function readRunItem(ctx: Ctx, n: XmlNode, rp: RunProps, out: Inline[], href?: string): void {
  if (rp.hidden) return;
  switch (n.name) {
    case "w:t": {
      if (!n.text) return;
      let text = n.text;
      if (isSymbolFont(rp.ascii)) {
        text = [...text].map((c) => symbolChar(c.codePointAt(0) ?? 32, rp.ascii)).join("");
      }
      out.push(href ? { t: "text", text, rp, href } : { t: "text", text, rp });
      return;
    }
    case "w:sym": {
      const code = Number.parseInt(n.attrs["w:char"] ?? "", 16);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return;
      out.push({ t: "text", text: symbolChar(code, n.attrs["w:font"] ?? ""), rp });
      return;
    }
    case "w:tab":
      out.push({ t: "tab", rp });
      return;
    case "w:ptab": {
      const a = n.attrs["w:alignment"];
      out.push({ t: "tab", rp, to: a === "center" ? "center" : a === "right" ? "right" : "left" });
      return;
    }
    case "w:br": {
      const type = n.attrs["w:type"];
      const kind = type === "page" ? "page" : type === "column" ? "column" : "line";
      out.push({ t: "br", kind, rp });
      return;
    }
    case "w:cr":
      out.push({ t: "br", kind: "line", rp });
      return;
    case "w:noBreakHyphen":
      out.push({ t: "text", text: "\u2011", rp });
      return;
    case "w:softHyphen":
      out.push({ t: "text", text: "\u00ad", rp });
      return;
    case "w:drawing":
      out.push(...readDrawing(ctx, n, rp, href));
      return;
    case "w:pict":
    case "w:object":
      out.push(...readPict(ctx, n, rp, href));
      return;
    case "mc:AlternateContent": {
      const pick = pickAlternate(n);
      for (const c of pick?.children ?? []) readRunItem(ctx, c, rp, out, href);
      return;
    }
    case "w:footnoteReference":
    case "w:endnoteReference": {
      const id = n.attrs["w:id"];
      if (id === undefined) return;
      const k = n.name === "w:footnoteReference" ? "f" : "e";
      noteLabel(ctx, k, id);
      out.push({ t: "note", id: `${k}${id}`, rp: { ...rp, vert: "super" } });
      return;
    }
    case "w:footnoteRef":
    case "w:endnoteRef":
      out.push({ t: "note", id: "", rp: { ...rp, vert: "super" } });
      return;
  }
}

function readPara(ctx: Ctx, node: XmlNode): Para {
  const pPr = child(node, "w:pPr");
  const direct = readParaProps(pPr);
  const styleId = direct.styleId ?? ctx.styles.defaultPara ?? "";
  const chain = styleChain(ctx.styles, styleId);

  let patch: ParaPatch = mergePara(ctx.styles.defaults.pp, ctx.tableStyle?.pp ?? {});
  let stylePatch: ParaPatch = {};
  for (const s of chain) stylePatch = mergePara(stylePatch, s.pp);
  patch = mergePara(patch, stylePatch);

  const numId = direct.numId ?? stylePatch.numId;
  const ilvl = direct.ilvl ?? stylePatch.ilvl ?? 0;
  let label: ListLabel | undefined;
  const markPatch = readRunProps(child(pPr, "w:rPr"), ctx.theme);
  const mark = resolveRun(ctx, chain, undefined, markPatch);
  if (numId !== undefined && numId !== "0") {
    const n = nextNumber(ctx, numId, ilvl);
    if (n) {
      // the list's own indents win over the style's, unless the style brought the list in
      patch =
        direct.numId !== undefined
          ? mergePara(patch, n.level.pp)
          : mergePara(mergePara(patch, n.level.pp), {
              ...stylePatch,
              tabs: stylePatch.tabs ?? [],
            });
      const symbol = isSymbolFont(n.level.symbolFont) || n.level.format === "bullet";
      const rp: RunProps = { ...mark, underline: "", ...n.level.rp };
      if (symbol) {
        // the bullet is an ordinary character now, the symbol font would not have it
        rp.ascii = mark.ascii;
        rp.other = mark.other;
      }
      if (n.label) {
        label = { text: n.label, rp, suffix: n.level.suffix, align: n.level.align };
      }
      if (!ctx.listNums.has(numId)) {
        ctx.listNums.add(numId);
        ctx.report.lists++;
      }
    }
  }
  patch = mergePara(patch, direct);
  const { numId: _n, ilvl: _l, ...rest } = patch;
  const pp: ParaProps = { ...BASE_PARA, ...rest, styleId };
  if (patch.outline === undefined) {
    for (const s of chain) {
      const o = outlineFromName(s.name) || outlineFromName(s.id.replace(/(\d)$/, " $1"));
      if (o) pp.outline = o;
    }
  }

  const inlines: Inline[] = [];
  readInlines(ctx, node.children, chain, inlines);
  if (inlines.some((i) => i.t === "text" && hasRtl(i.text))) lose(ctx, "rtl");
  ctx.report.paragraphs++;
  if (pp.outline > 0) ctx.report.headings++;
  const para: Para = { t: "p", pp, inlines, mark };
  if (label) para.label = label;
  return para;
}

/* ------------------------------------------------------------------ tables */

type Side = "top" | "left" | "bottom" | "right";
type BorderSet = Partial<Record<Side | "insideH" | "insideV", Border | null>>;

function readBorders(node: XmlNode | undefined): BorderSet {
  const out: BorderSet = {};
  if (!node) return out;
  const set = (key: keyof BorderSet, ...names: string[]) => {
    for (const n of names) {
      const b = borderOf(child(node, n));
      if (b !== undefined) out[key] = b;
    }
  };
  set("top", "w:top");
  set("bottom", "w:bottom");
  set("left", "w:start", "w:left");
  set("right", "w:end", "w:right");
  set("insideH", "w:insideH");
  set("insideV", "w:insideV");
  return out;
}

function readMargins(node: XmlNode | undefined): Partial<Record<Side, number>> {
  const out: Partial<Record<Side, number>> = {};
  if (!node) return out;
  const get = (...names: string[]) => {
    for (const n of names) {
      const c = child(node, n);
      const v = measure(c?.attrs["w:w"]);
      if (c && v !== null && c.attrs["w:type"] !== "nil") return clamp(v, 0, 400);
    }
    return undefined;
  };
  const top = get("w:top");
  const bottom = get("w:bottom");
  const left = get("w:left", "w:start");
  const right = get("w:right", "w:end");
  if (top !== undefined) out.top = top;
  if (bottom !== undefined) out.bottom = bottom;
  if (left !== undefined) out.left = left;
  if (right !== undefined) out.right = right;
  return out;
}

interface CondFormat {
  borders: BorderSet;
  shade: string | null;
  rp: RunPatch;
  pp: ParaPatch;
}

function condOf(node: XmlNode | undefined, theme: Theme): CondFormat {
  const tcPr = child(node, "w:tcPr");
  const borders = {
    ...readBorders(child(child(node, "w:tblPr"), "w:tblBorders")),
    ...readBorders(child(tcPr, "w:tcBorders")),
  };
  return {
    borders,
    shade: shadeColor(child(tcPr, "w:shd")),
    rp: readRunProps(child(node, "w:rPr"), theme),
    pp: readParaProps(child(node, "w:pPr")),
  };
}

/** Table rows, also those inside content controls and tracked insertions. */
function rowsOf(node: XmlNode): XmlNode[] {
  const out: XmlNode[] = [];
  for (const c of node.children) {
    if (c.name === "w:tr") {
      if (!find(child(c, "w:trPr"), "w:del")) out.push(c);
    } else if (c.name === "w:sdt") out.push(...rowsOf(child(c, "w:sdtContent") ?? c));
    else if (c.name === "w:ins" || c.name === "w:customXml") out.push(...rowsOf(c));
  }
  return out;
}

function cellsOf(node: XmlNode): XmlNode[] {
  const out: XmlNode[] = [];
  for (const c of node.children) {
    if (c.name === "w:tc") out.push(c);
    else if (c.name === "w:sdt") out.push(...cellsOf(child(c, "w:sdtContent") ?? c));
    else if (c.name === "w:customXml") out.push(...cellsOf(c));
  }
  return out;
}

function readTable(ctx: Ctx, node: XmlNode): Table {
  const tblPr = child(node, "w:tblPr");
  const styleId = child(tblPr, "w:tblStyle")?.attrs["w:val"] ?? ctx.styles.defaultTable;
  const chain = styleChain(ctx.styles, styleId);
  const styleTblPr = chain.map((s) => child(s.node, "w:tblPr"));

  let borders: BorderSet = {};
  let margins: Partial<Record<Side, number>> = { left: 5.4, right: 5.4, top: 0, bottom: 0 };
  let whole: CondFormat = { borders: {}, shade: null, rp: {}, pp: {} };
  const cond = new Map<TableCond, CondFormat>();
  chain.forEach((s, i) => {
    borders = { ...borders, ...readBorders(child(styleTblPr[i], "w:tblBorders")) };
    margins = { ...margins, ...readMargins(child(styleTblPr[i], "w:tblCellMar")) };
    const c = condOf(s.node, ctx.theme);
    whole = {
      borders: { ...whole.borders, ...c.borders },
      shade: c.shade ?? whole.shade,
      rp: { ...whole.rp, ...c.rp },
      pp: mergePara(whole.pp, c.pp),
    };
    for (const p of childrenOf(s.node, "w:tblStylePr")) {
      const type = p.attrs["w:type"] as TableCond;
      const prev = cond.get(type);
      const cur = condOf(p, ctx.theme);
      cond.set(type, {
        borders: { ...prev?.borders, ...cur.borders },
        shade: cur.shade ?? prev?.shade ?? null,
        rp: { ...prev?.rp, ...cur.rp },
        pp: mergePara(prev?.pp ?? {}, cur.pp),
      });
    }
  });
  borders = { ...borders, ...readBorders(child(tblPr, "w:tblBorders")) };
  margins = { ...margins, ...readMargins(child(tblPr, "w:tblCellMar")) };

  const look = child(tblPr, "w:tblLook");
  const bits = Number.parseInt(look?.attrs["w:val"] ?? "", 16);
  const flag = (attr: string, bit: number, dflt: boolean) => {
    const v = look?.attrs[attr];
    if (v !== undefined) return !/^(0|false|off)$/i.test(v);
    return Number.isFinite(bits) ? (bits & bit) !== 0 : dflt;
  };
  const useFirstRow = flag("w:firstRow", 0x20, true);
  const useLastRow = flag("w:lastRow", 0x40, false);
  const useFirstCol = flag("w:firstColumn", 0x80, true);
  const useLastCol = flag("w:lastColumn", 0x100, false);
  const useBands = !flag("w:noHBand", 0x200, false);

  const trs = rowsOf(node);
  const grid = childrenOf(child(node, "w:tblGrid"), "w:gridCol").map((c) =>
    clamp(measure(c.attrs["w:w"]) ?? 0, 0, 4000),
  );
  const spanOf = (tc: XmlNode) =>
    clamp(Math.trunc(num(child(child(tc, "w:tcPr"), "w:gridSpan")?.attrs["w:val"]) ?? 1), 1, 100);
  let columns = grid.length;
  for (const tr of trs) {
    const skip = num(child(child(tr, "w:trPr"), "w:gridBefore")?.attrs["w:val"]) ?? 0;
    columns = Math.max(
      columns,
      cellsOf(tr).reduce((a, tc) => a + spanOf(tc), skip),
    );
  }
  columns = Math.min(columns, 200);
  while (grid.length < columns) grid.push(0);

  const savedTable = ctx.tableStyle;
  const rows: Row[] = trs.map((tr, r) => {
    const trPr = child(tr, "w:trPr");
    const skip = clamp(num(child(trPr, "w:gridBefore")?.attrs["w:val"]) ?? 0, 0, columns);
    const heightNode = child(trPr, "w:trHeight");
    const headerNode = child(trPr, "w:tblHeader");
    const cant = child(trPr, "w:cantSplit");
    const tcs = cellsOf(tr);
    let col = skip;
    const isFirst = r === 0 && useFirstRow;
    const isLast = r === trs.length - 1 && useLastRow;
    const band = useBands && !isFirst && !isLast ? (r - (useFirstRow ? 1 : 0)) % 2 : -1;
    const cells: Cell[] = tcs.map((tc, i) => {
      const tcPr = child(tc, "w:tcPr");
      const span = Math.min(spanOf(tc), Math.max(1, columns - col));
      const at = col;
      col += span;
      const atLeft = at === 0;
      const atRight = at + span >= columns || i === tcs.length - 1;
      const layers: CondFormat[] = [whole];
      const add = (k: TableCond, when: boolean) => {
        const c = cond.get(k);
        if (when && c) layers.push(c);
      };
      add("band1Horz", band === 0);
      add("band2Horz", band === 1);
      add("firstCol", useFirstCol && atLeft);
      add("lastCol", useLastCol && atRight);
      add("firstRow", isFirst);
      add("lastRow", isLast);

      const sides: BorderSet = {
        top: r === 0 ? borders.top : borders.insideH,
        bottom: r === trs.length - 1 ? borders.bottom : borders.insideH,
        left: atLeft ? borders.left : borders.insideV,
        right: atRight ? borders.right : borders.insideV,
      };
      for (const l of layers.slice(1)) {
        for (const s of ["top", "bottom", "left", "right"] as const) {
          const b = l.borders[s];
          if (b !== undefined) sides[s] = b;
        }
        if (l.borders.insideV !== undefined) {
          if (!atLeft) sides.left = l.borders.insideV;
          if (!atRight) sides.right = l.borders.insideV;
        }
      }
      Object.assign(sides, readBorders(child(tcPr, "w:tcBorders")));
      const cellBorders: Cell["borders"] = {};
      for (const s of ["top", "bottom", "left", "right"] as const) {
        const b = sides[s];
        if (b) cellBorders[s] = b;
      }
      let shade = "";
      for (const l of layers) if (l.shade !== null) shade = l.shade;
      const ownShade = shadeColor(child(tcPr, "w:shd"));
      if (ownShade !== null) shade = ownShade;
      const m = { ...margins, ...readMargins(child(tcPr, "w:tcMar")) };
      const vm = child(tcPr, "w:vMerge");
      const va = child(tcPr, "w:vAlign")?.attrs["w:val"];
      const tcW = child(tcPr, "w:tcW");
      ctx.tableStyle = {
        rp: Object.assign({}, ...layers.map((l) => l.rp)) as RunPatch,
        pp: layers.reduce<ParaPatch>((a, l) => mergePara(a, l.pp), {}),
      };
      ctx.depth++;
      const blocks = ctx.depth > 12 ? [] : readBlocks(ctx, tc.children);
      ctx.depth--;
      return {
        span,
        vMerge: vm ? (vm.attrs["w:val"] === "restart" ? "start" : "cont") : "none",
        blocks,
        borders: cellBorders,
        shade,
        margin: [m.top ?? 0, m.right ?? 5.4, m.bottom ?? 0, m.left ?? 5.4],
        vAlign: va === "center" ? "center" : va === "bottom" ? "bottom" : "top",
        width:
          tcW && (tcW.attrs["w:type"] ?? "dxa") === "dxa"
            ? Math.max(0, measure(tcW.attrs["w:w"]) ?? 0)
            : 0,
      };
    });
    return {
      cells,
      skip,
      height: clamp(measure(heightNode?.attrs["w:val"]) ?? 0, 0, 1600),
      exact: heightNode?.attrs["w:hRule"] === "exact",
      header: headerNode ? on(headerNode) : false,
      cantSplit: cant ? on(cant) : false,
    };
  });
  ctx.tableStyle = savedTable;

  // a file without a usable grid: take the widths from the cells
  if (grid.some((g) => g <= 0)) {
    for (const row of rows) {
      let c = row.skip;
      for (const cell of row.cells) {
        if (cell.span === 1 && cell.width > 0 && grid[c] <= 0) grid[c] = cell.width;
        c += cell.span;
      }
    }
  }
  const tblW = child(tblPr, "w:tblW");
  const wType = tblW?.attrs["w:type"] ?? "auto";
  const wVal = tblW?.attrs["w:w"] ?? "";
  const pctText = wVal.endsWith("%");
  const width: Table["width"] =
    wType === "pct" || pctText
      ? { kind: "pct", value: clamp((num(wVal) ?? 0) / (pctText ? 100 : 5000), 0, 2) }
      : wType === "dxa"
        ? { kind: "pt", value: Math.max(0, measure(wVal) ?? 0) }
        : { kind: "auto", value: 0 };
  const jc = child(tblPr, "w:jc")?.attrs["w:val"];
  const pos = child(tblPr, "w:tblpPr");
  const spec = pos?.attrs["w:tblpXSpec"];
  const posX = measure(pos?.attrs["w:tblpX"]) ?? 0;
  ctx.report.tables++;
  return {
    t: "table",
    grid,
    rows,
    indent: measure(child(tblPr, "w:tblInd")?.attrs["w:w"]) ?? 0,
    align: jc === "center" ? "center" : jc === "right" || jc === "end" ? "right" : "left",
    width,
    fixed: child(tblPr, "w:tblLayout")?.attrs["w:type"] === "fixed",
    rtl: [...styleTblPr, tblPr].reduce((rtl, pr) => {
      const v = child(pr, "w:bidiVisual");
      return v ? on(v) : rtl;
    }, false),
    float: !pos
      ? ""
      : spec === "right" || spec === "outside" || (!spec && posX > 240)
        ? "right"
        : "left",
  };
}

function readBlocks(ctx: Ctx, nodes: XmlNode[]): Block[] {
  const out: Block[] = [];
  for (const n of nodes) {
    switch (n.name) {
      case "w:p":
        out.push(readPara(ctx, n));
        break;
      case "w:tbl":
        out.push(readTable(ctx, n));
        break;
      case "w:sdt":
        out.push(...readBlocks(ctx, child(n, "w:sdtContent")?.children ?? []));
        break;
      case "w:ins":
      case "w:moveTo":
      case "w:customXml":
        out.push(...readBlocks(ctx, n.children));
        break;
      case "mc:AlternateContent":
        out.push(...readBlocks(ctx, pickAlternate(n)?.children ?? []));
        break;
      case "m:oMathPara": {
        // an equation between paragraphs: give it a paragraph of its own
        out.push(readPara(ctx, { name: "w:p", attrs: {}, children: [n], text: "" }));
        break;
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ sections */

export function readPageSetup(sect: XmlNode | undefined): PageSetup {
  const page: PageSetup = { ...A4_PAGE };
  const sz = child(sect, "w:pgSz");
  const w = measure(sz?.attrs["w:w"]);
  const h = measure(sz?.attrs["w:h"]);
  if (w !== null && w > 0) page.widthPt = w;
  if (h !== null && h > 0) page.heightPt = h;
  const mar = child(sect, "w:pgMar");
  const m = (k: string) => measure(mar?.attrs[k]);
  const top = m("w:top");
  const right = m("w:right");
  const bottom = m("w:bottom");
  const left = m("w:left");
  const gutter = Math.max(0, m("w:gutter") ?? 0);
  // a negative vertical margin means "exactly this far", its size is what counts
  if (top !== null) page.marginTopPt = Math.abs(top);
  if (bottom !== null) page.marginBottomPt = Math.abs(bottom);
  if (right !== null) page.marginRightPt = Math.max(0, right);
  if (left !== null) page.marginLeftPt = Math.max(0, left) + gutter;
  // Guard against nonsense values that would leave no room to draw.
  if (page.widthPt < 72 || page.widthPt > 4000) page.widthPt = A4_PAGE.widthPt;
  if (page.heightPt < 72 || page.heightPt > 4000) page.heightPt = A4_PAGE.heightPt;
  const sideRoom = Math.min(72, page.widthPt / 2);
  if (page.marginLeftPt + page.marginRightPt > page.widthPt - sideRoom) {
    page.marginLeftPt = Math.min(A4_PAGE.marginLeftPt, page.widthPt / 8);
    page.marginRightPt = page.marginLeftPt;
  }
  if (page.marginTopPt + page.marginBottomPt > page.heightPt - Math.min(72, page.heightPt / 2)) {
    page.marginTopPt = Math.min(A4_PAGE.marginTopPt, page.heightPt / 8);
    page.marginBottomPt = page.marginTopPt;
  }
  return page;
}

type Story = (id: string) => Promise<Block[] | null>;

async function readSection(
  sect: XmlNode | undefined,
  blocks: Block[],
  prev: Section | undefined,
  story: Story,
): Promise<Section> {
  const page = readPageSetup(sect);
  const mar = child(sect, "w:pgMar");
  const inner = page.widthPt - page.marginLeftPt - page.marginRightPt;
  const colsNode = child(sect, "w:cols");
  const gap = clamp(measure(colsNode?.attrs["w:space"]) ?? 36, 0, inner / 2);
  const own = childrenOf(colsNode, "w:col");
  let widths: number[];
  let colGap = gap;
  if (own.length > 1) {
    widths = own.map((c) => Math.max(18, measure(c.attrs["w:w"]) ?? inner / own.length));
    colGap = clamp(measure(own[0].attrs["w:space"]) ?? gap, 0, inner / 2);
    const total = widths.reduce((a, b) => a + b, 0) + colGap * (widths.length - 1);
    if (total > inner) widths = widths.map((x) => (x * inner) / total);
  } else {
    const n = clamp(Math.trunc(num(colsNode?.attrs["w:num"]) ?? 1), 1, 12);
    const each = (inner - gap * (n - 1)) / n;
    widths = each >= 18 ? Array.from({ length: n }, () => each) : [inner];
  }
  const typeVal = child(sect, "w:type")?.attrs["w:val"];
  const type: Section["type"] =
    typeVal === "continuous" ||
    typeVal === "evenPage" ||
    typeVal === "oddPage" ||
    typeVal === "nextColumn"
      ? typeVal
      : "nextPage";
  const headers: Section["headers"] = { ...prev?.headers };
  const footers: Section["footers"] = { ...prev?.footers };
  for (const ref of sect?.children ?? []) {
    const isHeader = ref.name === "w:headerReference";
    if (!isHeader && ref.name !== "w:footerReference") continue;
    const kind = ref.attrs["w:type"];
    const key = kind === "first" || kind === "even" ? kind : "default";
    const content = ref.attrs["r:id"] ? await story(ref.attrs["r:id"]) : null;
    if (content) (isHeader ? headers : footers)[key] = content;
  }
  const title = child(sect, "w:titlePg");
  const pg = child(sect, "w:pgNumType");
  const sep = colsNode?.attrs["w:sep"];
  return {
    page,
    headerPt: clamp(measure(mar?.attrs["w:header"]) ?? 35.4, 0, page.heightPt / 2),
    footerPt: clamp(measure(mar?.attrs["w:footer"]) ?? 35.4, 0, page.heightPt / 2),
    type,
    cols: { gap: colGap, widths },
    colLine: sep !== undefined && !/^(0|false|off)$/i.test(sep),
    headers,
    footers,
    titlePage: title ? on(title) : false,
    pageStart: num(pg?.attrs["w:start"]),
    pageFormat: pg?.attrs["w:fmt"] ?? "decimal",
    blocks,
  };
}

/* ------------------------------------------------------------------ package */

function readTheme(root: XmlNode | null): Theme {
  const major = find(find(root, "a:majorFont"), "a:latin")?.attrs.typeface;
  const minor = find(find(root, "a:minorFont"), "a:latin")?.attrs.typeface;
  const colors: Record<string, string> = Object.create(null);
  const scheme = find(root, "a:clrScheme");
  for (const c of scheme?.children ?? []) {
    const key = c.name.replace(/^a:/, "");
    const hex =
      hexColor(child(c, "a:srgbClr")?.attrs.val) ?? hexColor(child(c, "a:sysClr")?.attrs.lastClr);
    if (hex) colors[key] = hex;
  }
  const alias: Record<string, string> = {
    tx1: "dk1",
    bg1: "lt1",
    tx2: "dk2",
    bg2: "lt2",
    text1: "dk1",
    background1: "lt1",
    text2: "dk2",
    background2: "lt2",
    dark1: "dk1",
    light1: "lt1",
    dark2: "dk2",
    light2: "lt2",
    hyperlink: "hlink",
    followedHyperlink: "folHlink",
  };
  for (const [a, b] of Object.entries(alias)) if (colors[b]) colors[a] = colors[b];
  return { major: major || "Calibri Light", minor: minor || "Calibri", colors };
}

/** Resolves a relationship target against the folder of its part. */
export function resolveTarget(base: string, target: string): string {
  const path = target.startsWith("/") ? target.slice(1) : `${base}${target}`;
  const out: string[] = [];
  for (const seg of path.replace(/\\/g, "/").split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/").toLowerCase();
}

/** Why a file is not a .docx, told from its first bytes. */
export function sniffNotDocx(data: Uint8Array): DocxError | null {
  if (data.length === 0) return "empty";
  if (data[0] === 0x50 && data[1] === 0x4b) return null;
  if (data[0] === 0xd0 && data[1] === 0xcf && data[2] === 0x11 && data[3] === 0xe0) {
    // an OLE container: a .doc, or a password-protected .docx (its stream is EncryptedPackage)
    const head = data.subarray(0, Math.min(data.length, 4 * 1024 * 1024));
    const mark = "EncryptedPackage";
    outer: for (let i = 0; i + mark.length * 2 <= head.length; i++) {
      for (let k = 0; k < mark.length; k++) {
        if (head[i + k * 2] !== mark.charCodeAt(k) || head[i + k * 2 + 1] !== 0) continue outer;
      }
      return "encrypted";
    }
    return "oldDoc";
  }
  return "notZip";
}

export type DocxResult = { ok: true; doc: DocxModel } | { ok: false; error: DocxError };

/** Opens a .docx and reads everything the layout needs. */
export async function readDocx(data: Uint8Array, inflate: Inflate): Promise<DocxResult> {
  const bad = sniffNotDocx(data);
  if (bad) return { ok: false, error: bad };
  const zip = readZip(data);
  if (!zip) return { ok: false, error: "broken" };

  const bytesOf = async (name: string, limit: number): Promise<Uint8Array | null> => {
    const part = zip.get(name);
    if (!part || part.size > limit) return null;
    const bytes = await unzip(data, part, inflate);
    return bytes && bytes.length <= limit ? bytes : null;
  };
  const xmlOf = async (name: string): Promise<XmlNode | null> => {
    const bytes = await bytesOf(name, MAX_XML);
    if (!bytes) return null;
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
    return parseXml(new TextDecoder(utf16 ? "utf-16le" : "utf-8").decode(bytes));
  };
  const relsOf = async (part: string): Promise<Map<string, Rel>> => {
    const slash = part.lastIndexOf("/");
    const dir = part.slice(0, slash + 1);
    const root = await xmlOf(`${dir}_rels/${part.slice(slash + 1)}.rels`);
    const out = new Map<string, Rel>();
    for (const r of root?.children ?? []) {
      const id = r.attrs.Id;
      const target = r.attrs.Target;
      if (!id || target === undefined) continue;
      const external = r.attrs.TargetMode === "External";
      out.set(id, {
        target: external ? target : resolveTarget(dir, target),
        external,
        type: (r.attrs.Type ?? "").split("/").pop() ?? "",
      });
    }
    return out;
  };

  const pkgRels = (await xmlOf("_rels/.rels"))?.children ?? [];
  const mainTarget = pkgRels.find((r) => /\/officeDocument$/.test(r.attrs.Type ?? ""))?.attrs
    .Target;
  let main = mainTarget ? resolveTarget("", mainTarget) : "word/document.xml";
  if (!zip.has(main)) main = "word/document.xml";
  if (!zip.has(main)) {
    const other = zip.has("xl/workbook.xml") || zip.has("ppt/presentation.xml");
    return { ok: false, error: other ? "otherOffice" : "noDocument" };
  }
  if ((zip.get(main)?.size ?? 0) > MAX_XML) return { ok: false, error: "tooBig" };
  const docRoot = await xmlOf(main);
  const body = child(docRoot, "w:body");
  if (!docRoot || !body) return { ok: false, error: "unreadable" };

  const dir = main.slice(0, main.lastIndexOf("/") + 1);
  const rels = await relsOf(main);
  const partByType = (type: string, fallback: string): string => {
    for (const r of rels.values()) if (r.type === type && !r.external) return r.target;
    return `${dir}${fallback}`.toLowerCase();
  };
  const theme = readTheme(await xmlOf(partByType("theme", "theme/theme1.xml")));
  const styles = readStyles(await xmlOf(partByType("styles", "styles.xml")), theme);
  const numbering = readNumbering(await xmlOf(partByType("numbering", "numbering.xml")), theme);
  const settings = await xmlOf(partByType("settings", "settings.xml"));

  const report: DocxReport = {
    paragraphs: 0,
    headings: 0,
    tables: 0,
    images: 0,
    lists: 0,
    footnotes: 0,
    links: 0,
    headers: false,
    lost: {},
  };
  const ctx: Ctx = {
    theme,
    styles,
    numbering,
    counters: new Map(),
    startedNums: new Set(),
    rels,
    report,
    listNums: new Set(),
    mediaUsed: new Set(),
    noteLabels: new Map(),
    footnoteFormat: find(child(settings, "w:footnotePr"), "w:numFmt")?.attrs["w:val"] ?? "decimal",
    endnoteFormat: find(child(settings, "w:endnotePr"), "w:numFmt")?.attrs["w:val"] ?? "lowerRoman",
    endnotes: [],
    fields: [],
    brokenFields: false,
    depth: 0,
  };
  const marks = findAll(body, "w:fldChar").map((n) => n.attrs["w:fldCharType"]);
  ctx.brokenFields =
    marks.filter((m) => m === "begin").length !== marks.filter((m) => m === "end").length;

  /** A header, footer or notes part has its own relationships. */
  const withPart = async <T>(part: string, read: (root: XmlNode) => T): Promise<T | null> => {
    const root = await xmlOf(part);
    if (!root) return null;
    const saved = ctx.rels;
    const fields = ctx.fields;
    ctx.rels = await relsOf(part);
    ctx.fields = [];
    const out = read(root);
    ctx.rels = saved;
    ctx.fields = fields;
    return out;
  };
  const stories = new Map<string, Block[] | null>();
  const story: Story = async (id) => {
    const rel = rels.get(id);
    if (!rel || rel.external) return null;
    if (!stories.has(rel.target)) {
      stories.set(rel.target, await withPart(rel.target, (r) => readBlocks(ctx, r.children)));
    }
    return stories.get(rel.target) ?? null;
  };

  // split the body into sections: a sectPr inside a paragraph ends the section there
  const groups: Array<{ nodes: XmlNode[]; sect?: XmlNode }> = [];
  let cur: XmlNode[] = [];
  const walk = (nodes: XmlNode[]): void => {
    for (const n of nodes) {
      if (n.name === "w:sectPr") {
        groups.push({ nodes: cur, sect: n });
        cur = [];
        continue;
      }
      const sdt = n.name === "w:sdt" ? child(n, "w:sdtContent") : undefined;
      if (sdt && find(sdt, "w:sectPr")) {
        walk(sdt.children);
        continue;
      }
      cur.push(n);
      const sect = n.name === "w:p" ? child(child(n, "w:pPr"), "w:sectPr") : undefined;
      if (sect) {
        groups.push({ nodes: cur, sect });
        cur = [];
      }
    }
  };
  walk(body.children);
  if (cur.length > 0 || groups.length === 0) groups.push({ nodes: cur });

  const sections: Section[] = [];
  for (const g of groups) {
    const blocks = readBlocks(ctx, g.nodes);
    // a paragraph that only carries the section break leaves no empty line behind
    const last = blocks[blocks.length - 1];
    const holder = g.nodes[g.nodes.length - 1];
    if (
      blocks.length > 1 &&
      last?.t === "p" &&
      last.inlines.length === 0 &&
      holder?.name === "w:p" &&
      child(child(holder, "w:pPr"), "w:sectPr")
    ) {
      blocks.pop();
    }
    sections.push(await readSection(g.sect, blocks, sections[sections.length - 1], story));
  }

  const notes = new Map<string, Block[]>();
  for (const [kind, type, file, tag] of [
    ["f", "footnotes", "footnotes.xml", "w:footnote"],
    ["e", "endnotes", "endnotes.xml", "w:endnote"],
  ] as const) {
    if (![...ctx.noteLabels.keys()].some((k) => k[0] === kind)) continue;
    await withPart(partByType(type, file), (root) => {
      for (const n of childrenOf(root, tag)) {
        const key = `${kind}${n.attrs["w:id"]}`;
        if (ctx.noteLabels.has(key)) notes.set(key, readBlocks(ctx, n.children));
      }
    });
  }

  report.headers = sections.some(
    (s) => Object.keys(s.headers).length + Object.keys(s.footers).length > 0,
  );

  const media = new Map<string, Uint8Array>();
  for (const part of ctx.mediaUsed) {
    const bytes = await bytesOf(part, MAX_MEDIA);
    if (bytes) media.set(part, bytes);
  }

  const fontTablePart = partByType("fontTable", "fontTable.xml");
  const fontTable = await xmlOf(fontTablePart);
  const fontRels = await relsOf(fontTablePart);
  const fonts: EmbeddedFont[] = [];
  const fontData = new Map<string, Uint8Array>();
  const fontClass: DocxModel["fontClass"] = new Map();
  for (const f of childrenOf(fontTable, "w:font")) {
    const family = f.attrs["w:name"];
    if (!family) continue;
    const kind = child(f, "w:family")?.attrs["w:val"];
    const pitch = child(f, "w:pitch")?.attrs["w:val"];
    const charset = child(f, "w:charset")?.attrs["w:val"];
    const cls =
      charset === "02"
        ? "symbol"
        : pitch === "fixed" || kind === "modern"
          ? "mono"
          : kind === "roman"
            ? "serif"
            : kind === "swiss"
              ? "sans"
              : kind === "script"
                ? "script"
                : null;
    if (cls) fontClass.set(family.toLowerCase(), cls);
    for (const [tag, bold, italic] of [
      ["w:embedRegular", false, false],
      ["w:embedBold", true, false],
      ["w:embedItalic", false, true],
      ["w:embedBoldItalic", true, true],
    ] as const) {
      const e = child(f, tag);
      const rel = e?.attrs["r:id"] ? fontRels.get(e.attrs["r:id"]) : undefined;
      if (!e || !rel || rel.external) continue;
      const bytes = await bytesOf(rel.target, MAX_MEDIA);
      if (!bytes) continue;
      fonts.push({ family, bold, italic, part: rel.target, key: e.attrs["w:fontKey"] ?? "" });
      fontData.set(rel.target, bytes);
    }
  }

  const core = await xmlOf("docprops/core.xml");
  const doc: DocxModel = {
    title: (child(core, "dc:title")?.text ?? "").trim(),
    author: (child(core, "dc:creator")?.text ?? "").trim(),
    sections,
    notes,
    noteLabels: ctx.noteLabels,
    endnotes: ctx.endnotes,
    evenOdd: (() => {
      const n = child(settings, "w:evenAndOddHeaders");
      return n ? on(n) : false;
    })(),
    compat:
      num(
        findAll(settings, "w:compatSetting").find((c) => c.attrs["w:name"] === "compatibilityMode")
          ?.attrs["w:val"],
      ) ?? 12,
    defaultTab: clamp(measure(child(settings, "w:defaultTabStop")?.attrs["w:val"]) ?? 36, 2, 400),
    media,
    fonts,
    fontData,
    fontClass,
    report,
  };
  if (!hasContent(doc)) return { ok: false, error: "blank" };
  return { ok: true, doc };
}

function hasContent(doc: DocxModel): boolean {
  const inBlocks = (blocks: Block[]): boolean =>
    blocks.some((b) =>
      b.t === "table"
        ? b.rows.length > 0
        : b.label !== undefined ||
          b.inlines.some(
            (i) =>
              (i.t === "text" && i.text.trim() !== "") ||
              i.t === "image" ||
              i.t === "float" ||
              i.t === "box",
          ),
    );
  return doc.sections.some((s) => inBlocks(s.blocks));
}

/** Plain text of a block list: headings for the PDF outline, and tests. */
export function blockText(blocks: Block[]): string {
  return blocks
    .map((b) =>
      b.t === "p"
        ? b.inlines.map((i) => (i.t === "text" ? i.text : i.t === "tab" ? " " : "")).join("")
        : b.rows.map((r) => r.cells.map((c) => blockText(c.blocks)).join("\t")).join("\n"),
    )
    .join("\n");
}
