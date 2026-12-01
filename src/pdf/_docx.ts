/**
 * Writes document blocks (see _pdf-blocks.ts) as a WordprocessingML package.
 *
 * Formatting lives in styles where Word expects it: Normal carries the body font, Heading 1–3
 * the heading looks, and a run only states what differs from its paragraph's style. Lists are
 * real Word lists and page numbers in headers and footers are fields.
 */

import { type ZipEntry, buildZip } from "../_zip.js";
import {
  type Block,
  type Columns,
  type DocumentBlocks,
  FIELD_PAGE,
  FIELD_PAGES,
  type ImageBlock,
  type ListInfo,
  type Paragraph,
  type Run,
  type RunningLine,
  type Table,
} from "./_pdf-blocks.js";
import { type Picture, type TextStyle, hasRtl } from "./_pdf-page.js";

export interface Media {
  bytes: Uint8Array;
  ext: "png" | "jpeg";
}

export interface DocxOptions {
  creator?: string;
  application?: string;
  title?: string;
  /**
   * Where a new PDF page starts a new Word page: `all` always, `none` never, `auto` only after
   * a page that is not full, so that running text flows on.
   */
  pageBreaks: "auto" | "all" | "none";
  /** Keep fonts, sizes and colours. */
  formatting: boolean;
  /** Raw DEFLATE, when the platform has one; parts are stored without it. */
  deflateRaw?: (data: Uint8Array) => Promise<Uint8Array>;
}

const twips = (pt: number) => Math.round(pt * 20);
const emu = (pt: number) => Math.max(1, Math.round(pt * 12700));

export function escapeXml(s: string): string {
  let out = "";
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    // XML 1.0 has no place for control characters, lone surrogates or the two non-characters.
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) continue;
    if ((code >= 0xd800 && code <= 0xdfff) || code === 0xfffe || code === 0xffff) continue;
    if (ch === "&") out += "&amp;";
    else if (ch === "<") out += "&lt;";
    else if (ch === ">") out += "&gt;";
    else if (ch === '"') out += "&quot;";
    else out += ch;
  }
  return out;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS_W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const NS_R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const NS_WP = 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
const NS_A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const NS_PIC = 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CT = "application/vnd.openxmlformats-officedocument.wordprocessingml";

class Writer {
  private rels: string[] = [];
  private links = new Map<string, string>();
  private mediaIds = new Map<Media, { rid: string; path: string }>();
  private mediaFiles: Array<{ path: string; media: Media }> = [];
  private nums: string[] = [];
  private abstracts = new Map<string, number>();
  private sequence = new Map<string, { numId: number; next: number }>();
  private bulletNums = new Map<string, number>();
  private drawingId = 1;
  private relId = 10;
  /** Notes in the order of their marks, with the number Word will give them; 0 is an own mark. */
  private noteRefs: Array<{ id: number; auto: number; mark: string }> = [];
  private nextNote = 0;

  constructor(
    private doc: DocumentBlocks,
    private media: Map<Picture, Media>,
    private options: DocxOptions,
  ) {}

  /* ---------------- runs ---------------- */

  private rPr(style: TextStyle, base: TextStyle): string {
    const o: string[] = [];
    const formatted = this.options.formatting;
    if (style.link) o.push('<w:rStyle w:val="Hyperlink"/>');
    if (formatted && style.font !== base.font) o.push(fontXml(style.font));
    if (style.bold !== base.bold) o.push(style.bold ? "<w:b/>" : '<w:b w:val="0"/>');
    if (style.italic !== base.italic) o.push(style.italic ? "<w:i/>" : '<w:i w:val="0"/>');
    if (style.strike) o.push("<w:strike/>");
    if (formatted && style.color !== base.color && !style.link)
      o.push(`<w:color w:val="${style.color || "auto"}"/>`);
    if (formatted && style.size !== base.size) {
      const half = Math.round(style.size * 2);
      o.push(`<w:sz w:val="${half}"/><w:szCs w:val="${half}"/>`);
    }
    if (style.underline && !style.link) o.push('<w:u w:val="single"/>');
    if (formatted && style.shade)
      o.push(`<w:shd w:val="clear" w:color="auto" w:fill="${style.shade}"/>`);
    if (style.vert) o.push(`<w:vertAlign w:val="${style.vert}"/>`);
    return o.join("");
  }

  private textRun(text: string, style: TextStyle, base: TextStyle): string {
    let rPr = this.rPr(style, base);
    if (hasRtl(text)) rPr += "<w:rtl/>";
    const pr = rPr ? `<w:rPr>${rPr}</w:rPr>` : "";
    let out = "";
    for (const part of text.split(new RegExp(`([${FIELD_PAGE}${FIELD_PAGES}])`))) {
      if (part === "") continue;
      if (part === FIELD_PAGE || part === FIELD_PAGES) {
        const code = part === FIELD_PAGE ? "PAGE" : "NUMPAGES";
        out += `<w:fldSimple w:instr=" ${code} "><w:r>${pr}<w:t>1</w:t></w:r></w:fldSimple>`;
      } else out += `<w:r>${pr}<w:t xml:space="preserve">${escapeXml(part)}</w:t></w:r>`;
    }
    return out;
  }

  private runsXml(runs: Run[], base: TextStyle): string {
    let out = "";
    let open = "";
    const close = () => {
      if (open) out += "</w:hyperlink>";
      open = "";
    };
    for (const run of runs) {
      if (run.t === "note") {
        close();
        out += this.noteRef(run.note, run.text);
        continue;
      }
      if (run.t !== "text") {
        close();
        out += run.t === "tab" ? "<w:r><w:tab/></w:r>" : "<w:r><w:br/></w:r>";
        continue;
      }
      if (run.style.link !== open) {
        close();
        if (run.style.link) {
          out += `<w:hyperlink r:id="${this.linkId(run.style.link)}">`;
          open = run.style.link;
        }
      }
      out += this.textRun(run.text, run.style, base);
    }
    close();
    return out;
  }

  /**
   * Word numbers notes by itself. A note whose printed mark is what Word would print gets that
   * number; any other mark (a star, a number that starts again) is kept as it is.
   */
  private noteRef(id: number, printed: string): string {
    const mark = printed.normalize("NFKC");
    const value = /^\d+$/.test(mark) ? Number(mark) : 0;
    if (this.nextNote === 0 && value > 0) this.nextNote = value;
    const auto = value > 0 && value === this.nextNote ? value : 0;
    if (auto) this.nextNote++;
    const number = this.noteRefs.length + 1;
    this.noteRefs.push({ id, auto, mark });
    const style = '<w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr>';
    if (auto) return `<w:r>${style}<w:footnoteReference w:id="${number}"/></w:r>`;
    return `<w:r>${style}<w:footnoteReference w:customMarkFollows="1" w:id="${number}"/><w:t>${escapeXml(mark)}</w:t></w:r>`;
  }

  private linkId(url: string): string {
    const known = this.links.get(url);
    if (known) return known;
    const id = `rId${this.relId++}`;
    this.links.set(url, id);
    this.rels.push(
      `<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${escapeXml(url)}" TargetMode="External"/>`,
    );
    return id;
  }

  /* ---------------- paragraphs ---------------- */

  private numberId(list: ListInfo): number {
    if (list.kind === "bullet") {
      const known = this.bulletNums.get(list.marker);
      if (known) return known;
      const id = this.addNum(list, 1);
      this.bulletNums.set(list.marker, id);
      return id;
    }
    // Numbers continue a list only while they count up by one; otherwise a new list starts
    // at the printed value, so what Word shows is always what the PDF showed.
    const key = `${list.level}|${list.format}|${list.pattern}`;
    const seq = this.sequence.get(key);
    if (seq && seq.next === list.value) {
      seq.next++;
      return seq.numId;
    }
    const numId = this.addNum(list, list.value);
    this.sequence.set(key, { numId, next: list.value + 1 });
    return numId;
  }

  private addNum(list: ListInfo, start: number): number {
    const key = `${list.format}|${list.pattern}`;
    let abs = this.abstracts.get(key);
    if (abs === undefined) {
      abs = this.abstracts.size;
      this.abstracts.set(key, abs);
    }
    const numId = this.nums.length + 1;
    const override =
      list.kind === "number"
        ? `<w:lvlOverride w:ilvl="${list.level}"><w:startOverride w:val="${start}"/></w:lvlOverride>`
        : "";
    this.nums.push(
      `<w:num w:numId="${numId}"><w:abstractNumId w:val="${abs}"/>${override}</w:num>`,
    );
    return numId;
  }

  private base(p: Paragraph): TextStyle {
    if (p.title && this.doc.title) return this.doc.title;
    const h = p.heading ? this.doc.headings[p.heading - 1] : undefined;
    return h ?? this.doc.body;
  }

  private paragraph(p: Paragraph, sect = ""): string {
    const o: string[] = [];
    const formatted = this.options.formatting;
    if (p.title) o.push('<w:pStyle w:val="Title"/>');
    else if (p.heading) o.push(`<w:pStyle w:val="Heading${p.heading}"/>`);
    else if (p.list) o.push('<w:pStyle w:val="ListParagraph"/>');
    if (p.pageBreak) o.push("<w:pageBreakBefore/>");
    if (p.list)
      o.push(
        `<w:numPr><w:ilvl w:val="${p.list.level}"/><w:numId w:val="${this.numberId(p.list)}"/></w:numPr>`,
      );
    if (p.tabs.length) {
      const tabs = [...p.tabs]
        .sort((a, b) => a.pos - b.pos)
        .map((t) => `<w:tab w:val="${t.align}" w:pos="${Math.max(1, twips(t.pos))}"/>`);
      o.push(`<w:tabs>${tabs.join("")}</w:tabs>`);
    }
    if (p.rtl) o.push("<w:bidi/>");
    const spacing: string[] = [];
    if (formatted && p.before >= 1) spacing.push(`w:before="${twips(p.before)}"`);
    if (formatted && p.after >= 1) spacing.push(`w:after="${twips(p.after)}"`);
    if (formatted && p.spacing)
      spacing.push(`w:line="${Math.round(240 * p.spacing)}" w:lineRule="auto"`);
    if (spacing.length) o.push(`<w:spacing ${spacing.join(" ")}/>`);
    const ind: string[] = [];
    const left = twips(Math.max(0, p.indent));
    const first = twips(p.first);
    if (p.list || formatted) {
      if (left > 20 || (p.list && left > 0)) ind.push(`w:left="${left}"`);
      if (formatted && p.right > 1) ind.push(`w:right="${twips(p.right)}"`);
      if (first > 20) ind.push(`w:firstLine="${first}"`);
      else if (first < -20) ind.push(`w:hanging="${Math.min(-first, left || -first)}"`);
    }
    if (ind.length) o.push(`<w:ind ${ind.join(" ")}/>`);
    if (formatted && p.align !== "left") o.push(`<w:jc w:val="${p.align}"/>`);
    o.push(sect);
    const pr = o.join("");
    const breakRun = p.columnBreak ? '<w:r><w:br w:type="column"/></w:r>' : "";
    return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ""}${breakRun}${this.runsXml(p.runs, this.base(p))}</w:p>`;
  }

  /* ---------------- pictures ---------------- */

  private image(b: ImageBlock, maxWidth: number, sect = "", pageTop = 0): string {
    const media = this.media.get(b.picture);
    if (!media)
      return sect || b.pageBreak || b.columnBreak ? this.paragraph(emptyParagraph(b), sect) : "";
    let entry = this.mediaIds.get(media);
    if (!entry) {
      const path = `media/image${this.mediaIds.size + 1}.${media.ext}`;
      entry = { rid: `rId${this.relId++}`, path };
      this.mediaIds.set(media, entry);
      this.mediaFiles.push({ path, media });
      this.rels.push(`<Relationship Id="${entry.rid}" Type="${REL}/image" Target="${path}"/>`);
    }
    const turned = Math.abs(b.picture.rotate) === 90;
    const shown = turned ? b.height : b.width;
    const scale = !b.float && shown > maxWidth ? maxWidth / shown : 1;
    const w = b.width * scale;
    const h = b.height * scale;
    const id = this.drawingId++;
    const crop = b.picture.crop;
    const pct = (v: number) => Math.round(Math.max(0, v) * 100000);
    const src = crop
      ? `<a:srcRect l="${pct(crop.l)}" t="${pct(crop.t)}" r="${pct(crop.r)}" b="${pct(crop.b)}"/>`
      : "";
    const rot = ((b.picture.rotate % 360) + 360) % 360;
    const xfrm = [rot ? ` rot="${rot * 60000}"` : "", b.picture.flip ? ' flipV="1"' : ""].join("");
    const ext = `cx="${emu(w)}" cy="${emu(h)}"`;
    const graphic =
      `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${entry.rid}"/>${src}<a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm${xfrm}><a:off x="0" y="0"/><a:ext ${ext}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
    let drawing: string;
    if (b.float) {
      // A turned picture is placed by its unturned frame, centred on the same point.
      const dx = turned ? (b.height - b.width) / 2 : 0;
      const dy = turned ? (b.width - b.height) / 2 : 0;
      const x = Math.round((b.float.x + dx) * 12700);
      const y = Math.round((b.float.y + dy - pageTop) * 12700);
      const wrap = b.float.behind ? "<wp:wrapNone/>" : '<wp:wrapSquare wrapText="bothSides"/>';
      drawing =
        `<wp:anchor distT="0" distB="0" distL="57150" distR="57150" simplePos="0" relativeHeight="${id}" behindDoc="${b.float.behind ? 1 : 0}" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>` +
        `<wp:positionH relativeFrom="page"><wp:posOffset>${x}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${y}</wp:posOffset></wp:positionV>` +
        `<wp:extent ${ext}/><wp:effectExtent l="0" t="0" r="0" b="0"/>${wrap}<wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr/>${graphic}</wp:anchor>`;
    } else {
      drawing = `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent ${ext}/><wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr/>${graphic}</wp:inline>`;
    }
    const run = `<w:r><w:drawing>${drawing}</w:drawing></w:r>`;
    if (b.float) return run;
    const o: string[] = [];
    if (b.pageBreak) o.push("<w:pageBreakBefore/>");
    if (b.before >= 1) o.push(`<w:spacing w:before="${twips(b.before)}"/>`);
    const room = Math.max(0, maxWidth - (turned ? h : w));
    const indent = Math.min(b.indent, room);
    if (indent > 1) o.push(`<w:ind w:left="${twips(indent)}"/>`);
    if (b.align !== "left") o.push(`<w:jc w:val="${b.align}"/>`);
    o.push(sect);
    const pr = o.join("");
    const breakRun = b.columnBreak ? '<w:r><w:br w:type="column"/></w:r>' : "";
    return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ""}${breakRun}${run}</w:p>`;
  }

  /* ---------------- tables ---------------- */

  private table(t: Table): string {
    const total = t.cols.reduce((a, b) => a + b, 0);
    const size = t.border ? Math.max(2, Math.round(t.border.width * 8)) : 0;
    const edge = (name: string) =>
      t.border
        ? `<w:${name} w:val="single" w:sz="${size}" w:space="0" w:color="${t.border.color}"/>`
        : `<w:${name} w:val="nil"/>`;
    const borders = ["top", "left", "bottom", "right", "insideH", "insideV"].map(edge).join("");
    const margin = t.border ? 70 : 0;
    const pr =
      `<w:tblPr><w:tblW w:w="${twips(total)}" w:type="dxa"/><w:tblInd w:w="${twips(t.indent)}" w:type="dxa"/>` +
      `<w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="${t.border ? "fixed" : "autofit"}"/><w:tblCellMar><w:left w:w="${margin}" w:type="dxa"/><w:right w:w="${margin}" w:type="dxa"/></w:tblCellMar></w:tblPr>`;
    const grid = `<w:tblGrid>${t.cols.map((c) => `<w:gridCol w:w="${twips(c)}"/>`).join("")}</w:tblGrid>`;
    const rows = t.rows.map((row, index) => {
      let col = 0;
      const cells = row.cells.map((cell) => {
        const width = t.cols.slice(col, col + cell.colSpan).reduce((a, b) => a + b, 0);
        col += cell.colSpan;
        const o = [`<w:tcW w:w="${twips(width)}" w:type="dxa"/>`];
        if (cell.colSpan > 1) o.push(`<w:gridSpan w:val="${cell.colSpan}"/>`);
        if (cell.rowSpan === 0) o.push("<w:vMerge/>");
        else if (cell.rowSpan > 1) o.push('<w:vMerge w:val="restart"/>');
        if (cell.shade && this.options.formatting)
          o.push(`<w:shd w:val="clear" w:color="auto" w:fill="${cell.shade}"/>`);
        if (cell.vAlign !== "top") o.push(`<w:vAlign w:val="${cell.vAlign}"/>`);
        const inner = cell.blocks
          .map((b) => this.block(b, Math.max(10, width - 8)))
          .filter(Boolean)
          .join("");
        // A cell must end with a paragraph.
        const last = cell.blocks[cell.blocks.length - 1];
        const tail = inner === "" || last?.t === "table" ? "<w:p/>" : "";
        return `<w:tc><w:tcPr>${o.join("")}</w:tcPr>${inner}${tail}</w:tc>`;
      });
      const props = [
        row.height > 4 ? `<w:trHeight w:val="${twips(row.height)}" w:hRule="atLeast"/>` : "",
        index < t.header ? "<w:tblHeader/>" : "",
      ].join("");
      return `<w:tr>${props ? `<w:trPr>${props}</w:trPr>` : ""}${cells.join("")}</w:tr>`;
    });
    return `<w:tbl>${pr}${grid}${rows.join("")}</w:tbl>`;
  }

  private block(b: Block, width: number): string {
    if (b.t === "p") return this.paragraph(b);
    if (b.t === "table") return this.table(b);
    if (b.t === "image") return this.image(b, width);
    return "";
  }

  /* ---------------- sections ---------------- */

  private sectPr(
    s: { width: number; height: number; type: string; cols: Columns | null },
    first: boolean,
    refs: string,
  ): string {
    const m = this.doc.margins;
    const o: string[] = [];
    if (first) o.push(refs);
    o.push(`<w:type w:val="${s.type}"/>`);
    const landscape = s.width > s.height ? ' w:orient="landscape"' : "";
    o.push(`<w:pgSz w:w="${twips(s.width)}" w:h="${twips(s.height)}"${landscape}/>`);
    const header = Math.min(this.doc.header?.offset ?? 36, Math.max(10, m.top - 10));
    // The running lines move out a little so that a page of text has a line or two to spare.
    const footer = Math.max(12, Math.min(this.doc.footer?.offset ?? 36, 60) - 12);
    const bottom = this.doc.footer ? Math.max(m.bottom, 26) : m.bottom;
    o.push(
      `<w:pgMar w:top="${twips(m.top)}" w:right="${twips(m.right)}" w:bottom="${twips(bottom)}" w:left="${twips(m.left)}" w:header="${twips(header)}" w:footer="${twips(footer)}" w:gutter="0"/>`,
    );
    if (first && this.doc.firstNumber !== 1)
      o.push(`<w:pgNumType w:start="${this.doc.firstNumber}"/>`);
    if (s.cols) {
      // Lend part of the gutter to the columns: a font a little wider must not wrap every line.
      const lend = s.cols.gaps.map((g) => Math.min(6, g * 0.25));
      const widths = s.cols.widths.map((w, i) => w + (lend[i] ?? 0));
      const gaps = s.cols.gaps.map((g, i) => g - lend[i]);
      const cols = widths.map(
        (w, i) =>
          `<w:col w:w="${twips(w)}"${i < gaps.length ? ` w:space="${twips(gaps[i])}"` : ""}/>`,
      );
      o.push(`<w:cols w:num="${widths.length}" w:equalWidth="0">${cols.join("")}</w:cols>`);
    } else o.push('<w:cols w:space="708"/>');
    if (first && this.doc.titlePage) o.push("<w:titlePg/>");
    return `<w:sectPr>${o.join("")}</w:sectPr>`;
  }

  private body(refs: string): string {
    interface Section {
      width: number;
      height: number;
      type: string;
      cols: Columns | null;
      blocks: Block[];
    }
    const sections: Section[] = [];
    for (const [index, page] of this.doc.pages.entries()) {
      const before = this.doc.pages[index - 1];
      const mode = this.options.pageBreaks;
      const pageBreaks = mode === "all" || (mode === "auto" && !!before && !before.full);
      let newPage = sections.length > 0;
      const start = (cols: Columns | null): Section => {
        const type = sections.length === 0 || (newPage && pageBreaks) ? "nextPage" : "continuous";
        const next: Section = {
          width: page.width,
          height: page.height,
          type,
          cols,
          blocks: [],
        };
        sections.push(next);
        return next;
      };
      const blocks = page.blocks.length ? page.blocks : [emptyParagraph()];
      for (const b of blocks) {
        const open = sections[sections.length - 1] as Section | undefined;
        const same =
          open !== undefined &&
          Math.abs(open.width - page.width) < 1 &&
          Math.abs(open.height - page.height) < 1;
        if (b.t === "columns") {
          // Columns that run on from page to page are one section.
          const oc = open?.cols;
          if (
            open &&
            oc &&
            same &&
            newPage &&
            !pageBreaks &&
            oc.widths.length === b.widths.length &&
            oc.widths.every((w, i) => Math.abs(w - b.widths[i]) < 8)
          ) {
            newPage = false;
            for (const col of b.cols) open.blocks.push(...col);
            continue;
          }
          // A page of another size cannot share a section.
          const sect = start(b);
          if (!same && sections.length > 1 && newPage) sect.type = "nextPage";
          newPage = false;
          // Columns that end on their page get balanced, and LibreOffice does not come to an end
          // when a footnote of the page takes part: there the second column starts by force.
          const after = this.doc.pages[index + 1]?.blocks.find((x) => !isFloat(x));
          const ends = after?.t !== "columns" || after.widths.length !== b.widths.length;
          const force = ends && page.blocks.some(hasNote);
          for (const [i, col] of b.cols.entries()) {
            const list: Block[] = col.length ? col : [emptyParagraph()];
            if (i > 0 && (force || !b.flows[i - 1])) markBreak(list, "column", sect.blocks);
            sect.blocks.push(...list);
          }
          continue;
        }
        let target = open;
        if (!target || target.cols || !same) {
          target = start(null);
          if (!same && sections.length > 1) target.type = "nextPage";
          newPage = false;
        }
        if (newPage && pageBreaks && b.t === "image" && b.float) {
          // Anchored pictures wait for the block that will carry the page break.
          target.blocks.push(b);
          continue;
        }
        if (newPage) {
          newPage = false;
          if (pageBreaks) {
            const holder: Block[] = [b];
            markBreak(holder, "page", target.blocks);
            target.blocks.push(...holder);
            continue;
          }
        }
        target.blocks.push(b);
      }
      if (newPage && pageBreaks)
        sections[sections.length - 1]?.blocks.push({ ...emptyParagraph(), pageBreak: true });
    }
    if (sections.length === 0) return "<w:p/>";

    const out: string[] = [];
    for (const [i, s] of sections.entries()) {
      const m = this.doc.margins;
      const full = s.width - m.left - m.right;
      const width = s.cols ? Math.min(...s.cols.widths) : full;
      const sect = this.sectPr(s, i === 0, refs);
      const lastSection = i === sections.length - 1;
      let floats = "";
      let sectDone = false;
      for (const [k, b] of s.blocks.entries()) {
        if (b.t === "image" && b.float) {
          floats += this.image(b, full);
          continue;
        }
        const closing = !lastSection && k === s.blocks.length - 1;
        let xml = "";
        if (b.t === "p") xml = this.paragraph(b, closing ? sect : "");
        else if (b.t === "image") xml = this.image(b, width, closing ? sect : "");
        else xml = this.block(b, width);
        if (closing && b.t !== "table") sectDone = true;
        if (floats && b.t === "p") {
          // Anchored pictures hang on the first paragraph of their page.
          xml = xml.includes("</w:pPr>")
            ? xml.replace("</w:pPr>", `</w:pPr>${floats}`)
            : xml.replace("<w:p>", `<w:p>${floats}`);
          floats = "";
        } else if (floats) {
          xml = `${smallParagraph("", floats)}${xml}`;
          floats = "";
        }
        // Two tables in a row would merge into one.
        const next = s.blocks[k + 1];
        if (b.t === "table" && (!next || next.t === "table" || (next.t === "image" && next.float)))
          xml += smallParagraph(closing ? sect : "");
        if (b.t === "table" && closing) sectDone = true;
        out.push(xml);
      }
      if (floats) out.push(smallParagraph("", floats));
      if (!lastSection && !sectDone) out.push(smallParagraph(sect));
      if (lastSection) out.push(sect);
    }
    return out.join("");
  }

  /* ---------------- parts ---------------- */

  private styles(): string {
    const { body, headings, title } = this.doc;
    const formatted = this.options.formatting;
    const font = formatted ? body.font : "Calibri";
    const size = formatted ? Math.round(body.size * 2) : 22;
    const heading = (h: TextStyle | null | undefined, half: number) => {
      if (!h || !formatted) {
        return `<w:b/><w:sz w:val="${half}"/><w:szCs w:val="${half}"/>`;
      }
      const own = Math.round(h.size * 2);
      return [
        fontXml(h.font),
        h.bold ? "<w:b/>" : "",
        h.italic ? "<w:i/>" : "",
        h.color ? `<w:color w:val="${h.color}"/>` : "",
        `<w:sz w:val="${own}"/><w:szCs w:val="${own}"/>`,
      ].join("");
    };
    const titleStyle = title
      ? `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="10"/><w:qFormat/><w:pPr><w:keepNext/></w:pPr><w:rPr>${heading(title, 40)}</w:rPr></w:style>`
      : "";
    const noteSize = formatted ? Math.round(this.noteStyle().size * 2) : 18;
    const noteStyles = this.noteRefs.length
      ? `<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="99"/><w:rPr><w:sz w:val="${noteSize}"/><w:szCs w:val="${noteSize}"/></w:rPr></w:style><w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:uiPriority w:val="99"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>`
      : "";
    const headingStyles = [1, 2, 3, 4, 5, 6]
      .map(
        (i) =>
          `<w:style w:type="paragraph" w:styleId="Heading${i}"><w:name w:val="heading ${i}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="${i - 1}"/></w:pPr><w:rPr>${heading(headings[i - 1], [32, 28, 26, 24, 22, 22][i - 1])}</w:rPr></w:style>`,
      )
      .join("");
    return [
      `${XML}<w:styles ${NS_W}><w:docDefaults><w:rPrDefault><w:rPr>${fontXml(font)}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:rPrDefault>`,
      `<w:pPrDefault><w:pPr>${formatted ? "" : '<w:spacing w:after="120"/>'}</w:pPr></w:pPrDefault></w:docDefaults>`,
      `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:widowControl w:val="0"/></w:pPr></w:style>${titleStyle}${headingStyles}${noteStyles}`,
      `<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/></w:style>`,
      `<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/></w:style>`,
      `<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/></w:style>`,
      `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`,
    ].join("");
  }

  private numbering(): string {
    const abstracts = [...this.abstracts.entries()].map(([key, id]) => {
      const bar = key.indexOf("|");
      const format = key.slice(0, bar);
      const pattern = key.slice(bar + 1);
      let levels = "";
      for (let i = 0; i < 9; i++) {
        const text = format === "bullet" ? pattern : pattern.replace("%1", `%${i + 1}`);
        levels += `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${escapeXml(text)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${360 + i * 360}" w:hanging="360"/></w:pPr></w:lvl>`;
      }
      return `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${levels}</w:abstractNum>`;
    });
    return `${XML}<w:numbering ${NS_W}>${abstracts.join("")}${this.nums.join("")}</w:numbering>`;
  }

  private running(tag: "hdr" | "ftr", line: RunningLine): string {
    const style = tag === "hdr" ? "Header" : "Footer";
    const paras = line.blocks.map((p) => {
      const xml = this.paragraph({ ...p, before: 0 });
      const pStyle = `<w:pStyle w:val="${style}"/>`;
      return xml.includes("<w:pPr>")
        ? xml.replace("<w:pPr>", `<w:pPr>${pStyle}`)
        : xml.replace("<w:p>", `<w:p><w:pPr>${pStyle}</w:pPr>`);
    });
    return `${XML}<w:${tag} ${NS_W} ${NS_R}>${paras.join("")}</w:${tag}>`;
  }

  /** Text of the notes: body font in the size most notes are set in. */
  private noteStyle(): TextStyle {
    const { body, notes } = this.doc;
    const sizes = notes.flatMap((n) =>
      n.blocks.slice(0, 1).flatMap((p) => {
        const run = p.runs.find((r) => r.t === "text");
        return run?.t === "text" ? [run.style.size] : [];
      }),
    );
    sizes.sort((a, b) => a - b);
    return { ...body, size: sizes[sizes.length >> 1] ?? Math.max(7, body.size - 2) };
  }

  /** The notes part and its own list of links. */
  private footnotes(): { xml: string; rels: string[] } {
    const main = { rels: this.rels, links: this.links };
    this.rels = [];
    this.links = new Map();
    const byId = new Map(this.doc.notes.map((n) => [n.id, n]));
    const body = this.noteStyle();
    const style = '<w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr>';
    const notes = this.noteRefs.map((ref, i) => {
      const blocks = byId.get(ref.id)?.blocks ?? [];
      const mark = ref.auto
        ? `<w:r>${style}<w:footnoteRef/></w:r>`
        : `<w:r>${style}<w:t>${escapeXml(ref.mark)}</w:t></w:r>`;
      const paras = (blocks.length ? blocks : [emptyParagraph()]).map((p, k) => {
        const runs = this.runsXml(
          // A note cannot hang on a note.
          p.runs.map((r) => (r.t === "note" ? { ...r, t: "text" as const } : r)),
          body,
        );
        const lead = k === 0 ? `${mark}<w:r><w:t xml:space="preserve"> </w:t></w:r>` : "";
        const jc = this.options.formatting && p.align === "both" ? '<w:jc w:val="both"/>' : "";
        return `<w:p><w:pPr><w:pStyle w:val="FootnoteText"/>${p.rtl ? "<w:bidi/>" : ""}${jc}</w:pPr>${lead}${runs}</w:p>`;
      });
      return `<w:footnote w:id="${i + 1}">${paras.join("")}</w:footnote>`;
    });
    const plain = '<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>';
    const rels = this.rels;
    this.rels = main.rels;
    this.links = main.links;
    const xml = `${XML}<w:footnotes ${NS_W} ${NS_R}><w:footnote w:type="separator" w:id="-1"><w:p>${plain}<w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p>${plain}<w:r><w:continuationSeparator/></w:r></w:p></w:footnote>${notes.join("")}</w:footnotes>`;
    return { xml, rels };
  }

  async build(): Promise<Uint8Array> {
    const parts: Array<{ name: string; xml: string }> = [];
    const overrides: string[] = [];
    const docRels: string[] = [];
    let refs = "";
    const lines: Array<["hdr" | "ftr", string, RunningLine | null]> = [
      ["hdr", "default", this.doc.header],
      ["hdr", "even", this.doc.evenHeader],
      ["ftr", "default", this.doc.footer],
      ["ftr", "even", this.doc.evenFooter],
    ];
    const oddEven = this.doc.evenHeader !== null || this.doc.evenFooter !== null;
    for (const [i, [tag, type, line]] of lines.entries()) {
      if (!line) continue;
      const kind = tag === "hdr" ? "header" : "footer";
      const name = `${kind}${i + 1}.xml`;
      // Links inside a running line would need relationships of its own: keep the text only.
      const plain: RunningLine = {
        ...line,
        blocks: line.blocks.map((p) => ({
          ...p,
          runs: p.runs.map((r) => (r.t === "text" ? { ...r, style: { ...r.style, link: "" } } : r)),
        })),
      };
      parts.push({ name: `word/${name}`, xml: this.running(tag, plain) });
      overrides.push(`<Override PartName="/word/${name}" ContentType="${CT}.${kind}+xml"/>`);
      docRels.push(`<Relationship Id="rId${i + 4}" Type="${REL}/${kind}" Target="${name}"/>`);
      refs += `<w:${kind}Reference w:type="${type}" r:id="rId${i + 4}"/>`;
    }

    const body = this.body(refs);
    if (this.noteRefs.length) {
      const { xml, rels } = this.footnotes();
      parts.push({ name: "word/footnotes.xml", xml });
      if (rels.length)
        parts.push({
          name: "word/_rels/footnotes.xml.rels",
          xml: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`,
        });
      overrides.push(
        `<Override PartName="/word/footnotes.xml" ContentType="${CT}.footnotes+xml"/>`,
      );
      docRels.push(`<Relationship Id="rId8" Type="${REL}/footnotes" Target="footnotes.xml"/>`);
    }
    const firstNote = this.noteRefs.find((r) => r.auto)?.auto ?? 1;
    const notePr = this.noteRefs.length
      ? `<w:footnotePr>${firstNote > 1 ? `<w:numStart w:val="${firstNote}"/>` : ""}<w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>`
      : "";
    const document = `${XML}<w:document ${NS_W} ${NS_R} ${NS_WP} ${NS_A} ${NS_PIC}><w:body>${body}</w:body></w:document>`;
    const settings = `${XML}<w:settings ${NS_W}><w:defaultTabStop w:val="708"/>${this.doc.hyphenated ? "<w:autoHyphenation/>" : ""}${oddEven ? "<w:evenAndOddHeaders/>" : ""}${notePr}<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
    docRels.push(
      `<Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/>`,
      `<Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/>`,
      `<Relationship Id="rId3" Type="${REL}/settings" Target="settings.xml"/>`,
    );
    const exts = new Set(this.mediaFiles.map((m) => m.media.ext));
    const contentTypes = [
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`,
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      '<Default Extension="xml" ContentType="application/xml"/>',
      ...[...exts].map((e) => `<Default Extension="${e}" ContentType="image/${e}"/>`),
      `<Override PartName="/word/document.xml" ContentType="${CT}.document.main+xml"/>`,
      `<Override PartName="/word/styles.xml" ContentType="${CT}.styles+xml"/>`,
      `<Override PartName="/word/numbering.xml" ContentType="${CT}.numbering+xml"/>`,
      `<Override PartName="/word/settings.xml" ContentType="${CT}.settings+xml"/>`,
      ...overrides,
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>',
      "</Types>",
    ].join("");
    const rootRels = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`;
    const { title, creator, application } = this.options;
    const core = [
      `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">`,
      title ? `<dc:title>${escapeXml(title)}</dc:title>` : "",
      creator ? `<dc:creator>${escapeXml(creator)}</dc:creator>` : "",
      "</cp:coreProperties>",
    ].join("");
    const app = `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">${application ? `<Application>${escapeXml(application)}</Application>` : ""}</Properties>`;

    const all: Array<{ name: string; xml: string }> = [
      { name: "[Content_Types].xml", xml: contentTypes },
      { name: "_rels/.rels", xml: rootRels },
      { name: "docProps/core.xml", xml: core },
      { name: "docProps/app.xml", xml: app },
      { name: "word/document.xml", xml: document },
      {
        name: "word/_rels/document.xml.rels",
        xml: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[...docRels, ...this.rels].join("")}</Relationships>`,
      },
      { name: "word/styles.xml", xml: this.styles() },
      { name: "word/numbering.xml", xml: this.numbering() },
      { name: "word/settings.xml", xml: settings },
      ...parts,
    ];
    const entries: ZipEntry[] = [];
    for (const part of all) {
      const data = new TextEncoder().encode(part.xml);
      const deflated = await this.pack(data);
      entries.push({ name: part.name, data, ...(deflated ? { deflated } : {}) });
    }
    for (const m of this.mediaFiles) entries.push({ name: `word/${m.path}`, data: m.media.bytes });
    return buildZip(entries);
  }

  private async pack(data: Uint8Array): Promise<Uint8Array | null> {
    if (!this.options.deflateRaw || data.length < 200) return null;
    try {
      const out = await this.options.deflateRaw(data);
      return out.length < data.length ? out : null;
    } catch {
      return null;
    }
  }
}

function fontXml(font: string): string {
  const f = escapeXml(font);
  return `<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:eastAsia="${f}" w:cs="${f}"/>`;
}

function emptyParagraph(from?: { pageBreak: boolean; columnBreak?: boolean }): Paragraph {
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
    pageBreak: from?.pageBreak ?? false,
    columnBreak: from?.columnBreak ?? false,
  };
}

/** A paragraph one point high: carries a section break, an anchor or a page break. */
function smallParagraph(sect: string, inner = ""): string {
  return `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>${sect}</w:pPr>${inner}</w:p>`;
}

const isFloat = (b: Block) => b.t === "image" && b.float !== null;

function hasNote(b: Block): boolean {
  if (b.t === "p") return b.runs.some((r) => r.t === "note");
  if (b.t === "table") return b.rows.some((r) => r.cells.some((c) => c.blocks.some(hasNote)));
  return b.t === "columns" && b.cols.some((c) => c.some(hasNote));
}

/** Marks where a new page or column starts: on the block itself, or on a carrier before it. */
function markBreak(list: Block[], kind: "page" | "column", into: Block[]): void {
  const index = list.findIndex((b) => !(b.t === "image" && b.float));
  const first = index < 0 ? undefined : list[index];
  if (first && (first.t === "p" || first.t === "image")) {
    if (kind === "page") list[index] = { ...first, pageBreak: true };
    else list[index] = { ...first, columnBreak: true };
    return;
  }
  const carrier = emptyParagraph({ pageBreak: kind === "page", columnBreak: kind === "column" });
  into.push(carrier);
}

/** The finished .docx. */
export function writeDocx(
  doc: DocumentBlocks,
  media: Map<Picture, Media>,
  options: DocxOptions,
): Promise<Uint8Array> {
  return new Writer(doc, media, options).build();
}
