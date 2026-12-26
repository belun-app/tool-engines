# @belun-app/tool-engines

[![CI](https://github.com/belun-app/tool-engines/actions/workflows/ci.yml/badge.svg)](https://github.com/belun-app/tool-engines/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40belun-app%2Ftool-engines)](https://www.npmjs.com/package/@belun-app/tool-engines)
[![types](https://img.shields.io/npm/types/%40belun-app%2Ftool-engines)](https://www.npmjs.com/package/@belun-app/tool-engines)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

The logic behind [belun.app](https://belun.app/) — free browser tools that work on your files
without uploading them. 317 TypeScript modules: a PDF reader and writer, a ZIP
writer, EXIF removal, calculators, converters, text and developer utilities.

- **No runtime dependencies.** Every module is plain TypeScript compiled to ES2022 modules,
  with type declarations (and declaration maps back to the sources) for every subpath.
- **Browser and Node.** The engines take bytes, strings and numbers and return plain
  objects. The parts only a browser can do (drawing on a canvas, decoding images, recording
  audio, reading files from an `<input>`) live in belun.app's UI layer and are not in this
  package; comments in the code call that layer "the mount".
- **Tree-shakeable.** One subpath export per module, `"sideEffects": false`.
- **Tested.** 232 test files, run on Node 20, 22, 24, 26 in CI, plus a
  check of the PDF outputs with `qpdf --check` and by re-opening them with pdf-lib.

Two engines also ship as standalone packages with a smaller API of their own:
[`pdf-to-docx-browser`](https://www.npmjs.com/package/pdf-to-docx-browser) (PDF to Word) and
[`amount-in-words-ru`](https://www.npmjs.com/package/amount-in-words-ru) (amounts in Russian words).

## Install

```sh
npm install @belun-app/tool-engines
```

Import each module by its subpath. The root entry (`import { modules, version } from
"@belun-app/tool-engines"`) only lists the subpaths and the version; it imports no module.

TypeScript: use `"moduleResolution": "bundler"`, `"node16"` or `"nodenext"`. The older
`"node"` (`node10`) resolution does not read the `exports` map, so it cannot find the
subpaths.

### In a browser without a bundler

Every file in `dist/` is a standalone ES module with relative imports, so a CDN works:

```html
<script type="module">
  import { arabicToRoman } from "https://cdn.jsdelivr.net/npm/@belun-app/tool-engines@0.5.0/dist/convert/roman-numeral-converter.js";
  // or: import { arabicToRoman } from "https://esm.sh/@belun-app/tool-engines@0.5.0/convert/roman-numeral-converter";
  console.log(arabicToRoman(1999).roman); // "MCMXCIX"
</script>
```

### CommonJS

The package is ESM-only. From CommonJS, use `await import("@belun-app/tool-engines/zip")`. Node 20.19+
and 22.12+ can also `require()` it directly, because they load ES modules through
`require`.

## Usage

### Merge PDFs (no pdf.js)

The PDF modules parse the file themselves. The only thing they ask of the host is a
zlib *inflate* function, used to read compressed object streams (PDF 1.5+).

```js
import { readFile, writeFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { mergePdfs } from "@belun-app/tool-engines/file/pdf-merger";

const inflate = async (data) => new Uint8Array(inflateSync(data));
const result = await mergePdfs(
  [
    { name: "a.pdf", data: new Uint8Array(await readFile("a.pdf")) },
    { name: "b.pdf", data: new Uint8Array(await readFile("b.pdf")) },
  ],
  inflate,
);
if (!result.ok) throw new Error(result.error);
await writeFile("merged.pdf", result.bytes);
console.log(result.pageCount, "pages");
```

In a browser, inflate with `DecompressionStream`:

```js
const inflate = async (data) =>
  new Uint8Array(
    await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate")))
      .arrayBuffer(),
  );
```

### Build a ZIP file

```js
import { buildZip } from "@belun-app/tool-engines/zip";

const enc = new TextEncoder();
const zip = buildZip([
  { name: "hello.txt", data: enc.encode("Hello") },
  { name: "docs/readme.md", data: enc.encode("# Readme") },
]);
// zip is a Uint8Array: a valid archive with stored (uncompressed) entries.
```

### Number to words (English and Russian)

```js
import { numberToWords } from "@belun-app/tool-engines/convert/number-to-words-converter";

const r = numberToWords("1234.56", { currency: "usd" });
r.words;         // "one thousand two hundred thirty-four point five six"
r.currencyWords; // "one thousand two hundred thirty-four dollars and fifty-six cents"
r.cheque;        // "one thousand two hundred thirty-four dollars and 56/100"

numberToWords("21", { lang: "ru" }).words; // "двадцать один"
```

### Roman numerals

```js
import { arabicToRoman, romanToArabic } from "@belun-app/tool-engines/convert/roman-numeral-converter";

arabicToRoman(2024).roman; // "MMXXIV"
romanToArabic("mcmxcix").arabic; // 1999
romanToArabic("IIII").suggestion; // { roman: "IV", arabic: 4 }
```

### Unit converter

```js
import { convertUnits } from "@belun-app/tool-engines/convert/unit-converter";

const rows = convertUnits("length", "mi", 1);
rows.find((r) => r.unitId === "km").amount; // 1.609344
convertUnits("temperature", "c", 100).find((r) => r.unitId === "f").amount; // 212
```

### Errors

Results are plain objects, and invalid input does not throw. How a module reports a
problem differs from module to module, because each grew with its page: many return
`{ ok: false, error }` (often with a machine-readable `code`), some add an `error`
field next to the result, and a few return `null` or an empty list. Each module's exported
types document its behaviour.

## Runtime support

Every module runs in current browsers and in Node 20 or newer; none of them touches the DOM. CI runs the tests on Node 20, 22, 24, 26, and a smoke test imports every subpath from the built package in plain Node.

A few modules rely on standard globals:

- **Web Crypto** (`crypto.getRandomValues`, `crypto.subtle`; browsers and Node 20+): `random`, `dev/hash-generator`, `dev/text-encryption`, `dev/uuid-generator`, `pdf/pdf-lib`, `utility/password-strength-checker`, `utility/text-to-speech`
- **Intl.Segmenter** (browsers, Node 20+): `graphemes`, `dev/markdown-table-generator`, `pdf/docx-layout`, `text/word-frequency-counter`, `utility/word-cloud-count`

Modules that generate random values use `crypto.getRandomValues` with rejection sampling (no modulo bias). Each takes an optional `rng` (see `random`) for seeded or reproducible output. Without an `rng` and without Web Crypto they report the code `no-secure-random`: in the result object where the module returns one, otherwise by throwing `SecureRandomUnavailableError`.

Some modules are the logic half of a browser feature: the camera, microphone, gamepad and keyboard tests, the voice recorder and audio trimmer, the metronome and tone generator, and the image tools. They take plain values that a browser API produced (for example `MediaTrackSettings`, an array of audio samples or pixel sizes) and return plain values, so they run and test in Node too; capturing and drawing stay in your app.

## Modules

Import path: `@belun-app/tool-engines/<subpath>`. Descriptions are taken from each module's header
comment.

### Shared helpers

- [`bytes`](src/_bytes.ts) — Human-readable file sizes in English or Russian notation: "1.5 MB" / "1,5 МБ", "512 B" / "512 Б".
- [`graphemes`](src/_graphemes.ts) — Splits text into user-perceived characters (extended grapheme clusters), with Intl.Segmenter or a built-in fallback. *Uses Intl.Segmenter.*
- [`num`](src/_num.ts) — Locale-aware number formatting and parsing in English or Russian notation.
- [`plural`](src/_plural.ts) — Plural forms for EN and RU, on `Intl.PluralRules`.
- [`random`](src/_random.ts) — Unbiased random integers, floats, picks and shuffles over Web Crypto, with an optional injectable source for seeded or scripted runs. *Uses Web Crypto.*
- [`zip`](src/_zip.ts) — ZIP writer (stored / uncompressed).

### PDF

- [`pdf/bidi`](src/pdf/_bidi.ts) — The Unicode Bidirectional Algorithm (UAX #9): which way each character of a paragraph runs, and the order the characters of a line are drawn in.
- [`pdf/docx-fonts`](src/pdf/_docx-fonts.ts) — Which font a Word document's font becomes in the PDF.
- [`pdf/docx-layout`](src/pdf/_docx-layout.ts) — Lays out a document read by _docx-read.ts: line breaking by real advance widths, tab stops, justification, lists, tables with rows that split across pages, columns, footnotes,… *Uses Intl.Segmenter.*
- [`pdf/docx-pdf`](src/pdf/_docx-pdf.ts) — Writes laid-out pages as a PDF: real text with embedded font subsets and a Unicode map (so it can be selected, copied and searched), pictures, links, bookmarks and document…
- [`pdf/docx-read`](src/pdf/_docx-read.ts) — Reads a .docx into a document model with every property resolved: styles (based-on chains, toggles, table styles), numbering, theme fonts, sections, headers and footers,…
- [`pdf/docx-text`](src/pdf/_docx-text.ts) — The plain text of a Word document: a line per paragraph, table cells separated by tabs.
- [`pdf/docx`](src/pdf/_docx.ts) — Writes document blocks (see _pdf-blocks.ts) as a WordprocessingML package.
- [`pdf/jpeg-encoder`](src/pdf/_jpeg-encoder.ts) — Encodes RGBA pixels as a baseline JPEG of `quality` (1–100, the IJG scale).
- [`pdf/math-linear`](src/pdf/_math-linear.ts) — The linear notation of a formula: how an equation reads as one line of plain text.
- [`pdf/pdf-agl`](src/pdf/_pdf-agl.ts) — The Adobe Glyph List as data: the Unicode of each standard glyph name, for the font decoder (`_pdf-font-decode.ts`).
- [`pdf/pdf-arabic`](src/pdf/_pdf-arabic.ts) — Arabic text as letters, not as the shapes a page draws.
- [`pdf/pdf-asides`](src/pdf/_pdf-asides.ts) — Text that stands beside the page's text rather than in it: sideways lines (stamps, the printer's slug of US bills), and upright notes in the outer margin (the margin notes of…
- [`pdf/pdf-bidi`](src/pdf/_pdf-bidi.ts) — Right-to-left lines of a page in reading order.
- [`pdf/pdf-blocks`](src/pdf/_pdf-blocks.ts) — Turns the words, grids and pictures of PDF pages (see _pdf-page.ts) into document blocks: paragraphs that flow again, headings, lists, tables, columns, page headers and footers.
- [`pdf/pdf-ccitt`](src/pdf/_pdf-ccitt.ts) — Decodes CCITT fax data to packed rows of one bit a pixel, `ceil(columns / 8)` bytes a row, 1 for white unless /BlackIs1 is true (the PDF reading of a /DeviceGray sample).
- [`pdf/pdf-cid-collection`](src/pdf/_pdf-cid-collection.ts) — CJK composite fonts that give no ToUnicode map: their codes are read through the Adobe character collection their CIDs are of, which says what each CID is (PDF 32000-1, 9.10.2,…
- [`pdf/pdf-cmap`](src/pdf/_pdf-cmap.ts) — Reads a font's /ToUnicode CMap: which text each character code of the font stands for.
- [`pdf/pdf-cns1`](src/pdf/_pdf-cns1.ts) — The character of each CID of Adobe's Adobe-CNS1 character collection (Traditional Chinese, Supplement 7, CIDs 0–19178; 18786 of them have one): what a font's codes say when the…
- [`pdf/pdf-contents`](src/pdf/_pdf-contents.ts) — Contents lists: the entries of a table of contents (or of a list of tables, figures or appendices), each a title and the page it starts on.
- [`pdf/pdf-convert`](src/pdf/_pdf-convert.ts) — Layout-aware PDF → .docx conversion: reads pages, encodes pictures, lays out, writes.
- [`pdf/pdf-figures`](src/pdf/_pdf-figures.ts) — Figure zones and captions.
- [`pdf/pdf-filters`](src/pdf/_pdf-filters.ts) — Stream filters of PDF (ISO 32000-1, 7.4): the one place that undoes them.
- [`pdf/pdf-font-decode`](src/pdf/_pdf-font-decode.ts) — What text a character code of a PDF font stands for.
- [`pdf/pdf-font-family`](src/pdf/_pdf-font-family.ts) — The characters of TeX mathematics fonts whose programs do not name their glyphs, by the font's name: `FontDecoding.family` (_pdf-font-decode.ts), read before every other source.
- [`pdf/pdf-font-ink`](src/pdf/_pdf-font-ink.ts) — The ink of glyphs read from the font program a PDF embeds: for each code of a simple Type 1 (`FontFile`) or bare CFF (`FontFile3` /Type1C) font, and of a composite TrueType…
- [`pdf/pdf-font-names`](src/pdf/_pdf-font-names.ts) — Glyph name tables of the font formats a PDF embeds, as their specifications define them.
- [`pdf/pdf-font-program`](src/pdf/_pdf-font-program.ts) — Text read from a font program embedded in a PDF: for codes the PDF itself does not explain (no ToUnicode entry, no glyph name), the font often still knows which character a…
- [`pdf/pdf-font-pua`](src/pdf/_pdf-font-pua.ts) — Private-use values that a font family gives letters Unicode has, by the font's name: what they read as (`FontDecoding.pua`, _pdf-font-decode.ts).
- [`pdf/pdf-front`](src/pdf/_pdf-front.ts) — Front pages: covers, title pages and the like, pages that hold no run of text.
- [`pdf/pdf-gb1`](src/pdf/_pdf-gb1.ts) — The character of each CID of Adobe's Adobe-GB1 character collection (Simplified Chinese, Supplement 6, CIDs 0–30571; 30296 of them have one): what a font's codes say when the…
- [`pdf/pdf-geom`](src/pdf/_pdf-geom.ts) — Geometry of the PDF → Word reader: boxes, the boxes of text, and the tests made on them.
- [`pdf/pdf-headings`](src/pdf/_pdf-headings.ts) — Decides which paragraphs are headings and of which level.
- [`pdf/pdf-ids`](src/pdf/_pdf-ids.ts) — Stable identity of glyphs in the PDF → Word reader.
- [`pdf/pdf-inflate`](src/pdf/_pdf-inflate.ts) — zlib data (RFC 1950, DEFLATE of RFC 1951) inflated in JavaScript, for the Flate streams the platform's inflater refuses: a stream cut before its last block or its checksum, or…
- [`pdf/pdf-invariants`](src/pdf/_pdf-invariants.ts) — Invariants of the region layout of the PDF → Word reader.
- [`pdf/pdf-japan1`](src/pdf/_pdf-japan1.ts) — The character of each CID of Adobe's Adobe-Japan1 character collection (Supplement 7, CIDs 0–23059; 16257 of them have one): what a Japanese font's codes say when the PDF gives…
- [`pdf/pdf-jpx`](src/pdf/_pdf-jpx.ts) — Decodes a JPEG 2000 file or codestream (the data of a JPXDecode stream) to 8-bit samples, the components interleaved.
- [`pdf/pdf-korea1`](src/pdf/_pdf-korea1.ts) — The character of each CID of Adobe's Adobe-Korea1 character collection (Korean, Supplement 2, CIDs 0–18351; 17194 of them have one): what a font's codes say when the PDF gives…
- [`pdf/pdf-lattice`](src/pdf/_pdf-lattice.ts) — The lattice of a table zone: the columns and rows of a box of the page, each axis from its best evidence (drawn rules, the tags of a tagged PDF, white space), the cells on…
- [`pdf/pdf-lib`](src/pdf/_pdf-lib.ts) — Shared client-side PDF read/write core. *Uses Web Crypto.*
- [`pdf/pdf-line-numbers`](src/pdf/_pdf-line-numbers.ts) — Line numbers: the columns of rising integers printed beside the lines of bills, court papers and manuscripts.
- [`pdf/pdf-lines`](src/pdf/_pdf-lines.ts) — Lines of the regions of a page.
- [`pdf/pdf-math-lines`](src/pdf/_pdf-math-lines.ts) — Formulas among the lines of a region: `absorb` brings the parts of a stack (a numerator, a denominator, a root's sign, a big operator, an accent raised over its letter) into…
- [`pdf/pdf-math-parse`](src/pdf/_pdf-math-parse.ts) — The 2-D layout of a formula as a tree: `parseMath(words, bars)` on the words of one equation or atom, with the bars of its fractions, roots and overlines (_pdf-page.ts `findBars`).
- [`pdf/pdf-math-write`](src/pdf/_pdf-math-write.ts) — The two writers of a formula's tree: its linear text, in the notation `_docx-read.ts` reads Word equations in (`_math-linear.ts`, one function per structure for both), and…
- [`pdf/pdf-math-zones`](src/pdf/_pdf-math-zones.ts) — Displayed formulas: `mathZones` finds, among the lines of one region (after `absorb`), the formulas set off from the text, as zones of the region's flow, each cut into rows…
- [`pdf/pdf-math`](src/pdf/_pdf-math.ts) — Mathematics as an object of the PDF → Word reader: the evidence that a line holds a formula, and the objects a formula becomes.
- [`pdf/pdf-metrics`](src/pdf/_pdf-metrics.ts) — Robust measures of the text of a page and of a document: the scale against which the layout thresholds of the PDF → Word reader can be expressed.
- [`pdf/pdf-model`](src/pdf/_pdf-model.ts) — The page model of the PDF → Word layout: what the region segmenter (_pdf-segment.ts), the order graph (_pdf-order.ts) and the line builder (_pdf-lines.ts) work on, and what…
- [`pdf/pdf-mtpro2`](src/pdf/_pdf-mtpro2.ts) — The characters of the codes of MathTime Professional 2's math italic (MT2MIT, MT2MIS, MT2MIF), symbol (MT2SYT, MT2SYS, MT2SYF) and extension (MT2EXA) fonts.
- [`pdf/pdf-notes`](src/pdf/_pdf-notes.ts) — Finds footnotes: small text at the foot of a page that starts with a mark, and the same mark, raised, in the text above.
- [`pdf/pdf-ocr`](src/pdf/_pdf-ocr.ts) — Puts recognised text where it stands on a scanned page, so that the layout code can tell headings, lists and columns as it does on any other page, and finds the pictures of a scan.
- [`pdf/pdf-order`](src/pdf/_pdf-order.ts) — Reading order of the regions of a page: an explicit graph whose edges say "read A before B", sorted topologically.
- [`pdf/pdf-page-numbers`](src/pdf/_pdf-page-numbers.ts) — Page numbers as printed: decimal numbers and roman numerals, read and written.
- [`pdf/pdf-page`](src/pdf/_pdf-page.ts) — Reads the display list of a PDF page (see pdf-to-jpg.ts) as content rather than drawing: words on baselines, ruled table grids, pictures, vector drawings and underlines.
- [`pdf/pdf-sample`](src/pdf/_pdf-sample.ts) — A two-page sample PDF for trying the converter without a file of one's own: a title, running header and footer, hyphenated prose that continues on page 2, a bullet list, a…
- [`pdf/pdf-scripts`](src/pdf/_pdf-scripts.ts) — Raised and lowered text (footnote marks, exponents, chemical indices), found run by run before the page's lines are built: a script belongs to the line of the text it is set…
- [`pdf/pdf-segment`](src/pdf/_pdf-segment.ts) — Region segmenter of the PDF → Word layout: cuts the free text of a page into regions that are each read as one flow (a column, a title above columns, a panel beside them).
- [`pdf/pdf-tables`](src/pdf/_pdf-tables.ts) — Joins the parts of a table that runs over a page break.
- [`pdf/pdf-tags`](src/pdf/_pdf-tags.ts) — What a PDF says about its own structure: the tag tree of a tagged PDF (which text is a heading, a footnote, a cell of which table) and the bookmarks.
- [`pdf/pdf-walk`](src/pdf/_pdf-walk.ts) — Which ready region the order graph reads next: the walk of Docling's rule-based reading order (`docling/models/postprocessing/reading_order_rb.py`, MIT, Copyright The Docling…
- [`pdf/pdf-words`](src/pdf/_pdf-words.ts) — Glyphs of one line to words.
- [`pdf/pdf-zones`](src/pdf/_pdf-zones.ts) — Zones of the PDF → Word layout: the boxes of a page whose content is not running text, tables and figures.
- [`pdf/sfnt`](src/pdf/_sfnt.ts) — TrueType / OpenType font reading and subsetting, enough to measure text the way Word does (plain advance widths, no kerning) and to embed a font in a PDF.
- [`pdf/tex-encodings`](src/pdf/_tex-encodings.ts) — Built-in encodings of the Computer Modern fonts, for LaTeX PDFs whose Type 1 fonts carry neither a /ToUnicode map nor /Differences.
- [`pdf/tex-metrics`](src/pdf/_tex-metrics.ts) — Ink boxes of the glyphs of TeX's math extension font (CMEX7-10) and of the radical sign of its symbol font (CMSY5-10), as the AMS Type 1 versions of the Computer Modern fonts…
- [`pdf/xml`](src/pdf/_xml.ts) — A small XML reader for Office Open XML parts.
- [`pdf/add-page-numbers-to-pdf`](src/pdf/add-page-numbers-to-pdf.ts) — Client-side PDF page numberer.
- [`pdf/compress-pdf`](src/pdf/compress-pdf.ts) — Client-side PDF compressor.
- [`pdf/delete-pages-from-pdf`](src/pdf/delete-pages-from-pdf.ts) — Client-side PDF page remover.
- [`pdf/pdf-page-rotator`](src/pdf/pdf-page-rotator.ts) — Client-side PDF page rotator.
- [`pdf/pdf-splitter`](src/pdf/pdf-splitter.ts) — Client-side PDF splitter.
- [`pdf/pdf-to-jpg`](src/pdf/pdf-to-jpg.ts) — Interprets a PDF page's content stream as a display list for drawing the page on a canvas.
- [`pdf/pdf-to-word`](src/pdf/pdf-to-word.ts) — Client-side PDF → Word (.docx) converter.
- [`pdf/reorder-pdf-pages`](src/pdf/reorder-pdf-pages.ts) — Client-side PDF page reordering.
- [`pdf/sign-pdf`](src/pdf/sign-pdf.ts) — Client-side PDF signer.
- [`pdf/word-to-pdf`](src/pdf/word-to-pdf.ts) — Word (.docx) to PDF, entirely on the device.

### Files

- [`file/file-hash-checker`](src/file/file-hash-checker.ts) — Streaming MD5 / SHA-1 / SHA-256 checksums.
- [`file/invoice-generator`](src/file/invoice-generator.ts) — Invoice math + PDF plumbing for the client-side invoice generator.
- [`file/pdf-merger`](src/file/pdf-merger.ts) — Client-side PDF merger.

### Images

- [`image/exif-tiff`](src/image/_exif-tiff.ts) — Carries a photo's EXIF block (a TIFF structure, CIPA DC-008 / TIFF 6.0) over to a converted file: reads the few fields worth showing, rewrites the ones the conversion made…
- [`image/hevc`](src/image/_hevc.ts) — HEVC (H.265) still-picture decoder.
- [`image/jpeg-encoder`](src/image/_jpeg-encoder.ts) — Baseline JPEG encoder (ITU-T T.81), fed row by row.
- [`image/png-encoder`](src/image/_png-encoder.ts) — PNG writer pieces (ISO/IEC 15948), for images too large for one canvas.
- [`image/exif-metadata-remover`](src/image/exif-metadata-remover.ts) — Removes metadata from JPEG, PNG and WebP files without touching the compressed image data.
- [`image/heic-to-jpg-converter`](src/image/heic-to-jpg-converter.ts) — HEIC / HEIF reader and decoder.
- [`image/image-color-picker`](src/image/image-color-picker.ts) — Colour picking from image pixels: HEX, RGB, HSL, HSV and CMYK conversions, readable text colour on a swatch, and a dominant-colour palette by median cut.
- [`image/image-watermark-tool`](src/image/image-watermark-tool.ts) — Geometry for stamping a text or logo watermark onto a photo.
- [`image/meme-generator`](src/image/meme-generator.ts) — Meme caption layout: caption normalisation, greedy word wrapping to the image width and font sizing for the top and bottom text.
- [`image/merge-images`](src/image/merge-images.ts) — Layout maths for the Merge Images tool.
- [`image/online-signature`](src/image/online-signature.ts) — Turns freehand pen strokes into an SVG signature: stroke cleanup, smoothed path data, the bounding box and the SVG document.
- [`image/rotate-flip-image`](src/image/rotate-flip-image.ts) — Rotation and mirroring math for the Rotate / Flip Image tool.

### Text

- [`text/abbreviations`](src/text/_abbreviations.ts) — Shortened words for the sentence splitter (`_text-stats.ts`): whether the dot after one of them can be the end of a sentence.
- [`text/en-words`](src/text/_en-words.ts) — English additions to the en_US Hunspell dictionary: words it leaves out (the list it is made from dates from 2020 and has few words of computing and of the network), and the…
- [`text/essay-words`](src/text/_essay-words.ts) — The word count an essay is marked by: what most limits leave out (citations in the text, the reference list, appendices) is found in plain text, and every piece that was left…
- [`text/exam-words`](src/text/_exam-words.ts) — Word count by the rules of the Russian school exams, ЕГЭ and ОГЭ, which differ from what a word processor counts.
- [`text/figlet-fonts`](src/text/_figlet-fonts.ts) — Glyphs of nine FIGlet fonts from the FIGlet distribution (github.com/cmatsuoka/figlet, BSD 3-Clause licence, see THIRD_PARTY_NOTICES.md).
- [`text/hunspell`](src/text/_hunspell.ts) — Reads Hunspell .aff/.dic dictionaries and checks words against them, with affix stripping instead of expanding every word form.
- [`text/length-goal`](src/text/_length-goal.ts) — A length goal as people write it: "650" (no more than), "250-650", "250+" (at least), "2000 ±10%".
- [`text/markdown-entities`](src/text/_markdown-entities.ts) — HTML character references for the Markdown converter: every HTML 4 named entity plus &apos;, and decimal / hexadecimal references.
- [`text/markdown-inline`](src/text/_markdown-inline.ts) — Inline half of the Markdown converter: the CommonMark inline rules (code spans, emphasis by the delimiter-run algorithm, links and images with titles, reference links,…
- [`text/page-layout`](src/text/_page-layout.ts) — How many printed pages a text takes: the text is broken into lines with the real letter widths of the font, the way a word processor does it, instead of dividing the word count…
- [`text/ru-words`](src/text/_ru-words.ts) — Russian additions to the ru_RU Hunspell dictionary: words that appeared after it was last updated, and the intended spelling of misspellings the edit search gets wrong.
- [`text/speech-pace`](src/text/_speech-pace.ts) — Paces the words-to-minutes calculator and the word counter share.
- [`text/speech-script`](src/text/_speech-script.ts) — A speech script with everything that is not simply words: stage directions, cues with a length of their own, speaker labels, subtitle time codes, headings and figures.
- [`text/speech-voices`](src/text/_speech-voices.ts) — How long a synthetic voice takes over a text.
- [`text/spell-slips`](src/text/_spell-slips.ts) — What a spelling slip costs: the likelier the slip, the cheaper.
- [`text/spoken-english`](src/text/_spoken-english.ts) — English text the way it is said: "$48.6 million" is one word and a half on paper and six out loud.
- [`text/spoken-russian`](src/text/_spoken-russian.ts) — Russian text the way it is said: «48,6 млн ₽» is three pieces on paper and seven words out loud.
- [`text/stop-words`](src/text/_stop-words.ts) — English + Russian function words, shared by the keyword-density checker, the word-frequency counter and the word-cloud generator.
- [`text/syllables`](src/text/_syllables.ts) — Syllables of a word, shared by the word counter and the readability checker.
- [`text/text-encoding`](src/text/_text-encoding.ts) — Decoding of a plain-text file that says nothing about its encoding.
- [`text/text-picture`](src/text/_text-picture.ts) — Text as a picture reflected in a mirror, top to bottom or turned 180°, at a physical size: layout in millimetres, SVG markup, the transform matrix and a PNG density patch.
- [`text/text-rules`](src/text/_text-rules.ts) — Mistakes a dictionary cannot see, found by rules: -тся/-ться, joined, hyphenated and separate spelling, set phrases, the surest commas (Russian), and spacing, doubled words,…
- [`text/text-stats`](src/text/_text-stats.ts) — Counting rules shared by the word counter and the character counter, so the two tools print the same totals for the same text.
- [`text/text-volume`](src/text/_text-volume.ts) — Converts the volume of a text between characters, words, pages and sentences with averages measured on a corpus ("1500 characters is about 228 words").
- [`text/unique-words`](src/text/_unique-words.ts) — The list of different words in a text, with optional merging of word forms, and a measure of lexical diversity that does not depend on the length of the text.
- [`text/whitespace-extras`](src/text/_whitespace-extras.ts) — The parts of the whitespace remover that are not on/off rules: invisible characters that are not spaces, indentation, a substitute for the spaces, and the guess at what was pasted.
- [`text/word-frequency`](src/text/_word-frequency.ts) — Word-frequency lists for ranking spelling suggestions: how common a dictionary word is, as a band from 0 (the commonest) up, each band half as frequent as the one before.
- [`text/ai-text-cleaner`](src/text/ai-text-cleaner.ts) — Cleans text pasted from AI chat tools: rewrites dashes and quotes, removes zero-width characters, odd spaces, Markdown bold markers and emoji, and tidies whitespace.
- [`text/character-counter`](src/text/character-counter.ts) — Character statistics of a text: with and without spaces, user-perceived characters, letters by script, digits, spaces, lines, and SMS encoding and segments.
- [`text/fancy-text-generator`](src/text/fancy-text-generator.ts) — Plain text -> Unicode "fancy" text.
- [`text/find-and-replace-text`](src/text/find-and-replace-text.ts) — Find and replace in text by plain string or regular expression, with case-sensitive, whole-word, first-match-only and case-preserving options, and a list mode that replaces…
- [`text/grammar-checker`](src/text/grammar-checker.ts) — Rule-based checks for English text: repeated words, "a" versus "an" by the next word's sound, a lowercase pronoun "i", multiple spaces, and no space after punctuation.
- [`text/lorem-ipsum-generator`](src/text/lorem-ipsum-generator.ts) — Placeholder text in Latin (lorem ipsum) or Russian («рыба»): an exact number of paragraphs, sentences, words, characters or list items, as plain text or HTML.
- [`text/markdown-to-html`](src/text/markdown-to-html.ts) — Markdown to HTML: a CommonMark 0.31 parser (block structure by the reference two-phase algorithm: nested lists and quotes, lazy lines, setext and ATX headings, fenced and…
- [`text/plagiarism-checker`](src/text/plagiarism-checker.ts) — Text-against-text comparison: which passages of one text appear word for word in the other.
- [`text/readability-checker`](src/text/readability-checker.ts) — Readability of English or Russian text: Flesch Reading Ease and grade level (Oborneva's coefficients for Russian), the English grade formulas (Gunning Fog, SMOG, Coleman–Liau,…
- [`text/remove-line-breaks`](src/text/remove-line-breaks.ts) — Removes hard line breaks from text: all of them, or only inside paragraphs (a blank line ends a paragraph).
- [`text/spell-checker`](src/text/spell-checker.ts) — Spell checking for English and Russian against Hunspell dictionaries that the caller supplies as text; no dictionary is bundled.
- [`text/text-case-converter`](src/text/text-case-converter.ts) — Changes the case of text.
- [`text/text-diff`](src/text/text-diff.ts) — Line diff of two texts (Myers' O(ND) algorithm in linear space), with the changed words marked inside each pair of changed lines, line numbers on both sides, and options to…
- [`text/text-line-sorter`](src/text/text-line-sorter.ts) — Sorts the lines of a text alphabetically (by the alphabet of a chosen language), in natural order (file2 before file10), by length, by the first number in each line, at random,…
- [`text/text-repeater`](src/text/text-repeater.ts) — Repeats a text a given number of times, or until the result has an exact length, with a separator, optional numbering and escape sequences, within a maximum count and output size.
- [`text/text-reverser`](src/text/text-reverser.ts) — Reverses text letter by letter, by word order, by line or within each word, mirrors it or turns it upside down (Latin and Cyrillic), reads such text back, and checks for…
- [`text/text-to-ascii-art-generator`](src/text/text-to-ascii-art-generator.ts) — Text → ASCII art banners.
- [`text/whitespace-remover`](src/text/whitespace-remover.ts) — Whitespace cleanup: collapses spaces, trims lines, removes or collapses empty lines, converts tabs, normalises Unicode spaces and fixes spacing around punctuation.
- [`text/word-counter`](src/text/word-counter.ts) — Word, character, sentence and paragraph counts of a text, with reading and speaking time and progress towards a word target.
- [`text/word-frequency-counter`](src/text/word-frequency-counter.ts) — Word and phrase frequency list of a text: counts and shares, an optional stop-word filter, word forms merged through a dictionary, CSV export, the share of function words… *Uses Intl.Segmenter.*
- [`text/words-to-minutes-calculator`](src/text/words-to-minutes-calculator.ts) — Speaking time of a script from its word count at a slow, average or fast pace, or the number of words that fit a given time.

### Developer

- [`dev/html-entities`](src/dev/_html-entities.ts) — The WHATWG HTML standard's named character references, compacted for the entity encoder.
- [`dev/base64`](src/dev/base64.ts) — Base64 (RFC 4648) encoding and decoding of text and bytes.
- [`dev/chmod-calculator`](src/dev/chmod-calculator.ts) — chmod calculator engine.
- [`dev/color-contrast-checker`](src/dev/color-contrast-checker.ts) — WCAG 2 contrast ratio between two colours, with the AA and AAA verdicts for normal and large text and the 3:1 non-text check.
- [`dev/color-converter`](src/dev/color-converter.ts) — Parses a colour written as HEX, RGB, HSL or HSV and returns it in all four notations.
- [`dev/color-palette-generator`](src/dev/color-palette-generator.ts) — Colour palettes from one base colour by the colour-wheel schemes, with a tint and shade scale for every palette colour and export as CSS, SCSS, JSON or a Tailwind v4 theme.
- [`dev/credit-card-validator`](src/dev/credit-card-validator.ts) — Credit card number validation.
- [`dev/cron-expression-generator`](src/dev/cron-expression-generator.ts) — Parse a 5-field cron expression (or a @macro), returning a localized plain-language description and the next upcoming run times in local time.
- [`dev/css-border-radius-generator`](src/dev/css-border-radius-generator.ts) — Build a CSS border-radius value from four corner radii, collapsing to the shortest shorthand (the same top-left-first rules as margin/padding).
- [`dev/css-box-shadow-generator`](src/dev/css-box-shadow-generator.ts) — Build a CSS box-shadow value from one or more shadow layers.
- [`dev/css-flexbox-generator`](src/dev/css-flexbox-generator.ts) — CSS flexbox code generation: container and per-item rules, matching HTML, notes about declarations that cannot do anything, starting layouts, and the share-link format.
- [`dev/css-gradient-generator`](src/dev/css-gradient-generator.ts) — Build a CSS gradient string from a set of color stops and options.
- [`dev/css-grid-generator`](src/dev/css-grid-generator.ts) — CSS Grid code generation: a fixed grid with named areas, or a responsive auto-fit / auto-fill grid of cards.
- [`dev/css-minifier`](src/dev/css-minifier.ts) — Minifies CSS: drops comments and redundant whitespace and the last semicolon of each block, copies string literals verbatim, and reports the size saving.
- [`dev/cubic-bezier-easing-generator`](src/dev/cubic-bezier-easing-generator.ts) — Build a CSS cubic-bezier() timing function from two control points.
- [`dev/dns-lookup`](src/dev/dns-lookup.ts) — DNS lookup, the browser side: turns what a visitor types or pastes into the name sent to the lookup API, and formats parts of its answer.
- [`dev/favicon-generator`](src/dev/favicon-generator.ts) — Favicon generator core — pure byte/string assembly, no DOM.
- [`dev/hash-generator`](src/dev/hash-generator.ts) — MD5, SHA-1, SHA-256 and SHA-512 hex digests of UTF-8 text: MD5 is implemented here, the SHA family uses Web Crypto. *Uses Web Crypto.*
- [`dev/html-entity-encoder`](src/dev/html-entity-encoder.ts) — Escape a string for safe embedding in HTML.
- [`dev/html-formatter`](src/dev/html-formatter.ts) — Pretty-prints and minifies HTML with a small tokenizer that keeps the contents of pre, textarea, script and style as written and warns about unclosed and stray tags.
- [`dev/image-to-base64`](src/dev/image-to-base64.ts) — Builds data URI, CSS and HTML snippets for a Base64-encoded image and computes the size overhead of the encoding.
- [`dev/ip-subnet-calculator`](src/dev/ip-subnet-calculator.ts) — IPv4 subnet calculator.
- [`dev/json-formatter`](src/dev/json-formatter.ts) — JSON pretty-printer, minifier and validator that never changes the data.
- [`dev/jwt-decoder`](src/dev/jwt-decoder.ts) — Decode a JSON Web Token without verifying its signature.
- [`dev/markdown-table-generator`](src/dev/markdown-table-generator.ts) — Markdown table generation and parsing. *Uses Intl.Segmenter.*
- [`dev/number-base-converter`](src/dev/number-base-converter.ts) — Reads a whole non-negative number written in `fromBase` and returns it in all four bases, exactly (BigInt), up to MAX_BITS bits.
- [`dev/px-to-rem-converter`](src/dev/px-to-rem-converter.ts) — One length in every unit.
- [`dev/regex-tester`](src/dev/regex-tester.ts) — Runs a JavaScript regular expression against a text the way the browser does: lists the matches with their positions and every capture group (numbered and named, with…
- [`dev/sql-formatter`](src/dev/sql-formatter.ts) — Client-side SQL formatter and minifier.
- [`dev/text-encryption`](src/dev/text-encryption.ts) — Password-based text encryption using AES-256-GCM with PBKDF2-HMAC-SHA256 key derivation, built on the Web Crypto API. *Uses Web Crypto.*
- [`dev/text-to-binary`](src/dev/text-to-binary.ts) — Converts text to binary and back.
- [`dev/text-to-hex-converter`](src/dev/text-to-hex-converter.ts) — Converts text to hexadecimal bytes and back.
- [`dev/timestamp-converter`](src/dev/timestamp-converter.ts) — Unix timestamp ⇄ date.
- [`dev/url-encoder`](src/dev/url-encoder.ts) — URL percent-encoding and decoding.
- [`dev/uuid-generator`](src/dev/uuid-generator.ts) — UUIDs of version 4 (random) and version 7 (Unix time in milliseconds first, then random bits), as in RFC 9562, in batches of up to MAX_UUIDS, from cryptographically random bytes. *Uses Web Crypto.*
- [`dev/xml-formatter`](src/dev/xml-formatter.ts) — XML formatter: a well-formedness checker for XML 1.0 (with the namespace prefix check as a warning), a pretty-printer and a minifier built on the same parse, and the byte-level…

### Math and calculators

- [`math/triangle-angle`](src/math/_triangle-angle.ts) — Angles for the triangle calculator: reading what people type (decimal degrees, degrees and minutes, radians, fractions of π, a cosine or a tangent) and printing degrees back in…
- [`math/triangle-exact`](src/math/_triangle-exact.ts) — Exact square-root answers for the triangle calculator: 12√5 instead of 26.83.
- [`math/triangle-geometry`](src/math/_triangle-geometry.ts) — Points and lines of a solved triangle: what the drawing needs.
- [`math/triangle-number`](src/math/_triangle-number.ts) — Lengths as they are written in a problem: 3.5, 3/4, 1 1/2, √2, 5√3, √3/2, 3 cm.
- [`math/triangle-steps`](src/math/_triangle-steps.ts) — A written solution for a triangle: given / steps / answer, with the user's own numbers substituted into every formula.
- [`math/work-calendar`](src/math/_work-calendar.ts) — Calendar dates as UTC midnights, and working days under three calendars:
- [`math/age-calculator`](src/math/age-calculator.ts) — Age from a date of birth to a reference date, on calendar dates only (no time, no time zone).
- [`math/aspect-ratio-calculator`](src/math/aspect-ratio-calculator.ts) — Aspect ratio arithmetic: reduces a width and height to a ratio, solves a missing dimension, names the closest standard format, reads a format typed as text ("16 на 9",…
- [`math/bmi-calculator`](src/math/bmi-calculator.ts) — Body mass index from weight and height: the value, its adult class (WHO, or the lower thresholds NICE uses for people of Asian, Middle Eastern and Black family background), the…
- [`math/body-fat-calculator`](src/math/body-fat-calculator.ts) — Body fat percentage by the US Navy tape method, with the Deurenberg BMI-based estimate for comparison and a category for the person's sex.
- [`math/burn-rate-calculator`](src/math/burn-rate-calculator.ts) — Burn rate and cash runway: gross and net burn, months of runway, the month revenue catches up with spend, and what it takes to reach a target runway.
- [`math/calorie-calculator`](src/math/calorie-calculator.ts) — Daily calorie needs of an adult: resting energy (BMR) by the Mifflin-St Jeor, revised Harris-Benedict or Katch-McArdle equation, daily needs (TDEE) for an activity level,…
- [`math/compound-interest-calculator`](src/math/compound-interest-calculator.ts) — Calculate compound growth of an investment or savings balance.
- [`math/date-calculator`](src/math/date-calculator.ts) — Adds or subtracts a years/months/weeks/days offset from a date.
- [`math/days-between-dates-calculator`](src/math/days-between-dates-calculator.ts) — Days between two dates, also as weeks, months and years plus days, with the number of working days and days off under a holiday calendar (plain Mon–Fri week, US federal…
- [`math/discount-calculator`](src/math/discount-calculator.ts) — Discount arithmetic: the sale price from a price and one or two percentages off, the percentage from an old and a new price, and the price before a discount from the sale price.
- [`math/fraction-calculator`](src/math/fraction-calculator.ts) — Apply an arithmetic operation to two fraction strings.
- [`math/gpa-calculator`](src/math/gpa-calculator.ts) — Grade point average from course grades and credit hours on the 4.0 or 4.3 scale, with honors and AP/IB weighting, cumulative GPA and US letter-grade conversions.
- [`math/grade-calculator`](src/math/grade-calculator.ts) — Test grade from the number of questions and the number missed, with grading scales, an optional curve, a full grade chart and the score needed for each letter.
- [`math/loan-calculator`](src/math/loan-calculator.ts) — Fixed-rate loan: annuity (equal payments) or differentiated (equal principal, declining payments), with optional extra payments that shorten the term or lower the payment.
- [`math/mortgage-calculator`](src/math/mortgage-calculator.ts) — Fixed-rate mortgage from home price, down payment, rate and term: the loan schedule of `math/loan-calculator` (equal or declining payments, extra payments that shorten the term…
- [`math/ovulation-calculator`](src/math/ovulation-calculator.ts) — Project ovulation and fertile windows forward from one known period date.
- [`math/pace-calculator`](src/math/pace-calculator.ts) — Running pace calculator: solves for pace, time or distance from the other two, in kilometres or miles, with split times (even or negative split), finish times for the standard…
- [`math/percentage-calculator`](src/math/percentage-calculator.ts) — Percentage calculations, the six tasks people search for:
- [`math/pregnancy-due-date-calculator`](src/math/pregnancy-due-date-calculator.ts) — Estimate a due date and the current stage of a pregnancy.
- [`math/salary-to-hourly-calculator`](src/math/salary-to-hourly-calculator.ts) — Converts pay between hourly, daily, weekly, biweekly, semi-monthly, monthly, quarterly and annual amounts, from hours and days worked per week and days off.
- [`math/sales-tax-calculator`](src/math/sales-tax-calculator.ts) — Sales tax both ways: the tax and total from a pre-tax price and rate, or the pre-tax price and tax contained in a total.
- [`math/scientific-calculator`](src/math/scientific-calculator.ts) — Evaluates calculator expressions with its own parser (no eval): arithmetic, percent, powers, factorials, combinations, constants, trigonometry in degrees or radians, angles in…
- [`math/sleep-calculator`](src/math/sleep-calculator.ts) — Sleep-cycle arithmetic.
- [`math/square-footage-calculator`](src/math/square-footage-calculator.ts) — Square footage for rooms and plots: five shapes, mixed input units, a project total across any number of rooms, and a materials estimate with a waste allowance.
- [`math/statistics-calculator`](src/math/statistics-calculator.ts) — Descriptive statistics of a list of numbers: count, sum, mean, median, mode, range, variance and standard deviation, quartiles, interquartile range, outliers, standard error of…
- [`math/time-card-calculator`](src/math/time-card-calculator.ts) — Weekly time card maths: punch pairs per day, unpaid breaks, punch rounding, and the two-tier overtime rule (daily threshold first, then weekly).
- [`math/time-duration-calculator`](src/math/time-duration-calculator.ts) — Time arithmetic: the duration between two clock times (on the same day, overnight or several days apart), shifting a time by hours and minutes, and adding or subtracting…
- [`math/tip-calculator`](src/math/tip-calculator.ts) — Tip and total for a bill, split between people, with optional round-up and tipping on the amount before tax.
- [`math/triangle`](src/math/triangle.ts) — Solves a triangle from three known sides and angles (SSS, SAS, ASA, AAS, or SSA with its ambiguous case), or a right triangle from two sides.

### Converters

- [`convert/ru-numerals`](src/convert/_ru-numerals.ts) — Russian numerals in all six cases: cardinals with gender and unit agreement, decimals as «целых / десятых», masculine ordinals, and the way back from words to digits.
- [`convert/base64-to-image`](src/convert/base64-to-image.ts) — Turn a pasted Base64 string or data URI into an image-ready result.
- [`convert/csv-to-json-converter`](src/convert/csv-to-json-converter.ts) — Converts CSV to JSON: RFC 4180 quoting, delimiter auto-detection (comma, semicolon, tab, pipe, an Excel "sep=" line), a header row as object keys, number and boolean typing…
- [`convert/currency-converter`](src/convert/currency-converter.ts) — Currency conversion on a chosen date: which public rate table to ask for a date, how to read the three table shapes, which codes were real currencies on that date (withdrawn…
- [`convert/html-to-markdown`](src/convert/html-to-markdown.ts) — Converts HTML to Markdown (CommonMark plus GitHub tables, strikethrough and task lists) with a small built-in parser: headings, paragraphs, emphasis, strikethrough, code,…
- [`convert/image-to-pdf`](src/convert/image-to-pdf.ts) — Client-side Image → PDF builder.
- [`convert/json-to-csv-converter`](src/convert/json-to-csv-converter.ts) — Converts JSON to CSV: an array of objects, one object, an API response that wraps the records in a property ({"data": [...]}) or JSON Lines (one object per line).
- [`convert/json-to-yaml-converter`](src/convert/json-to-yaml-converter.ts) — Converts JSON to YAML and YAML back to JSON.
- [`convert/morse-code-translator`](src/convert/morse-code-translator.ts) — Translates text to and from Morse code, with the International (Latin), Russian and Ukrainian alphabets, digits, both punctuation systems and service signals; detects whether…
- [`convert/number-to-words-converter`](src/convert/number-to-words-converter.ts) — Number → words converter for cheques, contracts, and invoices.
- [`convert/roman-numeral-converter`](src/convert/roman-numeral-converter.ts) — Roman numeral converter — standard additive/subtractive notation, 1 to 3999, and with the `vinculum` option (a bar over a letter multiplies it by 1000) up to 3,999,999.
- [`convert/svg-to-png-converter`](src/convert/svg-to-png-converter.ts) — Prepares an SVG for rendering to PNG: checks the markup, reads its size from width, height or viewBox, and computes the output size; the caller draws it on a canvas.
- [`convert/unit-converter`](src/convert/unit-converter.ts) — Converts a value between units of one category (length, weight, temperature, volume, area, speed, time, data size, pressure, energy, power) and returns the amount in every unit…
- [`convert/url-slug-generator`](src/convert/url-slug-generator.ts) — Turns any text into a URL slug.

### Utilities

- [`utility/barcode-ai`](src/utility/_barcode-ai.ts) — GS1 application identifiers, one per line: "AI format TITLE".
- [`utility/barcode-bulk`](src/utility/_barcode-bulk.ts) — Many barcodes at once: lists, sequences, random numbers, label sheets and a vector PDF.
- [`utility/barcode-csv`](src/utility/_barcode-csv.ts) — Tables of values for many barcodes: quoted CSV cells, column names, files made by this tool.
- [`utility/barcode-decode`](src/utility/_barcode-decode.ts) — Reads linear barcodes back from pixels: one scan line at a time, both directions, then rows and columns of a whole picture.
- [`utility/barcode-draw`](src/utility/_barcode-draw.ts) — Draws an encoded barcode: bars and text on a grid of whole dots (screen pixels or printer dots), as SVG, with the print sizes GS1 asks for and an estimate of how a red-light…
- [`utility/barcode-gs1`](src/utility/_barcode-gs1.ts) — GS1 numbers: check digits, the GTIN family (EAN, UPC, ISBN), prefixes, random-weight labels and GS1-128 element strings.
- [`utility/barcode-tables`](src/utility/_barcode-tables.ts) — Bar patterns of the symbologies, as data.
- [`utility/emoji-data`](src/utility/_emoji-data.ts) — The emoji catalogue of the emoji picker: every fully-qualified emoji of Unicode's emoji-test.txt 18.0 with the English and Russian names and keywords of the CLDR 49.1…
- [`utility/password-dict`](src/utility/_password-dict.ts) — Built-in word lists for the password strength estimator, hand-picked and small enough to ship with the page.
- [`utility/password-match`](src/utility/_password-match.ts) — Pattern matchers for the password strength estimator, after the zxcvbn model (Wheeler, USENIX Security 2016): every substring that looks like something an attacker would try…
- [`utility/pomodoro-core`](src/utility/_pomodoro-core.ts) — Pomodoro timer state machine: phase lengths, the move from work to a short or long break after a set number of sessions, and a run that is settled from the system clock, so a…
- [`utility/pomodoro-log`](src/utility/_pomodoro-log.ts) — What the Pomodoro timer keeps between visits: settings, the task list and a log with one record per day.
- [`utility/pomodoro-plan`](src/utility/_pomodoro-plan.ts) — Pomodoro timetables: which session and which break falls at what time, for a number of sessions or up to a deadline, plus the calendar file of such a timetable.
- [`utility/screen-data`](src/utility/_screen-data.ts) — Reference data of the screen-resolution tool: named resolutions, panel sizes a rounded reading may belong to, and Apple screens by their size in points.
- [`utility/timezone-cities`](src/utility/_timezone-cities.ts) — Cities for the time zone converter: the IANA zone each one keeps, its English and Russian name, the ISO country code and the common abbreviations of the zone ([standard,…
- [`utility/typing-norms`](src/utility/_typing-norms.ts) — Typing speed norms computed from the open data of Dhakal, Feit, Kristensson and Oulasvirta, "Observations on Typing from 136 Million Keystrokes" (CHI 2018,…
- [`utility/typing-texts`](src/utility/_typing-texts.ts) — Passages for the connected-text mode of the typing test.
- [`utility/ua-bots`](src/utility/_ua-bots.ts) — Crawlers and fetchers the tool can name, with what their owners publish about them.
- [`utility/ua-checks`](src/utility/_ua-checks.ts) — Compares the string with everything else the browser says about itself.
- [`utility/ua-explain`](src/utility/_ua-explain.ts) — Every part of a user agent, in order, with its meaning.
- [`utility/ua-list`](src/utility/_ua-list.ts) — Parses every line, folds equal strings together, most frequent first.
- [`utility/ua-parse`](src/utility/_ua-parse.ts) — Parses a User-Agent string into browser, engine, operating system and device type, and refines it with User-Agent Client Hints where the string is frozen.
- [`utility/ua-strings`](src/utility/_ua-strings.ts) — The strings current browsers send, built from each vendor's documented format and the stable version of the day.
- [`utility/wheel-list`](src/utility/_wheel-list.ts) — The text side of the wheel: one entry per line, an optional chance at the end of the line, and the edits a spin makes to that text (drop a line, use up one prize, bring lines…
- [`utility/wheel-odds`](src/utility/_wheel-odds.ts) — Odds behind the wheel: weighted draws, knockout rounds and the numbers quoted around them.
- [`utility/wheel-templates`](src/utility/_wheel-templates.ts) — Ready-made wheels, EN and RU.
- [`utility/word-cloud-color`](src/utility/_word-cloud-color.ts) — Colours of a word cloud: the palettes, and the correction that keeps every word readable on the chosen background.
- [`utility/word-cloud-count`](src/utility/_word-cloud-count.ts) — What goes into a word cloud and how often: the words of a text, its repeated phrases, whole lines (survey answers), or a ready list of words with numbers. *Uses Intl.Segmenter.*
- [`utility/word-cloud-forms`](src/utility/_word-cloud-forms.ts) — Joining the forms of one word: English plurals by rule, any form with a dictionary.
- [`utility/word-cloud-layout`](src/utility/_word-cloud-layout.ts) — Placing the words: biggest first, on a spiral from the centre of the frame or of a shape, without overlaps.
- [`utility/word-cloud-list`](src/utility/_word-cloud-list.ts) — Reading a list of words with numbers, as it comes out of a spreadsheet or is typed by hand: `coffee, 12`, `coffee<TAB>12`, `coffee: 12`, `coffee (12)`, `12 x coffee` (also with…
- [`utility/word-cloud-outline`](src/utility/_word-cloud-outline.ts) — Letters as outlines: the edge of drawn text (marching squares on its opacity), so that an SVG looks the same on a computer without the font.
- [`utility/word-cloud-shapes`](src/utility/_word-cloud-shapes.ts) — Shapes a word cloud can fill: outlines as polygons in a unit box, and a mask that tells in constant time whether a rectangle lies inside the shape (a summed-area table).
- [`utility/word-cloud-stop-words`](src/utility/_word-cloud-stop-words.ts) — Function words the word cloud leaves out, by language, and a guess at the language of a text.
- [`utility/barcode-generator`](src/utility/barcode-generator.ts) — Encodes 14 barcode formats as bar patterns (Code 128, GS1-128, EAN, UPC, ISBN, ITF, Code 39, Code 93, Codabar, MSI, Pharmacode), checking lengths, characters and check digits.
- [`utility/chess-clock`](src/utility/chess-clock.ts) — Chess clock engine — a pure, deterministic state machine.
- [`utility/click-speed-test`](src/utility/click-speed-test.ts) — Click speed test scoring: clicks per second over a run and the speed tier it falls into.
- [`utility/coin-flip`](src/utility/coin-flip.ts) — Fair coin flips: single flips, batches, best-of-N matches, a running tally that keeps the current and the longest run, and the exact chance of a run of a given length in n flips.
- [`utility/dice-roller`](src/utility/dice-roller.ts) — Fair dice rolls (d4 to d20 or any number of sides) and statistics over a roll history.
- [`utility/emoji-picker`](src/utility/emoji-picker.ts) — Searchable emoji catalogue: every fully-qualified emoji of the Unicode emoji list (without the skin-tone variants, which are applied on request), grouped as Unicode groups…
- [`utility/password-strength-checker`](src/utility/password-strength-checker.ts) — Estimates how many guesses a password takes to crack, the way cracking tools actually work: common passwords and words first (with capitals, look-alike symbols, reversals,… *Uses Web Crypto.*
- [`utility/pomodoro-timer`](src/utility/pomodoro-timer.ts) — Pomodoro timer engine: the state machine of a run (`_pomodoro-core.ts`), timetables and calendar files (`_pomodoro-plan.ts`), settings, tasks and the daily log…
- [`utility/qr-code-generator`](src/utility/qr-code-generator.ts) — QR code encoder (ISO/IEC 18004), versions 1-40, error correction levels L, M, Q and H, byte mode with UTF-8 text.
- [`utility/random-name-picker`](src/utility/random-name-picker.ts) — Fair random draws from a list of names: winners (no repeats), giveaway clean-up (one entry per person) and a Secret Santa draw with private per-person links.
- [`utility/random-number-generator`](src/utility/random-number-generator.ts) — Random numbers in an inclusive range: whole numbers or numbers with up to six decimal places, optionally unique, sorted and with some values or ranges excluded.
- [`utility/random-password-generator`](src/utility/random-password-generator.ts) — Random passwords from selected character classes, drawn without modulo bias, with at least one character of every selected class, and an exact entropy estimate.
- [`utility/speech-to-text`](src/utility/speech-to-text.ts) — Transcript assembly and formatting for the Speech to Text tool.
- [`utility/spin-the-wheel`](src/utility/spin-the-wheel.ts) — Geometry, fair winner selection and share-link encoding for a spinning prize wheel.
- [`utility/stopwatch-timer`](src/utility/stopwatch-timer.ts) — Stopwatch and timer arithmetic: time formatting, lap splits, pace and export, the repeating signal, saved state, links to a countdown, hand-timing rules, and countdown alarm…
- [`utility/text-to-speech`](src/utility/text-to-speech.ts) — Text-to-speech helpers. *Uses Web Crypto.*
- [`utility/timezone-converter`](src/utility/timezone-converter.ts) — Converts a time between time zones with Intl, daylight saving time included: city search (names in English and Russian, abbreviations, UTC±N and МСК±N), a wall time read in a…
- [`utility/typing-speed-test`](src/utility/typing-speed-test.ts) — Typing speed test logic: random English or Russian word lists, per-character comparison of typed words, and net and raw words per minute with accuracy.
- [`utility/what-is-my-screen-resolution`](src/utility/what-is-my-screen-resolution.ts) — Describes a screen from its size and device pixel ratio: physical resolution, aspect ratio, marketing name and estimated browser zoom.
- [`utility/what-is-my-user-agent`](src/utility/what-is-my-user-agent.ts) — User-agent tool: parsing, Client Hints, explanation, crawlers, lists and reference strings.
- [`utility/word-cloud-generator`](src/utility/word-cloud-generator.ts) — Word cloud from a text: what to count (words, phrases, whole answers, a ready list), and a layout that places the words on a spiral, biggest first, without overlaps.

### SEO

- [`seo/punycode`](src/seo/_punycode.ts) — Punycode decoding (RFC 3492) for showing a host the way people read it: the URL parser turns пример.рф into xn--e1afmkfd.xn--p1ai, and Google shows the Unicode name.
- [`seo/robots-match`](src/seo/_robots-match.ts) — Answers "may this crawler fetch this URL?" from the text of a robots.txt file, the way Google, Bing and Yandex document it (RFC 9309): the most specific User-agent group wins,…
- [`seo/sitemap-crawler`](src/seo/_sitemap-crawler.ts) — The crawler the page offers for download: one Node.js file with no dependencies that walks a live site and writes sitemap.xml next to itself.
- [`seo/sitemap-import`](src/seo/_sitemap-import.ts) — Turns whatever the site owner already has into list lines for the generator: an existing sitemap, a crawler's CSV export, the HTML of a page with links, or the files of a…
- [`seo/sitemap-xml`](src/seo/_sitemap-xml.ts) — Reads a sitemap file the way a strict parser would and reports every problem with its line number, but keeps going after an error so that the addresses can still be recovered.
- [`seo/utm-bulk`](src/seo/_utm-bulk.ts) — Tags many links at once from a pasted list or spreadsheet, and compares the values across the list: spellings that an analytics report would show as separate rows.
- [`seo/utm-channels`](src/seo/_utm-channels.ts) — Predicts the GA4 default channel group of a campaign link.
- [`seo/utm-core`](src/seo/_utm-core.ts) — UTM parameters of a campaign URL: the nine names GA4 reads, encoding that leaves ad-platform placeholders intact, and the URL assembly itself.
- [`seo/utm-lint`](src/seo/_utm-lint.ts) — Finds mistakes in UTM values (before a link is published) and in a finished tagged link, and repairs what can be repaired without guessing the author's intent.
- [`seo/utm-platforms`](src/seo/_utm-platforms.ts) — Ready-made UTM sets: one per ad platform with that platform's own click-time placeholders, and one per place where a link is published by hand.
- [`seo/utm-sources`](src/seo/_utm-sources.ts) — Google's list of sources and source categories, copied entry by entry: the sites GA4 counts as search, social, video and shopping when it picks a default channel group.
- [`seo/keyword-density-checker`](src/seo/keyword-density-checker.ts) — Keyword density of a text: the most frequent one-, two- and three-word phrases with their share of the text, and how often given target keywords occur.
- [`seo/meta-tag-generator`](src/seo/meta-tag-generator.ts) — Builds the HTML meta tags of a page (title, description, robots, canonical, Open Graph and Twitter / X Card) and a Google snippet preview measured in pixels.
- [`seo/robots-txt-generator`](src/seo/robots-txt-generator.ts) — Builds a robots.txt file from allow and disallow rules, a crawl delay, Yandex Clean-param rules, groups for single crawlers, sitemap URLs and bots to block (AI crawlers among…
- [`seo/serp-snippet-preview`](src/seo/serp-snippet-preview.ts) — SERP snippet preview.
- [`seo/utm-campaign-url-builder`](src/seo/utm-campaign-url-builder.ts) — Adds UTM campaign parameters to a URL without breaking ad-platform placeholders, predicts the GA4 default channel group of the result, checks finished links and tags lists of…
- [`seo/xml-sitemap-generator`](src/seo/xml-sitemap-generator.ts) — Builds an XML sitemap (sitemaps.org protocol) from a list of URLs with optional lastmod, changefreq and priority, escaping and checking every URL.

### Audio and video

- [`media/audio-trimmer`](src/media/audio-trimmer.ts) — Audio trimmer / MP3 cutter.
- [`media/online-metronome`](src/media/online-metronome.ts) — Metronome timing maths.
- [`media/online-tone-generator`](src/media/online-tone-generator.ts) — Tone generator maths.
- [`media/voice-recorder`](src/media/voice-recorder.ts) — Voice recording helpers: picks a supported MediaRecorder audio type, computes waveform peaks, encodes PCM samples as a WAV file and formats the result.
- [`media/youtube-thumbnail-downloader`](src/media/youtube-thumbnail-downloader.ts) — Parses a YouTube video ID out of a pasted link or ID and builds the URLs of the video's thumbnails in every size.

### Device tests

- [`system/key-codes`](src/system/_key-codes.ts) — Key codes of a PC keyboard: the DOM `code`, the US-layout `key`, the legacy `keyCode`, the USB HID usage and the PS/2 Set 1 scan code ("Scan 1 Make") of every key on a…
- [`system/keyboard-session`](src/system/_keyboard-session.ts) — State of one keyboard test: presses, hold times, double presses (chatter), keys down at once, auto-repeat, key combinations, and the verdict / CSV made from them.
- [`system/mic-check`](src/system/_mic-check.ts) — The 10-second microphone check: a quiet part, then a spoken part.
- [`system/dead-pixel-test`](src/system/dead-pixel-test.ts) — Dead Pixel Test — the logic behind a full-screen colour cycler.
- [`system/gamepad-tester`](src/system/gamepad-tester.ts) — Gamepad test logic: the W3C Standard Gamepad layout, stick dead zones and drift, controller style detection and test progress.
- [`system/keyboard-tester`](src/system/keyboard-tester.ts) — Keyboard test logic: layouts from full size to 60 % keyed by KeyboardEvent.code, key names, key-event descriptions, test progress and AltGr handling.
- [`system/microphone-test`](src/system/microphone-test.ts) — Audio level of microphone samples (RMS, peak, dBFS, clipping, activity) and a summary of a microphone test session.
- [`system/speaker-cleaner`](src/system/speaker-cleaner.ts) — Speaker cleaner maths.
- [`system/webcam-test`](src/system/webcam-test.ts) — Describes a camera stream from its settings: resolution name, aspect ratio, megapixels, and the frame rate measured from frame timestamps.

## Not included

A few belun.app tools have no engine worth publishing: their module only wires a browser
API or a third-party library to the page. They stay in the site:

- `dev/webhook-tester` — display formatting for requests captured by belun.app's own webhook service.
- `image/image-compressor` — format table, MIME detection, size statistics and file names; the browser's canvas encodes.
- `image/image-converter` — a format table and the output file name.
- `image/image-cropper` — crop-rectangle clamping, aspect presets and the output file name.
- `image/image-resizer` — aspect-ratio arithmetic and the output file name.
- `image/image-to-text-ocr` — Tesseract.js settings for the page (the OCR itself is Tesseract), plus text clean-up.
- `media/screen-recorder` — MediaRecorder type choice, capture constraints and file naming.
- `utility/geolocation` — formatting of Geolocation API results and error messages.
- `utility/ip-address-lookup` — normalises the response of the geo-IP service the page calls, plus a flag emoji.
- `utility/online-notepad` — word and line counts and a file name for a text area.

## Notes and limits

- Module APIs follow what the belun.app pages need. Until 1.0, a minor version may change
  an API; see the [changelog](CHANGELOG.md).
- Roadmap: a unified result type for every module in 1.0.
- Many modules return English and Russian strings (`lang: "en" | "ru"`), because the site
  is published in both languages.
- `text/spell-checker` and `text/hunspell` take Hunspell `.aff`/`.dic` text from you; no
  dictionary is included (the tests use the `dictionary-en` and `dictionary-ru` packages).
- `pdf/pdf-to-jpg` parses PDF pages into a display list that your code draws on a canvas
  and encodes as JPEG; it draws text with standard fonts rather than the embedded font
  programs, and skips JPEG 2000, JBIG2 and CCITT images. Encrypted PDFs open with their
  password (`openPdf(data, inflate, { password })`); without it they are rejected with an
  error.
- `dev/regex-tester` runs the pattern it is given. A user-supplied pattern can backtrack
  catastrophically, so run it in a Web Worker (or worker thread) that you terminate after
  a timeout.
- The engines are written for one user's own files in a browser. On a server, cap input
  sizes and run them with a timeout; see [SECURITY.md](SECURITY.md).

## Development

```sh
npm ci
npm run lint
npm run typecheck
npm test            # or: npm run coverage
npm run build       # dist/: ES modules, .d.ts, declaration and source maps
npm run smoke       # imports the built package from plain Node
npm run check:package   # publint + Are The Types Wrong
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Dmitriy Semenkevich. Some modules contain third-party data; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
