import { describe, expect, it } from "vitest";
import {
  DOCUMENT_CSS,
  decodeTextFile,
  headingSlug,
  htmlDocument,
  htmlFileName,
  markdownToHtml,
  sanitizeHref,
} from "./markdown-to-html.js";

const html = (md: string) => markdownToHtml(md).html;

describe("markdownToHtml basics", () => {
  it("returns empty html for empty or whitespace input", () => {
    expect(markdownToHtml("")).toEqual({ html: "", lineCount: 0, charCount: 0 });
    expect(markdownToHtml("  \n ")).toEqual({ html: "", lineCount: 0, charCount: 0 });
  });

  it("reports line and character counts", () => {
    const r = markdownToHtml("# A\ntext");
    expect(r.lineCount).toBe(2);
    expect(r.charCount).toBe(8);
  });

  it("renders headings h1..h6 and treats 7 hashes as text", () => {
    expect(html("# One")).toBe("<h1>One</h1>");
    expect(html("###### Six")).toBe("<h6>Six</h6>");
    expect(html("####### Seven")).toBe("<p>####### Seven</p>");
    expect(html("#NoSpace")).toBe("<p>#NoSpace</p>");
  });

  it("joins consecutive lines into one paragraph and supports hard breaks", () => {
    expect(html("one\ntwo\n\nthree")).toBe("<p>one\ntwo</p>\n<p>three</p>");
    expect(html("line  \nnext")).toBe("<p>line<br>\nnext</p>");
    expect(html("line\\\nnext")).toBe("<p>line<br>\nnext</p>");
  });

  it("renders bold, italic, bold-italic, strikethrough and inline code", () => {
    expect(html("**b** *i* ***bi*** __u__ _e_ ~~s~~ ~t~ `c`")).toBe(
      "<p><strong>b</strong> <em>i</em> <em><strong>bi</strong></em> <strong>u</strong> <em>e</em> <del>s</del> <del>t</del> <code>c</code></p>",
    );
  });

  it("does not italicise underscores inside snake_case or Cyrillic words", () => {
    expect(html("use snake_case_name here")).toBe("<p>use snake_case_name here</p>");
    expect(html("при_вет_мир")).toBe("<p>при_вет_мир</p>");
  });

  it("does not treat spaced asterisks as emphasis", () => {
    expect(html("2 * 3 * 4")).toBe("<p>2 * 3 * 4</p>");
  });

  it("escapes HTML in text and inline code", () => {
    expect(html('<script>alert("x")</script> & `<b>`')).toBe(
      "<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; <code>&lt;b&gt;</code></p>",
    );
    expect(html("<div>\n*hi*\n</div>")).toBe("<p>&lt;div&gt;\n<em>hi</em>\n&lt;/div&gt;</p>");
  });

  it("handles Cyrillic and emoji", () => {
    expect(html("# Привет 👋\n**жирный**")).toBe(
      "<h1>Привет 👋</h1>\n<p><strong>жирный</strong></p>",
    );
    expect(html("Это **жирный** и *курсив*")).toBe(
      "<p>Это <strong>жирный</strong> и <em>курсив</em></p>",
    );
  });
});

// Nested and multi-line blocks: these came out as broken HTML before.
describe("nested and multi-line blocks", () => {
  it("keeps a nested list inside its parent item", () => {
    expect(html("- fruit\n  - apple\n  - pear\n- veg")).toBe(
      "<ul>\n<li>fruit\n<ul>\n<li>apple</li>\n<li>pear</li>\n</ul>\n</li>\n<li>veg</li>\n</ul>",
    );
  });

  it("keeps the numbering of an ordered list around a nested list", () => {
    expect(html("1. One\n2. Two\n   - sub a\n   - sub b\n3. Three")).toBe(
      "<ol>\n<li>One</li>\n<li>Two\n<ul>\n<li>sub a</li>\n<li>sub b</li>\n</ul>\n</li>\n<li>Three</li>\n</ol>",
    );
  });

  it("joins the lines of one quote, with paragraphs inside", () => {
    expect(html("> line one\n> line two\n>\n> second para")).toBe(
      "<blockquote>\n<p>line one\nline two</p>\n<p>second para</p>\n</blockquote>",
    );
    expect(html("> lazy\ncontinuation")).toBe(
      "<blockquote>\n<p>lazy\ncontinuation</p>\n</blockquote>",
    );
    expect(html("> outer\n>> inner")).toBe(
      "<blockquote>\n<p>outer</p>\n<blockquote>\n<p>inner</p>\n</blockquote>\n</blockquote>",
    );
  });

  it("makes one loose list from items separated by blank lines", () => {
    expect(html("- a\n\n- b\n\n- c")).toBe(
      "<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<p>b</p>\n</li>\n<li>\n<p>c</p>\n</li>\n</ul>",
    );
  });

  it("continues a list item on an indented line", () => {
    expect(html("1. Step one\n   continued line\n2. Step two")).toBe(
      "<ol>\n<li>Step one\ncontinued line</li>\n<li>Step two</li>\n</ol>",
    );
    expect(html("- a\ntext")).toBe("<ul>\n<li>a\ntext</li>\n</ul>");
  });

  it("keeps the start number of an ordered list", () => {
    expect(html("5. five\n6. six")).toBe('<ol start="5">\n<li>five</li>\n<li>six</li>\n</ol>');
    expect(html("1) a\n2) b")).toBe("<ol>\n<li>a</li>\n<li>b</li>\n</ol>");
  });

  it("starts a new list when the bullet or the list type changes", () => {
    expect(html("- a\n* b")).toBe("<ul>\n<li>a</li>\n</ul>\n<ul>\n<li>b</li>\n</ul>");
    expect(html("1. a\n2. b\n- c")).toBe(
      "<ol>\n<li>a</li>\n<li>b</li>\n</ol>\n<ul>\n<li>c</li>\n</ul>",
    );
  });

  it("puts code blocks inside list items", () => {
    expect(html("- item\n\n  ```js\n  let x = 1;\n  ```")).toBe(
      '<ul>\n<li>\n<p>item</p>\n<pre><code class="language-js">let x = 1;\n</code></pre>\n</li>\n</ul>',
    );
  });

  it("renders links and images with titles", () => {
    expect(html('[a](https://example.com "Title")')).toBe(
      '<p><a href="https://example.com" title="Title">a</a></p>',
    );
    expect(html("![cat](cat.png 'A cat')")).toBe(
      '<p><img src="cat.png" alt="cat" title="A cat"></p>',
    );
    expect(html("[a](<my file.md> (paren title))")).toBe(
      '<p><a href="my%20file.md" title="paren title">a</a></p>',
    );
  });
});

// Everyday syntax that used to come out as literal text.
describe("CommonMark syntax", () => {
  it("honours backslash escapes", () => {
    expect(html("\\*not em\\*")).toBe("<p>*not em*</p>");
    expect(html("\\# not a heading")).toBe("<p># not a heading</p>");
  });

  it("nests emphasis", () => {
    expect(html("**bold with *em* inside**")).toBe(
      "<p><strong>bold with <em>em</em> inside</strong></p>",
    );
    expect(html("*em with **bold** inside*")).toBe(
      "<p><em>em with <strong>bold</strong> inside</em></p>",
    );
  });

  it("renders autolinks", () => {
    expect(html("<https://example.com>")).toBe(
      '<p><a href="https://example.com">https://example.com</a></p>',
    );
    expect(html("<me@example.com>")).toBe(
      '<p><a href="mailto:me@example.com">me@example.com</a></p>',
    );
  });

  it("resolves reference links and drops the definitions", () => {
    expect(html('[docs][1] and [Site]\n\n[1]: https://a.example/docs "Docs"\n[site]: /home')).toBe(
      '<p><a href="https://a.example/docs" title="Docs">docs</a> and <a href="/home">Site</a></p>',
    );
    expect(html("![logo][]\n\n[logo]: logo.svg")).toBe('<p><img src="logo.svg" alt="logo"></p>');
  });

  it("renders Setext headings", () => {
    expect(html("Title\n=====")).toBe("<h1>Title</h1>");
    expect(html("Sub\n---")).toBe("<h2>Sub</h2>");
  });

  it("renders indented and tilde-fenced code", () => {
    expect(html("    code <b>\n    more")).toBe("<pre><code>code &lt;b&gt;\nmore\n</code></pre>");
    expect(html("~~~python\nprint('hi')\n~~~")).toBe(
      "<pre><code class=\"language-python\">print('hi')\n</code></pre>",
    );
    expect(html("````\n```\nnested fence\n```\n````")).toBe(
      "<pre><code>```\nnested fence\n```\n</code></pre>",
    );
  });

  it("renders fenced code blocks with a language class and escaped content", () => {
    expect(html("```js\nconst a = 1 < 2;\n**not bold**\n```")).toBe(
      '<pre><code class="language-js">const a = 1 &lt; 2;\n**not bold**\n</code></pre>',
    );
    expect(html("```\ncode")).toBe("<pre><code>code\n</code></pre>");
  });

  it("renders every thematic break form", () => {
    expect(html("---\n***\n___\n* * *\n- - -")).toBe("<hr>\n<hr>\n<hr>\n<hr>\n<hr>");
  });

  it("removes the closing hashes of a heading", () => {
    expect(html("## Closed ##")).toBe("<h2>Closed</h2>");
    expect(html("# C# #")).toBe("<h1>C#</h1>");
  });

  it("decodes entity and numeric references", () => {
    expect(html("&copy; &amp; &#8212; &#x41; &mdash; &nosuch;")).toBe(
      "<p>© &amp; — A — &amp;nosuch;</p>",
    );
  });

  it("strips one space from each side of a code span", () => {
    expect(html("`` `tick` ``")).toBe("<p><code>`tick`</code></p>");
    expect(html("[`code`](https://x.com)")).toBe(
      '<p><a href="https://x.com"><code>code</code></a></p>',
    );
  });

  it("keeps balanced parentheses in link URLs", () => {
    expect(html("[w](https://en.wikipedia.org/wiki/Foo_(bar))")).toBe(
      '<p><a href="https://en.wikipedia.org/wiki/Foo_(bar)">w</a></p>',
    );
  });
});

describe("GFM extensions", () => {
  it("renders pipe tables with alignment", () => {
    expect(html("| Name | Qty |\n| :--- | ---: |\n| apple | 3 |\n| pear | 10 |")).toBe(
      '<table>\n<thead>\n<tr>\n<th align="left">Name</th>\n<th align="right">Qty</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td align="left">apple</td>\n<td align="right">3</td>\n</tr>\n<tr>\n<td align="left">pear</td>\n<td align="right">10</td>\n</tr>\n</tbody>\n</table>',
    );
  });

  it("parses cells inline, keeps escaped pipes and pads short rows", () => {
    expect(html("a | b\n--|:-:\n**x** | `a\\|b`\nonly")).toBe(
      '<table>\n<thead>\n<tr>\n<th>a</th>\n<th align="center">b</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td><strong>x</strong></td>\n<td align="center"><code>a|b</code></td>\n</tr>\n<tr>\n<td>only</td>\n<td align="center"></td>\n</tr>\n</tbody>\n</table>',
    );
  });

  it("needs a delimiter row with the header's cell count", () => {
    expect(html("| a | b |\n| --- |")).toBe("<p>| a | b |\n| --- |</p>");
    expect(html("text\n| a |\n| - |")).toBe(
      "<p>text</p>\n<table>\n<thead>\n<tr>\n<th>a</th>\n</tr>\n</thead>\n</table>",
    );
  });

  it("ends a table at a blank line or another block", () => {
    expect(html("| a |\n| - |\n| 1 |\n\nafter")).toBe(
      "<table>\n<thead>\n<tr>\n<th>a</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>1</td>\n</tr>\n</tbody>\n</table>\n<p>after</p>",
    );
    expect(html("| a |\n| - |\n> quote")).toBe(
      "<table>\n<thead>\n<tr>\n<th>a</th>\n</tr>\n</thead>\n</table>\n<blockquote>\n<p>quote</p>\n</blockquote>",
    );
  });

  it("renders task list items as labelled, disabled checkboxes", () => {
    expect(html("- [ ] todo\n- [x] *done*\n- [] not a task")).toBe(
      '<ul>\n<li><label><input type="checkbox" disabled> todo</label></li>\n<li><label><input type="checkbox" disabled checked> <em>done</em></label></li>\n<li>[] not a task</li>\n</ul>',
    );
    expect(html("- [x] parent\n  - [ ] child")).toBe(
      '<ul>\n<li><label><input type="checkbox" disabled checked> parent</label>\n<ul>\n<li><label><input type="checkbox" disabled> child</label></li>\n</ul>\n</li>\n</ul>',
    );
    expect(html("- [ ] a\n\n- [x] b")).toBe(
      '<ul>\n<li>\n<p><label><input type="checkbox" disabled> a</label></p>\n</li>\n<li>\n<p><label><input type="checkbox" disabled checked> b</label></p>\n</li>\n</ul>',
    );
  });

  it("links bare URLs and e-mail addresses, leaving trailing punctuation outside", () => {
    expect(html("See https://example.com/a_b. Or www.example.org!")).toBe(
      '<p>See <a href="https://example.com/a_b">https://example.com/a_b</a>. Or <a href="http://www.example.org">www.example.org</a>!</p>',
    );
    expect(html("(https://en.wikipedia.org/wiki/Foo_(bar))")).toBe(
      '<p>(<a href="https://en.wikipedia.org/wiki/Foo_(bar)">https://en.wikipedia.org/wiki/Foo_(bar)</a>)</p>',
    );
    expect(html("write to team@belun.app.")).toBe(
      '<p>write to <a href="mailto:team@belun.app">team@belun.app</a>.</p>',
    );
    expect(html("nothttps://example.com")).toBe("<p>nothttps://example.com</p>");
  });

  it("does not put a link inside a link", () => {
    expect(html("[see https://a.example](https://b.example)")).toBe(
      '<p><a href="https://b.example">see https://a.example</a></p>',
    );
    expect(html("`https://a.example`")).toBe("<p><code>https://a.example</code></p>");
  });
});

describe("htmlDocument", () => {
  it("wraps the HTML in a UTF-8 page with an escaped title", () => {
    const doc = htmlDocument("<p>Привет</p>", "A & <B>", "ru");
    expect(doc.startsWith('<!doctype html>\n<html lang="ru">')).toBe(true);
    expect(doc).toContain('<meta charset="utf-8">');
    expect(doc).toContain("<title>A &amp; &lt;B&gt;</title>");
    expect(doc).toContain("<body>\n<p>Привет</p>\n</body>");
    expect(htmlDocument("", "  ")).toContain("<title>Document</title>");
  });

  it("adds the stylesheet only when asked", () => {
    expect(htmlDocument("<p>x</p>", "T")).not.toContain("<style>");
    const styled = htmlDocument("<p>x</p>", "T", "en", true);
    expect(styled).toContain(`<style>\n${DOCUMENT_CSS}</style>\n</head>`);
    expect(styled).toContain("<body>\n<p>x</p>\n</body>");
    expect(DOCUMENT_CSS).toContain("prefers-color-scheme: dark");
  });
});

describe("link safety", () => {
  it("neutralises javascript:, data:, vbscript: and file: in every link form", () => {
    expect(html("[x](JavaScript:alert)")).toBe('<p><a href="#">x</a></p>');
    expect(html("![x](data:image/svg+xml;base64,AAA)")).toBe('<p><img src="#" alt="x"></p>');
    expect(html("<javascript:alert(1)>")).toBe('<p><a href="#">javascript:alert(1)</a></p>');
    expect(html("[x]\n\n[x]: vbscript:msgbox")).toBe('<p><a href="#">x</a></p>');
    expect(html("[x](&#106;avascript:alert(1))")).toBe('<p><a href="#">x</a></p>');
    expect(html("[x](file:///etc/passwd)")).toBe('<p><a href="#">x</a></p>');
  });

  it("never emits a scripting URL hidden behind control characters", () => {
    // What a browser would resolve each emitted href/src to: it must stay on http(s).
    const resolved = (out: string) =>
      [...out.matchAll(/(?:href|src)="([^"]*)"/g)].map(
        (m) => new URL(m[1].replace(/&amp;/g, "&"), "https://base.example/").protocol,
      );
    for (const href of [
      "\u0001javascript:alert(1)",
      "\u0000javascript:alert(1)",
      "java\u0008script:alert(1)",
      "\u001Fvbscript:msgbox",
    ]) {
      for (const md of [`[x](${href})`, `![x](${href})`, `[x](<${href}>)`, `<${href}>`]) {
        for (const protocol of resolved(html(md))) expect(protocol).toBe("https:");
      }
    }
    for (const href of ["java\tscript:alert(1)", "java\nscript:x", " JAVASCRIPT:alert(1)"]) {
      expect(sanitizeHref(href)).toBe("#");
    }
  });

  it("keeps http, https, ftp, mailto, tel, relative and fragment URLs", () => {
    for (const href of [
      "http://a.example/",
      "https://a.example/x?y=1",
      "ftp://a.example/f",
      "mailto:me@example.com",
      "tel:+123",
      "/docs/page",
      "../up",
      "page.html",
      "#section",
      "//cdn.example/x.png",
    ]) {
      expect(sanitizeHref(href)).toBe(href);
    }
    expect(sanitizeHref("\u0001https://a.example/")).toBe("https://a.example/");
    expect(html("[site](https://example.com/?a=1&b=2)")).toBe(
      '<p><a href="https://example.com/?a=1&amp;b=2">site</a></p>',
    );
  });

  it("escapes quotes in titles and language names", () => {
    expect(html('[a](/u "say \\"hi\\" <b>")')).toBe(
      '<p><a href="/u" title="say &quot;hi&quot; &lt;b&gt;">a</a></p>',
    );
    expect(html('```js"onmouseover="x\ncode\n```')).toBe(
      '<pre><code class="language-js&quot;onmouseover=&quot;x">code\n</code></pre>',
    );
  });
});

// Inputs that make naive parsers backtrack or recurse: each must stay fast and not throw.
describe("large and hostile inputs", () => {
  const timed = (md: string): string => {
    const t = performance.now();
    const out = html(md);
    expect(performance.now() - t).toBeLessThan(1500);
    return out;
  };

  it("handles long runs of unclosed link, image and code syntax", () => {
    const n = 200_000;
    expect(timed("[".repeat(n))).toBe(`<p>${"[".repeat(n)}</p>`);
    expect(timed("![".repeat(n / 2))).toBe(`<p>${"![".repeat(n / 2)}</p>`);
    expect(timed("[a](".repeat(n / 4))).toBe(`<p>${"[a](".repeat(n / 4)}</p>`);
    expect(timed("`a ``b ".repeat(n / 8)).startsWith("<p><code>a ``b </code>a")).toBe(true);
    expect(timed("*a _b ".repeat(n / 8)).startsWith("<p>*a _b")).toBe(true);
  });

  it("handles long whitespace runs inside lines", () => {
    const n = 100_000;
    expect(timed(`a${" ".repeat(n)}b `)).toBe(`<p>a${" ".repeat(n)}b</p>`);
    expect(timed(`# a${" ".repeat(n)}x`)).toBe(`<h1>a${" ".repeat(n)}x</h1>`);
    expect(timed(`- -${" ".repeat(n)}x`).startsWith("<ul>")).toBe(true);
    expect(timed(`http://a.b/${".".repeat(n)}x.`).startsWith('<p><a href="http://a.b/')).toBe(true);
  });

  it("caps very deep nesting instead of overflowing the stack", () => {
    const quotes = timed(">".repeat(50_000));
    expect(quotes.startsWith("<blockquote>")).toBe(true);
    const lists = timed(`${"- ".repeat(50_000)}x`);
    expect(lists.startsWith("<ul>")).toBe(true);
    const emph = timed(`${"*a ".repeat(20_000)}x${" a*".repeat(20_000)}`);
    expect(emph.startsWith("<p><em>a <em>a")).toBe(true);
  });

  it("converts a large realistic document quickly", () => {
    const section =
      '## Section\n\nSome *text* with a [link](https://example.com "t") and `code`.\n\n- one\n  - two\n- three\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nlet x = 1;\n```\n\n> quote\n> more\n\n';
    const out = timed(section.repeat(2000));
    expect(out.split("<table>").length - 1).toBe(2000);
  });
});

describe("option: line breaks as <br>", () => {
  it("keeps CommonMark soft breaks by default", () => {
    expect(html("one\ntwo")).toBe("<p>one\ntwo</p>");
  });

  it("turns every soft break into <br> when asked", () => {
    expect(markdownToHtml("one\ntwo\nthree", { breaks: true }).html).toBe(
      "<p>one<br>\ntwo<br>\nthree</p>",
    );
    // A hard break stays a single <br>; list items and quotes get them too.
    expect(markdownToHtml("a  \nb", { breaks: true }).html).toBe("<p>a<br>\nb</p>");
    expect(markdownToHtml("- a\n  b", { breaks: true }).html).toBe(
      "<ul>\n<li>a<br>\nb</li>\n</ul>",
    );
    expect(markdownToHtml("> a\n> b", { breaks: true }).html).toBe(
      "<blockquote>\n<p>a<br>\nb</p>\n</blockquote>",
    );
  });

  it("does not touch code", () => {
    expect(markdownToHtml("```\na\nb\n```", { breaks: true }).html).toBe(
      "<pre><code>a\nb\n</code></pre>",
    );
  });
});

describe("option: heading ids", () => {
  const ids = (md: string) => markdownToHtml(md, { headingIds: true }).html;

  it("gives no ids by default", () => {
    expect(html("## Getting started")).toBe("<h2>Getting started</h2>");
  });

  it("uses GitHub's slug rules", () => {
    expect(ids("## Getting started")).toBe('<h2 id="getting-started">Getting started</h2>');
    expect(headingSlug("What's new in v2.1?")).toBe("whats-new-in-v21");
    expect(headingSlug("C++ & C#")).toBe("c--c");
    expect(headingSlug("snake_case and kebab-case")).toBe("snake_case-and-kebab-case");
    expect(headingSlug("Привет, мир!")).toBe("привет-мир");
    expect(headingSlug("Ёлка  2")).toBe("ёлка--2");
  });

  it("slugs the visible text: markup and code count, images do not", () => {
    expect(ids("## The `npm i` **step** [link](https://e.x)")).toBe(
      '<h2 id="the-npm-i-step-link">The <code>npm i</code> <strong>step</strong> <a href="https://e.x">link</a></h2>',
    );
    expect(ids("# ![logo](l.png) Title")).toBe(
      '<h1 id="-title"><img src="l.png" alt="logo"> Title</h1>',
    );
    expect(ids("Setext\nheading\n===")).toBe('<h1 id="setext-heading">Setext\nheading</h1>');
  });

  it("numbers repeats as GitHub does", () => {
    expect(ids("# A\n# A\n# A\n# A-1")).toBe(
      '<h1 id="a">A</h1>\n<h1 id="a-1">A</h1>\n<h1 id="a-2">A</h1>\n<h1 id="a-1-1">A-1</h1>',
    );
  });

  it("leaves out an empty id and escapes nothing unsafe into it", () => {
    expect(ids("## !!!")).toBe("<h2>!!!</h2>");
    expect(ids('## "><script>')).toBe('<h2 id="script">&quot;&gt;&lt;script&gt;</h2>');
  });

  it("a table of contents link reaches its heading", () => {
    const out = ids("[Setup](#setup)\n\n## Setup");
    expect(out).toContain('<a href="#setup">Setup</a>');
    expect(out).toContain('<h2 id="setup">Setup</h2>');
  });
});

describe("decodeTextFile", () => {
  const bytes = (...b: number[]) => new Uint8Array(b);
  const utf8 = (s: string) => new TextEncoder().encode(s);

  it("reads UTF-8 and drops a BOM", () => {
    expect(decodeTextFile(utf8("# Привет"))).toEqual({ text: "# Привет", encoding: "utf-8" });
    expect(decodeTextFile(bytes(0xef, 0xbb, 0xbf, 0x23, 0x20, 0x41))?.text).toBe("# A");
  });

  it("reads UTF-16 with a BOM", () => {
    expect(decodeTextFile(bytes(0xff, 0xfe, 0x41, 0x00, 0x1f, 0x04))).toEqual({
      text: "AП",
      encoding: "utf-16le",
    });
    expect(decodeTextFile(bytes(0xfe, 0xff, 0x00, 0x41))?.text).toBe("A");
  });

  it("falls back to the given code page for bytes that are not UTF-8", () => {
    // "Привет" in Windows-1251.
    const cp1251 = bytes(0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2);
    expect(decodeTextFile(cp1251, "windows-1251")).toEqual({
      text: "Привет",
      encoding: "windows-1251",
    });
    expect(decodeTextFile(bytes(0x63, 0x61, 0x66, 0xe9))).toEqual({
      text: "café",
      encoding: "windows-1252",
    });
  });

  it("refuses a binary file", () => {
    expect(decodeTextFile(bytes(0x89, 0x50, 0x4e, 0x47, 0x00, 0x00))).toBeNull();
  });
});

describe("htmlFileName", () => {
  it("swaps a Markdown extension for .html", () => {
    expect(htmlFileName("README.md")).toBe("README.html");
    expect(htmlFileName("notes.Markdown")).toBe("notes.html");
    expect(htmlFileName("draft.txt")).toBe("draft.html");
    expect(htmlFileName("v1.2.md")).toBe("v1.2.html");
    expect(htmlFileName("")).toBe("markdown.html");
    expect(htmlFileName(".md")).toBe("markdown.html");
  });
});
