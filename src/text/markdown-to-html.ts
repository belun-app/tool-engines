/**
 * Markdown to HTML: a CommonMark 0.31 parser (block structure by the reference two-phase
 * algorithm: nested lists and quotes, lazy lines, setext and ATX headings, fenced and
 * indented code, reference definitions) with the GFM extensions tables, task lists,
 * strikethrough and bare-URL links. Raw HTML in the input is escaped, not passed through,
 * and link targets are limited to safe URL schemes.
 */
import { InlineNode, InlineParser, type RefMap, unescapeString } from "./_markdown-inline.js";

export interface MarkdownToHtmlResult {
  html: string;
  lineCount: number;
  charCount: number;
}

export interface MarkdownToHtmlOptions {
  /** Every line break inside a paragraph becomes <br>, as in GitHub issues and comments. */
  breaks?: boolean;
  /** Headings get GitHub-style id slugs ("## Getting started" → id="getting-started"). */
  headingIds?: boolean;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** URL schemes a link or image may use; anything else becomes "#". */
const SAFE_SCHEMES = new Set(["http", "https", "ftp", "mailto", "tel"]);

/**
 * Link and image destinations: relative URLs, #fragments and the SAFE_SCHEMES. Control
 * characters are removed first (browsers strip leading C0 controls and spaces and drop
 * tabs and line breaks anywhere in a URL, so "\u0001javascript:" and "java\tscript:"
 * still run as javascript:), then the scheme, if any, is checked against the allow-list.
 * Percent-encoded controls ("%01javascript:") are not decoded by browsers in the scheme,
 * so they make the scheme invalid rather than hide one.
 */
export function sanitizeHref(url: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
  const t = url.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(t);
  if (scheme && !SAFE_SCHEMES.has(scheme[1].toLowerCase())) return "#";
  return t;
}

// ---------------------------------------------------------------------------
// Block structure

type BlockType =
  | "document"
  | "blockquote"
  | "list"
  | "item"
  | "paragraph"
  | "heading"
  | "thematic_break"
  | "code_block"
  | "table";

type Align = "" | "left" | "center" | "right";

interface ListData {
  type: "bullet" | "ordered";
  tight: boolean;
  bulletChar: string;
  start: number;
  delimiter: string;
  padding: number;
  markerOffset: number;
}

/** Deepest nesting of quotes and lists; markers past it are read as text. */
const MAX_NESTING = 100;
const CODE_INDENT = 4;

class Block {
  parent: Block | null = null;
  children: Block[] = [];
  open = true;
  lastLineBlank = false;
  lastLineChecked = false;
  depth = 0;
  content = "";
  level = 0;
  fenced = false;
  fenceChar = "";
  fenceLength = 0;
  fenceOffset = 0;
  info = "";
  listData: ListData | null = null;
  aligns: Align[] = [];
  rows: string[][] = [];

  constructor(
    public type: BlockType,
    public startLine: number,
  ) {}

  get lastChild(): Block | null {
    return this.children.length ? this.children[this.children.length - 1] : null;
  }
}

function detach(block: Block): void {
  const parent = block.parent;
  if (!parent) return;
  const i = parent.children.indexOf(block);
  if (i >= 0) parent.children.splice(i, 1);
  block.parent = null;
}

const reThematicBreak = /^(?:\*[ \t]*){3,}$|^(?:_[ \t]*){3,}$|^(?:-[ \t]*){3,}$/;
const reMaybeSpecial = /^[#`~*+_=<>0-9|:-]/;
const reNonSpace = /[^ \t\f\v\r\n]/;
const reBulletListMarker = /^[*+-]/;
const reOrderedListMarker = /^(\d{1,9})([.)])/;
const reATXHeadingMarker = /^#{1,6}(?:[ \t]+|$)/;
const reCodeFence = /^`{3,}(?!.*`)|^~{3,}/;
const reClosingCodeFence = /^(?:`{3,}|~{3,})(?=[ \t]*$)/;
const reSetextHeadingLine = /^(?:=+|-+)[ \t]*$/;
const reDelimiterCell = /^:?-+:?$/;

const isBlank = (s: string): boolean => !reNonSpace.test(s);
const isSpaceOrTab = (c: number): boolean => c === 32 || c === 9;
const peek = (s: string, pos: number): number => (pos < s.length ? s.charCodeAt(pos) : -1);

function canContain(parent: BlockType, child: BlockType): boolean {
  if (parent === "document" || parent === "blockquote" || parent === "item") {
    return child !== "item";
  }
  return parent === "list" && child === "item";
}

const acceptsLines = (t: BlockType): boolean =>
  t === "paragraph" || t === "code_block" || t === "table";

/** Removes the closing sequence of an ATX heading ("## Title ##" → "Title"). */
function stripClosingHashes(s: string): string {
  let end = s.length;
  while (end > 0 && (s[end - 1] === " " || s[end - 1] === "\t")) end--;
  let h = end;
  while (h > 0 && s[h - 1] === "#") h--;
  if (h < end && (h === 0 || s[h - 1] === " " || s[h - 1] === "\t")) return s.slice(0, h);
  return s;
}

/** Splits a GFM table row into trimmed cells; "\|" is a literal pipe inside a cell. */
function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

/** The alignments of a GFM delimiter row such as "| :-- | :-: |", or null. */
function parseDelimiterRow(line: string): Align[] | null {
  if (!line.includes("|")) return null;
  const cells = splitRow(line);
  const aligns: Align[] = [];
  for (const cell of cells) {
    if (!reDelimiterCell.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    aligns.push(left && right ? "center" : left ? "left" : right ? "right" : "");
  }
  return aligns;
}

function endsWithBlankLine(start: Block): boolean {
  let block: Block | null = start;
  while (block) {
    if (block.lastLineBlank) return true;
    const t = block.type;
    if (!block.lastLineChecked && (t === "list" || t === "item")) {
      block.lastLineChecked = true;
      block = block.lastChild;
    } else {
      block.lastLineChecked = true;
      break;
    }
  }
  return false;
}

class BlockParser {
  readonly doc = new Block("document", 0);
  readonly refmap: RefMap = new Map();
  readonly inline = new InlineParser(this.refmap);
  private tip: Block = this.doc;
  private oldtip: Block = this.doc;
  private lastMatchedContainer: Block = this.doc;
  private currentLine = "";
  private lineNumber = 0;
  private offset = 0;
  private column = 0;
  private nextNonspace = 0;
  private nextNonspaceColumn = 0;
  private indent = 0;
  private indented = false;
  private blank = false;
  private partiallyConsumedTab = false;
  private allClosed = true;

  parse(input: string): Block {
    const lines = input.split(/\r\n|\n|\r/);
    if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    for (const line of lines) this.incorporateLine(line);
    while (this.tip !== this.doc) this.finalize(this.tip);
    this.finalize(this.doc);
    return this.doc;
  }

  private findNextNonspace(): void {
    const line = this.currentLine;
    let i = this.offset;
    let cols = this.column;
    let c = "";
    while (i < line.length) {
      c = line[i];
      if (c === " ") {
        i++;
        cols++;
      } else if (c === "\t") {
        i++;
        cols += 4 - (cols % 4);
      } else break;
    }
    this.blank = i >= line.length;
    this.nextNonspace = i;
    this.nextNonspaceColumn = cols;
    this.indent = cols - this.column;
    this.indented = this.indent >= CODE_INDENT;
  }

  private advanceNextNonspace(): void {
    this.offset = this.nextNonspace;
    this.column = this.nextNonspaceColumn;
    this.partiallyConsumedTab = false;
  }

  private advanceOffset(count: number, columns: boolean): void {
    const line = this.currentLine;
    let n = count;
    while (n > 0 && this.offset < line.length) {
      if (line[this.offset] === "\t") {
        const toTab = 4 - (this.column % 4);
        if (columns) {
          this.partiallyConsumedTab = toTab > n;
          const adv = toTab > n ? n : toTab;
          this.column += adv;
          this.offset += this.partiallyConsumedTab ? 0 : 1;
          n -= adv;
        } else {
          this.partiallyConsumedTab = false;
          this.column += toTab;
          this.offset += 1;
          n -= 1;
        }
      } else {
        this.partiallyConsumedTab = false;
        this.offset += 1;
        this.column += 1;
        n -= 1;
      }
    }
  }

  private addLine(): void {
    let rest = this.currentLine.slice(this.offset);
    if (this.partiallyConsumedTab) {
      // The tab was only partly used up by the container: the rest of it becomes spaces.
      rest = " ".repeat(4 - (this.column % 4)) + this.currentLine.slice(this.offset + 1);
    }
    if (this.tip.type === "table") {
      if (!isBlank(rest)) {
        const cells = splitRow(rest);
        const width = this.tip.aligns.length;
        while (cells.length < width) cells.push("");
        this.tip.rows.push(cells.slice(0, width));
      }
      return;
    }
    this.tip.content += `${rest}\n`;
  }

  private addChild(type: BlockType, _offset: number): Block {
    while (!canContain(this.tip.type, type)) this.finalize(this.tip);
    const block = new Block(type, this.lineNumber);
    block.parent = this.tip;
    block.depth = this.tip.depth + 1;
    this.tip.children.push(block);
    this.tip = block;
    return block;
  }

  private closeUnmatchedBlocks(): void {
    if (this.allClosed) return;
    while (this.oldtip !== this.lastMatchedContainer) {
      const parent = this.oldtip.parent as Block;
      this.finalize(this.oldtip);
      this.oldtip = parent;
    }
    this.allClosed = true;
  }

  private finalize(block: Block): void {
    const above = block.parent;
    block.open = false;
    if (block.type === "paragraph") {
      let had = false;
      let pos = 0;
      while (
        peek(block.content, 0) === 91 &&
        // biome-ignore lint/suspicious/noAssignInExpressions: consume definitions one by one
        (pos = this.inline.parseReference(block.content)) > 0
      ) {
        block.content = block.content.slice(pos);
        had = true;
      }
      if (had && isBlank(block.content)) detach(block);
    } else if (block.type === "code_block") {
      if (block.fenced) {
        const nl = block.content.indexOf("\n");
        block.info = unescapeString(block.content.slice(0, nl).trim());
        block.content = block.content.slice(nl + 1);
      } else {
        const lines = block.content.split("\n");
        while (lines.length && /^[ \t]*$/.test(lines[lines.length - 1])) lines.pop();
        block.content = `${lines.join("\n")}\n`;
      }
    } else if (block.type === "list" && block.listData) {
      const items = block.children;
      outer: for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (endsWithBlankLine(item) && i < items.length - 1) {
          block.listData.tight = false;
          break;
        }
        const subs = item.children;
        for (let j = 0; j < subs.length; j++) {
          if (endsWithBlankLine(subs[j]) && (i < items.length - 1 || j < subs.length - 1)) {
            block.listData.tight = false;
            break outer;
          }
        }
      }
    }
    this.tip = above ?? this.doc;
  }

  /** 0 = matched, 1 = not matched, 2 = the line was used up (closing code fence). */
  private continueBlock(container: Block): 0 | 1 | 2 {
    const line = this.currentLine;
    switch (container.type) {
      case "list":
        return 0;
      case "blockquote":
        if (!this.indented && peek(line, this.nextNonspace) === 62) {
          this.advanceNextNonspace();
          this.advanceOffset(1, false);
          if (isSpaceOrTab(peek(line, this.offset))) this.advanceOffset(1, true);
          return 0;
        }
        return 1;
      case "item": {
        const data = container.listData as ListData;
        if (this.blank) {
          if (container.children.length === 0) return 1;
          this.advanceNextNonspace();
        } else if (this.indent >= data.markerOffset + data.padding) {
          this.advanceOffset(data.markerOffset + data.padding, true);
        } else {
          return 1;
        }
        return 0;
      }
      case "code_block":
        if (container.fenced) {
          const m =
            this.indent <= 3 && line.charAt(this.nextNonspace) === container.fenceChar
              ? reClosingCodeFence.exec(line.slice(this.nextNonspace))
              : null;
          if (m && m[0].length >= container.fenceLength) {
            this.finalize(container);
            return 2;
          }
          let i = container.fenceOffset;
          while (i > 0 && isSpaceOrTab(peek(line, this.offset))) {
            this.advanceOffset(1, true);
            i--;
          }
          return 0;
        }
        if (this.indent >= CODE_INDENT) {
          this.advanceOffset(CODE_INDENT, true);
        } else if (this.blank) {
          this.advanceNextNonspace();
        } else {
          return 1;
        }
        return 0;
      case "paragraph":
      case "table":
        return this.blank ? 1 : 0;
      default:
        return 1;
    }
  }

  private parseListMarker(container: Block): ListData | null {
    if (this.indent >= 4) return null;
    const line = this.currentLine;
    const rest = line.slice(this.nextNonspace);
    const data: ListData = {
      type: "bullet",
      tight: true,
      bulletChar: "",
      start: 1,
      delimiter: "",
      padding: 0,
      markerOffset: this.indent,
    };
    let marker: string;
    const bullet = reBulletListMarker.exec(rest);
    const ordered = bullet ? null : reOrderedListMarker.exec(rest);
    if (bullet) {
      marker = bullet[0];
      data.bulletChar = marker;
    } else if (ordered && (container.type !== "paragraph" || ordered[1] === "1")) {
      marker = ordered[0];
      data.type = "ordered";
      data.start = Number.parseInt(ordered[1], 10);
      data.delimiter = ordered[2];
    } else {
      return null;
    }
    const after = peek(line, this.nextNonspace + marker.length);
    if (!(after === -1 || after === 9 || after === 32)) return null;
    // An item that interrupts a paragraph may not start empty.
    if (
      container.type === "paragraph" &&
      !reNonSpace.test(line.slice(this.nextNonspace + marker.length))
    ) {
      return null;
    }
    this.advanceNextNonspace();
    this.advanceOffset(marker.length, true);
    const spacesStartCol = this.column;
    const spacesStartOffset = this.offset;
    let next: number;
    do {
      this.advanceOffset(1, true);
      next = peek(line, this.offset);
    } while (this.column - spacesStartCol < 5 && isSpaceOrTab(next));
    const blankItem = peek(line, this.offset) === -1;
    const spaces = this.column - spacesStartCol;
    if (spaces >= 5 || spaces < 1 || blankItem) {
      data.padding = marker.length + 1;
      this.column = spacesStartCol;
      this.offset = spacesStartOffset;
      if (isSpaceOrTab(peek(line, this.offset))) this.advanceOffset(1, true);
    } else {
      data.padding = marker.length + spaces;
    }
    return data;
  }

  /** Block starts in CommonMark order; 0 = no match, 1 = container, 2 = leaf. */
  private tryStarts(container: Block): 0 | 1 | 2 {
    const line = this.currentLine;
    const rest = line.slice(this.nextNonspace);
    if (this.indented) {
      // Indented code (cannot interrupt a paragraph or a table)
      if (this.blank || this.tip.type === "paragraph" || this.tip.type === "table") return 0;
      this.advanceOffset(CODE_INDENT, true);
      this.closeUnmatchedBlocks();
      this.addChild("code_block", this.offset);
      return 2;
    }

    // Block quote
    if (peek(line, this.nextNonspace) === 62) {
      if (container.depth >= MAX_NESTING) return 0;
      this.advanceNextNonspace();
      this.advanceOffset(1, false);
      if (isSpaceOrTab(peek(line, this.offset))) this.advanceOffset(1, true);
      this.closeUnmatchedBlocks();
      this.addChild("blockquote", this.nextNonspace);
      return 1;
    }

    // ATX heading
    const atx = reATXHeadingMarker.exec(rest);
    if (atx) {
      this.advanceNextNonspace();
      this.advanceOffset(atx[0].length, false);
      this.closeUnmatchedBlocks();
      const heading = this.addChild("heading", this.nextNonspace);
      heading.level = atx[0].trim().length;
      heading.content = stripClosingHashes(line.slice(this.offset));
      this.advanceOffset(line.length - this.offset, false);
      return 2;
    }

    // Fenced code
    const fence = reCodeFence.exec(rest);
    if (fence) {
      const len = fence[0].length;
      this.closeUnmatchedBlocks();
      const code = this.addChild("code_block", this.nextNonspace);
      code.fenced = true;
      code.fenceLength = len;
      code.fenceChar = fence[0][0];
      code.fenceOffset = this.indent;
      this.advanceNextNonspace();
      this.advanceOffset(len, false);
      return 2;
    }

    // Setext heading underline
    if (container.type === "paragraph" && reSetextHeadingLine.test(rest)) {
      this.closeUnmatchedBlocks();
      let pos = 0;
      while (
        peek(container.content, 0) === 91 &&
        // biome-ignore lint/suspicious/noAssignInExpressions: consume definitions one by one
        (pos = this.inline.parseReference(container.content)) > 0
      ) {
        container.content = container.content.slice(pos);
      }
      if (container.content.length > 0) {
        const heading = new Block("heading", container.startLine);
        heading.level = rest[0] === "=" ? 1 : 2;
        heading.content = container.content;
        heading.parent = container.parent;
        heading.depth = container.depth;
        const siblings = (container.parent as Block).children;
        siblings[siblings.indexOf(container)] = heading;
        container.parent = null;
        this.tip = heading;
        this.advanceOffset(line.length - this.offset, false);
        return 2;
      }
    }

    // GFM table: the paragraph's last line is the header, this line the delimiter row
    if (container.type === "paragraph") {
      const aligns = parseDelimiterRow(rest);
      if (aligns) {
        const lines = container.content.replace(/\n$/, "").split("\n");
        const header = splitRow(lines[lines.length - 1]);
        if (header.length === aligns.length) {
          this.closeUnmatchedBlocks();
          const parent = container.parent as Block;
          if (lines.length > 1) {
            container.content = `${lines.slice(0, -1).join("\n")}\n`;
            this.finalize(container);
          } else {
            container.open = false;
            detach(container);
          }
          this.tip = parent;
          const table = this.addChild("table", this.nextNonspace);
          table.aligns = aligns;
          table.rows = [header];
          this.advanceOffset(line.length - this.offset, false);
          return 2;
        }
      }
    }

    // Thematic break
    if (reThematicBreak.test(rest)) {
      this.closeUnmatchedBlocks();
      this.addChild("thematic_break", this.nextNonspace);
      this.advanceOffset(line.length - this.offset, false);
      return 2;
    }

    return this.listItemStart(container);
  }

  private listItemStart(container: Block): 0 | 1 {
    if (container.depth >= MAX_NESTING) return 0;
    const data = this.parseListMarker(container);
    if (!data) return 0;
    this.closeUnmatchedBlocks();
    const tipData = this.tip.listData;
    if (
      this.tip.type !== "list" ||
      !tipData ||
      tipData.type !== data.type ||
      tipData.delimiter !== data.delimiter ||
      tipData.bulletChar !== data.bulletChar
    ) {
      const list = this.addChild("list", this.nextNonspace);
      list.listData = data;
    }
    const item = this.addChild("item", this.nextNonspace);
    item.listData = data;
    return 1;
  }

  private incorporateLine(raw: string): void {
    const line = raw.includes("\0") ? raw.replace(/\0/g, "\uFFFD") : raw;
    let container: Block = this.doc;
    this.oldtip = this.tip;
    this.offset = 0;
    this.column = 0;
    this.blank = false;
    this.partiallyConsumedTab = false;
    this.lineNumber += 1;
    this.currentLine = line;

    // 1. Which open blocks does this line continue?
    let last = container.lastChild;
    while (last?.open) {
      container = last;
      this.findNextNonspace();
      const res = this.continueBlock(container);
      if (res === 2) return;
      if (res === 1) {
        container = container.parent as Block;
        break;
      }
      last = container.lastChild;
    }

    this.allClosed = container === this.oldtip;
    this.lastMatchedContainer = container;

    // 2. New block starts, unless we are inside code.
    let matchedLeaf = container.type === "code_block";
    while (!matchedLeaf) {
      this.findNextNonspace();
      if (!this.indented && !reMaybeSpecial.test(line.slice(this.nextNonspace))) {
        this.advanceNextNonspace();
        break;
      }
      const res = this.tryStarts(container);
      if (res === 0) {
        this.advanceNextNonspace();
        break;
      }
      container = this.tip;
      if (res === 2) matchedLeaf = true;
    }

    // 3. The rest of the line is text for the deepest block.
    if (!this.allClosed && !this.blank && this.tip.type === "paragraph") {
      this.addLine(); // lazy continuation line
      return;
    }
    this.closeUnmatchedBlocks();
    if (this.blank && container.lastChild) container.lastChild.lastLineBlank = true;
    const t = container.type;
    const lastLineBlank =
      this.blank &&
      !(
        t === "blockquote" ||
        (t === "code_block" && container.fenced) ||
        (t === "item" && container.children.length === 0 && container.startLine === this.lineNumber)
      );
    for (let b: Block | null = container; b; b = b.parent) b.lastLineBlank = lastLineBlank;

    if (acceptsLines(t)) {
      this.addLine();
    } else if (this.offset < line.length && !this.blank) {
      this.addChild("paragraph", this.offset);
      this.advanceNextNonspace();
      this.addLine();
    }
  }
}

// ---------------------------------------------------------------------------
// Rendering

const INLINE_CONTAINERS = new Set(["emph", "strong", "del", "link", "image"]);

/** Visits inline nodes depth-first without recursion (emphasis can nest very deep). */
function walk(root: InlineNode, visit: (n: InlineNode, entering: boolean) => boolean): void {
  let cur: InlineNode | null = root.first;
  let entering = true;
  while (cur !== null) {
    const descend = visit(cur, entering);
    if (entering && INLINE_CONTAINERS.has(cur.type) && descend) {
      if (cur.first) {
        cur = cur.first;
        continue;
      }
      entering = false;
      continue;
    }
    if (cur.next) {
      cur = cur.next;
      entering = true;
    } else if (cur.parent && cur.parent !== root) {
      cur = cur.parent;
      entering = false;
    } else {
      cur = null;
    }
  }
}

/** Plain text of an image description, for the alt attribute. */
function plainText(node: InlineNode): string {
  let s = "";
  walk(node, (n, entering) => {
    if (!entering) return true;
    if (n.type === "text" || n.type === "code") s += n.literal;
    else if (n.type === "softbreak" || n.type === "linebreak") s += "\n";
    return true;
  });
  return s;
}

function renderInlines(root: InlineNode, breaks = false): string {
  let out = "";
  let linkDepth = 0;
  walk(root, (n, entering) => {
    switch (n.type) {
      case "text":
        out += escapeHtml(n.literal);
        return true;
      case "softbreak":
        out += breaks ? "<br>\n" : "\n";
        return true;
      case "linebreak":
        out += "<br>\n";
        return true;
      case "code":
        out += `<code>${escapeHtml(n.literal)}</code>`;
        return true;
      case "emph":
        out += entering ? "<em>" : "</em>";
        return true;
      case "strong":
        out += entering ? "<strong>" : "</strong>";
        return true;
      case "del":
        out += entering ? "<del>" : "</del>";
        return true;
      case "link":
        // A link inside a link (a bare URL in link text) keeps only its text.
        if (entering) {
          if (linkDepth === 0) {
            const title = n.title ? ` title="${escapeHtml(n.title)}"` : "";
            out += `<a href="${escapeHtml(sanitizeHref(n.destination))}"${title}>`;
          }
          linkDepth++;
        } else {
          linkDepth--;
          if (linkDepth === 0) out += "</a>";
        }
        return true;
      case "image": {
        const title = n.title ? ` title="${escapeHtml(n.title)}"` : "";
        out += `<img src="${escapeHtml(sanitizeHref(n.destination))}" alt="${escapeHtml(plainText(n))}"${title}>`;
        return false;
      }
      default:
        return true;
    }
  });
  return out;
}

/** Text of a heading as a browser shows it: images contribute nothing, breaks a space. */
function headingText(root: InlineNode): string {
  let s = "";
  walk(root, (n, entering) => {
    if (!entering) return true;
    if (n.type === "text" || n.type === "code") s += n.literal;
    else if (n.type === "softbreak" || n.type === "linebreak") s += " ";
    return n.type !== "image";
  });
  return s;
}

/**
 * GitHub's heading anchor (the github-slugger rules): lower case, every character that is
 * not a letter, digit, combining mark, "_", "-" or space removed, each space turned into
 * "-". Letters of any script stay, so "## Привет, мир" gives "привет-мир".
 */
export function headingSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

const reTaskMarker = /^\[([ xX])\][ \t]+(?=\S)/;

/**
 * Output buffer. Appending to an array and tracking the last character keeps rendering
 * linear: reading the end of a growing string makes V8 flatten it on every call.
 */
class Out {
  private parts: string[] = [];
  private last = "";

  emit(s: string): void {
    if (!s) return;
    this.parts.push(s);
    this.last = s[s.length - 1];
  }

  /** A line break, unless the output is empty or already ends with one. */
  cr(): void {
    if (this.last && this.last !== "\n") this.emit("\n");
  }

  toString(): string {
    const s = this.parts.join("");
    let end = s.length;
    while (end > 0 && s[end - 1] === "\n") end--;
    return s.slice(0, end);
  }
}

class Renderer extends Out {
  /** Slugs given out so far, with the count of repeats (GitHub adds -1, -2, ...). */
  private slugs = new Map<string, number>();

  constructor(
    private inline: InlineParser,
    private options: MarkdownToHtmlOptions = {},
  ) {
    super();
  }

  private headingId(root: InlineNode): string {
    const base = headingSlug(headingText(root));
    if (!base) return "";
    let slug = base;
    while (this.slugs.has(slug)) {
      const n = (this.slugs.get(base) ?? 0) + 1;
      this.slugs.set(base, n);
      slug = `${base}-${n}`;
    }
    this.slugs.set(slug, 0);
    return slug;
  }

  render(doc: Block): string {
    this.blocks(doc.children, false);
    return this.toString();
  }

  private inlines(content: string): string {
    const root = new InlineNode("root");
    this.inline.parse(content, root);
    return renderInlines(root, this.options.breaks);
  }

  private blocks(list: Block[], tight: boolean): void {
    for (const b of list) this.block(b, tight);
  }

  private block(b: Block, tight: boolean): void {
    switch (b.type) {
      case "paragraph":
        if (tight) {
          this.emit(this.inlines(b.content));
        } else {
          this.cr();
          this.emit(`<p>${this.inlines(b.content)}</p>`);
          this.cr();
        }
        return;
      case "heading": {
        const root = new InlineNode("root");
        this.inline.parse(b.content, root);
        const slug = this.options.headingIds ? this.headingId(root) : "";
        const id = slug ? ` id="${escapeHtml(slug)}"` : "";
        this.cr();
        this.emit(`<h${b.level}${id}>${renderInlines(root, this.options.breaks)}</h${b.level}>`);
        this.cr();
        return;
      }
      case "thematic_break":
        this.cr();
        this.emit("<hr>");
        this.cr();
        return;
      case "code_block": {
        const lang = b.info.split(/[ \t]+/)[0];
        const cls = lang ? ` class="language-${escapeHtml(lang)}"` : "";
        this.cr();
        this.emit(`<pre><code${cls}>${escapeHtml(b.content)}</code></pre>`);
        this.cr();
        return;
      }
      case "blockquote":
        this.cr();
        this.emit("<blockquote>");
        this.cr();
        this.blocks(b.children, false);
        this.cr();
        this.emit("</blockquote>");
        this.cr();
        return;
      case "list": {
        const data = b.listData as ListData;
        const tag = data.type === "bullet" ? "ul" : "ol";
        const start = data.type === "ordered" && data.start !== 1 ? ` start="${data.start}"` : "";
        this.cr();
        this.emit(`<${tag}${start}>`);
        this.cr();
        for (const item of b.children) this.item(item, data.tight);
        this.cr();
        this.emit(`</${tag}>`);
        this.cr();
        return;
      }
      case "table":
        this.table(b);
        return;
      default:
        return;
    }
  }

  private item(item: Block, tight: boolean): void {
    this.cr();
    this.emit("<li>");
    const first = item.children[0];
    const task = first?.type === "paragraph" ? reTaskMarker.exec(first.content) : null;
    if (task && first) {
      // GFM task item. The <label> names the checkbox for screen readers (GitHub's own
      // output leaves it unlabelled).
      const box = `<input type="checkbox" disabled${task[1] === " " ? "" : " checked"}>`;
      const label = `<label>${box} ${this.inlines(first.content.slice(task[0].length))}</label>`;
      if (tight) {
        this.emit(label);
      } else {
        this.cr();
        this.emit(`<p>${label}</p>`);
        this.cr();
      }
      this.blocks(item.children.slice(1), tight);
      this.emit("</li>");
      this.cr();
      return;
    }
    this.blocks(item.children, tight);
    this.emit("</li>");
    this.cr();
  }

  private table(t: Block): void {
    const cell = (tag: string, text: string, i: number): string => {
      const align = t.aligns[i] ? ` align="${t.aligns[i]}"` : "";
      return `<${tag}${align}>${this.inlines(text)}</${tag}>`;
    };
    const row = (tag: string, cells: string[]): string =>
      `<tr>\n${cells.map((c, i) => cell(tag, c, i)).join("\n")}\n</tr>`;
    this.cr();
    this.emit(`<table>\n<thead>\n${row("th", t.rows[0])}\n</thead>`);
    if (t.rows.length > 1) {
      const body = t.rows.slice(1).map((r) => row("td", r));
      this.emit(`\n<tbody>\n${body.join("\n")}\n</tbody>`);
    }
    this.emit("\n</table>");
    this.cr();
  }
}

/**
 * A small readable stylesheet for a saved page: a text column, bordered tables, shaded code,
 * a quote bar and a dark variant that follows the system setting.
 */
export const DOCUMENT_CSS = `:root { color-scheme: light dark; }
body { max-width: 46rem; margin: 2rem auto; padding: 0 1rem; font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2328; background: #fff; }
h1, h2 { padding-bottom: .3em; border-bottom: 1px solid #d1d9e0; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.5em 0 .6em; }
a { color: #0969da; }
code, pre { font: 85% ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; background: #f6f8fa; border-radius: 6px; }
code { padding: .2em .4em; }
pre { padding: 1em; overflow: auto; line-height: 1.45; }
pre code { padding: 0; font-size: 100%; background: none; }
blockquote { margin: 0 0 1em; padding: 0 1em; color: #59636e; border-left: .25em solid #d1d9e0; }
table { border-collapse: collapse; display: block; max-width: 100%; overflow: auto; }
th, td { border: 1px solid #d1d9e0; padding: 6px 13px; }
th { background: #f6f8fa; }
img { max-width: 100%; }
hr { border: 0; border-top: 1px solid #d1d9e0; margin: 1.5em 0; }
li:has(> input[type="checkbox"], > label > input[type="checkbox"], > p > label > input[type="checkbox"]) { list-style: none; }
@media (prefers-color-scheme: dark) {
  body { color: #e6edf3; background: #0d1117; }
  a { color: #4493f8; }
  code, pre, th { background: #151b23; }
  h1, h2, th, td, hr, blockquote { border-color: #3d444d; }
  blockquote { color: #9198a1; }
}
`;

/**
 * Wraps converted HTML in a complete UTF-8 page (doctype, viewport, title) so the
 * downloaded .html file opens correctly on its own, Cyrillic included. With `styled` the
 * page also carries DOCUMENT_CSS in a <style> element.
 */
export function htmlDocument(body: string, title: string, lang = "en", styled = false): string {
  const name = title.trim() || "Document";
  const style = styled ? `<style>\n${DOCUMENT_CSS}</style>\n` : "";
  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(name)}</title>
${style}</head>
<body>
${body}
</body>
</html>
`;
}

export function markdownToHtml(
  markdown: string,
  options: MarkdownToHtmlOptions = {},
): MarkdownToHtmlResult {
  if (!markdown.trim()) return { html: "", lineCount: 0, charCount: 0 };
  const parser = new BlockParser();
  const doc = parser.parse(markdown);
  const html = new Renderer(parser.inline, options).render(doc);
  return { html, lineCount: markdown.split("\n").length, charCount: markdown.length };
}

export interface DecodedFile {
  text: string;
  /** "utf-8", or the fallback code page the bytes were read with. */
  encoding: string;
}

/**
 * Reads the bytes of a .md file as text. UTF-8 (with or without a BOM) and UTF-16 with a
 * BOM are recognised; bytes that are not valid UTF-8 are read with the fallback code page
 * (Windows-1251 suits Russian files, Windows-1252 Western ones). Returns null for a file
 * with NUL bytes in its first 8 KB: that is a binary file, not text.
 */
export function decodeTextFile(bytes: Uint8Array, fallback = "windows-1252"): DecodedFile | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder("utf-16le").decode(bytes.subarray(2)), encoding: "utf-16le" };
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder("utf-16be").decode(bytes.subarray(2)), encoding: "utf-16be" };
  }
  if (bytes.subarray(0, 8192).includes(0)) return null;
  try {
    // TextDecoder drops a UTF-8 BOM by itself.
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder(fallback).decode(bytes), encoding: fallback };
  }
}

/** "README.md" → "README.html"; any other name gets ".html" added. */
export function htmlFileName(name: string): string {
  const base = name.replace(/\.(md|markdown|mdown|mkd|mkdn|txt)$/i, "").trim();
  return `${base || "markdown"}.html`;
}
