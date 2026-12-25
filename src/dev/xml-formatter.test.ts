import { describe, expect, it } from "vitest";
import {
  XML_ERROR_TEMPLATES,
  type XmlErrorCode,
  type XmlTreeElement,
  checkXML,
  declaredEncoding,
  decodeXmlBytes,
  describeXmlIssue,
  encodeXmlText,
  formatXML,
  minifyXML,
  xmlErrorExcerpt,
  xmlTree,
} from "./xml-formatter.js";

const err = (input: string) => {
  const r = formatXML(input);
  return r.error ? { code: r.error.code, line: r.error.line, column: r.error.column } : null;
};

describe("formatXML", () => {
  it("indents nested elements and keeps leaf text inline", () => {
    const r = formatXML(
      '<?xml version="1.0"?><root><item id="1">Apple</item><empty></empty><br/></root>',
    );
    expect(r.formatted).toBe(
      [
        '<?xml version="1.0"?>',
        "<root>",
        '  <item id="1">Apple</item>',
        "  <empty></empty>",
        "  <br/>",
        "</root>",
      ].join("\n"),
    );
    expect(r).toMatchObject({ error: null, isValid: true, root: "root", elements: 4 });
  });

  it("honours indent size and tabs", () => {
    expect(formatXML("<a><b/></a>", 4).formatted).toBe("<a>\n    <b/>\n</a>");
    expect(formatXML("<a><b/></a>", 0).formatted).toBe("<a>\n<b/>\n</a>");
    expect(formatXML("<a><b><c/></b></a>", "tab").formatted).toBe(
      "<a>\n\t<b>\n\t\t<c/>\n\t</b>\n</a>",
    );
  });

  it("normalises whitespace inside tags but not inside quoted values", () => {
    expect(formatXML("<a   x=\"1   2\"\n   y='>' ><b   /></a >").formatted).toBe(
      "<a x=\"1   2\" y='>'>\n  <b/>\n</a>",
    );
  });

  it("puts comments, PIs and DOCTYPE on their own lines and keeps them verbatim", () => {
    const r = formatXML("<!DOCTYPE note><note><!-- hi --><?pi  x ?><to>A</to></note><!--end-->");
    expect(r.formatted).toBe(
      "<!DOCTYPE note>\n<note>\n  <!-- hi -->\n  <?pi  x ?>\n  <to>A</to>\n</note>\n<!--end-->",
    );
  });

  it("keeps an element with CDATA exactly as written", () => {
    expect(formatXML("<a><b><![CDATA[ <x> & ]]></b></a>").formatted).toBe(
      "<a>\n  <b><![CDATA[ <x> & ]]></b>\n</a>",
    );
  });

  it("handles declared namespaces and Unicode text", () => {
    const r = formatXML('<ns:a xmlns:ns="urn:x"><ns:b>Привет 😀</ns:b></ns:a>');
    expect(r.formatted).toBe('<ns:a xmlns:ns="urn:x">\n  <ns:b>Привет 😀</ns:b>\n</ns:a>');
    expect(r.warnings).toEqual([]);
  });

  it("formats but warns about an undeclared namespace prefix", () => {
    const r = formatXML("<soap:Body><m:Get/></soap:Body>");
    expect(r.isValid).toBe(true);
    expect(r.formatted).toBe("<soap:Body>\n  <m:Get/>\n</soap:Body>");
    expect(r.warnings.map((w) => w.args.prefix)).toEqual(["soap", "m"]);
    expect(describeXmlIssue(r.warnings[0])).toContain("xmlns:soap");
  });

  // Text content must not change.
  it("keeps xml:space='preserve' content untouched", () => {
    const src = '<root><a xml:space="preserve">  two  spaces  </a></root>';
    expect(formatXML(src).formatted).toBe(
      '<root>\n  <a xml:space="preserve">  two  spaces  </a>\n</root>',
    );
    const nested = '<r><pre xml:space="preserve">\n  <b>x</b>\n  <c/>\n</pre></r>';
    expect(formatXML(nested).formatted).toBe(
      '<r>\n  <pre xml:space="preserve">\n  <b>x</b>\n  <c/>\n</pre>\n</r>',
    );
  });

  it("keeps mixed content on one line, so Format then Minify gives the original back", () => {
    const src = "<doc><p>Hello <b>big</b> world</p></doc>";
    const f = formatXML(src).formatted as string;
    expect(f).toBe("<doc>\n  <p>Hello <b>big</b> world</p>\n</doc>");
    expect(minifyXML(f).formatted).toBe(src);
  });

  it("round-trips: minify(format(x)) = minify(x), format is idempotent", () => {
    const docs = [
      '<?xml version="1.0" encoding="UTF-8"?>\n<!-- c --><r a="1">\n <x>  t  </x>\n <y><z/></y>\n <p>a <i>b</i></p>\n</r>',
      "<a>\n  <b>\n    <c>1</c>\n  </b>\n</a>",
      '<r><s xml:space="preserve"> <t/> </s></r>',
    ];
    for (const d of docs) {
      const f = formatXML(d).formatted as string;
      expect(minifyXML(f).formatted).toBe(minifyXML(d).formatted);
      expect(formatXML(f).formatted).toBe(f);
    }
  });

  it("drops a byte order mark and treats CRLF as LF", () => {
    expect(formatXML(`${String.fromCharCode(0xfeff)}<a>\r\n<b/>\r\n</a>`).formatted).toBe(
      "<a>\n  <b/>\n</a>",
    );
  });

  it("formats deep nesting without overflowing the stack", () => {
    const depth = 20_000;
    const r = formatXML(`${"<a>".repeat(depth)}${"</a>".repeat(depth)}`, 0);
    expect(r.isValid).toBe(true);
    expect(r.elements).toBe(depth);
  });

  it("returns an empty, invalid, error-free result for blank input", () => {
    expect(formatXML("  \n")).toMatchObject({ formatted: "", error: null, isValid: false });
  });
});

describe("well-formedness (every sample the browser rejects is rejected)", () => {
  const bad: [string, XmlErrorCode][] = [
    ["just plain text, not XML at all", "text-before-root"],
    ['{"json": true}', "looks-like-json"],
    ["<a", "unterminated-tag"],
    ["<a>1</a><b>2</b>", "second-root"],
    ["<a attr=1></a>", "attr-unquoted"],
    ['<a x="1" x="2"/>', "attr-duplicate"],
    ["<a>&</a>", "bare-amp"],
    ["<1a/>", "bad-name"],
    ["<a>text</a> trailing text", "text-after-root"],
    ["<a b='unterminated>t</a>", "attr-unterminated"],
    ["<a>1 < 2</a>", "bare-lt"],
    ["<a><b></a>", "mismatched-tag"],
    ["</a>", "unexpected-close"],
    ["<a><b>", "unclosed"],
    ['<a x="1"y="2"/>', "attr-no-space"],
    ["<a x/>", "attr-no-value"],
    ['<a x="<"/>', "attr-lt"],
    ["<a>&nbsp;</a>", "undefined-entity"],
    ["<a>&#0;</a>", "bad-char-ref"],
    ["<a>\u0001</a>", "illegal-char"],
    ["<a>x ]]> y</a>", "cdata-end-in-text"],
    ["<![CDATA[x]]><a/>", "cdata-outside-root"],
    ["<a><![CDATA[x</a>", "unterminated-cdata"],
    ["<a><!-- x </a>", "unterminated-comment"],
    ["<a><!-- a -- b --></a>", "comment-dashes"],
    ["<a><?pi x</a>", "unterminated-pi"],
    ['\n<?xml version="1.0"?><a/>', "decl-not-first"],
    ["<?xml encoding='UTF-8'?><a/>", "bad-declaration"],
    ["<a/><!DOCTYPE a>", "doctype-misplaced"],
    ["<!ELEMENT a><a/>", "unknown-markup"],
    ['<a></a x="1">', "close-junk"],
    ['<a "x"/>', "bad-char-in-tag"],
    ["<!-- only a comment -->", "no-root"],
  ];
  it.each(bad)("%j → %s", (input, code) => {
    const r = formatXML(input);
    expect(r.isValid).toBe(false);
    expect(r.formatted).toBeNull();
    expect(r.error?.code).toBe(code);
    expect(minifyXML(input).error?.code).toBe(code);
    expect(checkXML(input).error?.code).toBe(code);
  });

  it("accepts what a conforming parser accepts", () => {
    const good = [
      "<a/>",
      '<?xml version="1.0" encoding="windows-1251" standalone="yes"?><a/>',
      "<a b='1' c=\"2\">&lt;&#60;&#x3C;&amp;&quot;&apos;&gt;</a>",
      '<!DOCTYPE a [<!ENTITY nbsp "&#160;"> <!-- ] > -->]><a>&nbsp;</a>',
      "<a>]]</a>",
      "<_x-1.y:z xmlns:_x-1.y='u'/>",
      "<имя атрибут='значение'>текст</имя>",
      "<a>😀</a>",
      "<!-- before --><?pi?><a/><!-- after -->\n",
    ];
    for (const g of good) expect(err(g), g).toBeNull();
  });

  it("reports line and column of the first error", () => {
    expect(err("<root>\n  <item>1 < 2</item>\n</root>")).toEqual({
      code: "bare-lt",
      line: 2,
      column: 11,
    });
    expect(err("<r>\r\n<b>\r\n</r>")).toEqual({ code: "mismatched-tag", line: 3, column: 1 });
    expect(err("<a>😀😀&</a>")).toEqual({ code: "bare-amp", line: 1, column: 6 });
  });

  it("points to an unclosed element where it was opened", () => {
    expect(err("<a>\n  <b>\n</a>")?.code).toBe("mismatched-tag");
    expect(err("<a>\n  <b>x</b>\n  <c>")).toEqual({ code: "unclosed", line: 3, column: 3 });
  });

  it("gives offsets in the original text, CRLF included", () => {
    const src = "<a>\r\n\r\n<b></a>";
    const e = formatXML(src).error;
    expect(src.slice(e?.offset)).toBe("</a>");
  });

  it("writes readable messages with the names involved", () => {
    const m = (s: string) => describeXmlIssue(formatXML(s).error as never);
    expect(m("<a><b></a>")).toBe("</a> does not close <b>, opened on line 1. Close </b> first.");
    expect(m("<a attr=1></a>")).toBe('The value of attr must be in quotes: attr="1".');
    expect(m("<a>&nbsp;</a>")).toContain("Write &#160; instead");
    expect(m("<a>\u0001</a>")).toBe("The character U+0001 is not allowed in XML.");
    for (const t of Object.values(XML_ERROR_TEMPLATES)) expect(t).not.toMatch(/\{\w+\}\{/);
  });

  it("excerpts the line with a caret under the column", () => {
    const src = "<r>\n  <i>1 < 2</i>\n</r>";
    const e = formatXML(src).error;
    if (!e) throw new Error("expected an error");
    expect(xmlErrorExcerpt(src, e)).toBe("2 |   <i>1 < 2</i>\n           ^");
  });
});

describe("minifyXML", () => {
  it("removes whitespace between tags", () => {
    expect(minifyXML("<a>\n  <b  x='1' >t</b>\n  <c/>\n</a>")).toMatchObject({
      formatted: "<a><b x='1'>t</b><c/></a>",
      error: null,
      isValid: true,
    });
  });

  it("keeps text exactly, including spaces at its edges", () => {
    expect(minifyXML("<p>Hello <b>world</b></p>").formatted).toBe("<p>Hello <b>world</b></p>");
    expect(minifyXML("<r>\n  <x>  t  </x>\n</r>").formatted).toBe("<r><x>  t  </x></r>");
  });

  it("returns an invalid result for blank input", () => {
    expect(minifyXML("").isValid).toBe(false);
  });
});

describe("files and encodings", () => {
  const cp1251 = (s: string) => encodeXmlText(s).bytes;
  const doc = '<?xml version="1.0" encoding="windows-1251"?><Файл ИдФайл="1">Привет</Файл>';

  it("reads the encoding from the declaration", () => {
    expect(declaredEncoding(doc)).toBe("windows-1251");
    expect(declaredEncoding("<a/>")).toBeNull();
  });

  it("saves and reopens a windows-1251 file byte for byte", () => {
    const e = encodeXmlText(doc);
    expect(e.encoding).toBe("windows-1251");
    expect(e.bytes.length).toBe(doc.length);
    expect(e.bytes[doc.indexOf("П")]).toBe(0xcf);
    const d = decodeXmlBytes(cp1251(doc));
    expect(d).toEqual({ text: doc, encoding: "windows-1251", bom: false, badBytes: false });
  });

  it("writes characters the encoding lacks as references", () => {
    const e = encodeXmlText('<?xml version="1.0" encoding="windows-1251"?><a>€ 😀</a>');
    expect(e.replaced).toBe(1);
    expect(decodeXmlBytes(e.bytes).text).toContain("<a>€ &#128512;</a>");
  });

  it("uses UTF-8 without a declaration, with a BOM on request, and reads it back", () => {
    const e = encodeXmlText("<a>Привет</a>", true);
    expect(e.encoding).toBe("utf-8");
    expect([...e.bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(decodeXmlBytes(e.bytes)).toEqual({
      text: "<a>Привет</a>",
      encoding: "utf-8",
      bom: true,
      badBytes: false,
    });
  });

  it("reads and writes UTF-16 with a BOM", () => {
    const text = '<?xml version="1.0" encoding="UTF-16"?><a>Ж</a>';
    const e = encodeXmlText(text);
    expect(e.encoding).toBe("utf-16le");
    expect(decodeXmlBytes(e.bytes).text).toBe(text);
  });

  it("switches to UTF-8 and fixes the declaration for encodings it cannot write", () => {
    const e = encodeXmlText('<?xml version="1.0" encoding="Shift_JIS"?><a>日本</a>');
    expect(e.switchedToUtf8).toBe(true);
    expect(new TextDecoder().decode(e.bytes)).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><a>日本</a>',
    );
  });

  it("flags bytes that are not valid UTF-8 in a file without a declaration", () => {
    const bytes = Uint8Array.from([0x3c, 0x61, 0x3e, 0xcf, 0xf0, 0x3c, 0x2f, 0x61, 0x3e]);
    expect(decodeXmlBytes(bytes).badBytes).toBe(true);
  });
});

describe("large documents: parse stays linear", () => {
  /** A catalog of `items` entries with text and attribute values and no & or ]]> anywhere. */
  const catalog = (items: number) => {
    const parts = ['<?xml version="1.0" encoding="UTF-8"?>\n<catalog>'];
    for (let i = 0; i < items; i++) {
      parts.push(
        `<item id="i${i}" sku="SKU-${i}"><name>Product number ${i}</name><price cur="EUR">${i}.99</price></item>`,
      );
    }
    parts.push("</catalog>");
    return parts.join("\n");
  };
  const time = (input: string) => {
    let best = Number.POSITIVE_INFINITY;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      const r = formatXML(input);
      best = Math.min(best, performance.now() - t0);
      expect(r.error).toBeNull();
    }
    return best;
  };

  it("formats a 2 M-character document quickly, and twice the size takes about twice the time", () => {
    const small = catalog(11_000);
    const big = catalog(22_000);
    expect(big.length).toBeGreaterThan(2_000_000);
    const tSmall = time(small);
    const tBig = time(big);
    expect(tBig).toBeLessThan(2500);
    expect(tBig / tSmall).toBeLessThan(3);
  }, 180_000);

  it("a 50,000-URL sitemap (the protocol's limit) is checked in well under a few seconds", () => {
    const urls: string[] = [];
    for (let i = 0; i < 50_000; i++) {
      urls.push(
        `<url><loc>https://example.com/catalog/item-${i}/?ref=a&amp;b=${i}</loc><lastmod>2026-12-01</lastmod></url>`,
      );
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("")}</urlset>`;
    const t0 = performance.now();
    const r = formatXML(xml);
    expect(performance.now() - t0).toBeLessThan(4000);
    expect(r.elements).toBe(150_001);
  }, 180_000);

  it("deep nesting that cannot be indented gives an error, not an exception; minify still works", () => {
    const depth = 200_000;
    const xml = `${"<a>".repeat(depth)}x${"</a>".repeat(depth)}`;
    const r = formatXML(xml);
    expect(r.formatted).toBeNull();
    expect(r.error?.code).toBe("output-too-large");
    expect(describeXmlIssue(r.error as NonNullable<typeof r.error>)).toMatch(/too large/);
    expect(minifyXML(xml).formatted).toBe(xml);
  }, 60_000);
});

describe("whitespace, entities and edge cases", () => {
  it("keeps whitespace that is the only content of an element, as xmllint --format does", () => {
    expect(formatXML("<r><sep> </sep></r>").formatted).toBe("<r>\n  <sep> </sep>\n</r>");
    expect(formatXML("<e>\n</e>").formatted).toBe("<e>\n</e>");
    expect(minifyXML("<r>\n  <sep> </sep>\n  <e>\n</e>\n</r>").formatted).toBe(
      "<r><sep> </sep><e>\n</e></r>",
    );
    expect(formatXML("<r><e></e><c> <!-- x --> </c></r>").formatted).toBe(
      "<r>\n  <e></e>\n  <c>\n    <!-- x -->\n  </c>\n</r>",
    );
  });

  it("accepts a character reference with many leading zeros", () => {
    expect(err("<a>&#x0000000000000041;</a>")).toBeNull();
    expect(err('<a b="&#00000000000000000065;"/>')).toBeNull();
    expect(err("<a>&#x41</a>")?.code).toBe("bare-amp");
    expect(err("<a>&#x;</a>")?.code).toBe("bare-amp");
  });

  it("rejects a PI target followed by ? without > and an empty DOCTYPE", () => {
    expect(err("<a><?pi? data?></a>")?.code).toBe("bad-pi-target");
    expect(err("<a><?pi?></a>")).toBeNull();
    expect(err("<!DOCTYPE><a/>")?.code).toBe("bad-doctype");
    expect(err("<!DOCTYPEa><a/>")?.code).toBe("bad-doctype");
    expect(err("<!DOCTYPE a><a/>")).toBeNull();
  });

  it("names an invisible character inside a tag by its code point", () => {
    const r = formatXML(`<a${String.fromCharCode(0xa0)}b='1'/>`);
    expect(r.error?.code).toBe("bad-char-in-tag");
    expect(describeXmlIssue(r.error as NonNullable<typeof r.error>)).toContain("U+00A0");
    expect(r.error?.args.char).toBe("U+00A0");
    expect(formatXML("<a $='1'/>").error?.args.char).toBe("$");
  });

  it("writes references only in text and attribute values; elsewhere it switches to UTF-8", () => {
    const decl = '<?xml version="1.0" encoding="windows-1251"?>';
    const ok = encodeXmlText(`${decl}<a b="日">日</a>`);
    expect(ok.encoding).toBe("windows-1251");
    expect(ok.replaced).toBe(2);
    expect(decodeXmlBytes(ok.bytes).text).toBe(`${decl}<a b="&#26085;">&#26085;</a>`);
    for (const body of [
      "<a><![CDATA[日]]></a>",
      "<a><!-- 日 --></a>",
      "<a><?pi 日?></a>",
      "<日/>",
      '<a 日="1"/>',
    ]) {
      const e = encodeXmlText(`${decl}${body}`);
      expect(e.switchedToUtf8, body).toBe(true);
      expect(e.encoding).toBe("utf-8");
      expect(new TextDecoder().decode(e.bytes)).toBe(
        `<?xml version="1.0" encoding="UTF-8"?>${body}`,
      );
    }
    // Text after a comment is text again.
    expect(encodeXmlText(`${decl}<a><!-- x -->日</a>`).replaced).toBe(1);
  });
});

describe("xmlTree", () => {
  const el = (n: unknown) => n as XmlTreeElement;

  it("gives elements with attributes, text, lines and location paths", () => {
    const r = xmlTree(
      '<?xml version="1.0"?>\n<catalog>\n  <book id="1"><title>A</title></book>\n  <book id="2">\n    <title>B &amp; C</title>\n    <price cur="&lt;$&gt;">5</price>\n  </book>\n</catalog>',
    );
    expect(r.error).toBeNull();
    expect(r).toMatchObject({ elements: 6, attributes: 3, depth: 3 });
    expect(r.nodes.map((n) => n.kind)).toEqual(["pi", "element"]);
    const root = el(r.nodes[1]);
    expect(root).toMatchObject({ name: "catalog", path: "/catalog", line: 2, text: null });
    const [b1, b2] = root.children.map(el);
    expect(b1).toMatchObject({
      path: "/catalog/book[1]",
      line: 3,
      attrs: [{ name: "id", value: "1" }],
    });
    expect(el(b1.children[0])).toMatchObject({
      path: "/catalog/book[1]/title",
      text: "A",
      line: 3,
    });
    expect(b2).toMatchObject({ path: "/catalog/book[2]", line: 4 });
    const [title, price] = b2.children.map(el);
    expect(title).toMatchObject({ path: "/catalog/book[2]/title", text: "B & C", line: 5 });
    expect(price).toMatchObject({ line: 6, text: "5", attrs: [{ name: "cur", value: "<$>" }] });
  });

  it("numbers lines in document order after a deep first child (pre-order walk)", () => {
    const r = xmlTree("<r>\n<a>\n<b>\n<c/>\n</b>\n</a>\n<d/>\n</r>");
    const root = el(r.nodes[0]);
    const a = el(root.children[0]);
    const c = el(el(a.children[0]).children[0]);
    expect([root.line, a.line, c.line, el(root.children[1]).line]).toEqual([1, 2, 4, 7]);
  });

  it("lists mixed content, comments and CDATA; drops layout whitespace", () => {
    const r = xmlTree("<p>Hello <b>big</b> world<!-- c --></p>");
    const p = el(r.nodes[0]);
    expect(p.text).toBeNull();
    expect(p.children.map((n) => [n.kind, n.kind === "element" ? n.name : n.value])).toEqual([
      ["text", "Hello "],
      ["element", "b"],
      ["text", " world"],
      ["comment", "<!-- c -->"],
    ]);
    const cd = el(xmlTree("<s><![CDATA[a < b]]>&#x41;</s>").nodes[0]);
    expect(cd.text).toBe("a < bA");
  });

  it("decodes character references but keeps entities a DOCTYPE defines", () => {
    const r = xmlTree("<!DOCTYPE r [<!ENTITY e 'x'>]><r a='&#160;&e;'>&e;&#8381;</r>");
    const root = el(r.nodes[1]);
    expect(root.attrs[0].value).toBe("\u00a0&e;");
    expect(root.text).toBe("&e;\u20bd");
  });

  it("normalises tabs and line breaks in attribute values to spaces", () => {
    const root = el(xmlTree('<r a="x\ny\tz"/>').nodes[0]);
    expect(root.attrs[0].value).toBe("x y z");
    expect(root.text).toBe("");
  });

  it("returns the error and no nodes for a broken document, nothing for blank input", () => {
    const r = xmlTree("<a><b></a>");
    expect(r.nodes).toEqual([]);
    expect(r.error?.code).toBe("mismatched-tag");
    expect(xmlTree("  ")).toMatchObject({ nodes: [], error: null, elements: 0 });
  });

  it("handles deep nesting and a 50,000-URL sitemap without recursion", () => {
    // One line, 100,000 levels: a per-node search for the next line break made this quadratic.
    const deep = `${"<a>".repeat(100_000)}${"</a>".repeat(100_000)}`;
    const d0 = performance.now();
    expect(xmlTree(deep).depth).toBe(100_000);
    expect(performance.now() - d0).toBeLessThan(1500);
    const urls = Array.from(
      { length: 50_000 },
      (_, i) => `<url><loc>https://example.com/p/${i}</loc></url>`,
    ).join("\n");
    const t0 = performance.now();
    const r = xmlTree(`<urlset>\n${urls}\n</urlset>`);
    expect(performance.now() - t0).toBeLessThan(3000);
    const root = el(r.nodes[0]);
    expect(root.children).toHaveLength(50_000);
    expect(el(root.children[49_999])).toMatchObject({ path: "/urlset/url[50000]", line: 50_001 });
  });
});

describe("xmlTree element offsets (Show in input selects the element)", () => {
  const els = (input: string) => {
    const out: XmlTreeElement[] = [];
    const walk = (nodes: unknown[]) => {
      for (const n of nodes as XmlTreeElement[]) {
        if (n.kind !== "element") continue;
        out.push(n);
        walk(n.children);
      }
    };
    walk(xmlTree(input).nodes);
    return out;
  };

  it("covers the element from its start tag to its end tag in a one-line document", () => {
    const input = '<r><item id="1"><n>a</n></item><item id="2"><n>b</n></item><e/></r>';
    expect(els(input).map((n) => input.slice(n.start, n.end))).toEqual([
      input,
      '<item id="1"><n>a</n></item>',
      "<n>a</n>",
      '<item id="2"><n>b</n></item>',
      "<n>b</n>",
      "<e/>",
    ]);
  });

  it("points into the input as given when lines end in \\r\\n", () => {
    const input = '<?xml version="1.0"?>\r\n<r>\r\n  <a\r\n k="v">x</a>\r\n  <b/>\r\n</r>\r\n';
    const [r, a, b] = els(input);
    expect(input.slice(a.start, a.end)).toBe('<a\r\n k="v">x</a>');
    expect(input.slice(b.start, b.end)).toBe("<b/>");
    expect(input.slice(r.start, r.end)).toBe('<r>\r\n  <a\r\n k="v">x</a>\r\n  <b/>\r\n</r>');
  });
});

describe("xmlTree xpath (checked against lxml 6.1 / libxml2 2.11)", () => {
  const el = (n: unknown) => n as XmlTreeElement;
  const all = (input: string) => {
    const out: XmlTreeElement[] = [];
    const walk = (nodes: unknown[]) => {
      for (const n of nodes.map(el)) {
        if (n.kind !== "element") continue;
        out.push(n);
        walk(n.children);
      }
    };
    walk(xmlTree(input).nodes);
    return out;
  };

  it("equals the path when no element is in a namespace", () => {
    expect(all("<r><a/><a><b/></a></r>").map((n) => n.xpath)).toEqual([
      "/r",
      "/r/a[1]",
      "/r/a[2]",
      "/r/a[2]/b",
    ]);
  });

  it("uses local-name() under a default xmlns, where /urlset/url[2]/loc finds nothing", () => {
    const [, , , url2, loc2] = all(
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>1</loc></url><url><loc>2</loc></url></urlset>',
    );
    expect(url2.path).toBe("/urlset/url[2]");
    expect(loc2.path).toBe("/urlset/url[2]/loc");
    expect(loc2.xpath).toBe(
      "/*[local-name()='urlset']/*[local-name()='url'][2]/*[local-name()='loc']",
    );
  });

  it("uses local-name() for prefixed names and goes back to plain names after xmlns=''", () => {
    const els = all(
      '<s:Envelope xmlns:s="urn:s"><s:Body><r xmlns=""><a/></r></s:Body></s:Envelope>',
    );
    expect(els.map((n) => n.xpath)).toEqual([
      "/*[local-name()='Envelope']",
      "/*[local-name()='Envelope']/*[local-name()='Body']",
      "/*[local-name()='Envelope']/*[local-name()='Body']/r",
      "/*[local-name()='Envelope']/*[local-name()='Body']/r/a",
    ]);
  });

  it("counts every sibling with the same local name for a local-name() step", () => {
    // *[local-name()='b'] matches the plain <b> too, so x:b is the second one.
    const els = all('<r xmlns:x="urn:x"><b/><x:b/></r>');
    expect(els.map((n) => [n.path, n.xpath])).toEqual([
      ["/r", "/r"],
      ["/r/b", "/r/b"],
      ["/r/x:b", "/r/*[local-name()='b'][2]"],
    ]);
  });

  it("keeps the whole QName of an undeclared prefix, as libxml2 does (local-name() = 'x:b')", () => {
    // xmllint: /r/*[local-name()='b'] is empty, /r/*[local-name()='x:b'] finds <x:b>1</x:b>.
    expect(all("<r><x:b>1</x:b></r>").map((n) => n.xpath)).toEqual([
      "/r",
      "/r/*[local-name()='x:b']",
    ]);
    // With declared siblings named b, the undeclared one is not counted among them.
    const els = all('<r xmlns:y="u"><b>0</b><y:b>2</y:b><x:b>1</x:b></r>');
    expect(els.map((n) => n.xpath)).toEqual([
      "/r",
      "/r/b",
      "/r/*[local-name()='b'][2]",
      "/r/*[local-name()='x:b']",
    ]);
  });

  it("honours a prefix declared on the element itself or an ancestor, not on a sibling", () => {
    const els = all('<r><x:a xmlns:x="u"><x:b/></x:a><x:c/></r>');
    expect(els.map((n) => n.xpath)).toEqual([
      "/r",
      "/r/*[local-name()='a']",
      "/r/*[local-name()='a']/*[local-name()='b']",
      "/r/*[local-name()='x:c']",
    ]);
  });

  it("writes child:: before a non-ASCII first step, which libxml2 refuses as /Товар", () => {
    const els = all("<Товар><Цена>1</Цена><Цена>2</Цена></Товар>");
    expect(els[2]).toMatchObject({ path: "/Товар/Цена[2]", xpath: "/child::Товар/Цена[2]" });
  });
});
