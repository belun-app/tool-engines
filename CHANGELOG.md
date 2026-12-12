# Changelog

All notable changes to this package are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/) (before 1.0, minor versions may break APIs).

## [0.3.0] - 2026-12-12

Ten engines were rewritten or extended after a review of their tools, and five of them change
their API: `dev/xml-formatter`, `dev/text-to-binary`, `utility/password-strength-checker`,
`math/body-fat-calculator` and `math/bmi-calculator`. Read **Changed** and **Removed** before
upgrading. Everything else is additive.

### Added

- `system/speaker-cleaner`: the schedule behind a water-eject tone. A pulsed tone (100–500 Hz,
  165 Hz by default, 1.6 s on in every 2 s), three sine sweeps (100–400 Hz, 100–1,000 Hz,
  100–10,000 Hz) and a left/right channel check, with the progress and readouts of a run. Pure
  arithmetic; the page plays it with Web Audio.
- `text/markdown-to-html`: a CommonMark 0.31 parser with the GFM tables, task lists,
  strikethrough and bare-URL links, in place of the old subset (nested lists and quotes,
  lazy lines, setext headings, indented code and reference definitions now work). Raw HTML
  is escaped and link targets are limited to safe schemes. New `htmlDocument(body, title,
  lang?)` wraps the result in a standalone page.
- `text/text-diff`: changed words are marked inside changed lines (`DiffLine.segments`), lines
  carry their numbers (`lineA`, `lineB`), and `diffTexts(a, b, options?)` takes
  `ignoreWhitespace`, `ignoreCase` and `maxLines`. A work budget keeps huge inputs fast; when it
  runs out, `approximate` is set. New `totalA`, `totalB`, `skippedA`, `skippedB`, and
  `diffWords`, `tokenize`, `formatUnified`.
- `seo/robots-txt-generator`: groups for single crawlers (`groups`), Yandex `cleanParam`,
  presets (`ROBOTS_PRESETS`), and `testRobotsUrl(content, url)`, which says whether each
  crawler may fetch a URL and which rule decides. New issue codes `clean-param-invalid`,
  `group-agent`, `group-no-agent`. `seo/robots-match` now exports `robotsMatch`.
- `dev/css-gradient-generator`: conic gradients, radial size and position, repeating
  gradients, colour parsing (`parseColor`, `formatColor`, `toHex`) and `parseGradient`, which
  reads a CSS gradient back into stops.
- `dev/html-entity-encoder`: decoding knows all 2,231 named references of the HTML standard
  (new module `dev/html-entities`) and reports `decoded` and `unknown`; new `namedEntity(name)`.
- `math/fraction-calculator`: the working step by step (`steps`), the decimal form
  (`decimalText`, `decimalExact`, `decimalExpansion`), Russian number formatting (`lang`), the
  error code `zero-denominator`, and input with a leading plus, Unicode fractions, the fraction
  slash and the Unicode minus.
- `math/mortgage-calculator`: PMI ends as the Homeowners Protection Act ends it automatically,
  once the balance is scheduled to reach 78% of the home price or after the payment at the
  midpoint of the term. New result fields `pmiMonths`, `totalPmi`, `pmiEnd`
  (`"ltv78" | "midpoint" | ""`) and `monthlyTotalAfterPmi`; `monthlyTotal` is still the first
  month's payment, PMI included.
- `math/calorie-calculator`: `KCAL_PER_KG` (7,700) and `weeklyChangeKg(dailyKcal)`, the weekly
  weight change a daily deficit or surplus gives.
- `dev/xml-formatter`: `decodeXmlBytes` and `encodeXmlText` open and save files in the
  encoding their XML declaration names (`declaredEncoding`).

### Changed

- `utility/password-strength-checker`: rewritten on zxcvbn's model (Wheeler 2016). Instead of
  length × character pool, it estimates guesses: common passwords and words first (with
  capitals, look-alike symbols, reversals, Russian words in translit or typed on the English
  layout), then keyboard runs, sequences, repeats and dates, letter statistics for word-like
  strings, brute force for the rest. Built-in lists ship in `utility/password-dict`; word
  lists of your own go in through `parseWordList`. API:
  - `checkPasswordStrength(password, referenceYear?, wordLists?)`;
  - `feedback` is now `{ code, tokens, words? }[]`, with codes of `FeedbackCode` in place of
    the `PasswordFeedback` strings;
  - new fields `sequence` (the matches), `guessesLog10`, `truncated`; inputs past
    `MAX_ANALYSED` (64) characters are scored on their first part;
  - removed fields: see **Removed**.
- `dev/xml-formatter`: a real XML 1.0 well-formedness check in place of a tag-balance check.
  `XmlFormatResult.error` is now an `XmlIssue` (`code`, `line`, `column`, `offset`, `args`)
  instead of a string; turn it into text with `describeXmlIssue`. New fields `warnings`,
  `root` and `elements`. `formatXML(input, indent?)` takes a number of spaces or `"tab"`.
  Whitespace follows `xmllint --format`: text in mixed content is never changed.
- `dev/text-to-binary`: works on bytes, UTF-8 by default (Windows-1251 as an option), eight
  bits per byte. Version 0.2.0 wrote one group per code point, so Cyrillic and emoji gave
  groups longer than eight bits; the output for any non-ASCII text is different now.
  `textToBinary(text, { encoding, separator })`, `binaryToText(binary, options?)`; results
  gain `byteCount`; `unencodable` (text to binary) and `issues` (binary to text) explain
  input that cannot be converted.
- `math/bmi-calculator`: the category is taken from the BMI rounded to one decimal, the value
  `bmi` returns, so 24.96 (shown as 25.0) is `"overweight"`, not `"normal"`.

### Removed

- `utility/password-strength-checker`: the result fields `hasLower`, `hasUpper`, `hasDigit`,
  `hasSymbol`, `poolSize` and `effectiveEntropyBits` (`entropyBits` now comes from the guess
  estimate), and the `PasswordFeedback` string union.
- `dev/xml-formatter`: `validateXML`; use `checkXML`, which returns the full `XmlFormatResult`.
- `math/body-fat-calculator`: `idealPercent`, `fatToLoseKg` and `idealWeightKg`. The age table
  behind them, widely credited to Jackson and Pollock, could not be traced to their papers.

## [0.2.0] - 2026-12-01

Seven exports are removed and a few types changed shape: read **Changed** and **Removed**
before upgrading. The package grows from 165 to 255 modules.

### Added

- 90 new modules. Most are the building blocks of the larger engines and can be imported on
  their own, for example `pdf/pdf-filters`, `pdf/docx-read`, `pdf/bidi`, `pdf/sfnt`,
  `text/syllables`, `seo/utm-core`, `utility/barcode-decode` and `utility/ua-parse`.
- `zip`: `crc32`, `buildZipParts` (the archive as a list of parts), entries passed in already
  deflated, and DOS dates and times.

PDF

- `pdf/pdf-to-word`: `convertPdf`, a layout-aware converter that writes paragraphs, headings,
  lists, tables (also across pages), columns, pictures, links, footnotes, headers and footers
  as native Word structures and reports what it found. Scanned pages take OCR results from
  the caller (`ocr` option), and `scanPictures` finds the pictures on a scan. The text-only
  `pdfToWord` stays.
- `pdf/word-to-pdf`: a full converter, `openDocx` + `toPdf`, that writes selectable text with
  embedded fonts, tables, lists, pictures, headers and footers, footnotes, columns, sections
  and right-to-left text, and lists what it could not carry over (`lossList`, `DOCX_SUPPORT`).
- Password-protected PDFs: `parseDocument` (`pdf/pdf-lib`), `openPdf` (`pdf/pdf-to-jpg`),
  `extractPdfText` and `convertPdf` (`pdf/pdf-to-word`) take an optional password and open
  files encrypted with RC4, AES-128 or AES-256. Without one, encrypted files are still refused.
- `pdf/pdf-filters`: ASCII85, ASCIIHex, LZW and RunLength decoding and PNG and TIFF
  predictors, applied in the order a stream's filter chain lists them.

Images

- `image/image-color-picker`: averaging over an area, OKLCH, the nearest CSS named colour and
  palette export formats.

Text

- `text/word-counter`: essay and exam word counts, page estimates for a font and paper size,
  word count goals, unique words, and text files in Windows-1251 or Windows-1252.
- `text/spell-checker`: rule checks beyond spelling (unpaired quotes, stray capitals, double
  dots, Russian -тся/-ться and commas) with `checkText`, and `applyFixes` that applies only
  certain corrections. Suggestions are ranked by common typos and word frequency.
- `text/whitespace-remover`: presets, joining words hyphenated at line ends (text copied from
  PDF), indentation conversion, typographic non-breaking spaces, and a view of hidden
  characters (`findWhitespace`, `revealWhitespace`).
- `text/text-reverser`: mirror and upside-down alphabets with decoding back, and text drawn as
  an SVG or PNG picture.
- `text/words-to-minutes-calculator`: speech time of a script with figures read as spoken,
  pauses, slides, sections and cues, in English and Russian.

Converters

- `convert/number-to-words-converter`: 25 currencies (17 new, including BYN, KZT, CNY, JPY
  and CHF), Russian grammatical cases, VAT in words, contract wording and Russian words back
  to digits.
- `convert/roman-numeral-converter`: vinculum numerals up to 3,999,999 and list conversion.
- `convert/morse-code-translator`: Ukrainian alphabet, Russian punctuation, service signals,
  WAV output and a practice mode.

Calculators

- `math/triangle`: isosceles, equilateral, base-and-height and coordinate modes, exact
  results with square roots, a written step-by-step solution and vertex coordinates.
- `math/grade-calculator`: custom scales, the mark a final test needs, Russian quarter and
  annual marks, and half-point chart steps.
- `math/gpa-calculator`: weighted GPA, cumulative GPA with retakes, and the GPA still needed
  to reach a target.
- `math/sales-tax-calculator`: US state rates, discounts and a reverse-tax table.
- `math/sleep-calculator`: sleep norms by age, an exact sleep length, and a check of a planned
  night by sleep cycles.
- `math/aspect-ratio-calculator`: crop, pad or fit a size to a ratio or a named format.

Developer utilities

- `dev/json-formatter`: errors with line and column, repair of common JSON mistakes, a tree
  model and statistics.
- `dev/css-flexbox-generator`: rules for every item, starting layouts, share links and notes
  on declarations that have no effect (see Changed).

SEO

- `seo/utm-campaign-url-builder`: GA4 channel rules with Google's list of sources, ad platform
  macros, a link checker and bulk links.
- `seo/xml-sitemap-generator`: checks of existing sitemaps (`checkSitemap`), imports from a
  sitemap, a crawler's CSV export or a page's links, hreflang alternates, images, an HTML
  sitemap and a console script that collects the links of a live site.

Utilities and device tests

- `utility/barcode-generator`: 14 symbologies (Code 128, GS1-128, EAN-13, EAN-8, UPC-A, UPC-E,
  ISBN, ITF, ITF-14, Code 39, Code 93, Codabar, MSI and Pharmacode), add-ons, bulk lists from
  CSV, and a check that the drawing reads back the way a scanner would.
- `utility/what-is-my-user-agent`: bot detection, a comparison with Client Hints, an
  explanation of each part, in-app browsers and game consoles.
- `utility/what-is-my-screen-resolution`: physical size, diagonal and system scale.
- `utility/random-name-picker`: Secret Santa draws with exclusion groups.
- `utility/spin-the-wheel`: weighted entries, templates, history as CSV and share links.
- `utility/stopwatch-timer`, `utility/pomodoro-timer`, `utility/typing-speed-test`,
  `utility/word-cloud-generator`: saved state, task lists, per-letter statistics, cloud shapes
  and weighted word lists.
- `system/keyboard-tester` (key codes, 75/65/60 % layouts, rollover), `system/microphone-test`
  (noise, hum and bandwidth checks) and `system/webcam-test` (frame rate, light, sharpness).

### Changed

- PDF: a file that lost pages or fonts to a damaged object stream is refused with an error
  instead of coming out with missing pages or text. `extractPdfText` lists such pages in
  `unreadable`, `renderPage` reports `lostParts`, and `PdfDocument` has `lostObjects`.
- `dev/css-flexbox-generator` (breaking): the generator now works on a whole layout with
  items; see Removed for the replacement of `buildFlexboxCss`. The CSS lists only the
  declarations that differ from the CSS initial values unless `showDefaults` is set.
- `text/whitespace-remover` (breaking for TypeScript): `WhitespaceOptions` has 11 new boolean
  fields. Build the options from `{ ...DEFAULT_OPTIONS, ... }`.
- `text/spell-checker` (breaking): `CheckOptions.cache` holds `Proposal` objects
  (`SuggestionCache`) instead of string arrays.
- `system/keyboard-tester` (breaking): `placeKeys` draws every block at one scale. The
  `lowerScale` option and `PlacedKey.scale` are removed; the stacked layout reports `lowerY`.
- `math/sales-tax-calculator`: `MAX_AMOUNT` is 10^13 (was 10^15), the largest amount whose
  cents are exact; larger amounts are rejected.
- `text/words-to-minutes-calculator`: `SILENT_READING_WPM_RU` is 252 (was 184), from a 2022
  eye-tracking study of Russian readers.
- Several result unions have new members, which matters for exhaustive `switch` statements:
  `UserAgentResult.deviceKind` (`"console"`), `SitemapIssue.level` (`"info"`) and its codes,
  `TriangleError.code`, `BarcodeResult.errorCode`, `detectAlphabet` (`"ukrainian"`), and
  `ga4Channel` results now carry a `by` reason.

### Fixed

- PDF stream reading, used by PDF to Word and every PDF module (merge, split, delete, reorder,
  page numbers, sign, PDF to JPG): streams behind a filter chain such as
  `[/ASCII85Decode /FlateDecode]` are decoded instead of skipped; a stream whose `/Length` is
  an indirect object keeps its last bytes even when they look like a line end (the merger
  used to cut them); and object streams behind filters are read.
- `pdf/pdf-to-word`: pages that share one layout keep their text instead of losing it to the
  header detection; invoice numbers and dates that look like page numbers stay in the text.
- `pdf/word-to-pdf`: numbers, brackets and Latin words inside right-to-left text keep their
  order.
- `math/triangle`: very thin triangles keep their angles and area.
- `math/sales-tax-calculator`: amounts of 10 billion and more keep their cents.
- `dev/json-formatter`: deeply nested input (thousands of levels) no longer overflows the
  stack.
- `convert/number-to-words-converter`: `0,125` is no longer read as a thousands group in
  English.
- `utility/barcode-generator`: a letter in a numeric code is refused instead of dropped.
- `utility/stopwatch-timer`: the countdown total is capped at 99:59:59 and fractions carry
  down.
- `utility/pomodoro-timer`: days are counted by the calendar, including 23- and 25-hour days.
- `convert/morse-code-translator`: accented letters are sent as their base letter, É with its
  own ITU code.

### Removed

- `dev/css-flexbox-generator`: `buildFlexboxCss(options)`. Use `buildFlexbox(layout,
  { showDefaults })`: `direction`, `wrap`, `justify` and `align` keep their names, `gap` is
  now `rowGap` and `columnGap`, and the result has no `valid` field (invalid values fall back
  to the defaults). `FlexboxOptions` now holds only `showDefaults`.
- `pdf/word-to-pdf`: `parseDocx`, `DocxRun`, `DocxParagraph`, `DocxParseResult` and
  `PdfInflate`. Use `readDocx(data, inflate)` for the document model (`DocxModel`) and
  `docxText(model)` for its text; `Inflate` from `pdf/docx-read` has the signature of
  `PdfInflate`. `buildImagePdf` and `formatFileSize` remain.
- `utility/stopwatch-timer`: `toMilliseconds(h, m, s)`. Use
  `countdownFromFields(h, m, s).seconds * 1000`.

## [0.1.1] - 2026-11-15

### Changed

- No changes to the modules. This is the first release published from GitHub Actions
  through npm trusted publishing, with a provenance statement.

## [0.1.0] - 2026-11-15

### Added

- First public release: 165 engine modules from belun.app, one subpath export each,
  compiled to ES modules with TypeScript declarations.

[0.3.0]: https://github.com/belun-app/tool-engines/releases/tag/v0.3.0
[0.2.0]: https://github.com/belun-app/tool-engines/releases/tag/v0.2.0
[0.1.1]: https://github.com/belun-app/tool-engines/releases/tag/v0.1.1
[0.1.0]: https://github.com/belun-app/tool-engines/releases/tag/v0.1.0
