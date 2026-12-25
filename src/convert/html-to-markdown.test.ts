import { describe, expect, it } from "vitest";
import { markdownToHtml } from "../text/markdown-to-html.js";
import {
  clipboardFragment,
  htmlToMarkdown,
  isHtmlSource,
  markdownFileName,
  previewHtml,
} from "./html-to-markdown.js";

const md = (html: string) => htmlToMarkdown(html).markdown;

describe("htmlToMarkdown", () => {
  it("returns the empty result for blank input", () => {
    expect(htmlToMarkdown("  \n")).toEqual({ markdown: "", lineCount: 0, charCount: 0 });
  });

  it("converts headings h1-h6 and paragraphs", () => {
    expect(md("<h1>Title</h1><p>Para one.</p><h3>Sub\n  head</h3><p>Two</p>")).toBe(
      "# Title\n\nPara one.\n\n### Sub head\n\nTwo",
    );
    expect(md("<h6>x</h6>")).toBe("###### x");
    expect(md("<h2>  </h2>")).toBe("");
  });

  it("converts inline formatting", () => {
    expect(
      md("<p><strong>b</strong> <b>b2</b> <em>i</em> <i>i2</i> <del>d</del> <s>s</s></p>"),
    ).toBe("**b** **b2** *i* *i2* ~~d~~ ~~s~~");
    expect(md("<p>use <code>npm  i</code> now</p>")).toBe("use `npm  i` now");
    expect(md("<p><b></b>x</p>")).toBe("x");
  });

  it("converts links and images", () => {
    expect(md('<a href="https://x.com">X site</a>')).toBe("[X site](https://x.com)");
    expect(md('<a href="https://x.com"></a>')).toBe("[https://x.com](https://x.com)");
    expect(md("<a>plain</a>")).toBe("plain");
    expect(md('<img src="a.png" alt="A &amp; B">')).toBe("![A & B](a.png)");
    expect(md('<img alt="no src">')).toBe("");
  });

  it("converts line breaks to hard breaks and hr to ---", () => {
    expect(md("<p>a<br>b</p><hr/>")).toBe("a  \nb\n\n---");
  });

  it("converts unordered, ordered and nested lists", () => {
    expect(md("<ul><li>a</li><li>b<ul><li>c</li></ul></li></ul>")).toBe("- a\n- b\n  - c");
    expect(md("<ol><li>one</li><li>two<ol><li>x</li></ol></li></ol>")).toBe(
      "1. one\n2. two\n   1. x",
    );
  });

  it("converts pre/code blocks with the language class and raw content", () => {
    expect(md('<pre><code class="language-js">\nconst a = 1 &lt; 2;\n  b();\n</code></pre>')).toBe(
      "```js\nconst a = 1 < 2;\n  b();\n```",
    );
    expect(md("<pre>plain</pre>")).toBe("```\nplain\n```");
  });

  it("converts blockquotes", () => {
    expect(md("<blockquote><p>q1</p><p>q2</p></blockquote>")).toBe("> q1\n>\n> q2");
  });

  it("converts tables, padding short rows and escaping pipes", () => {
    expect(
      md(
        "<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1|2</td></tr></tbody></table>",
      ),
    ).toBe("| A | B |\n| --- | --- |\n| 1\\|2 |  |");
    expect(md("<table></table>")).toBe("");
  });

  it("drops script, style, head and comments", () => {
    expect(
      md(
        "<!DOCTYPE html><html><head><title>T</title><style>p{}</style></head><body><!-- c --><script>var x = '<p>';</script><p>Body</p></body></html>",
      ),
    ).toBe("Body");
  });

  it("decodes named and numeric entities", () => {
    expect(md("<p>&lt;a&gt; &mdash; &#169; &#x41; &euro; &unknown;</p>")).toBe(
      "\\<a> — © A € \\&unknown;",
    );
    expect(md("<p>1 &lt; 2 &gt; 0</p>")).toBe("1 < 2 > 0");
    // An out-of-range code point is U+FFFD, as in a browser, instead of throwing.
    expect(md("<p>&#x110000;</p>")).toBe("\uFFFD");
  });

  it("collapses whitespace and keeps Cyrillic text", () => {
    expect(md("<p>  Привет,\n\n   мир  </p>")).toBe("Привет, мир");
  });

  it("tolerates unclosed and stray closing tags", () => {
    expect(md("<p>open<p>next</div>")).toContain("open");
    expect(() => md("<<<>>> </ > <a")).not.toThrow();
  });

  it("reports line and character counts", () => {
    const r = htmlToMarkdown("<h1>A</h1><p>B</p>");
    expect(r.markdown).toBe("# A\n\nB");
    expect(r.lineCount).toBe(3);
    expect(r.charCount).toBe(6);
  });

  it("keeps the space between an inline tag and the following word", () => {
    expect(md("<p><b>bold </b>text</p>")).toBe("**bold** text");
    expect(md("<p>a <em> b </em> c</p>")).toBe("a *b* c");
  });
});

describe("htmlToMarkdown output safety", () => {
  it("keeps entity-encoded tags as text, not raw HTML", () => {
    expect(md("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>")).toBe(
      "\\<script>alert(1)\\</script>",
    );
    expect(md("<p>&lt;!-- x --&gt; &lt;img src=x onerror=alert(1)&gt;</p>")).toBe(
      "\\<!-- x --> \\<img src=x onerror=alert(1)>",
    );
    // A literal backslash before the tag cannot cancel the escape.
    expect(md("<p>\\&lt;b&gt;</p>")).toBe("\\\\\\<b>");
  });

  it("drops scripting URLs from links and images", () => {
    for (const href of [
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "&#1;javascript:alert(1)",
      "jav&#x61;script:alert(1)",
      "jav&colon;script:alert(1)",
      "java&Tab;script:alert(1)",
      "vbscript:x",
      "data:text/html,x",
    ]) {
      expect(md(`<a href="${href}">label</a>`)).toBe("label");
      expect(md(`<img src="${href}" alt="pic">`)).toBe("");
    }
    expect(md('<a href="\u0001javascript:alert(1)">x</a>')).toBe("x");
  });

  it("keeps safe URLs as written", () => {
    expect(md('<a href="https://x.com/?a=1&amp;b=2">x</a>')).toBe(
      "[x](https://x.com/?a=1&amp;b=2)",
    );
    expect(md('<a href="mailto:a@b.c">m</a> <a href="#top">t</a> <a href="/p">p</a>')).toBe(
      "[m](mailto:a@b.c) [t](#top) [p](/p)",
    );
    expect(md('<a href="https://en.wikipedia.org/wiki/Foo_(bar)">w</a>')).toBe(
      "[w](https://en.wikipedia.org/wiki/Foo_(bar))",
    );
  });

  it("encodes characters that would end the destination early", () => {
    expect(md('<a href="/a b)c">x</a>')).toBe("[x](/a%20b%29c)");
    expect(md('<img src="a(.png" alt="i">')).toBe("![i](a%28.png)");
  });

  it("escapes brackets in image alt and link text", () => {
    expect(md('<img src="a.png" alt="a](http://evil) [b">')).toBe(
      "![a\\](http://evil) \\[b](a.png)",
    );
    expect(md('<a href="/x">[1] see ](y)</a>')).toBe("[\\[1\\] see \\](y)](/x)");
  });

  it("does not let plain text form a link", () => {
    expect(md("<p>[x](javascript:alert(1)) and [1]</p>")).toBe(
      "\\[x\\](javascript:alert(1)) and \\[1\\]",
    );
  });

  it("uses fences longer than any backtick run in code", () => {
    expect(md("<p><code>a`b</code></p>")).toBe("``a`b``");
    expect(md("<p><code>`x`</code></p>")).toBe("`` `x` ``");
    expect(md("<pre><code>```\n&lt;script&gt;\n```</code></pre>")).toBe(
      "````\n```\n<script>\n```\n````",
    );
  });

  it("treats script and style content as raw text up to the end tag", () => {
    expect(md("<script>if (a<b) x('</p>');</script><p>after</p>")).toBe("after");
    expect(md("<p>a</p><STYLE>p > a { }</style><p>b</p>")).toBe("a\n\nb");
  });

  // These inputs used to take seconds because every "<" rescanned the rest of the input;
  // the tokenizer is linear now, so they finish in milliseconds, well inside the timeout.
  it("handles long runs of unclosed tags and comments", () => {
    const n = 200_000;
    expect(md("<".repeat(n))).toBe("<".repeat(n));
    expect(md("<a".repeat(n / 2))).toBe("\\<a".repeat(n / 2));
    expect(md(`x${"<!--".repeat(n / 4)}`)).toBe("x");
    expect(md("<script>".repeat(n / 8))).toBe("");
  });
});

/** The converter's Markdown read back by the site's own Markdown to HTML engine. */
const back = (html: string) => markdownToHtml(md(html)).html.replace(/\n/g, "");

describe("htmlToMarkdown block content inside lists, cells and links", () => {
  it("keeps paragraphs, code and divs inside a list item apart", () => {
    const html =
      "<ul><li><p>Para one</p><p>Para two</p></li><li>Text<pre><code>code()</code></pre></li><li><div>Div a</div><div>Div b</div></li></ul>";
    expect(md(html)).toBe(
      "- Para one\n\n  Para two\n- Text\n\n  ```\n  code()\n  ```\n- Div a\n\n  Div b",
    );
    expect(back(html)).toBe(
      "<ul><li><p>Para one</p><p>Para two</p></li><li><p>Text</p><pre><code>code()</code></pre></li><li><p>Div a</p><p>Div b</p></li></ul>",
    );
  });

  it("keeps a list item tight when only a nested list follows its text", () => {
    expect(md("<ul><li><p>a</p><ul><li>b</li></ul></li></ul>")).toBe("- a\n  - b");
  });

  it("joins blocks inside a table cell with <br>", () => {
    expect(
      md(
        "<table><tr><td><p>p1</p><p>p2</p></td><td><ul><li>a</li><li>b</li></ul></td></tr></table>",
      ),
    ).toBe("| p1<br>p2 | - a<br>- b |\n| --- | --- |");
    expect(md("<table><tr><td>a<br>b</td><td><pre>x()\ny()</pre></td></tr></table>")).toBe(
      "| a<br>b | `x()`<br>`y()` |\n| --- | --- |",
    );
  });

  it("puts a space between blocks inside a link", () => {
    expect(md('<a href="/post"><h2>Post title</h2><p>Teaser</p></a>')).toBe(
      "[Post title Teaser](/post)",
    );
    expect(md('<p>Ссылка: <a href="/p"><div>Заголовок</div><div>Анонс</div></a></p>')).toBe(
      "Ссылка: [Заголовок Анонс](/p)",
    );
  });

  it("unwraps an inline wrapper around blocks", () => {
    expect(md("<span><p>a</p><p>b</p></span>")).toBe("a\n\nb");
  });
});

describe("htmlToMarkdown omitted end tags", () => {
  it("closes list items, paragraphs and table cells as HTML does", () => {
    expect(md("<ul><li>One<li>Two<li>Three</ul>")).toBe("- One\n- Two\n- Three");
    expect(md("<p>First<p>Second<table><tr><th>A<th>B<tr><td>1<td>2</table>")).toBe(
      "First\n\nSecond\n\n| A | B |\n| --- | --- |\n| 1 | 2 |",
    );
    expect(md("<dl><dt>Term<dd>Definition<dt>Next</dl>")).toBe("Term\n\nDefinition\n\nNext");
    expect(md("<p>Intro<ul><li>a</ul>")).toBe("Intro\n\n- a");
  });

  it("nests a new item that starts inside a nested list", () => {
    expect(md("<ul><li>One<ul><li>a<li>b</ul><li>Two</ul>")).toBe("- One\n  - a\n  - b\n- Two");
  });

  it("ends a head that has no </head>", () => {
    expect(md("<html><head><title>T</title><meta charset=utf-8><body><p>Body</p>")).toBe("Body");
  });
});

describe("htmlToMarkdown escaping of Markdown syntax in text", () => {
  it("escapes line-start syntax so paragraphs stay paragraphs", () => {
    const html =
      "<p># not a heading</p><p>1. not a list</p><p>- not a bullet</p><p>> not a quote</p><p>+ plus</p><p>---</p>";
    expect(md(html)).toBe(
      "\\# not a heading\n\n1\\. not a list\n\n\\- not a bullet\n\n\\> not a quote\n\n\\+ plus\n\n\\---",
    );
    expect(back(html)).toBe(
      "<p># not a heading</p><p>1. not a list</p><p>- not a bullet</p><p>&gt; not a quote</p><p>+ plus</p><p>---</p>",
    );
  });

  it("escapes emphasis characters, keeping snake_case and a spaced * readable", () => {
    expect(md("<p>*not emphasis* __init__ snake_case 2 * 3 `tick` ~x~</p>")).toBe(
      "\\*not emphasis\\* \\_\\_init\\_\\_ snake_case 2 * 3 \\`tick\\` \\~x\\~",
    );
    expect(back("<p>*not emphasis* __init__ snake_case</p>")).toBe(
      "<p>*not emphasis* __init__ snake_case</p>",
    );
  });

  it("escapes a line start after a hard break and a heading's trailing #", () => {
    expect(md("<p>a<br># b</p>")).toBe("a  \n\\# b");
    expect(md("<h2>C #</h2>")).toBe("## C \\#");
    expect(md("<p>Title<br>===</p>")).toBe("Title  \n\\===");
  });

  it("escapes text that would read as an entity or a reference link", () => {
    expect(back("<p>&amp;copy; [1]: /x</p>")).toBe("<p>&amp;copy; [1]: /x</p>");
  });
});

describe("htmlToMarkdown nested list indentation", () => {
  it("indents a nested list to the parent marker's width", () => {
    const html = "<ol><li>One<ul><li>a<ol><li>i</li></ol></li></ul></li><li>Two</li></ol>";
    expect(md(html)).toBe("1. One\n   - a\n     1. i\n2. Two");
    expect(back(html)).toBe(
      "<ol><li>One<ul><li>a<ol><li>i</li></ol></li></ul></li><li>Two</li></ol>",
    );
  });

  it("uses four spaces under a two-digit number", () => {
    const items = Array.from({ length: 10 }, (_, i) => `<li>${i + 1}</li>`).join("");
    expect(
      md(`<ol>${items.slice(0, -5)}<ul><li>x</li></ul></li></ol>`)
        .split("\n")
        .slice(-2),
    ).toEqual(["10. 10", "    - x"]);
  });

  it("attaches a list placed straight inside a list to the item before it", () => {
    expect(md("<ul><li>a</li><ul><li>b</li></ul></ul>")).toBe("- a\n  - b");
  });

  it("keeps two lists in a row apart", () => {
    expect(md("<ul><li>a</li></ul><ul><li>b</li></ul>")).toBe("- a\n\n* b");
    expect(back("<ol><li>a</li></ol><ol><li>b</li></ol>")).toBe(
      "<ol><li>a</li></ol><ol><li>b</li></ol>",
    );
  });
});

describe("htmlToMarkdown smaller losses", () => {
  it("decodes the HTML 4 named entities and Windows-1252 numeric references", () => {
    expect(md("<p>caf&eacute; &rarr; &minus;5 &frac12; &Omega; &#151; &#150;</p>")).toBe(
      "café → −5 ½ Ω — –",
    );
    expect(md("<p>&AMP; &Eacute;</p>")).toBe("& É");
  });

  it("merges adjacent bold and ignores doubled bold", () => {
    expect(md("<p><b>a</b><b>b</b> <b><b>double</b></b> <i>x</i><em>y</em></p>")).toBe(
      "**ab** **double** *xy*",
    );
    expect(md("<p><strong>a <b>b</b></strong></p>")).toBe("**a b**");
  });

  it("keeps the start number of an ordered list and li value", () => {
    expect(md('<ol start="5"><li>five<li>six</ol>')).toBe("5. five\n6. six");
    expect(md('<ol><li>a</li><li value="7">b</li><li>c</li></ol>')).toBe("1. a\n7. b\n8. c");
    expect(md('<ol><li>x<ol start="3"><li>y</li></ol></li></ol>')).toBe("1. x\n\n   3. y");
  });

  it("writes task-list checkboxes", () => {
    expect(
      md(
        '<ul><li><input type="checkbox" checked disabled> done</li><li><input type="checkbox"> todo</li></ul>',
      ),
    ).toBe("- [x] done\n- [ ] todo");
  });

  it("keeps sup and sub as inline HTML", () => {
    expect(md("<p>x<sup>2</sup> H<sub>2</sub>O</p>")).toBe("x<sup>2</sup> H<sub>2</sub>O");
  });

  it("reads the code language from pre, lang-* and data attributes", () => {
    expect(md('<pre class="language-python"><code>print(1)</code></pre>')).toBe(
      "```python\nprint(1)\n```",
    );
    expect(md('<pre><code class="hljs lang-rb">puts 1</code></pre>')).toBe("```rb\nputs 1\n```");
    expect(md('<pre lang="go"><code>x</code></pre>')).toBe("```go\nx\n```");
    expect(md('<pre data-language="sql">SELECT 1</pre>')).toBe("```sql\nSELECT 1\n```");
  });

  it("turns <br> inside code into a line break", () => {
    expect(md("<pre><code>a()<br>b()</code></pre>")).toBe("```\na()\nb()\n```");
  });

  it("keeps the table caption and the columns after a merged cell", () => {
    expect(
      md(
        '<table><caption>Prices</caption><tr><th colspan="2">A</th><th>B</th></tr><tr><td>1</td><td>2</td><td>3</td></tr></table>',
      ),
    ).toBe("Prices\n\n| A |  | B |\n| --- | --- | --- |\n| 1 | 2 | 3 |");
  });

  it("keeps blank lines inside a code block", () => {
    expect(md("<pre>a\n\n\n\nb</pre>")).toBe("```\na\n\n\n\nb\n```");
  });

  it("drops form selects instead of gluing their options", () => {
    expect(md("<p>Pick</p><select><option>One<option>Two</select><p>after</p>")).toBe(
      "Pick\n\nafter",
    );
  });
});

describe("htmlToMarkdown very deep nesting", () => {
  it("converts 20,000 nested elements without a stack overflow, in well under a second", () => {
    const n = 20_000;
    const start = performance.now();
    expect(md(`${"<div>".repeat(n)}x${"</div>".repeat(n)}`)).toBe("x");
    expect(md(`${"<b>".repeat(n)}x`)).toBe("**x**");
    expect(() => md(`${"<ul><li>".repeat(n)}x`)).not.toThrow();
    expect(() => md(`${"<blockquote>".repeat(n)}x`)).not.toThrow();
    expect(() => md(`${"<table><tr><td>".repeat(n)}x`)).not.toThrow();
    expect(() => md(`${"<span><p>".repeat(n)}x`)).not.toThrow();
    expect(() => md(`<p><a href="/">${"<div>".repeat(n)}x`)).not.toThrow();
    expect(() => md(`${"<div>".repeat(n)}${"</x>".repeat(n)}`)).not.toThrow();
    // Each start tag used to walk the whole open-element stack: about 8 s for these inputs.
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it("stays linear on long blocks and big tables", () => {
    const start = performance.now();
    const lines = 20_000;
    const out = md(`<div>${"Строка текста<br>".repeat(lines)}</div>`);
    expect(out.split("\n")).toHaveLength(lines);
    expect(md(`<p>${'<b>b</b> <a href="/x">l</a> '.repeat(20_000)}</p>`)).toMatch(
      /^\*\*b\*\* \[l\]/,
    );
    // Math.max(...rows) overflowed the call stack from about 125,000 rows.
    const table = md(`<table>${"<tr><td>a<td>b".repeat(130_000)}</table>`);
    expect(table.startsWith("| a | b |\n| --- | --- |")).toBe(true);
    expect(performance.now() - start).toBeLessThan(10_000);
  });
});

describe("htmlToMarkdown unknown and custom inline elements ", () => {
  it("keeps unknown inline elements in the sentence", () => {
    expect(
      md(
        '<p>Купить можно <noindex><a href="https://shop.example/" rel="nofollow">в магазине</a></noindex> или на рынке.</p>',
      ),
    ).toBe("Купить можно [в магазине](https://shop.example/) или на рынке.");
    expect(md("<p>Ship it <g-emoji>🚀</g-emoji> today</p>")).toBe("Ship it 🚀 today");
    expect(
      md(
        "<p>Press <button>Save</button>, <output>4</output> <meter>60%</meter> <acronym>NATO</acronym> <ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp></ruby>字 <math><mi>x</mi></math> end.</p>",
      ),
    ).toBe("Press Save, 4 60% NATO 漢(kan)字 x end.");
    expect(md("<p>In <st1:City>Paris</st1:City> at <relative-time>noon</relative-time></p>")).toBe(
      "In Paris at noon",
    );
  });

  it("keeps them on one line inside list items and table cells", () => {
    expect(md("<ul><li>Row <x-user>one</x-user> more</li></ul>")).toBe("- Row one more");
    expect(md("<table><tr><td>cell <x-user>one</x-user> more</td></tr></table>")).toBe(
      "| cell one more |\n| --- |",
    );
  });

  it("still starts new paragraphs for blocks inside a custom element", () => {
    expect(md("<x-card><h3>Title</h3><p>a</p><p>b</p></x-card>")).toBe("### Title\n\na\n\nb");
    expect(md('<a href="/p"><x-card><h3>Title</h3><p>Teaser</p></x-card></a>')).toBe(
      "[Title Teaser](/p)",
    );
  });

  it("reads hyphenated tag names whole, so <p-card> is not a <p>", () => {
    expect(md("<p>one <p-card>two</p-card> three</p>")).toBe("one two three");
    expect(md("<script-loader>kept</script-loader> text")).toBe("kept text");
  });
});

describe("htmlToMarkdown line-start asterisks", () => {
  it("escapes a * that would start a list or a rule", () => {
    expect(md("<p>\n  * Required field\n</p>")).toBe("\\* Required field");
    expect(md("<p>text<br> * after br</p>")).toBe("text  \n\\* after br");
    expect(md("<ul><li> * in li</li></ul>")).toBe("- \\* in li");
    expect(md("<p> * * * </p>")).toBe("\\* * *");
    expect(md("<p>2 * 3 * 4</p>")).toBe("2 * 3 * 4");
    expect(md("<p><b>bold</b> start</p>")).toBe("**bold** start");
  });

  it("round-trips through the site's Markdown renderer as text", () => {
    const { html } = markdownToHtml(md("<p>\n  * Required field\n</p><p> * * * </p>"));
    expect(html).not.toMatch(/<li>|<hr/);
    expect(html).toContain("* Required field");
  });
});

describe("htmlToMarkdown tag parsing and attributes", () => {
  it("does not end a tag at a > inside a quoted attribute", () => {
    expect(md('<a href="/x" title="Home > Products">crumb</a>')).toBe(
      '[crumb](/x "Home > Products")',
    );
    expect(md('<div class="[&>p]:mt-2"><p>tailwind</p></div>')).toBe("tailwind");
    expect(md('<img src="a.png" alt="a > b">')).toBe("![a > b](a.png)");
    expect(md("<p data-x='1>2'>single</p>")).toBe("single");
    // An unclosed quote falls back to the first >.
    expect(md('<p title="open>text</p>')).toBe("text");
  });

  it("keeps link and image titles", () => {
    expect(md('<a href="/" title="say &quot;hi&quot; \\ x">t</a>')).toBe(
      '[t](/ "say \\"hi\\" \\\\ x")',
    );
    expect(md('<img src="/a.png" alt="A" title="Logo">')).toBe('![A](/a.png "Logo")');
  });

  it("merges adjacent bold-styled spans like adjacent <b>", () => {
    expect(
      md('<span style="font-weight:bold">b</span><span style="font-weight:bold">c</span>'),
    ).toBe("**bc**");
    expect(md('<span style="font-style:italic">a</span><i>b</i>')).toBe("*ab*");
  });

  it("decodes named references without a semicolon as a browser does", () => {
    expect(md("<p>&amp x &copy 2020 &nbsp;y &notit; &lt3</p>")).toBe("& x © 2020 \u00a0y ¬it; <3");
    // In an attribute a name followed by = stays: a query string is not decoded.
    expect(md('<a href="/s?a=1&copy=2&reg">q</a>')).toBe("[q](/s?a=1&copy=2&reg)");
    expect(md('<img src="/a.png" alt="&copy 2020">')).toBe("![© 2020](/a.png)");
    expect(md("<p>AT&T &#169 &#x41</p>")).toBe("AT&T © A");
  });
});

describe("htmlToMarkdown formatting copied from editors", () => {
  it("reads bold and italic from inline styles", () => {
    expect(
      md(
        '<p><span style="font-weight:700">bold</span> <span style="font-style: italic">it</span> <span style="font-weight:bold;font-style:italic">both</span> <span style="font-weight:400">plain</span></p>',
      ),
    ).toBe("**bold** *it* ***both*** plain");
  });

  it("does not make a whole Google Docs copy bold", () => {
    const docs =
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:700;">Title</span></p><p dir="ltr"><span style="font-weight:400;">Body text</span></p></b>';
    expect(md(docs)).toBe("**Title**\n\nBody text");
    expect(md('<b style="font-weight:normal"><span>one line</span></b>')).toBe("one line");
  });
});

describe("html-to-markdown page helpers", () => {
  it("takes the copied fragment out of the clipboard HTML", () => {
    expect(
      clipboardFragment(
        "<html><body>\r\n<!--StartFragment--><p>Hi <b>there</b></p><!--EndFragment-->\r\n</body></html>",
      ),
    ).toBe("<p>Hi <b>there</b></p>");
    expect(clipboardFragment('<meta charset="utf-8"><body><p>x</p></body>')).toBe("<p>x</p>");
    expect(clipboardFragment("<p>plain</p>")).toBe("<p>plain</p>");
  });

  it("tells HTML source from formatted text", () => {
    expect(isHtmlSource('<p class="a">x</p>')).toBe(true);
    expect(isHtmlSource("<br/>")).toBe(true);
    expect(isHtmlSource("Heading\n\nSome text, 1 < 2 > 0")).toBe(false);
    expect(isHtmlSource("  <!DOCTYPE html>")).toBe(true);
    expect(isHtmlSource('Click <a href="/x">here</a>')).toBe(true);
    // Page text that only mentions a tag or a generic is formatted text, not source.
    expect(isHtmlSource("Use the <b> tag for bold.")).toBe(false);
    expect(isHtmlSource("List<String> names = new ArrayList<>();")).toBe(false);
  });

  it("names the download after the opened file", () => {
    expect(markdownFileName("post.html")).toBe("post.md");
    expect(markdownFileName("Export.HTM")).toBe("Export.md");
    expect(markdownFileName("")).toBe("converted.md");
  });
});

describe("htmlToMarkdown options", () => {
  const render = (m: string) => markdownToHtml(m).html;

  it("keeps the defaults: ATX headings, - bullets, inline links", () => {
    expect(md('<h1>T</h1><ul><li><a href="/a">a</a></li></ul>')).toBe("# T\n\n- [a](/a)");
    expect(htmlToMarkdown("<h1>T</h1>", { headingStyle: "bogus" as "atx" }).markdown).toBe("# T");
  });

  it("writes Setext headings for h1 and h2 only, and they render as those headings", () => {
    const out = htmlToMarkdown("<h1>Title</h1><h2>Sub</h2><h3>Small</h3>", {
      headingStyle: "setext",
    }).markdown;
    expect(out).toBe("Title\n=====\n\nSub\n---\n\n### Small");
    expect(render(out)).toBe("<h1>Title</h1>\n<h2>Sub</h2>\n<h3>Small</h3>");
  });

  it("escapes a Setext title that would read as other syntax", () => {
    const html = "<h1># tag</h1><h2>- item</h2><h2>1. one</h2><blockquote><h2>Q</h2></blockquote>";
    const out = htmlToMarkdown(html, { headingStyle: "setext" }).markdown;
    expect(out).toBe("\\# tag\n======\n\n\\- item\n-------\n\n1\\. one\n-------\n\n> Q\n> ---");
    expect(render(out)).toBe(
      "<h1># tag</h1>\n<h2>- item</h2>\n<h2>1. one</h2>\n<blockquote>\n<h2>Q</h2>\n</blockquote>",
    );
  });

  it("uses the chosen bullet and switches the marker for a list right after it", () => {
    const html = "<ul><li>a<ul><li>b</li></ul></li></ul><ul><li>c</li></ul>";
    expect(htmlToMarkdown(html, { bullet: "*" }).markdown).toBe("* a\n  * b\n\n- c");
    expect(htmlToMarkdown(html, { bullet: "+" }).markdown).toBe("+ a\n  + b\n\n- c");
    // Two lists stay two lists when rendered.
    expect(render(htmlToMarkdown(html, { bullet: "+" }).markdown).match(/<ul>/g)).toHaveLength(3);
    // Text starting with the chosen marker is still escaped.
    expect(htmlToMarkdown("<p>+ plus</p>", { bullet: "+" }).markdown).toBe("\\+ plus");
  });

  it("writes reference links numbered in order, a repeated URL keeps its number", () => {
    const html =
      '<p><a href="https://a.example/x" title="A">one</a>, <a href="/b">two</a> and ' +
      '<a href="https://a.example/x" title="A">again</a></p>' +
      '<table><tr><th>Link</th></tr><tr><td><a href="/c">c</a></td></tr></table>';
    const out = htmlToMarkdown(html, { linkStyle: "reference" }).markdown;
    expect(out).toBe(
      "[one][1], [two][2] and [again][1]\n\n| Link |\n| --- |\n| [c][3] |\n\n" +
        '[1]: https://a.example/x "A"\n[2]: /b\n[3]: /c',
    );
    const html2 = render(out);
    expect(html2).toContain('<a href="https://a.example/x" title="A">one</a>');
    expect(html2).toContain('<a href="https://a.example/x" title="A">again</a>');
    expect(html2).toContain('<td><a href="/c">c</a></td>');
    // An unsafe link gets no definition, images stay inline.
    expect(
      htmlToMarkdown('<p><a href="javascript:x()">j</a> <img src="/i.png" alt="i"></p>', {
        linkStyle: "reference",
      }).markdown,
    ).toBe("j ![i](/i.png)");
  });

  it("previews the Markdown with the raw tags it keeps, and only those", () => {
    const html =
      "<table><tr><th>A</th></tr><tr><td><p>x</p><p>y<sup>2</sup></p></td></tr></table>" +
      '<p>H<sub>2</sub>O, <b>"q"</b><sup>1</sup></p>' +
      "<p>&lt;br&gt; and <code>&lt;sup&gt;</code> stay text</p>";
    const out = previewHtml(html, {});
    expect(out).toContain("<td>x<br>y<sup>2</sup></td>");
    // Emphasis next to a kept tag still closes, as it does next to the tag on GitHub.
    expect(out).toContain("<p>H<sub>2</sub>O, <strong>&quot;q&quot;</strong><sup>1</sup></p>");
    expect(out).toContain("<p>&lt;br&gt; and <code>&lt;sup&gt;</code> stay text</p>");
    expect(out).not.toMatch(/\uE000|⟦/);
    // Input that holds the marker character itself: tags are shown as text, nothing injected.
    const odd = previewHtml("<p>\u27E6\uE0001\u27E7 x<sup>2</sup></p>", {});
    expect(odd).not.toContain("<sup>");
    expect(previewHtml("<p>&#xE000; x<sup>2</sup></p>", {})).not.toContain("<sup>");
    // The preview follows the options.
    expect(previewHtml("<h1>T</h1>", { headingStyle: "setext" })).toBe("<h1>T</h1>");
  });
});
