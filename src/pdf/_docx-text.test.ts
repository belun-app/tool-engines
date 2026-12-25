import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildZip } from "../_zip.js";
import { docxText, readDocx } from "./word-to-pdf.js";

const utf8 = (s: string) => new TextEncoder().encode(s);
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const p = (t: string) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const cell = (t: string) => `<w:tc>${p(t)}</w:tc>`;

async function open(body: string, parts: { name: string; data: Uint8Array }[] = []) {
  const file = buildZip([
    {
      name: "word/document.xml",
      data: utf8(`<w:document ${W}><w:body>${body}</w:body></w:document>`),
    },
    ...parts,
  ]);
  const r = await readDocx(file, async (d) => new Uint8Array(inflateRawSync(d)));
  if (!r.ok) throw new Error(r.error);
  return docxText(r.doc);
}

describe("docxText", () => {
  it("gives a line per paragraph and drops the empty ones at the end", async () => {
    expect(await open(`${p("First one.")}<w:p/>${p("Second.")}<w:p/><w:p/>`)).toEqual({
      text: "First one.\n\nSecond.",
      paragraphs: 2,
      notes: "",
    });
  });

  it("keeps words apart at line breaks and tabs", async () => {
    const body =
      "<w:p><w:r><w:t>one</w:t><w:br/><w:t>two</w:t><w:tab/><w:t>three</w:t></w:r></w:p>";
    expect((await open(body)).text.split(/\s+/)).toEqual(["one", "two", "three"]);
  });

  it("separates the cells of a table", async () => {
    const body = `${p("Before")}<w:tbl><w:tr>${cell("a b")}${cell("c")}</w:tr><w:tr>${cell("d")}${cell("e")}</w:tr></w:tbl>`;
    expect((await open(body)).text).toBe("Before\na b\tc\nd\te");
  });

  it("keeps footnotes apart from the text", async () => {
    const body =
      '<w:p><w:r><w:t>Body text</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p>';
    const rels =
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>';
    const notes = `<w:footnotes ${W}><w:footnote w:id="2"><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> A note here.</w:t></w:r></w:p></w:footnote></w:footnotes>`;
    const r = await open(body, [
      { name: "word/_rels/document.xml.rels", data: utf8(rels) },
      { name: "word/footnotes.xml", data: utf8(notes) },
    ]);
    expect(r.text).toBe("Body text");
    expect(r.notes).toBe("A note here.");
  });

  it("writes an equation in the linear notation, inside its sentence", async () => {
    const r = (s: string) => `<m:r><m:t>${s}</m:t></m:r>`;
    const omml = `<m:oMath><m:f><m:fPr><m:type m:val="noBar"/></m:fPr><m:num>${r("n")}</m:num><m:den>${r("k")}</m:den></m:f>${r("+")}<m:rad><m:deg>${r("3")}</m:deg><m:e>${r("x")}</m:e></m:rad>${r("+")}<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr><m:e>${r("a")}</m:e></m:d><m:func><m:fName>${r("sin")}</m:fName><m:e>${r("y")}</m:e></m:func></m:oMath>`;
    const body = `<w:p><w:r><w:t xml:space="preserve">So </w:t></w:r>${omml}<w:r><w:t xml:space="preserve"> holds.</w:t></w:r></w:p>`;
    expect((await open(body)).text).toBe("So n¦k+√(3&x)+[a]sin y holds.");
  });
});
