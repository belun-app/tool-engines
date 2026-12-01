/**
 * A two-page sample PDF for trying the converter without a file of one's own: a title, running
 * header and footer, hyphenated prose that continues on page 2, a bullet list, a ruled table, a
 * link and a numbered list. Written with the built-in Helvetica fonts, text uncompressed.
 */

import { standardTextWidth } from "./_pdf-lib.js";

const W = 595;
const H = 640;
const LEFT = 64;
const RIGHT = 531;

const FONT = { F1: "Helvetica", F2: "Helvetica-Bold", F3: "Helvetica-Oblique" } as const;
type FontKey = keyof typeof FONT;

const esc = (s: string) =>
  s
    .replace(/[\\()]/g, (m) => `\\${m}`)
    .replace(/•/g, "\\225")
    .replace(/—/g, "\\227");

const width = (text: string, font: FontKey, size: number) =>
  standardTextWidth(text, FONT[font], size);

/** What the sample holds, so that a test or a page can compare it with the conversion. */
export interface SamplePdf {
  bytes: Uint8Array;
  pages: number;
  /** Lines of text drawn on the pages, running lines included. */
  lines: number;
}

const INTRO =
  "A PDF does not store paragraphs. It stores drawing commands: put these letters at this point on the page. Every line below is a separate command, and nothing in the file says that the lines belong together. The converter measures the gaps, rebuilds the paragraph and takes out a hyphen where a word was split at the end of a line.";

const TAIL =
  "This paragraph starts at the bottom of page 1 and ends at the top of page 2. In the Word file it is one paragraph again, so the text flows on when you edit something above it. The header and the page number of both pages become a real Word header and footer, and they are no longer mixed into the text.";

const TABLE = [
  ["Item", "Quantity", "Price"],
  ["Paper, 500 sheets", "4", "$21.60"],
  ["Toner cartridge", "1", "$74.00"],
  ["Total", "5", "$95.60"],
];

export function buildSamplePdf(): SamplePdf {
  let lines = 0;
  const text = (s: string, x: number, y: number, font: FontKey, size: number, color = "0 0 0") => {
    lines++;
    return `BT ${color} rg /${font} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${esc(s)}) Tj ET\n`;
  };
  /** Greedy line breaking; one long word is split with a hyphen to show that it is rejoined. */
  const wrap = (s: string, size: number, max: number, split?: [string, number]) => {
    const out: string[] = [];
    let line = "";
    for (const word of s.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (width(next, "F1", size) <= max) {
        line = next;
        continue;
      }
      if (split && word === split[0]) {
        const head = `${word.slice(0, split[1])}-`;
        if (width(`${line} ${head}`, "F1", size) <= max) {
          out.push(`${line} ${head}`);
          line = word.slice(split[1]);
          continue;
        }
      }
      out.push(line);
      line = word;
    }
    if (line) out.push(line);
    return out;
  };
  const running = (n: number) =>
    text("Sample document", LEFT, H - 40, "F1", 8, "0.4 0.4 0.4") +
    text(`Page ${n} of 2`, (W - width(`Page ${n} of 2`, "F1", 8)) / 2, 34, "F1", 8, "0.4 0.4 0.4");

  let p1 = running(1);
  let y = H - 92;
  p1 += text("What a converter has to rebuild", LEFT, y, "F2", 20);
  y -= 34;
  for (const line of wrap(INTRO, 11, RIGHT - LEFT, ["hyphen", 2])) {
    p1 += text(line, LEFT, y, "F1", 11);
    y -= 15;
  }
  y -= 18;
  p1 += text("A list", LEFT, y, "F2", 14);
  y -= 22;
  const items: Array<Array<[string, FontKey]>> = [
    [["Bullets become a Word list", "F1"]],
    [
      ["Bold", "F2"],
      [" and ", "F1"],
      ["italic", "F3"],
      [" stay as they are", "F1"],
    ],
    [["Links stay clickable", "F1"]],
  ];
  for (const item of items) {
    p1 += text("•", LEFT + 14, y, "F1", 11);
    let x = LEFT + 28;
    for (const [part, font] of item) {
      p1 += text(part, x, y, font, 11);
      x += width(part, font, 11);
    }
    lines -= item.length; // the bullet and the pieces are one line
    y -= 16;
  }
  y -= 16;
  p1 += text("A table", LEFT, y, "F2", 14);
  y -= 12;
  const cols = [LEFT, LEFT + 230, LEFT + 340, RIGHT];
  const rowH = 22;
  for (let r = 0; r <= TABLE.length; r++)
    p1 += `0.4 G 0.75 w ${LEFT} ${y - r * rowH} m ${RIGHT} ${y - r * rowH} l S\n`;
  for (const x of cols) p1 += `${x} ${y} m ${x} ${y - TABLE.length * rowH} l S\n`;
  for (const [r, row] of TABLE.entries()) {
    lines -= 2; // three cells on one line
    const font: FontKey = r === 0 || r === TABLE.length - 1 ? "F2" : "F1";
    for (const [c, cell] of row.entries()) {
      const x = c === 0 ? cols[c] + 6 : cols[c + 1] - 6 - width(cell, font, 10.5);
      p1 += text(cell, x, y - r * rowH - 15, font, 10.5);
    }
  }
  y -= TABLE.length * rowH + 30;
  p1 += text("The specification of the PDF format:", LEFT, y, "F1", 11);
  lines--;
  const linkX = LEFT + width("The specification of the PDF format: ", "F1", 11);
  const linkText = "pdfa.org";
  const linkY = y;
  p1 += text(linkText, linkX, y, "F1", 11, "0.02 0.39 0.76");

  const tail = wrap(TAIL, 11, RIGHT - LEFT);
  const onFirst = 2;
  y = 64 + 15 * (onFirst - 1);
  for (const line of tail.slice(0, onFirst)) {
    p1 += text(line, LEFT, y, "F1", 11);
    y -= 15;
  }
  let p2 = running(2);
  y = H - 92;
  for (const line of tail.slice(onFirst)) {
    p2 += text(line, LEFT, y, "F1", 11);
    y -= 15;
  }
  y -= 18;
  p2 += text("Numbered steps", LEFT, y, "F2", 14);
  y -= 22;
  for (const [i, step] of ["Open the PDF", "Check the report", "Download the .docx"].entries()) {
    p2 += text(`${i + 1}.`, LEFT + 14, y, "F1", 11) + text(step, LEFT + 32, y, "F1", 11);
    lines--;
    y -= 16;
  }

  const font = (name: string) =>
    `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const page = (contents: number, extra = "") =>
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${contents} 0 R${extra} >>`;
  const stream = (s: string) => `<< /Length ${s.length} >>\nstream\n${s}\nendstream`;
  const rect = [linkX, linkY - 3, linkX + width(linkText, "F1", 11), linkY + 10]
    .map((v) => v.toFixed(2))
    .join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /Resources << /Font << /F1 7 0 R /F2 8 0 R /F3 9 0 R >> >> >>",
    page(5, " /Annots [10 0 R]"),
    page(6),
    stream(p1),
    stream(p2),
    font("Helvetica"),
    font("Helvetica-Bold"),
    font("Helvetica-Oblique"),
    `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${rect}] /A << /S /URI /URI (https://pdfa.org/resource/iso-32000-2/) >> >>`,
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [i, o] of objects.entries()) {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  }
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) body += `${String(o).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(body.length);
  for (let i = 0; i < body.length; i++) bytes[i] = body.charCodeAt(i) & 0xff;
  return { bytes, pages: 2, lines };
}
