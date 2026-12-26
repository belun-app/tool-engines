/**
 * Writes document blocks (see _pdf-blocks.ts) as a WordprocessingML package.
 *
 * Formatting lives in styles where Word expects it: Normal carries the body font, Heading 1–3
 * the heading looks, and a run only states what differs from its paragraph's style. Lists are
 * real Word lists and page numbers in headers and footers are fields. Formulas are Word equations
 * (Office Math), or their linear text without them.
 */

import { type ZipEntry, buildZip } from "../_zip.js";
import {
  type Block,
  CELL_MARGIN,
  CELL_SLACK_PT,
  type Columns,
  type DocumentBlocks,
  EAST_ASIAN,
  FIELD_DIGIT,
  FIELD_END,
  FIELD_PAGE,
  FIELD_PAGES,
  FIELD_REF,
  FIELD_RESULT,
  type ImageBlock,
  type ListInfo,
  type MathRun,
  type NumberingRun,
  type PageMargins,
  type Paragraph,
  RUNNING_TITLE_STYLE,
  type Run,
  type RunningLine,
  type Table,
  type TableCell,
  type TableRules,
  flatRuns,
  runsOf,
} from "./_pdf-blocks.js";
import { isMathChar } from "./_pdf-math.js";
import { formatted } from "./_pdf-page-numbers.js";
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
  /** Formulas as Word equations; without, their linear text. */
  equations?: boolean;
  /**
   * An equation's number: Word's own (`hash`, an equation array with `#`, the default) or after a
   * right tab with the formula inline (`tabs`).
   */
  equationNumbers?: "hash" | "tabs";
  /** Raw DEFLATE, when the platform has one; parts are stored without it. */
  deflateRaw?: (data: Uint8Array) => Promise<Uint8Array>;
}

const twips = (pt: number) => Math.round(pt * 20);

/** Where a section's note properties go, before its type, as the schema orders them. */
const NOTE_START = "<!--note-start-->";
/** The placeholders of note references (noteRef), and with them NOTE_START. */
const NOTE_REFS = /<!--note:(\d+)-->/g;
const NOTE_REFS_AND_START = new RegExp(`${NOTE_REFS.source}|${NOTE_START}`, "g");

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
const NS_M = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
/** The math namespace, declared only by a part that holds an equation. */
const nsM = (xml: string) => (xml.includes("<m:") ? ` ${NS_M}` : "");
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
  /** A paragraph of style Caption was written: the style goes into styles.xml. */
  private captions = false;
  /** Some heading carries the character style of running titles (`Paragraph.runningTitle`). */
  private runningTitles = false;
  /** The paragraph being written is such a heading. */
  private titleRun = false;
  /** The levels of the contents entries written (0: a head of a list), for their styles. */
  private tocLevels = new Set<number>();
  /** The ids of the bookmarks written, by name. */
  private bookmarks = new Map<string, number>();
  private relId = 10;
  /**
   * Notes in the order of their marks, with the number Word will give them (0: the mark is
   * printed as it is); `auto` is settled once every mark is known (see numberNotes).
   */
  private noteRefs: Array<{ id: number; auto: number; mark: string }> = [];
  /** The width of the letters of the paragraph being written, percent (`Paragraph.squeeze`); 0: as drawn. */
  private squeeze = 0;
  /**
   * The number the page fields of the part being written show until Word lays the pages out: that
   * of the first page the part is printed on (`firstNumbers`); null: 1.
   */
  private pageShown: string | null = null;

  constructor(
    private doc: DocumentBlocks,
    private media: Map<Picture, Media>,
    private options: DocxOptions,
  ) {}

  /* ---------------- runs ---------------- */

  private rPr(style: TextStyle, base: TextStyle, text = ""): string {
    const o: string[] = [];
    const formatted = this.options.formatting;
    if (style.link) o.push('<w:rStyle w:val="Hyperlink"/>');
    else if (this.titleRun) o.push(`<w:rStyle w:val="${RUNNING_TITLE_STYLE.id}"/>`);
    const font = formatted && mathFont(text, style.font) ? MATH_FONT : style.font;
    // Text at a symbol font's private-use values shows only in that font: named even unformatted.
    if (!formatted) {
      if (PRIVATE_USE.test(text)) o.push(fontXml(font));
    } else if (font !== style.font) {
      if (font !== base.font) o.push(fontXml(font));
    } else {
      // CJK text drawn in a CJK font Word knows is set in that family, whatever the paragraph's.
      const own = style.eastAsia !== undefined && EAST_ASIAN.test(text);
      if (font !== base.font || (own && style.eastAsia !== this.inherited(base)))
        o.push(fontXml(font, this.eastAsia(style, text)));
    }
    if (style.bold !== base.bold) o.push(style.bold ? "<w:b/>" : '<w:b w:val="0"/>');
    if (style.italic !== base.italic) o.push(style.italic ? "<w:i/>" : '<w:i w:val="0"/>');
    if (style.strike) o.push("<w:strike/>");
    if (formatted && style.color !== base.color && !style.link)
      o.push(`<w:color w:val="${style.color || "auto"}"/>`);
    if (this.squeeze) o.push(`<w:w w:val="${this.squeeze}"/>`);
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

  /**
   * What a run's or a style's `w:eastAsia` says (`fontXml`): the family of its CJK font; null (the
   * attribute left out, the paragraph's style decides) for CJK text in no CJK font in a document
   * that has such text (`DocumentBlocks.eastAsia`), and for a paragraph style there (`text`
   * null); undefined (its font, as for Latin text) for anything else.
   */
  private eastAsia(style: TextStyle, text: string | null): string | null | undefined {
    if (style.eastAsia !== undefined) return style.eastAsia;
    return this.doc.eastAsia && (text === null || EAST_ASIAN.test(text)) ? null : undefined;
  }

  /**
   * The `w:eastAsia` of the document's defaults: the body's CJK family; in a document with CJK
   * text in no CJK font, the family most of its CJK text is in (none when no CJK font is named);
   * else the body's font, as for Latin text.
   */
  private defaultEastAsia(): string | null | undefined {
    return this.doc.body.eastAsia ?? this.doc.eastAsia?.family;
  }

  /** The East Asian face a paragraph of style `base` takes from styles.xml (`styles`). */
  private inherited(base: TextStyle): string | null {
    const defaults = this.defaultEastAsia();
    const shown = defaults === undefined ? this.doc.body.font : defaults;
    if (base === this.doc.body) return shown;
    return base.eastAsia ?? (this.doc.eastAsia ? shown : base.font);
  }

  private textRun(text: string, style: TextStyle, base: TextStyle): string {
    let rPr = this.rPr(style, base, text);
    if (hasRtl(text)) rPr += "<w:rtl/>";
    const pr = rPr ? `<w:rPr>${rPr}</w:rPr>` : "";
    let out = "";
    const fields = new RegExp(
      `(${FIELD_REF}[^${FIELD_END}]*${FIELD_END}|${FIELD_DIGIT}*${FIELD_PAGE}|${FIELD_PAGES})`,
    );
    for (const part of text.split(fields)) {
      if (part === "") continue;
      if (part.startsWith(FIELD_REF)) {
        // A field that shows a heading's text (`STYLEREF`), with the text of the page it was
        // read on until Word updates it.
        const [code, shown = ""] = part.slice(1, -1).split(FIELD_RESULT);
        const r = (inner: string) => `<w:r>${pr}${inner}</w:r>`;
        out +=
          r('<w:fldChar w:fldCharType="begin"/>') +
          r(`<w:instrText xml:space="preserve"> ${escapeXml(code)} </w:instrText>`) +
          r('<w:fldChar w:fldCharType="separate"/>') +
          r(`<w:t xml:space="preserve">${escapeXml(shown)}</w:t>`) +
          r('<w:fldChar w:fldCharType="end"/>');
      } else if (part.endsWith(FIELD_PAGE) || part === FIELD_PAGES) {
        // A complex field: Word sets the number it shows in the properties of the field's runs,
        // where it gives a simple field's the default size and colour. A page number printed
        // with leading zeros keeps its digits by a numeric picture ("00005").
        const digits = part.length - 1;
        const code =
          part === FIELD_PAGES ? "NUMPAGES" : digits ? `PAGE \\# "${"0".repeat(digits)}"` : "PAGE";
        const r = (inner: string) => `<w:r>${pr}${inner}</w:r>`;
        out +=
          r('<w:fldChar w:fldCharType="begin"/>') +
          r(`<w:instrText xml:space="preserve"> ${escapeXml(code)} </w:instrText>`) +
          r('<w:fldChar w:fldCharType="separate"/>') +
          r(
            `<w:t>${escapeXml(
              part === FIELD_PAGES
                ? String(Math.max(1, this.doc.pages.length))
                : (this.pageShown ?? "1").padStart(digits, "0"),
            )}</w:t>`,
          ) +
          r('<w:fldChar w:fldCharType="end"/>');
      } else out += `<w:r>${pr}<w:t xml:space="preserve">${escapeXml(part)}</w:t></w:r>`;
    }
    return out;
  }

  private runsXml(given: Run[], base: TextStyle): string {
    const runs = this.options.equations ? given : flatRuns(given);
    let out = "";
    let open = "";
    const close = () => {
      if (open) out += "</w:hyperlink>";
      open = "";
    };
    for (const run of runs) {
      if (run.t === "math") {
        // Set in a line; a displayed one here shares its paragraph (`equation` writes one that
        // is its paragraph alone): its tabs and number, the formula inline.
        close();
        out += this.runsXml(run.before, base);
        out += `<m:oMath>${this.sized(lines(run.omml), run, base)}</m:oMath>`;
        out += this.runsXml(run.after, base);
        continue;
      }
      if (run.t === "note") {
        close();
        out += this.noteRef(run.note, run.text);
        continue;
      }
      if (run.t === "picture") {
        close();
        out += this.drawing(run.image, Number.POSITIVE_INFINITY) ?? "";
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
   * The reference to a note, as a placeholder: whether Word numbers it or it prints its own mark
   * is known only once all marks are (numberNotes, then noteRefsXml).
   */
  private noteRef(id: number, printed: string): string {
    this.noteRefs.push({ id, auto: 0, mark: printed.normalize("NFKC") });
    return `<!--note:${this.noteRefs.length}-->`;
  }

  /**
   * Word numbers notes by itself, one after another from one start (`numStart`), skipping notes
   * with a mark of their own. The longest run of marks s, s+1, s+2... in document order gets
   * Word's numbers; every other mark (a star, a number after a gap or out of order) is printed
   * as it is. A gap thus costs the marks after it Word's numbering only when a longer run is
   * elsewhere, instead of always (crs-rl30959, gao-08-705).
   */
  private numberNotes(): void {
    const values = this.noteRefs.map((r) => (/^\d+$/.test(r.mark) ? Number(r.mark) : 0));
    // Length of the longest run ending at each value, over the marks seen so far.
    const ending = new Map<number, number>();
    let best = 0;
    let last = 0;
    for (const v of values) {
      if (v === 0) continue;
      const length = Math.max(ending.get(v) ?? 0, (ending.get(v - 1) ?? 0) + 1);
      ending.set(v, length);
      if (length > best) {
        best = length;
        last = v;
      }
    }
    let want = last - best + 1;
    for (const [i, v] of values.entries()) {
      if (best === 0 || v !== want || want > last) continue;
      this.noteRefs[i].auto = v;
      want++;
    }
  }

  /** `xml` with the placeholders of noteRef replaced by references, and NOTE_START by `start`. */
  private noteRefsXml(xml: string, start?: string): string {
    const style = '<w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr>';
    return xml.replace(start === undefined ? NOTE_REFS : NOTE_REFS_AND_START, (_, n?: string) => {
      if (n === undefined) return start ?? "";
      const ref = this.noteRefs[Number(n) - 1];
      if (ref.auto) return `<w:r>${style}<w:footnoteReference w:id="${n}"/></w:r>`;
      return `<w:r>${style}<w:footnoteReference w:customMarkFollows="1" w:id="${n}"/><w:t>${escapeXml(ref.mark)}</w:t></w:r>`;
    });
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

  private paragraph(given: Paragraph, sect = ""): string {
    const only = given.runs.length === 1 ? given.runs[0] : undefined;
    const eq = this.options.equations && only?.t === "math" && only.display ? only : null;
    // Word's number form: no tabs, the equation array sets the number at the margin.
    const hash = eq !== null && (eq.label === "" || this.numberedByWord(eq));
    const p = hash ? { ...given, tabs: [] } : given;
    const o: string[] = [];
    const formatted = this.options.formatting;
    if (p.toc) {
      o.push(`<w:pStyle w:val="${p.toc.level ? `TOC${p.toc.level}` : "TOCHeading"}"/>`);
      this.tocLevels.add(p.toc.level);
    } else if (p.title) o.push('<w:pStyle w:val="Title"/>');
    else if (p.heading) o.push(`<w:pStyle w:val="Heading${p.heading}"/>`);
    else if (p.list) o.push('<w:pStyle w:val="ListParagraph"/>');
    else if (p.caption) {
      o.push('<w:pStyle w:val="Caption"/>');
      this.captions = true;
    }
    if (p.keepNext) o.push("<w:keepNext/>");
    if (p.keepLines) o.push("<w:keepLines/>");
    if (p.pageBreak) o.push("<w:pageBreakBefore/>");
    if (p.list)
      o.push(
        `<w:numPr><w:ilvl w:val="${p.list.level}"/><w:numId w:val="${this.numberId(p.list)}"/></w:numPr>`,
      );
    // Word numbers the kept lines of the PDF's numbered blocks only.
    if (this.doc.lineNumbers?.kept && !p.numbered) o.push("<w:suppressLineNumbers/>");
    if (p.tabs.length) {
      const tabs = [...p.tabs]
        .sort((a, b) => a.pos - b.pos)
        .map(
          (t) =>
            `<w:tab w:val="${t.align}"${t.leader ? ` w:leader="${t.leader}"` : ""} w:pos="${Math.max(1, twips(t.pos))}"/>`,
        );
      o.push(`<w:tabs>${tabs.join("")}</w:tabs>`);
    }
    if (p.rtl) o.push("<w:bidi/>");
    const spacing: string[] = [];
    if (formatted && p.before >= 1) spacing.push(`w:before="${twips(p.before)}"`);
    if (formatted && p.after >= 1) spacing.push(`w:after="${twips(p.after)}"`);
    if (formatted && p.exact) spacing.push(`w:line="${twips(p.exact)}" w:lineRule="exact"`);
    else if (formatted && p.spacing)
      spacing.push(`w:line="${Math.round(240 * p.spacing)}" w:lineRule="auto"`);
    if (spacing.length) o.push(`<w:spacing ${spacing.join(" ")}/>`);
    const ind: string[] = [];
    const left = twips(Math.max(0, p.indent));
    const first = twips(p.first);
    if (p.list || formatted) {
      if (left > 20 || (p.list && left > 0)) ind.push(`w:left="${left}"`);
      // A negative right indent reaches into the margin (a line of code that fills the measure).
      if (formatted && (p.right > 1 || p.right < 0)) ind.push(`w:right="${twips(p.right)}"`);
      if (first > 20) ind.push(`w:firstLine="${first}"`);
      else if (first < -20) ind.push(`w:hanging="${Math.min(-first, left || -first)}"`);
    }
    if (ind.length) o.push(`<w:ind ${ind.join(" ")}/>`);
    if (formatted && p.align !== "left") o.push(`<w:jc w:val="${p.align}"/>`);
    o.push(sect);
    const pr = o.join("");
    const breakRun = p.columnBreak ? '<w:r><w:br w:type="column"/></w:r>' : "";
    this.squeeze = p.squeeze ?? 0;
    this.titleRun = p.runningTitle === true;
    if (this.titleRun) this.runningTitles = true;
    const content =
      eq && hash
        ? this.equation(eq, this.base(p))
        : p.toc?.target
          ? this.entryXml(p, this.base(p))
          : this.runsXml(p.runs, this.base(p));
    this.squeeze = 0;
    this.titleRun = false;
    let mark = "";
    let end = "";
    if (p.bookmark) {
      const id = this.bookmarks.get(p.bookmark) ?? this.bookmarks.size + 1;
      this.bookmarks.set(p.bookmark, id);
      mark = `<w:bookmarkStart w:id="${id}" w:name="${escapeXml(p.bookmark)}"/>`;
      end = `<w:bookmarkEnd w:id="${id}"/>`;
    }
    return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ""}${mark}${breakRun}${content}${end}</w:p>`;
  }

  /**
   * An entry of a contents list confirmed against its target: a link to the target's bookmark,
   * its page number a `PAGEREF` field that shows the number as printed until Word updates it.
   */
  private entryXml(p: Paragraph, base: TextStyle): string {
    const target = escapeXml(p.toc?.target ?? "");
    // A link inside the entry's own link would be nested: the runs are written without theirs.
    const runs = p.runs.map((r) =>
      r.t === "text" && r.style.link ? { ...r, style: { ...r.style, link: "" } } : r,
    );
    const cut = p.toc?.level ? runs.map((r) => r.t).lastIndexOf("tab") : -1;
    const title = cut >= 0 ? runs.slice(0, cut + 1) : runs;
    const number = cut >= 0 ? runs.slice(cut + 1) : [];
    let field = "";
    const first = number.find((r) => r.t === "text");
    if (first?.t === "text") {
      const rPr = this.rPr(first.style, base, first.text);
      const r = (inner: string) => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}${inner}</w:r>`;
      field =
        r('<w:fldChar w:fldCharType="begin"/>') +
        r(`<w:instrText xml:space="preserve"> PAGEREF ${target} \\h </w:instrText>`) +
        r('<w:fldChar w:fldCharType="separate"/>') +
        this.runsXml(number, base) +
        r('<w:fldChar w:fldCharType="end"/>');
    } else field = this.runsXml(number, base);
    return `<w:hyperlink w:anchor="${target}" w:history="1">${this.runsXml(title, base)}${field}</w:hyperlink>`;
  }

  /** Whether a displayed formula's number is written in Word's own form (`#`). */
  private numberedByWord(eq: MathRun): boolean {
    return this.options.equationNumbers !== "tabs" && eq.side === "right";
  }

  /**
   * A displayed formula that is its paragraph alone, in display style (`m:oMathPara`), centred or
   * at the paragraph's indent; its number Word's own: an equation array of one row whose `#` sets
   * what follows at the right margin, the number in brackets a delimiter.
   */
  private equation(eq: MathRun, base: TextStyle): string {
    const jc = `<m:oMathParaPr><m:jc m:val="${eq.centred ? "center" : "left"}"/></m:oMathParaPr>`;
    if (!eq.label)
      return `<m:oMathPara>${jc}<m:oMath>${this.sized(lines(eq.omml), eq, base)}</m:oMath></m:oMathPara>`;
    const bracketed = /^\((.+)\)$/s.exec(eq.label);
    const number = (s: string) =>
      `<m:r><m:rPr><m:nor/></m:rPr>${MATH_RPR}<m:t xml:space="preserve">${escapeXml(s)}</m:t></m:r>`;
    const label = bracketed
      ? `<m:d><m:dPr><m:begChr m:val="("/><m:endChr m:val=")"/></m:dPr><m:e>${number(bracketed[1])}</m:e></m:d>`
      : number(eq.label);
    const numbered = `<m:r>${MATH_RPR}<m:t>#</m:t></m:r>${label}`;
    const arr = (rows: string) =>
      `<m:oMathPara>${jc}<m:oMath>${this.sized(`<m:eqArr><m:eqArrPr><m:maxDist m:val="1"/></m:eqArrPr>${rows}</m:eqArr>`, eq, base)}</m:oMath></m:oMathPara>`;
    // A number level with no line is the whole array's: Word's own form, the lines an array in
    // the one row of the array that sets the number (word-eq2-times (2.26), centred on its rows).
    if (eq.labelLine < 0) return arr(`<m:e>${lines(eq.omml)}${numbered}</m:e>`);
    // The number on the line it is level with.
    return arr(
      eq.omml.map((line, k) => `<m:e>${line}${k === eq.labelLine ? numbered : ""}</m:e>`).join(""),
    );
  }

  /**
   * OMML with its runs set in the formula's size when it is not the paragraph's (a run without
   * `w:sz` takes the style's, and a formula in a table cell, a caption or a note would stand larger
   * than its text): the size most of its characters off the baseline's scripts have.
   */
  private sized(omml: string, run: MathRun, base: TextStyle): string {
    if (!this.options.formatting) return omml;
    const count = new Map<number, number>();
    for (const r of run.text.flatMap(runsOf))
      if (r.t === "text" && !r.style.vert)
        count.set(r.style.size, (count.get(r.style.size) ?? 0) + r.text.length);
    let size = base.size;
    let most = 0;
    for (const [k, n] of count)
      if (n > most) {
        size = k;
        most = n;
      }
    if (size === base.size) return omml;
    const half = Math.round(size * 2);
    return omml.replaceAll(
      MATH_RPR,
      `<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/><w:sz w:val="${half}"/><w:szCs w:val="${half}"/></w:rPr>`,
    );
  }

  /* ---------------- pictures ---------------- */

  private image(b: ImageBlock, maxWidth: number, sect = "", pageTop = 0): string {
    const run = this.drawing(b, maxWidth, pageTop);
    if (run === null)
      return sect || b.pageBreak || b.columnBreak ? this.paragraph(emptyParagraph(b), sect) : "";
    if (b.float) return run;
    const turned = Math.abs(b.picture.rotate) === 90;
    const shown = turned ? b.height : b.width;
    const scale = shown > maxWidth ? maxWidth / shown : 1;
    const o: string[] = [];
    if (b.keepNext) o.push("<w:keepNext/>");
    if (b.pageBreak) o.push("<w:pageBreakBefore/>");
    if (b.before >= 1) o.push(`<w:spacing w:before="${twips(b.before)}"/>`);
    const room = Math.max(0, maxWidth - (turned ? b.height : b.width) * scale);
    const indent = Math.min(b.indent, room);
    if (indent > 1) o.push(`<w:ind w:left="${twips(indent)}"/>`);
    if (b.align !== "left") o.push(`<w:jc w:val="${b.align}"/>`);
    o.push(sect);
    const pr = o.join("");
    const breakRun = b.columnBreak ? '<w:r><w:br w:type="column"/></w:r>' : "";
    return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ""}${breakRun}${run}</w:p>`;
  }

  /**
   * The run of a picture: anchored to the page when it floats, else in the line, scaled down to
   * `maxWidth`. Null when it has no file.
   */
  private drawing(b: ImageBlock, maxWidth: number, pageTop = 0): string | null {
    const media = this.media.get(b.picture);
    if (!media) return null;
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
      const descr = b.alt ? ` descr="${escapeXml(b.alt)}"` : "";
      drawing = `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent ${ext}/><wp:docPr id="${id}" name="Picture ${id}"${descr}/><wp:cNvGraphicFramePr/>${graphic}</wp:inline>`;
    }
    return `<w:r><w:drawing>${drawing}</w:drawing></w:r>`;
  }

  /* ---------------- tables ---------------- */

  private table(
    t: Table,
    maxWidth = Number.POSITIVE_INFINITY,
    room: { left: number; right: number } = { left: 0, right: 0 },
  ): string {
    const wide = t.cols.reduce((a, b) => a + b, 0);
    // A fixed grid stands where the PDF sets it while it stays on the paper: out into the margins
    // as a table whose cells' text lines up with the text's edges does, its columns as wide as
    // the PDF's (scaled down, its text would wrap where the PDF's does not). A grid wider than
    // the text area and the margins beside it is scaled to the text area, from its left edge.
    const onPaper = t.indent >= -room.left && t.indent + wide <= maxWidth + room.right;
    const fit = t.fixed && wide > maxWidth && !onPaper ? maxWidth / wide : 1;
    const cols = fit < 1 ? t.cols.map((c) => c * fit) : t.cols;
    const total = fit < 1 ? maxWidth : wide;
    const indent = fit < 1 ? 0 : t.indent;
    // A table of right-to-left text is laid out from the right (`bidiVisual`): its first cell is
    // the rightmost, so its cells go in reading order, and its edges and indent are counted from
    // the right. It stands where it stood.
    const rtl = rightToLeft(t);
    const flip = <T>(list: T[]): T[] => (rtl ? [...list].reverse() : list);
    const start =
      rtl && Number.isFinite(maxWidth)
        ? Math.max(Math.min(0, -room.right), maxWidth - indent - total)
        : indent;
    const size = t.border ? Math.max(2, Math.round(t.border.width * 8)) : 0;
    const line = (name: string) =>
      t.border
        ? `<w:${name} w:val="single" w:sz="${size}" w:space="0" w:color="${t.border.color}"/>`
        : `<w:${name} w:val="nil"/>`;
    // Each side and inside axis as `rules` says; without it, all of them or none. Word's left
    // edge of a table laid out from the right is the right one.
    const side = (name: keyof TableRules): keyof TableRules =>
      !rtl ? name : name === "left" ? "right" : name === "right" ? "left" : name;
    const edge = (name: keyof TableRules) =>
      !t.rules || t.rules[side(name)] ? line(name) : `<w:${name} w:val="nil"/>`;
    const borders = (["top", "left", "bottom", "right", "insideH", "insideV"] as const)
      .map(edge)
      .join("");
    // A grid scaled down is the PDF's cells scaled: their margins with them, down to what the
    // widest line leaves of a cell (`need`, as `cellMargin` keeps it in the PDF's cell).
    const pad = t.border ? CELL_MARGIN * fit : 0;
    const margin = twips(pad);
    const marginOf = (cell: TableCell, width: number): TableCell["margin"] => {
      if (fit === 1 || !t.border) return cell.margin;
      let left = (cell.margin?.left ?? CELL_MARGIN) * fit;
      let right = (cell.margin?.right ?? CELL_MARGIN) * fit;
      const room =
        cell.need === undefined ? left + right : Math.max(0, width - cell.need - 2 * CELL_SLACK_PT);
      if (left + right > room) {
        const share = room / (left + right);
        left *= share;
        right *= share;
      }
      return twips(left) === margin && twips(right) === margin ? undefined : { left, right };
    };
    // A cell whose text stands closer to its walls in the PDF has margins of its own; laid out
    // from the right, the narrower of the two on both sides.
    const cellMar = (m: TableCell["margin"]) => {
      if (!m || !t.border) return "";
      const [l, r] = rtl
        ? [Math.min(m.left, m.right), Math.min(m.left, m.right)]
        : [m.left, m.right];
      return `<w:tcMar><w:left w:w="${twips(l)}" w:type="dxa"/><w:right w:w="${twips(r)}" w:type="dxa"/></w:tcMar>`;
    };
    // The stops and indents of a scaled cell's paragraphs: a stop stands where the PDF's scaled
    // cell has it, measured from the text's edge in the cell's margin (`from` before, `to` after).
    const scaled = (b: Block, from: number, to: number): Block => {
      if (b.t !== "p") return b;
      return {
        ...b,
        indent: b.indent * fit,
        right: b.right * fit,
        first: b.first * fit,
        tabs: b.tabs.map((x) => ({ ...x, pos: Math.max(0, (x.pos + from) * fit - to) })),
      };
    };
    const layout = t.border || t.fixed ? "fixed" : "autofit";
    const pr =
      `<w:tblPr>${rtl ? "<w:bidiVisual/>" : ""}<w:tblW w:w="${twips(total)}" w:type="dxa"/><w:tblInd w:w="${twips(start)}" w:type="dxa"/>` +
      `<w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="${layout}"/><w:tblCellMar><w:left w:w="${margin}" w:type="dxa"/><w:right w:w="${margin}" w:type="dxa"/></w:tblCellMar></w:tblPr>`;
    const grid = `<w:tblGrid>${flip(cols)
      .map((c) => `<w:gridCol w:w="${twips(c)}"/>`)
      .join("")}</w:tblGrid>`;
    const rows = t.rows.map((row, index) => {
      let col = 0;
      const cells = row.cells.map((cell) => {
        const width = cols.slice(col, col + cell.colSpan).reduce((a, b) => a + b, 0);
        col += cell.colSpan;
        const o = [`<w:tcW w:w="${twips(width)}" w:type="dxa"/>`];
        if (cell.colSpan > 1) o.push(`<w:gridSpan w:val="${cell.colSpan}"/>`);
        if (cell.rowSpan === 0) o.push("<w:vMerge/>");
        else if (cell.rowSpan > 1) o.push('<w:vMerge w:val="restart"/>');
        if (cell.ruleBelow) o.push(`<w:tcBorders>${line("bottom")}</w:tcBorders>`);
        if (cell.shade && this.options.formatting)
          o.push(`<w:shd w:val="clear" w:color="auto" w:fill="${cell.shade}"/>`);
        const own = marginOf(cell, width);
        o.push(cellMar(own));
        if (cell.vAlign !== "top") o.push(`<w:vAlign w:val="${cell.vAlign}"/>`);
        const from = t.border ? (cell.margin?.left ?? CELL_MARGIN) : 0;
        const to = own?.left ?? pad;
        const inner = (fit < 1 ? cell.blocks.map((b) => scaled(b, from, to)) : cell.blocks)
          .map((b) => this.block(b, Math.max(10, width - 8)))
          .filter(Boolean)
          .join("");
        // A cell must end with a paragraph.
        const last = cell.blocks[cell.blocks.length - 1];
        const tail = inner === "" || last?.t === "table" ? "<w:p/>" : "";
        return `<w:tc><w:tcPr>${o.join("")}</w:tcPr>${inner}${tail}</w:tc>`;
      });
      // A row short of the grid leaves its right end empty: from the right, its start.
      const short = rtl ? cols.length - col : 0;
      const props = [
        short > 0 ? `<w:gridBefore w:val="${short}"/>` : "",
        row.cantSplit ? "<w:cantSplit/>" : "",
        row.height > 4 ? `<w:trHeight w:val="${twips(row.height)}" w:hRule="atLeast"/>` : "",
        index < t.header ? "<w:tblHeader/>" : "",
      ].join("");
      return `<w:tr>${props ? `<w:trPr>${props}</w:trPr>` : ""}${flip(cells).join("")}</w:tr>`;
    });
    return `<w:tbl>${pr}${grid}${rows.join("")}</w:tbl>`;
  }

  private block(b: Block, width: number): string {
    if (b.t === "p") return this.paragraph(b);
    if (b.t === "table") return this.table(b, width);
    if (b.t === "image") return this.image(b, width);
    return "";
  }

  /* ---------------- sections ---------------- */

  private sectPr(
    s: {
      width: number;
      height: number;
      type: string;
      cols: Columns | null;
      run: NumberingRun | null;
      /** The number of its first page when it starts its run, else null. */
      runStart: number | null;
      refs: string;
      margins: PageMargins;
    },
    first: boolean,
  ): string {
    const m = s.margins;
    // The notes' first number, known once the notes are numbered (`build`).
    const o: string[] = [s.refs, NOTE_START];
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
    // The PDF's line numbers, kept lines numbered by Word (`lines: "keep"`); Word starts at 1.
    const ln = this.doc.lineNumbers;
    if (ln?.kept && ln.restart)
      o.push(
        `<w:lnNumType w:countBy="${ln.countBy}"${ln.distance > 0 ? ` w:distance="${twips(ln.distance)}"` : ""} w:restart="${ln.restart}"/>`,
      );
    // Every section of a run prints its format; the first one starts it.
    if (s.run && (s.runStart !== null || s.run.fmt !== "decimal")) {
      const fmt = s.run.fmt !== "decimal" ? ` w:fmt="${s.run.fmt}"` : "";
      o.push(`<w:pgNumType${fmt}${s.runStart !== null ? ` w:start="${s.runStart}"` : ""}/>`);
    }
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

  /**
   * `refs` gives the references of a section to the parts of a set: the document's (`main`),
   * those of the pages before the first numbering run (`front`), or those of the k-th stretch of
   * pages with lines of its own (`span k`); `flip` swaps the odd and even parts, `first` adds the
   * first page's, and `all` names an empty part for a missing one (a later section would inherit
   * the part of the section before it). The XML comes in pieces, a block's or a section's each:
   * the body of a long document is never one string.
   */
  private body(
    refs: (set: string, flip: boolean, first: boolean, all: boolean) => string,
  ): string[] {
    interface Section {
      width: number;
      height: number;
      type: string;
      cols: Columns | null;
      blocks: Block[];
      /** The column each block of a section of columns stands in, counted from the left. */
      column: Map<Block, number>;
      run: NumberingRun | null;
      /** The number of its first page when it starts its run, else null. */
      runStart: number | null;
      refs: string;
      /** The margins of its pages' size. */
      margins: PageMargins;
    }
    const sections: Section[] = [];
    const oddEven = this.doc.evenHeader !== null || this.doc.evenFooter !== null;
    let inForce = "";
    // The page each numbering run starts on: the first page at or after the run's first. Each run
    // starts a Word section on a new page, also when page breaks are off: without it Word cannot
    // print `iv` on one page and `1` on the next.
    const pages = this.doc.pages;
    const runs = this.doc.numbering;
    const runAt = new Map<number, NumberingRun>();
    for (const r of runs) {
      const k = pages.findIndex((p) => p.index >= r.from);
      if (k >= 0 && !runAt.has(k)) runAt.set(k, r);
    }
    let run: NumberingRun | null = null;
    // Pages with parts of their own start a section, and so does the page after them.
    const spans = this.doc.spans ?? [];
    const spanOf = (p: { index: number } | undefined) =>
      p ? spans.findIndex((s) => s.from <= p.index && p.index <= s.to) : -1;
    for (const [index, page] of pages.entries()) {
      const before = pages[index - 1];
      const mode = this.options.pageBreaks;
      const pageBreaks = mode === "all" || (mode === "auto" && !!before && !before.full);
      let newPage = sections.length > 0;
      // A new numbering starts a section of its own.
      const fresh = runAt.get(index);
      let restart = fresh !== undefined;
      if (fresh) run = fresh;
      const span = spanOf(page);
      let cut = index > 0 && span !== spanOf(pages[index - 1]);
      const start = (cols: Columns | null): Section => {
        const type =
          sections.length === 0 || (newPage && (pageBreaks || restart || cut))
            ? "nextPage"
            : "continuous";
        const set = span >= 0 ? `span ${span}` : this.doc.front && run === null ? "front" : "main";
        // Word prints the even parts on pages of an even number: a run that counts on another
        // parity than the pages' places swaps the parts (fr-2026-21024 starts at 65390).
        const n = run ? run.start + page.index - run.from : index + 1;
        const flip = oddEven && (n % 2 === 1) !== (page.index % 2 === 0);
        const key = `${set} ${flip}`;
        const first = sections.length === 0;
        const own = first
          ? refs(set, flip, true, false)
          : key !== inForce
            ? refs(set, flip, false, true)
            : "";
        inForce = key;
        const next: Section = {
          width: page.width,
          height: page.height,
          type,
          cols,
          blocks: [],
          column: new Map(),
          run,
          // The run's first page may be printed with the page before it (a table that fills it):
          // the section starts at the number of the page it opens on.
          runStart: restart ? n : null,
          refs: own,
          margins: page.margins,
        };
        restart = false;
        cut = false;
        sections.push(next);
        return next;
      };
      const full = page.width - page.margins.left - page.margins.right;
      const blocks = (page.blocks.length ? page.blocks : [emptyParagraph()]).flatMap((b) =>
        b.t === "columns" && standsAcross(b) ? oneAfterAnother(b, full) : [b],
      );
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
            !restart &&
            !cut &&
            oc.widths.length === b.widths.length &&
            oc.widths.every((w, i) => Math.abs(w - b.widths[i]) < 8)
          ) {
            newPage = false;
            for (const [i, col] of b.cols.entries())
              for (const x of col) {
                open.blocks.push(x);
                open.column.set(x, i);
              }
            continue;
          }
          // A page of another size cannot share a section.
          const sect = start(b);
          if (!same && sections.length > 1 && newPage) sect.type = "nextPage";
          newPage = false;
          // Columns that end on their page get balanced, and LibreOffice does not come to an end
          // when a footnote of the page takes part: there the second column starts by force.
          const after = this.doc.pages[index + 1]?.blocks.find((x) => !isFloat(x));
          const ends =
            after?.t !== "columns" ||
            after.widths.length !== b.widths.length ||
            standsAcross(after);
          const force = ends && page.blocks.some(hasNote);
          for (const [i, col] of b.cols.entries()) {
            const list: Block[] = col.length ? col : [emptyParagraph()];
            if (i > 0 && (force || !b.flows[i - 1])) markBreak(list, "column", sect.blocks);
            for (const x of list) {
              sect.blocks.push(x);
              sect.column.set(x, i);
            }
          }
          continue;
        }
        let target = open;
        if (!target || target.cols || !same || restart || cut) {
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
    if (sections.length === 0) return ["<w:p/>"];

    const out: string[] = [];
    for (const [i, s] of sections.entries()) {
      const m = s.margins;
      const full = s.width - m.left - m.right;
      const width = s.cols ? Math.min(...s.cols.widths) : full;
      const sect = this.sectPr(s, i === 0);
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
        else if (b.t === "table" && !s.cols)
          xml = this.table(b, width, { left: m.left, right: m.right });
        else if (b.t === "table" && s.cols)
          // A table in a section of columns is fitted to the column it stands in.
          xml = this.table(b, s.cols.widths[s.column.get(b) ?? -1] ?? width);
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
    return out;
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
        fontXml(h.font, this.eastAsia(h, null)),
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
      `${XML}<w:styles ${NS_W}><w:docDefaults><w:rPrDefault><w:rPr>${fontXml(font, formatted ? this.defaultEastAsia() : undefined)}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:rPrDefault>`,
      `<w:pPrDefault><w:pPr>${formatted ? "" : '<w:spacing w:after="120"/>'}</w:pPr></w:pPrDefault></w:docDefaults>`,
      `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:widowControl w:val="0"/></w:pPr></w:style>${titleStyle}${headingStyles}${noteStyles}`,
      `<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/></w:style>`,
      // The text of a caption keeps its own look; the style says what it is.
      this.captions
        ? `<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="35"/><w:unhideWhenUsed/><w:qFormat/></w:style>`
        : "",
      // The entries of contents lists keep their own indents and tabs; the styles say what they are.
      ...[...this.tocLevels]
        .sort((a, b) => a - b)
        .map((n) =>
          n === 0
            ? `<w:style w:type="paragraph" w:styleId="TOCHeading"><w:name w:val="TOC Heading"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="39"/><w:unhideWhenUsed/><w:qFormat/><w:pPr><w:keepNext/></w:pPr></w:style>`
            : `<w:style w:type="paragraph" w:styleId="TOC${n}"><w:name w:val="toc ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="39"/><w:unhideWhenUsed/></w:style>`,
        ),
      `<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/></w:style>`,
      `<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/></w:style>`,
      // The style a running title's field looks for: it changes nothing of the look.
      this.runningTitles
        ? `<w:style w:type="character" w:styleId="${RUNNING_TITLE_STYLE.id}"><w:name w:val="${RUNNING_TITLE_STYLE.name}"/><w:uiPriority w:val="99"/></w:style>`
        : "",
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

  /**
   * The number Word shows on the first page that prints each part, by `set type` as `build` names
   * the parts (`main default`, `span 2 even`, `first first`), every PDF page taken as one Word
   * page: the numbering as `body` writes its sections, Word's own count before its first run.
   */
  private firstNumbers(): Map<string, string> {
    const out = new Map<string, string>();
    const pages = this.doc.pages;
    const runs = this.doc.numbering;
    const spans = this.doc.spans ?? [];
    const oddEven = this.doc.evenHeader !== null || this.doc.evenFooter !== null;
    let run: NumberingRun | null = null;
    for (const [k, page] of pages.entries()) {
      const fresh = runs.find((r) => pages.findIndex((p) => p.index >= r.from) === k);
      if (fresh) run = fresh;
      const n = run ? run.start + page.index - run.from : k + 1;
      const shown = formatted(n, run?.fmt ?? "decimal");
      const span = spans.findIndex((s) => s.from <= page.index && page.index <= s.to);
      const set = span >= 0 ? `span ${span}` : this.doc.front && run === null ? "front" : "main";
      // Word takes the even part on pages of an even number; `body` swaps the parts where the
      // numbers count on another parity than the pages' places.
      const flip = oddEven && (n % 2 === 1) !== (page.index % 2 === 0);
      const type = oddEven && n % 2 === 0 ? "even" : "default";
      const from = flip ? (type === "default" ? "even" : "default") : type;
      const key = k === 0 && this.doc.titlePage ? "first first" : `${set} ${from}`;
      if (!out.has(key)) out.set(key, shown);
    }
    return out;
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
    const body = paras.join("");
    return `${XML}<w:${tag} ${NS_W} ${NS_R}${nsM(body)}>${body}</w:${tag}>`;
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
      const note = byId.get(ref.id);
      const blocks = note?.blocks ?? [];
      // Brackets printed around the mark ("(¹)") stay text of the size of the note.
      const plain = (s = "") => (s ? `<w:r><w:t>${escapeXml(s)}</w:t></w:r>` : "");
      const mark =
        plain(note?.open) +
        (ref.auto
          ? `<w:r>${style}<w:footnoteRef/></w:r>`
          : `<w:r>${style}<w:t>${escapeXml(ref.mark)}</w:t></w:r>`) +
        plain(note?.close);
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
    const xml = `${XML}<w:footnotes ${NS_W} ${NS_R}${nsM(notes.join(""))}><w:footnote w:type="separator" w:id="-1"><w:p>${plain}<w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p>${plain}<w:r><w:continuationSeparator/></w:r></w:p></w:footnote>${notes.join("")}</w:footnotes>`;
    return { xml, rels };
  }

  async build(): Promise<Uint8Array> {
    const parts: Array<{ name: string; xml: string }> = [];
    const overrides: string[] = [];
    const docRels: string[] = [];
    // A first page of its own without running lines has empty parts: Word and LibreOffice both
    // leave it bare.
    const blank: RunningLine | null = this.doc.titlePage
      ? { blocks: [emptyParagraph()], offset: 36 }
      : null;
    const front = this.doc.front;
    // The document's parts, the first page's, those of the pages before the first numbering run,
    // and empty ones, for a later section that must name a part it does not have.
    const lines: Array<[string, "hdr" | "ftr", string, RunningLine | null]> = [
      ["main", "hdr", "default", this.doc.header],
      ["main", "hdr", "even", this.doc.evenHeader],
      ["main", "ftr", "default", this.doc.footer],
      ["main", "ftr", "even", this.doc.evenFooter],
      ["first", "hdr", "first", this.doc.firstHeader ?? blank],
      ["first", "ftr", "first", this.doc.firstFooter ?? blank],
      ["front", "hdr", "default", front?.header ?? null],
      ["front", "hdr", "even", front?.evenHeader ?? null],
      ["front", "ftr", "default", front?.footer ?? null],
      ["front", "ftr", "even", front?.evenFooter ?? null],
    ];
    // Parts 11 and 12 are the empty ones; the stretches' parts come after them.
    for (const [k, s] of (this.doc.spans ?? []).entries()) {
      while (lines.length < 12 + 4 * k) lines.push(["", "hdr", "", null]);
      lines.push(
        [`span ${k}`, "hdr", "default", s.header],
        [`span ${k}`, "hdr", "even", s.evenHeader],
        [`span ${k}`, "ftr", "default", s.footer],
        [`span ${k}`, "ftr", "even", s.evenFooter],
      );
    }
    const oddEven = this.doc.evenHeader !== null || this.doc.evenFooter !== null;
    const ids = new Map<string, string>();
    const shown = this.firstNumbers();
    const addPart = (i: number, tag: "hdr" | "ftr", line: RunningLine, key = ""): string => {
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
      this.pageShown = shown.get(key) ?? null;
      parts.push({ name: `word/${name}`, xml: this.running(tag, plain) });
      this.pageShown = null;
      overrides.push(`<Override PartName="/word/${name}" ContentType="${CT}.${kind}+xml"/>`);
      // rId8 is the notes': the other parts come after them.
      const id = i < 4 ? `rId${i + 4}` : i < 6 ? `rIdFirst${i - 3}` : `rIdPart${i + 1}`;
      docRels.push(`<Relationship Id="${id}" Type="${REL}/${kind}" Target="${name}"/>`);
      return id;
    };
    for (const [i, [set, tag, type, line]] of lines.entries())
      if (line) ids.set(`${set} ${tag} ${type}`, addPart(i, tag, line, `${set} ${type}`));
    const empty = (tag: "hdr" | "ftr") => {
      const key = `empty ${tag}`;
      if (!ids.has(key))
        ids.set(
          key,
          addPart(tag === "hdr" ? 10 : 11, tag, { blocks: [emptyParagraph()], offset: 36 }),
        );
      return ids.get(key) as string;
    };
    const refs = (set: string, flip: boolean, first: boolean, all: boolean) => {
      let out = "";
      for (const tag of ["hdr", "ftr"] as const) {
        const kind = tag === "hdr" ? "header" : "footer";
        for (const type of oddEven ? ["default", "even"] : ["default"]) {
          const from = flip ? (type === "default" ? "even" : "default") : type;
          const id = ids.get(`${set} ${tag} ${from}`) ?? (all ? empty(tag) : undefined);
          if (id) out += `<w:${kind}Reference w:type="${type}" r:id="${id}"/>`;
        }
      }
      if (first)
        for (const tag of ["hdr", "ftr"] as const) {
          const id = ids.get(`first ${tag} first`);
          if (id)
            out += `<w:${tag === "hdr" ? "header" : "footer"}Reference w:type="first" r:id="${id}"/>`;
        }
      return out;
    };

    const body = this.body(refs);
    this.numberNotes();
    const firstNote = this.noteRefs.find((r) => r.auto)?.auto ?? 1;
    // Word takes the start of its note numbers from each section (settings.xml's is ignored).
    const start =
      firstNote > 1 ? `<w:footnotePr><w:numStart w:val="${firstNote}"/></w:footnotePr>` : "";
    for (const [i, piece] of body.entries()) body[i] = this.noteRefsXml(piece, start);
    for (const part of parts) part.xml = this.noteRefsXml(part.xml);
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
    const notePr = this.noteRefs.length
      ? `<w:footnotePr>${firstNote > 1 ? `<w:numStart w:val="${firstNote}"/>` : ""}<w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>`
      : "";
    // The body is encoded piece by piece, never joined into one string.
    const maths = body.some((piece) => piece.includes("<m:"));
    const document = [
      `${XML}<w:document ${NS_W} ${NS_R} ${NS_WP} ${NS_A} ${NS_PIC}${maths ? ` ${NS_M}` : ""}><w:body>`,
      ...body,
      "</w:body></w:document>",
    ];
    body.length = 0;
    const settings = `${XML}<w:settings ${NS_W}><w:defaultTabStop w:val="708"/>${this.doc.hyphenated ? "<w:autoHyphenation/>" : ""}${oddEven ? "<w:evenAndOddHeaders/>" : ""}${notePr}<w:compat>${this.doc.lineNumbers?.kept ? "<w:doNotExpandShiftReturn/>" : ""}<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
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

    const all: Array<{ name: string; xml: string | string[] }> = [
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
      const data = encodeXml(part.xml);
      // Encoded, the text is let go.
      part.xml = "";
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

/** The lines of an equation: one, or an equation array a line (a broken equation). */
const lines = (omml: readonly string[]) =>
  omml.length === 1 ? omml[0] : `<m:eqArr>${omml.map((l) => `<m:e>${l}</m:e>`).join("")}</m:eqArr>`;

/**
 * A private-use value: a glyph of a symbol or icon font kept where its font draws it
 * (_pdf-font-decode.ts `resolveGlyph`), which no other font shows.
 */
const PRIVATE_USE = /[\u{E000}-\u{F8FF}\u{F0000}-\u{10FFFD}]/u;

/** The math font Word ships: what equations and text-run mathematics are set in. */
const MATH_FONT = "Cambria Math";
const MATH_RPR = '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr>';

/**
 * Whether a run of text is set in Cambria Math: drawn in a font Word maps to private-use codes
 * (`Symbol`: a Unicode `⊕` set in it may show another sign; its letters and digits too, since
 * Word cannot show Unicode text in it) unless the run holds such codes, or all signs of
 * mathematics, one of them beyond ASCII and none a form of East Asian text (U+FE50 on: Word
 * takes their font from `w:eastAsia`, and Cambria Math has none of them), letters and digits
 * keeping their font. What Word can show, not a detection rule.
 */
function mathFont(text: string, font: string): boolean {
  if (/^symbol$/i.test(font)) return !PRIVATE_USE.test(text);
  let wide = false;
  for (const c of text) {
    if (c === " ") continue;
    if (!isMathChar(c) || /[\p{L}\p{N}]/u.test(c) || (c.codePointAt(0) ?? 0) >= 0xfe50)
      return false;
    if (c.charCodeAt(0) > 0x7f) wide = true;
  }
  return wide;
}

/**
 * A run's fonts: `font` for Latin and complex-script text; for CJK text `eastAsia`, the font
 * when undefined, and nothing when null (the style's face holds).
 */
function fontXml(font: string, eastAsia?: string | null): string {
  const f = escapeXml(font);
  const e = eastAsia === null ? "" : ` w:eastAsia="${escapeXml(eastAsia ?? font)}"`;
  return `<w:rFonts w:ascii="${f}" w:hAnsi="${f}"${e} w:cs="${f}"/>`;
}

/** Whether most paragraphs with text in a table's cells read right to left. */
function rightToLeft(t: Table): boolean {
  let lean = 0;
  for (const row of t.rows)
    for (const cell of row.cells)
      for (const b of cell.blocks)
        if (b.t === "p" && b.runs.some((r) => r.t === "text" && r.text.trim() !== ""))
          lean += b.rtl ? 1 : -1;
  return lean > 0;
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
    // Made by the writer, not read from the PDF.
    glyphIds: [],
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

/**
 * Word fills the columns of a section one after the other and sets a table at the left of the
 * column its flow reaches, whatever column it stood in: a table that run into a column before its
 * own would reach into the column after that one stands across text. True when a column of `b`
 * holds such a table.
 */
function standsAcross(b: Columns): boolean {
  return b.cols.some(
    (col, i) =>
      i > 0 &&
      col.some((x) => {
        if (x.t !== "table") return false;
        const reach = Math.max(0, x.indent) + x.cols.reduce((a, c) => a + c, 0);
        return b.widths.slice(0, i).some((w, j) => reach > w + (b.gaps[j] ?? 0));
      }),
  );
}

/**
 * The blocks of `b` one column after the other, for a text area `full` wide: each table where its
 * column stands when it fits there, else as near to it as it fits; no column break.
 */
function oneAfterAnother(b: Columns, full: number): Block[] {
  const out: Block[] = [];
  let x = 0;
  for (const [i, col] of b.cols.entries()) {
    for (const block of col) {
      if (block.t === "table") {
        const wide = block.cols.reduce((a, c) => a + c, 0);
        const indent = Math.max(block.indent, Math.min(block.indent + x, full - wide));
        out.push({ ...block, indent });
      } else if ((block.t === "p" || block.t === "image") && block.columnBreak)
        out.push({ ...block, columnBreak: false });
      else out.push(block);
    }
    x += b.widths[i] + (b.gaps[i] ?? 0);
  }
  return out;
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

/** UTF-8 bytes of a part's text, given whole or in pieces. */
function encodeXml(xml: string | string[]): Uint8Array {
  const encoder = new TextEncoder();
  if (typeof xml === "string") return encoder.encode(xml);
  // Each piece is let go once it is bytes.
  const pieces = xml.map((s, i) => {
    xml[i] = "";
    return encoder.encode(s);
  });
  const out = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pieces) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The finished .docx. */
export function writeDocx(
  doc: DocumentBlocks,
  media: Map<Picture, Media>,
  options: DocxOptions,
): Promise<Uint8Array> {
  return new Writer(doc, media, options).build();
}
