# Changelog

All notable changes to this package are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/) (before 1.0, minor versions may break APIs).

## [0.5.0] - 2026-12-26

PDF to Word (`pdf/pdf-to-word`, `convertPdf`) repairs its output in these cases: tables in pages
of columns; typewritten scans and code set in a fixed-pitch font; paragraphs cut by a proof's end
mark, a bibliography label, a stack of scripts or a figure; a line whose last piece is a lone
square; some words divided at a line end; headings found from bookmark titles; and the fonts Word
is given for Chinese, Japanese and Korean text. It takes less time and memory for the same
output. Other documents convert as with 0.4.0, and its API does not change.

Engines rebuilt with their tools change their output or their API, among them
`math/discount-calculator`, `text/remove-line-breaks`, `text/word-frequency-counter`,
`utility/random-number-generator` and `dev/text-to-hex-converter`: read **Changed** before
upgrading.

### Added

- `math/work-calendar`: dates as UTC midnights and working days under three calendars (`"none"` for
  Monday to Friday, `"us"` for the US federal holidays as observed from 1986, `"ru"` for the Russian
  production calendar of 2025–2027), used by `math/date-calculator` and
  `math/days-between-dates-calculator`.
- `utility/emoji-data`: the emoji rows of Unicode Emoji 18.0 with the English and Russian names and
  keywords of CLDR 49.1, which `utility/emoji-picker` reads (`EMOJI_ROWS`, `EMOJI_VERSION`,
  `CLDR_VERSION`).

### Fixed

PDF to Word

- A table in a page of columns keeps the width of the column it stands in. 0.4.0 fitted it to
  the narrowest column of the page, so a table could come out far narrower than in the PDF and
  Word set its cells one character to a line. NIST FIPS 197: 60 → 51 Word pages. A table scaled
  down to its column scales its cell margins, decimal tab stops and indents with it. A page
  whose table Word would run across the next column is written column after column, the table
  at its own width.
- Scanned typewritten pages are written at the size of their typewriter's pitch, so their lines
  no longer wrap in Word. Code or typescript that a page break cuts goes on line by line, not
  joined into one long line. Code of several lines set in TeX's typewriter font comes out 1.5–2
  pt smaller than printed, since Courier New is wider than that font: its lines stay whole.
- The last line of a proof with its end mark at the right edge stays in its paragraph, also
  across a page break, and the mark keeps its place. Two-line bibliography entries with labels
  such as "[8]" or "[BS94]" stay one paragraph. A line containing a stack of sub- and
  superscripts no longer breaks its paragraph or turns into tabs.
- A paragraph that a figure or a table with its caption cuts in two (at a page break, a column
  break or in the middle of a page) is one paragraph again, with the figure after it.
- A word divided at a line end whose second part the document never writes on its own is
  joined when the document writes a whole word that runs on into it ("Commentarii Math-" /
  "ematici" beside "mathematical"); it had kept its hyphen, read as a compound of two words.
- A line whose last piece is a lone square (a form's "text … □") sets the square at a right
  tab.
- Chinese, Japanese and Korean fonts are given to Word by the names Word knows them by
  (MingLiU, SimSun, MS Mincho, Yu Gothic, Malgun Gothic, Noto and Source Han CJK, Kozuka,
  Adobe's Asian fonts and others), not split at the capitals ("Ming Li U"), so Word sets CJK
  text in the PDF's typeface where the font is installed. Names spelled in GBK, Big5, Shift JIS
  or EUC-KR are read too. CJK text is never given a Latin font as its East Asian face, and CJK
  text of two CJK fonts in one line keeps each font. Paragraphs in Microsoft JhengHei,
  Microsoft YaHei, Malgun Gothic, Yu Gothic or Meiryo are spaced for Word's own line height of
  those fonts.
- Bookmark titles are read in the PDF's own text encoding (PDFDocEncoding), so a heading whose
  bookmark title holds typographic quotes or dashes is found in every browser and Node version,
  and the output is the same on all of them.

### Changed

PDF to Word

- Faster: documents with many ruled tables convert in less time (IRS Publication 596: 6% less
  than with 0.4.0), and JPEG 2000 pictures decode about 8% faster; the output is unchanged.
- Lower peak memory: the parsed file, pages, fonts and decoded pictures are let go before the
  .docx is written, and the document XML is no longer copied whole; the output is unchanged.
  The largest document we test peaks at 1,211 MB instead of 1,349 MB. The formula reader
  empties its caches when a conversion ends. `pdf/pdf-to-jpg` counts a decoded picture's
  memory by the buffer it holds.

Engines rebuilt with their tools

- `dev/credit-card-validator`: a Luhn check of any digit string, without the card-network rules.
  `checkLuhnNumber(input)` returns `status` (`"valid" | "invalid" | "too-short" | "empty"`), the
  `digits` read (at most `MAX_LUHN_DIGITS`, 100), the `ignored` and `truncated` counts and a
  `breakdown`. `luhnBreakdown(digits)` gives every step of the sum (`steps` with `digit`, `doubled`
  and `value`; `sum`, `valid`, `expectedCheckDigit`, `appendDigit`) and `luhnCheckDigit(payload)`
  the digit to append; both throw a `TypeError` on anything but ASCII digits. `luhnCheck` and
  `validateCardNumber` are unchanged. New `checkLuhnNumber`, `luhnBreakdown`, `luhnCheckDigit`,
  `MAX_LUHN_DIGITS` and the types `LuhnNumberResult`, `LuhnBreakdown`, `LuhnStep`.
- `dev/cron-expression-generator`: `describeCron(expression, lang?, now?, options?)` takes
  `CronOptions`: `timeZone`, an IANA name ("UTC", "Europe/Moscow") in which the runs and the skipped
  and repeated hours are computed (an unknown name falls back to the device's zone), and `count`, 1
  to 50 upcoming runs (5 by default). The result adds `timeZone` (the zone used, "" for the
  device's) and `conversions`. A Quartz, Spring or AWS EventBridge expression (six or seven fields,
  `cron(...)`, or `?` in a day field) is still invalid, but its error now names the dialect, and
  `conversions` gives the 5-field crontab lines that run at the same times (`reading`, `expression`;
  two lines when Quartz and Spring read the weekday numbers differently) or the error says why there
  is none (a seconds or year field, L, W or #, both day fields set). A fixed time that the clocks
  skip is listed at the moment they jump, before the runs of that minute. New `isKnownTimeZone` and
  the types `CronOptions`, `CronConversion`, `CronDialect`.
- `dev/px-to-rem-converter`: `CssUnit` adds `"pt"` and `"%"` (`CSS_UNITS`), which `convertCssUnits`
  also takes. `convertCssLength(value, unit, rootFontSize, parentFontSize?)` returns px, rem, em, pt
  and `percent` (`CssLengths`), em and % following the parent's font size, and `null` for invalid
  input instead of zeros. `parseCssLength(input, lang?)` reads a typed or pasted length (`24px`,
  `150%`, `1e3px`, `font-size: 16px;`, `1,5rem` with `lang` "ru") as `value` and `unit` (`null`
  without one), or gives an `error` (`LengthError`: `empty`, `invalid`, `unsupported-unit` with the
  unit, `not-positive`); `parseFontSize` reads a root or parent size, `62.5%` as 10px.
  `convertStylesheetPx(css, { rootFontSize, keepHairlines?, decimals? })` turns px into rem in
  declaration values and leaves selectors, names, comments, strings, `url()`, at-rule conditions and
  (by default) values of 1px or less alone, counting them in `converted`, `keptHairlines` and
  `keptInQueries`. `formatCssNumber` now keeps 5 decimals by default instead of 4 (`CSS_DECIMALS`)
  and never writes "-0". New `formatCssLength`, `isRounded`, `PT_PER_PX`.
- `dev/sql-formatter`: three more dialects, `"sqlite"`, `"oracle"` and `"bigquery"` (`SQL_DIALECTS`
  lists all seven): SQLite brackets and `:1` binds; Oracle `q'[…]'` strings, names with `#` and
  `&name` substitution variables; BigQuery double-quoted, raw, bytes and triple-quoted strings, `#`
  comments, `ARRAY<…>` and `STRUCT<…>` types and table paths with dashes. New option
  `commaPosition: "trailing" | "leading"` (`CommaPosition`) for lists laid out one item per line;
  `minifySql` ignores it. The same input is laid out differently in every dialect: a CASE with more
  than one WHEN or over 50 characters gets a line per WHEN and ELSE, with END under CASE; AND and OR
  that continue a JOIN's ON go one level under the JOIN, and inside a CASE stay on its line;
  `QUALIFY` and `PREWHERE` are clauses, and `INSERT OR IGNORE INTO`, `INSERT OR REPLACE INTO`,
  `INSERT IGNORE INTO`, `START WITH`, `CONNECT BY`, `FETCH FIRST`, `FETCH NEXT` and `ARRAY JOIN`
  start their own lines; an array slice `a[1:2]` keeps its colon tight, `:1` is one bind parameter,
  and `schema.table (a, b)` keeps the blank before its column list. Indentation stops growing after
  40 levels.
- `dev/text-to-hex-converter`: `textToHex(text, options?)` takes `encoding` (`HexEncoding`: UTF-8 by
  default, `"utf-16le"`, `"utf-16be"`, `"windows-1251"`, `"koi8-r"`, `"ibm866"`, `"windows-1252"`),
  `separator`, `prefix` (`0x`, `\x`, `%`) and `case`; the result adds `unencodable`, the characters
  the code page lacks, which are left out of the hex. `hexToText(hex, options?)` takes `encoding`
  and no longer refuses the whole input over one bad group: a group that is not hex or has an odd
  number of digits is skipped and listed in `issues` (`HexIssue`: `not-hex`, `odd-digits`,
  `odd-bytes`, `invalid-utf8`, `invalid-utf16`) and the rest is decoded; `isValid` is false whenever
  there is an issue, invalid UTF-8 included. Digits are read in the groups the separators make, so
  `4 865` is no longer `48 65`. It also reads `\x`, `%` and a trailing `h`, pipes between bytes, and
  `xxd` or `hexdump -C` dumps (`dump`), and reports a byte-order mark of the chosen encoding in
  `bom`. New `encodeText`, `decodeBytes`, `parseHex`, `formatBytes`, `breakdown` (each character's
  code point and bytes), `suggestEncodings` (other encodings that read as text, best first),
  `HEX_ENCODINGS`, `HEX_SEPARATORS`, `HEX_PREFIXES`.
- `image/exif-metadata-remover`: WebP files are cleaned too (`StrippableFormat` adds `"webp"`). Only
  the blocks needed to show the picture as before are kept: in JPEG the JFIF header, the ICC profile
  and Adobe's colour marker, so thumbnails, multi-picture data, C2PA Content Credentials and vendor
  segments are removed as well; in PNG the colour, transparency, density and animation chunks, so
  unknown ancillary chunks are removed; in every format the data after the end of the image (extra
  pictures, Motion Photo video) is removed. A PNG without `IEND` is `corrupt`. `keepOrientation` now
  also writes the orientation into PNG and WebP files. `removed` lists its keys in file order and
  gains `c2pa`, `mpf`, `thumbnail`, `vendor` and `trailer`; XMP in a PNG text chunk counts as `xmp`.
  The result adds `removedBytes`, `kept`, `gps` (signed decimal degrees) and `detected` (`heic`,
  `avif`, `gif`, `tiff` or `bmp` for an unsupported file). `fields` reads far more from EXIF, IPTC
  and XMP (artist, the name the camera is registered to, copyright, serial numbers, lens,
  description, title, keywords, location, PNG text by keyword in `name`), most sensitive first,
  values cut at 300 characters, and writes dates as `YYYY-MM-DD HH:MM:SS` (`normaliseDate`). New
  `zipCleanFiles` (the clean copies in one stored ZIP) and `MAX_BATCH_FILES`.
- `image/online-signature`: the existing exports are unchanged. New `SignaturePad` records pointer
  input as strokes: a pen that leaves the drawing area ends its stroke on the edge and starts a new
  one where it comes back, `undo()` removes all strokes of the last pen-down (`PadStroke`, `Pen`)
  and `resize()` scales the drawing into a new size; `clampPoint`. For typed signatures,
  `SIGNATURE_FONTS` describes four handwriting fonts with Latin and Cyrillic letters (Great Vibes,
  Marck Script, Bad Script, Caveat; the woff2 files they name are not part of this package) with
  `LATIN_RANGE` and `CYRILLIC_RANGE`; `checkSignatureName` normalises a name and refuses it as
  `empty`, `too-long` (over `NAME_MAX_LENGTH`, 50) or `unsupported`, with the characters those fonts
  lack (`NameCheck`); `typedLayout` sizes the image from the measured ink box (`TextBox`). For a
  photo of a signature, `extractInk(src, width, height, { sensitivity, color })` makes the paper
  transparent, estimating its brightness block by block so that shadows do not become ink, and drops
  specks (`InkResult` with `bounds`, `inkShare` and `specks`); `fitWithin`, `padBox`,
  `PHOTO_MAX_SIDE`, `PHOTO_MIN_SIDE`, `EXPORT_SCALE`, `TRIM_PADDING`.
- `math/burn-rate-calculator`: `calculateRunway` gives an `error` code (`RunwayError`: `invalid`,
  `negative`, `growth-range` for a growth rate outside (−100 %, 1000 %], `no-flows`, `too-large`
  above `MAX_AMOUNT` = 10^15) where it returned an empty result; growth above 1000 % a month is now
  rejected. Break-even is found apart from the cash and followed for 50 years (`MAX_VERDICT_MONTHS`
  = 600), so `breakEvenMonth` can lie past month 60 or after the month the cash runs out, where it
  was `null`. The result adds `verdict` (`RunwayVerdict`: `profitable`, `alive`, `late`, `never`,
  `costs-outgrow`), `costsOvertakeMonth` and `cashOutMonth` (also past the 60-month table).
  `defaultAlive` is now true for `profitable` and `alive` only: a break-even after month 60 counts,
  revenue that covers spend today but is overtaken by it later does not. New `targetRunway` (cash to
  add, or the highest month-1 spend, for the cash to last 1–60 months), `burnFromBalances` (average
  burn from two bank balances), `parseAmount` (amounts such as "$500k", "1,5 млн" or "500 тыс."; on
  Russian input "500,000" is 500 000, flagged with `commaGrouping`), `addMonths`, `cashOutDate`,
  `MAX_GROWTH_PCT`.
- `math/compound-interest-calculator`: the error code `invalid` is split by field into
  `principal-invalid`, `principal-negative`, `rate-invalid`, `term-invalid`, `contribution-invalid`,
  `contribution-negative` and `nothing-to-grow` (`rate-too-low`, `term-too-short`, `term-too-long`
  and `overflow` stay); `invalid` is left only for an unsupported compounding or contribution
  frequency. Fields are checked in the order principal, rate, term, frequency, contribution, so the
  code names the first one to fix; a zero or negative term is `term-too-short` and an infinite one
  `term-too-long`. `errorField(error)` gives the field a code is about. The new option
  `inflationPct` fills the new result field `realFinalAmount`, the final amount in today's money
  (`null` without the option; `inflation-invalid` for −100 % or below or not a number). New
  `yearsToDouble(annualRatePct, compoundsPerYear)` and `RU_KEY_RATE_MAX` (the highest Bank of Russia
  key rate of the tax year, 16 % for 2026).
- `math/date-calculator`: `calculateDate(start, offset, direction?, businessDaysOnly?, calendar?)`
  takes a holiday calendar (`HolidayCalendar`: `"none"` by default, `"us"` or `"ru"`); in
  business-day mode its holidays are skipped and a Saturday the Russian calendar makes a working day
  counts. Working days are counted as spreadsheet WORKDAY counts them: a start on a weekend is no
  longer moved to Monday first, so Saturday plus one working day is Monday (it was Tuesday) and the
  start day is not in `weekendDaysSkipped`. Offsets are no longer truncated or clamped: a fraction
  or a non-number is `error: "not-integer"` and a value above `MAX_OFFSET_PART` (120,000)
  `too-large`, both with `errorField`; a bad start date is `invalid-start` and a result outside
  years 1–9999 `out-of-range` (`DateCalculatorError`). Start dates in years 1–99 are accepted. The
  result adds `error`, `errorField`, `holidaysSkipped`, `isDayOff`, `isHoliday`, `nextWorkingDate`
  and `calendarGap` (the calendar has no holiday data for a year the calculation touched). New
  `checkOffsetPart`, `MAX_OFFSET_PART`, and from `math/work-calendar` `countWorkingDays`,
  `usFederalHolidays`, `RU_CALENDAR`, `RU_FIRST_YEAR`, `RU_LAST_YEAR`, `US_FIRST_YEAR` and the types
  `RuCalendarYear`, `UsHoliday`, `WorkingDayCount`.
- `math/days-between-dates-calculator`: `daysBetweenDates(start, end, includeEndDate, calendar?)`
  takes a `HolidayCalendar` (`"none"` by default) and adds `workingDays`, `daysOff`, `holidays` and
  `calendarGap` to the result; with the end date included, `workingDays` matches NETWORKDAYS.
  `weekdays` and `weekendDays` still count Monday–Friday and Saturday–Sunday. Dates in years 1–99
  are accepted (they were invalid). New type export `HolidayCalendar`.
- `math/discount-calculator`: money is worked in exact decimals and each line is rounded half up
  once, so price − first discount − coupon = sale price;
  `calculateDiscount(price, percent, second?, options?)` and `calculatePercentOff` take
  `options.decimals` (`2` by default, `0` for currencies without cents). Out-of-range input is no
  longer clamped: a percentage below 0 or above 100, or a price of 0, below 0 or above `MAX_PRICE`
  (10^12), gives `valid: false` with `error: { field, code }` (`DiscountError`, `DiscountField`,
  `DiscountErrorCode`). `effectivePercent` comes from the two percentages, 100 − (100 − a)(100 − b)
  / 100, and is kept to six decimals instead of two. `calculatePercentOff(was, now, options?)`
  changes its result: `discountPercent` and `savings` are replaced by `percent` and `amount`, a new
  price above the old one is valid and reported as `change: "increase"` (it was invalid), and
  `restorePercent` gives the rise that undoes a discount. New `calculateOriginalPrice` (the price
  before the discounts from the sale price; `full-discount` at 100 %), `checkPrice`, `checkPercent`,
  `stackedPercent`, `restorePercent`, `MAX_PRICE`, and the types `PriceChange`,
  `OriginalPriceResult`, `DiscountOptions`.
- `math/pace-calculator`: `PaceInput` takes `negativeSplitPercent` (0 to
  `MAX_NEGATIVE_SPLIT_PERCENT` = 20: how much faster the second half is run), and split times follow
  the two half paces. The result adds `error` (`PaceError`: `distance`, `time`, `pace` or `split`,
  the input that is missing or out of range), `paceSeconds` (in the input unit),
  `firstHalfPaceSeconds` and `secondHalfPaceSeconds`. `splits` gains a row at halfway when that is
  not a whole unit (13.1 in a marathon in miles), and each split has `halfway`. New `riegelTime` and
  `raceTimes` (5 km, 10 km, 10 miles, half marathon and marathon at the same pace and by Riegel's
  formula; `RACES`, `RIEGEL_EXPONENT` = 1.06), `convertDistance`, `convertPace`, `timeFromParts` and
  `paceFromParts` (NaN for a negative field), `paceFromSpeed`, `clockParts`, `KM_PER_MILE`, and the
  types `Race`, `RaceTime`.
- `math/scientific-calculator`: `evaluateExpression` reads `root(x, n)` (also `nthroot`; the real
  root of a negative number for an odd `n`), `ncr(n, r)` and `npr(n, r)`, angles in degrees, minutes
  and seconds (`30°15′20″`, also written with `º`, `'` and `"`, converted to the angle mode), `lg`
  (base 10) and the names `tg`, `ctg`, `cosec`, `arcsin`, `arccos`, `arctg`, `arctan`, `sh`, `ch`
  and `th`. `CalculatorErrorCode` gains `combinations` and `angle-format`, and the `arguments`
  message now names `root`, `nCr` and `nPr`. New `formatDms` (degrees as 36°52′11.63″).
- `math/statistics-calculator`: `calculateStatistics` adds `sumOfSquares`, `standardError`,
  `coefficientOfVariation` (a fraction), `skewness` (as Excel SKEW) and `kurtosis` (excess, as Excel
  KURT), each `null` where it is not defined (too few values, no spread, or a mean of 0), and
  `frequencies`, every distinct value with its count (`FrequencyRow`). The existing fields are
  unchanged.
- `math/time-duration-calculator`: `durationBetween(start, end, breakMinutes?, endDayOffset?)` takes
  the day the end falls on (0, the default, keeps the overnight reading; 1 is the next day, so 08:00
  to 08:00 is 24 hours; up to `MAX_END_DAY_OFFSET` = 36,600, and a negative or fractional offset is
  invalid); the result adds `breakExceedsSpan`. `parseDuration` and `sumDurations` read days
  (`1d 6h`, `2 суток`) and a comma or "and" / "и" between units (`1 day, 2 hours`, `1 ч и 30 мин`),
  which they rejected. New `splitDays`, `joinNumbers` and the type `DayParts`.
- `media/voice-recorder`: `computeWaveformPeaks` with fewer samples than buckets repeats the sample
  an empty bucket falls on instead of giving it 0; the other existing exports are unchanged. New:
  `setWebmDuration` writes the Duration into a MediaRecorder WebM so players show its length
  (`readWebmTimeline` reads the block times); `muxM4a` wraps raw AAC-LC frames in an .m4a file with
  the index at the front (`aacAudioSpecificConfig`, `AAC_FRAME_SAMPLES`); `trimFrames` turns a start
  and end in seconds into a frame range of at least `MIN_TRIM_SECONDS`; `microphoneOptions` lists
  the audio inputs of `enumerateDevices()`, numbered while the browser hides their labels;
  `isEmptyTake` (shorter than `MIN_TAKE_MS`, 500 ms, or no bytes); sizes `bytesPerMinute`,
  `wavBytesPerMinute`, `decodedBytesPerMinute` and `liveBitrateKbps`. New constants
  `RECORD_BITRATE`, `M4A_BITRATES`, `EXPORT_SAMPLE_RATE` and types `TrimFrames`, `WebmTimeline`,
  `WebmDurationFix`, `M4aInput`, `DeviceLike`, `MicrophoneOption`.
- `pdf/add-page-numbers-to-pdf`: new options `parity` (`PageParity`: `"all" | "odd" | "even"`; only
  the odd or the even pages of the selection get a number, which still counts every page),
  `layout: "facing"` (`PageLayout`: even pages get the position mirrored, so the number stays on the
  outer edge) and `color` (`#rgb` or `#rrggbb`, black by default). New errors `parity_empty` (no
  page of the selection has that parity) and `color` (the value in `errorToken`). Output for the
  same options is unchanged. New `parseHexColor`, `mirrorPosition`, `positionForPage`.
- `pdf/pdf-page-rotator`: the rotated file keeps bookmarks, internal links, named destinations,
  form fields, page labels and the title (it used to drop them). Files that only have an owner
  password open, and the output has no restrictions; a file cut short is refused as `damaged`.
  Errors are codes (`RotateError`) with `errorToken` for a bad range instead of English
  sentences. `rotatePdf` takes per-page `turns` or `pages: "all" | "odd" | "even" |
  "landscape" | "portrait" | "ranges"`; an angle that is not a whole quarter turn is
  `bad_angle`, and a file in which no page changes is `nothing_turned`. `readPdfInfo` returns
  `restricted`, `bookmarkCount`, `hasForm` and each page's shown size and rotation (`pages`).
  New `openPdfForRotate` / `rotateOpened` (parse once), `pickPages`, `turnsFor`, `quarterTurn`,
  `isLandscape`, `isPortrait` and `rotatedName`.
- `seo/keyword-density-checker`: a typographic apostrophe (’ or ʼ) is read as ', so "don’t" and
  "don't" are one word and a contraction written either way is a stop word. Counts and densities
  change for text that uses them; the API is the same.
- `system/gamepad-tester`: `PadStyle` adds `"standard"`, which names buttons by their place on a
  standard pad from the new `GamepadButtonDefinition.position` ("Face ↓", "L bumper"…).
  `describeGamepad` adds `maker` (the maker read from the id) and sets `style` by the new
  `autoStyle(id, mapping)`: `"generic"` (bare indices) for any pad without the standard mapping,
  whatever its maker, and `"standard"` for a standard pad of an unknown maker. PlayStation face
  buttons are labelled ×, ○, □ and △ instead of Cross, Circle, Square and Triangle.
  `summarizeProgress` takes a sixth argument, `names` (`InputNames`: `button`, `axis`, `position`),
  to name inputs in another language, and names buttons past index 16 `B17`, `B18`… (was `Button
  17`). Two-decimal values round halves up (0.375 gives 0.38). `summarizeDrift` takes its verdict
  from the two-decimal offset it reports (`driftVerdict`, `DRIFT_CLEAN_BELOW`, `DRIFT_MINOR_BELOW`),
  and `requiredDeadZonePercent` no longer gains a percent from floating-point error (0.07 gives 7,
  not 8), is 0 for an offset reported as 0.00 and at most 100. New test of full stick travel in 36
  directions: `createRimTrace`, `recordRim`, `rimSector`, `summarizeRim` (`RimReport`, `RimVerdict`:
  `"round"`, `"short"`, `"square"`, `"partial"`, `"pending"`), `RIM_SECTORS`, `RIM_MIN`,
  `RIM_SHORT_BELOW`, `RIM_SQUARE_ABOVE`. New `axisMoved` and `AXIS_MOVED_BY` (an axis counts as
  tested once it moves 0.5 from its first reading).
- `text/ai-text-cleaner`: `removeBoldMarkers` also strips the `#` of Markdown headings and drops
  rule lines (`---`, `***`, `___`), with the blank line after a rule that has one before it too;
  `countAiMarkers` counts them in `boldMarkers`. New `findAiMarkers(text)`: each marker as an
  `AiMarkerHit` (`index`, `length`, `kind`), sorted and without overlaps, one hit per run of spaces
  and only the marks of Markdown, not the words between them. New `INVISIBLE_NAMES` (short names
  such as NBSP and ZWSP for every invisible character the cleaner removes or replaces),
  `codePointLabel` ("U+00A0") and the type `AiMarkerKind`. Straight quotes become guillemets in
  linear time, so a long text no longer stalls.
- `text/find-and-replace-text`: regular expressions run with the `u` flag when the pattern allows
  it, so `\p{L}`, characters beyond U+FFFF and case folding work in any alphabet; a pattern valid
  only without it runs as before (`unicode: false` in the result). In regex mode the replacement
  reads `\n`, `\t`, `\r` and `\\` as the characters they name and `\1` to `\9` as `$1` to `$9`
  (`unescapeReplacement`). Whole word is checked inside the pattern, so a shorter alternative or a
  later start still matches where the longest hit touches a word. `error` is the bare reason,
  without the engine's "Invalid regular expression: /…/:" prefix, and `errorCode` gives it as a code
  (`RegexErrorCode`, from `classifyRegexError`); a bad pattern is reported while the text is empty
  too. The result gains `marks`, where the first `MAX_MARKS` (5,000) replacements sit in the output.
  New `replaceList(text, list, options?)` applies a list of pairs (one a line, split by a tab, `=>`
  or `→`) in one pass, longer search texts first and never searching inserted text again, so a list
  can swap two words; it returns `pairs`, `issues` (`ListIssue`) and `pairCounts`. New
  `parseReplaceList`, `MAX_MATCHES`, `MAX_PAIRS` and the types `ReplaceMark`, `ReplacePair`,
  `ParsedList`, `ReplaceListResult` and `ListIssueCode`.
- `text/readability-checker`: the result gains `hardWords`, the words of at least
  `longWordSyllables` syllables (`HardWord`: `word`, `syllables`, `count` and in `at` where its
  first 100 uses start), most used first, at most `HARD_WORDS_LISTED` (20), and `hardWordsDistinct`,
  how many different ones the text has. A name keeps its capital; other words are in lower case.
- `text/remove-line-breaks`: the default `mode` is now `"paragraphs"` (was `"all"`;
  `DEFAULT_OPTIONS` is exported). Every Unicode line break counts (vertical tab, form feed, NEL,
  U+2028 and U+2029 as well as LF and CR), and `inputLines` no longer counts an empty line after a
  final line break. New options: `rejoinHyphens` (on by default) joins a word split by a hyphen at a
  line end ("docu-" and "ment") and keeps the hyphen of compounds, ranges, names and Russian
  particles ("Rolls-Royce", "2019-2020", "кто-нибудь") or of a word the text writes with a hyphen
  elsewhere; a soft hyphen is always dropped. `keepLists` (on) starts a new line at each list item
  in paragraph mode (`LIST_MARKER_EXAMPLES`); `collapseSpaces` (off) turns runs of spaces and tabs
  into one space. The result gains `hyphensRejoined`, `hyphensKept`, `paragraphs` and `listItems`.
  New `splitLines` and `countLines`.
- `text/text-case-converter`: `"title"` follows the APA rule: articles, conjunctions and
  prepositions of up to three letters (`TITLE_MINOR_WORDS`) stay in lower case except first, last
  and after a colon, a dash or end punctuation; a word with a capital after its first letter (NASA,
  iPhone) stays as typed, and a line typed in capitals is read as lower case first. The old title
  case, every word capitalised, is the new `"capitalized"`. Sentence case starts a sentence at the
  start of every line and after opening quotes, brackets and bullets, not after "e.g." or "i.e.",
  and writes the pronoun "i" as "I". The code styles make one name per line instead of one for the
  whole text, split words at any character that is not a letter or a digit and drop an apostrophe
  inside a word (`identifierWords`). New styles `capitalized`, `alternating`, `inverse` and
  `constant` (CONSTANT_CASE); `CASE_TYPES` and `IDENTIFIER_CASES` list them. `TextCaseResult` gains
  `lines`, `names`, `emptyLines` (lines with no letter or digit, left empty) and `digitStart` (lines
  whose name starts with a digit).
- `text/text-line-sorter`: new modes `natural-asc` and `natural-desc` (file2 before file10) and
  `shuffle` (option `random` for the source); `LINE_SORT_MODES` lists them all. The option
  `separator` (`ItemSeparator`: `"line"`, `"comma"`, `"semicolon"`, `"space"`) sorts the items of a
  list and joins them on one line with ", ", "; " or " ". Numeric modes compare the first number
  exactly at any length, read with its thousands groups (1 000, 1,000, 1'000) and the decimal mark
  of `decimalMark`, or one detected from the list (`"auto"`, the default, falling back to
  `defaultDecimalMark`); a hyphen inside a word (item-10) is no longer a minus. The result gains
  `withoutNumber` and `decimalMark`. A final line break no longer adds an empty line, and length
  modes count code points instead of UTF-16 units. New `firstNumber`, `compareNumbers`,
  `detectDecimalMark` and the types `ParsedNumber` and `DecimalMark`.
- `text/text-repeater`: `unit: "characters"` makes `count` the exact length of the result (up to
  `MAX_OUTPUT_CHARACTERS`), the last copy cut between characters as the reader sees them: an emoji,
  a flag or an accented letter is never split, and `shortBy` and `nextWidth` tell how much is then
  missing. `scope: "lines"` repeats every line of the input in place. Numbering takes `numberStart`
  (0 to `MAX_NUMBER_START`), `numberPad` (zeros up to the width of the largest number) and
  `numberStyle` (`NumberStyle`: "1. ", "1) ", "#1 " or "№1 "). The result gains `capped` (the count
  was lowered to the maximum), `target` and `partial`. New `numberLabel` and the types `RepeatUnit`
  and `RepeatScope`.
- `text/text-to-ascii-art-generator`: five more FIGlet fonts, Lean, Script, Bubble, Digital and
  Small Slant (ids `lean`, `script`, `bubble`, `digital` and `smslant` in `ASCII_ART_FONTS`). The
  option `comment` (`AsciiArtComment`: `"slash"`, `"hash"`, `"block"`, `"dash"`, `"html"`) wraps the
  banner in a `//`, `#`, slash-star, `--` or `<!--` comment; the result gains `commentClash`, the
  closing mark (`*/`, `-->` or `--!>`) that the art itself contains and that would end the comment
  early ("" when none).
- `text/word-frequency-counter`: `totalWords` and `uniqueWords` count the whole text and no longer
  change with `minLength` or `excludeStopWords`, and `percentage` is the share of all words, not
  rounded (`roundShare` rounds it as shown: one decimal, two significant digits below 0.1 %). ё and
  е, ’ and ' (written as '), and composed and decomposed letters make one word; `minLength` counts
  letters only; Chinese, Japanese, Thai, Lao, Khmer and Burmese text is split into words with
  `Intl.Segmenter`. New options `phraseLength` (2 or 3: phrases inside one sentence met at least
  twice, out of `totalPhrases`; `excludeStopWords` drops those that start or end with a function
  word) and `stems` (a `StemLookup`, such as `dictionaryStems(new Hunspell(aff, dic))`, to count the
  forms of a word in one row). An entry may carry `forms`, the other spellings counted in it. The
  result gains `topWord`, the most frequent word that is not a function word, and `nausea`, computed
  from it. `toCsv(entries, header, lang?)` writes `;` and a decimal comma for `"ru"`, rounds with
  `roundShare` and quotes the header. New `toTsv`, `matchesFilter`, `tokenize`, `normalizeText`,
  `isStopWord`, `stopWordCounts`, `Hunspell`, `dictionaryStems` and the types `Token` and
  `StemLookup`.
- `utility/coin-flip`: `CoinFlipStats` adds `longest` and `longestSide` (the longest run in the
  history; the first run to reach that length keeps the side), so `computeStats` returns them too.
  New running tally that keeps no flip history: `emptyTally`, `addFlips`, `restoreTally` (a
  malformed or inconsistent stored value gives an empty tally), `tallyStats` (`CoinTally`). New
  best-of-N matches: `playBestOf` (odd N from 1 to `MAX_BEST_OF`, 99; `RangeError` otherwise),
  `isValidBestOf`, `bestOfLengths` (the chance of each match length), `BestOfResult`. New
  `runChance(flips, run)`, the exact chance of a run of `run` or more identical results in `flips`
  fair flips, and `MAX_COINS_PER_FLIP` (10,000).
- `utility/emoji-picker`: the catalogue holds every fully-qualified emoji of Emoji 18.0 (1,922, was
  780; skin tones are applied on request) with the English and Russian names and keywords of CLDR
  49.1 plus extra search words, so names differ from 0.4.0 (😀 is "широко улыбается" in Russian).
  `EMOJI_GROUPS` and `EMOJI_LIST` follow Unicode's group order (travel before activities), and the
  Russian label of `activity` is "Праздники и спорт". `Emoji` gains `version` and `toneVersion`,
  `EmojiMatch` gains `version` and `EmojiSearchResult` gains `hidden`. `searchEmoji` takes
  `maxVersion` (newer emoji are left out and counted in `hidden`; a newer skin tone is not applied).
  It matches whole words, word stems and word beginnings, no longer the middle of a word; Russian е
  and ё are one letter; a pasted emoji or a code point such as `U+1F600` finds the emoji; when a
  word matches some emoji whole, emoji that only start with it drop out (a last word still being
  typed keeps up to 24 of them after the others); among equal matches the most used emoji come
  first. Results and their order differ from 0.4.0. `findEmoji` also ignores the emoji presentation
  selector (U+FE0F), and `applySkinTone` puts the modifier wherever the catalogue records it (after
  both people of 🧑‍🤝‍🧑). New `EMOJI_VERSION`, `CLDR_VERSION`, `EMOJI_VERSION_YEARS`,
  `emojiVersionYear`, `longestEmoji`, `toHtmlEntity`, `versionSamples`.
- `utility/random-number-generator`: options add `decimals` (0 to `MAX_DECIMALS`, 6: draws in steps
  of 10^-decimals) and `exclude` (values and `[from, to]` ranges, at most `MAX_EXCLUDE_ITEMS`;
  excluded values are skipped by index, so every allowed value stays equally likely). A count below
  1 is now an error (`bad-count`) where it gave an empty result without one, and the count is
  checked before the bounds. Bounds with no whole number between them (or none with the chosen
  decimals) give `no-value-in-range`, where 1.2 to 1.8 gave `min-greater-than-max`. New error codes
  `bad-decimals`, `bad-count`, `no-value-in-range`, `too-many-exclusions` and `all-excluded`;
  `unsafe-range` gives `errorParams.limit`, smaller with decimals, and `not-enough-unique` counts
  the values left after exclusions. The result adds `available` and `excluded`; `errorParams` is
  typed `RandomNumberErrorParams`. New `parseNumberList` (reads "7, 13, 20-25; 40..45" into
  `ExcludeItem`s and the pieces it cannot read, `ParsedNumberList`), `combinations` and
  `repeatChance` (the chance that draws repeat a value).

## [0.4.0] - 2026-12-25

The PDF to Word converter (`pdf/pdf-to-word`, `convertPdf`) reads much more of a PDF as Word
structure. Its options gain `lines` and its report gains `lostBy`, `partialImages`,
`omittedImages`, `lineNumbers`, `clippedGlyphs`, `unclippedPages` and `symbolGlyphs`; nothing is
removed. A converted document can differ from
0.3.0's anywhere, so compare outputs before upgrading if you keep them.

Engines rebuilt with their tools change their API as well, among them
`convert/currency-converter`, `dev/base64`, `dev/regex-tester` and `math/fraction-calculator`:
read **Changed** before upgrading.

### Added

- 46 new modules under `pdf/`: the building blocks of the PDF reader, which can be imported on
  their own, for example `pdf/pdf-jpx` (a JPEG 2000 decoder), `pdf/pdf-ccitt` (CCITT fax
  Group 3 and 4), `pdf/jpeg-encoder` (baseline JPEG), `pdf/pdf-cmap` (a font's ToUnicode map),
  `pdf/pdf-font-decode` (from a glyph to its character), `pdf/pdf-bidi` and `pdf/math-linear`
  (a formula as one line of text).

PDF to Word

- Formulas are written as Word equations (Office Math). A displayed formula is a paragraph of
  its own, its number at the right margin; a formula set in a line of text stays in that line.
  Fractions, roots, scripts, operators with limits, delimiters, matrices, cases and accents are
  read from where the glyphs stand on the page. A structure the reader does not know (an
  under-brace, for example) is written as text.
- Numbers printed beside the lines (bills, court papers, pleading paper, preprints numbered every
  fifth line) are found and left out, so the text flows as paragraphs and lists. The option
  `lines: "keep"` keeps the lines as printed instead and lets Word number them, where Word's
  count can be the PDF's (every page numbered afresh or on from the page before, every line
  counted); elsewhere the numbers are left out. `lines: "text"` looks for none and leaves every
  number in the text. `stats.lineNumbers` gives the pages that had them, how they count,
  whether they were kept, how many numbers left the text (`labels`) and the pages whose numbers
  stayed (`failed`). Pleading paper needs the paper's own evidence (a page's worth of numbers on
  every page at the pitch of the text, its margin rule or running text beside them), so a scale
  down a drawing, chart ticks, an answer key or an unruled numbered form keeps its numbers.
- Contents lists become Word contents entries: one paragraph an entry, its page number after a
  right tab with the list's dot leader, a link to its heading (a bookmark there), the number a
  `PAGEREF` field, in the styles `TOC 1`–`TOC 4` and `TOC Heading`. Where the PDF has no
  bookmarks, the entries set the levels of the headings they name.
- Running titles that change with the chapter are written as `STYLEREF` fields of the heading
  they repeat; page numbers are `PAGE` fields that start where the PDF's numbering starts (roman
  front matter included), with a section for each numbering. A chapter title printed at the head
  of its own pages goes into a header of its own.
- Pictures compressed as CCITT fax (Group 3 and 4) or JPEG 2000 are decoded. Photos go into Word
  as JPEG, so a document of photos is several times smaller; pictures with transparency or few
  colours stay PNG. A picture whose data breaks off is written as far as it goes and counted in
  `stats.partialImages`, or skipped when under half of its rows are there.
- Chinese, Japanese and Korean fonts without a ToUnicode map are read through Adobe's tables of
  the Japan1, CNS1, GB1 and Korea1 collections, each loaded only when such a font is met; fonts
  under Adobe's predefined Unicode CMaps (UniGB, UniCNS, UniJIS, UniKS) read their codes as
  UTF-16.
- `stats.lostBy`: the glyphs with no character, by font and reason, largest count first. Fonts
  that store only glyph numbers (no map, no `cmap`, no glyph names) are reported with the reason
  `glyph-ids`: no converter can read that text.
- `stats.omittedImages`: pictures left out because they only paint again text that is written
  as text (the masks some word processors draw over the entries of a contents list).
- `stats.clippedGlyphs`: characters left out because a clip path hides them (not counted in
  `missingPercent`); `stats.unclippedPages`: pages where the clip would have hidden every
  character, whose text is written whole instead.
- `stats.symbolGlyphs`: glyphs of symbol and icon fonts kept at their private-use values in
  that font, which Word shows only where the font is installed (not counted in `lostGlyphs`).

Engines rebuilt with their tools

- `convert/csv-to-json-converter`: `numbers` ("plain" by default; "dot" for 1,234.5, "comma"
  for 1,5, 1 234,5 and 1.234,5, or "auto", which decides per column from the cells only one
  reading allows and keeps 12,500 as text with an `ambiguous-numbers` warning when a tab or
  pipe column gives no hint), `trim`, `nested` (objects from dotted headers), `format: "jsonl"`
  and `previewRecords`. The result adds `warnings`, `keys`, `preview` and `truncated`. On
  "auto", a column keeps its numbers as text when a cell has a leading zero (02134) or holds
  an IP address, a version or a date (192.168.100.137, 1.10.2, 12.03.2026), and when its only
  numbers are grouped by spaces (601 234 567, `grouped-text`); a semicolon column read with
  the decimal comma for want of a hint gets an `assumed-comma` note, and an explicit "comma"
  that reads an IP address as a number a `dotted-numbers` one. `isDottedQuad` is exported.
  Auto-detection gives a tie to tab, then semicolon, then pipe, then comma.
  `decodeCsvFile` reads a file's bytes (UTF-8, UTF-16 with a BOM, a Windows-1251 or -1252
  fallback told apart by the bytes, `null` for binary); `jsonFileName` names the download.
- `text/markdown-to-html`: `htmlDocument(body, title, lang?, styled?)` adds the page's
  styles (`DOCUMENT_CSS`) when `styled`. `markdownToHtml(md, { breaks, headingIds })` adds two
  opt-in options: soft breaks as `<br>` and GitHub-style heading ids (`headingSlug`).
  `decodeTextFile` reads a .md file's bytes (UTF-8, UTF-16 with a BOM, a code-page fallback,
  `null` for binary) and `htmlFileName` turns `README.md` into `README.html`.

### Changed

PDF to Word

- Tables: rows are read from the regularity of their steps and from the lines of a key column;
  column edges sit in the white between the columns, on a rule or a shading edge there. Tables
  without rules are told from text set in columns. A table at the foot of a page carries to the
  next page; stubs ending in leader dots, one-value rows, numbered marks beside text and wrapped
  cells are read as such. Cell margins and widths follow the PDF, and a table that stands out
  into the margins keeps its drawn width. Tables of right-to-left text are laid out from the
  right.
- Reading order: regions are read in a reading-order walk; gutters with one ragged side, lines
  that cross a gutter and white seen at the same place on several pages are measured as such.
  Headings in the margin beside their sections are read before them.
- Figures are found from their captions and take in their labels, keys and notes; text inside a
  chart stays with the chart as its alternative text. A small mark beside a paragraph floats.
- Headings and lists: headings in the size of the text (numbered, centred, in capitals or
  italics, in a series), run-in heads, and roman and lettered items are found; display titles on
  front pages stay whole.
- Running lines are found on more evidence: numbers that count the pages, roman page numbers,
  lines moved to another height on part of the pages. A footnote that runs over a page is
  joined and its "(continued)" notice left out.
- Right-to-left lines are read by the Unicode bidi algorithm run backwards on what the page
  draws, so brackets, numbers and Latin runs read in their order. Arabic drawn as presentation
  forms becomes its letters and can be searched in Word; marks go on their letter's line.
- Chinese and Japanese: no space is added in the white that typesetting leaves between Han or
  Kana and Latin letters or digits, nor between tracked Han characters; fixed-pitch CJK fonts no
  longer turn prose into code lines. Korean keeps its spaces.
- Fonts: glyphs with no character are named from the font's family where it is known (STIX
  calligraphic capitals, CMEX, MathTime Pro 2, esint, lasy, TeX bitmap figures), from a
  TrueType font's ligature records, or from the built-in encodings of Symbol and Zapf Dingbats.
  Symbol and icon fonts (Wingdings, Webdings, FontAwesome and the like) keep their glyphs at
  their private-use values, written in that font by its Word name (Wingdings 2, Segoe UI
  Symbol, Font Awesome) even in plain mode; a symbol font with no name Word knows loses them,
  counted in `lostGlyphs`. Zero-width joiners that join nothing are left out.
- Text that a clip path hides is left out, as a viewer shows the page; a clip operator with no
  path clips nothing, text in fonts that write downward is tested where it stands, and a page
  the clip would leave without text keeps all of it.
- Cell margins: each cell of a table with drawn lines takes its own left and right margin where
  the PDF leaves it less white than the table's, and decimal stops stand at one place in every
  cell and in both parts of a table carried over a page.
- Lines of code that fill the measure reach a little into the right margin, so Word keeps their
  last word on the line.
- Words: a hyphen at a line end inside a web address or after a slash is kept or dropped by the
  word's shape; small capitals broken at a line end are joined.
- `stats.skippedImages` also counts pictures whose data holds under half of their rows.
- Faster on long and formula-heavy documents: the passes over a page read each line once, and a
  scan under a recognised text layer is decoded only when it is kept.
- The reading above costs time, memory and size. On the four public files that the README of
  pdf-to-docx-browser measures, converted side by side with that package's 0.1.0 (Node 22.17),
  a conversion takes 1.25 to 3.3 times as long (0.1–1.0 s → 0.2–2.2 s) and the process's
  memory is 28–83% higher (122–568 MB → 167–739 MB); papers dense with formulas take up to about 1.5 times as long as before formulas
  were read. On a set of 69 public documents, the last readers (tables, formulas, Chinese,
  Japanese and Korean, fonts) raise peak memory by up to about 23% on one document and by 9–10%
  over the set. Bundled as in pdf-to-docx-browser, PDF to Word grows from 175 kB minified (67 kB
  gzipped) to 688 kB (256 kB gzipped); the CJK character tables, the JPEG 2000 decoder and the
  JPEG encoder add 225 kB (109 kB gzipped), loaded only when a PDF needs them.
- `pdf/pdf-to-jpg`: the page's display list decodes CCITT fax and JPEG 2000 pictures and the
  CJK, symbol and mathematics fonts above; each content stream keeps its own graphics state, a
  clip with no path clips nothing.
- `pdf/docx-read`: Word equations read as one line of text in more structures (roots with a
  degree, stacks, accents, matrices and cases, numbered equations), in the notation PDF to Word
  writes, so Word to PDF and Word to text read them the same way.

Engines rebuilt with their tools

- `dev/regex-tester`: `testRegex(pattern, flags, text, options?)` runs with exactly the flags
  given. It no longer adds `g` (without it only the first match is returned, as `exec()` finds
  it) and no longer drops letters: `d` and `v` are passed through, and an unknown or repeated
  flag, or `u` with `v`, is an error (`errorCode`, `errorFlag`). `matchCount` counts all matches
  up to `MAX_COUNTED` (100,000; `countCapped` when it stops) while `matches` keeps the first
  `MAX_DETAILED` (1,000). New per match: `captures`, every numbered and named group with its
  start and end. New in the result: `flags`, `global`, `groupCount`, `groupNames`, `hints`
  (`\w`/`\b` on non-Latin text, `\p{…}` without `u`, `[а-я]` without `ё`, PCRE and Python
  syntax) and `replaced` when `options.replacement` is given. New exports: `checkFlags`,
  `scanPattern`, `toRegexLiteral`, `parseRegexLiteral`, `FLAG_LETTERS`.
- `dev/base64`: `decodeBase64(input, charset?)` reads base64url (- and _), a `data:` prefix,
  quotes around the value and email headers with MIME encoded words (`=?UTF-8?B?…?=` and
  `?Q?`, each word in its own charset, plain text such as "Re: " kept), and no longer prints
  binary data as replacement characters: bytes with control characters or a known file
  signature give `result: null` and `code: "binary"`, with `bytes` and `fileType` (signatures
  made of letters, such as "BM" or "ID3", count only when the bytes are not plain text). Text
  that is not UTF-8 is read as UTF-16 (byte order mark or one shared high byte), Windows-1251,
  KOI8-R or Windows-1252 (`fallback`, `charset`). The result keeps `result` and `error` and
  adds `code`, `bytes`, `charset`, `fallback`, `fileType`, `mime`, `urlSafe`, `words` and
  `parseError` (code, character, line and column). `encodeBase64(text, options?)` takes
  `urlSafe`, `padding` and `lineLength`. New `encodeBytes`, `encodeText` (UTF-16LE and code
  pages, with an `unmappable` error), `textToBytes`, `parseBase64`, `decodeEncodedWords`,
  `decodeCodePage`, `guessCodePage`, `detectFileType`, `detectUtf16`, `hasBinaryBytes`,
  `hexDump`, `encodedLength`, `looksLikeBase64`, `BASE64_ALPHABET`, `BASE64URL_ALPHABET`,
  `CHARSETS`, `MIME_LINE`, `PEM_LINE`.
- `convert/currency-converter`: rates on a chosen date. `rateSources(date, today)` lists the
  tables to try (Exchange API from 2 March 2024, ECB reference rates through Frankfurter back
  to 4 January 1999, ExchangeRate-API as the backup for today); `parseRates` also reads the
  Exchange API shape, and `RatesTable.updated` is replaced by `date` (YYYY-MM-DD). Withdrawn
  currencies are offered only before their replacement (`WITHDRAWN`, `isCurrencyOn`,
  `currenciesOf`), and coins and metals not at all. `currencyName` names CNH, CLF, SLE, XCG,
  ZWG and the other codes `Intl` leaves bare. `convertCurrency` keeps `rate` and `inverseRate`
  for an invalid amount and gives `converted: NaN`. `POPULAR_CURRENCIES` is now per language
  (`{ en, ru }`). `formatAmount` shows three significant digits below one cent and "—" for
  NaN; `formatRate` gives "—" for a missing rate. New `parseAmount`, `conversionRows`,
  `TABLE_AMOUNTS`, `pickCurrency`, `formatTableDate`, `checkDate`, `isIsoDate`, `todayIso`,
  `PROVIDERS`.
  `rateSources` expects the UTC date as `today` (new `utcTodayIso`). ECB tables dated before
  2005 come back in TRL and ROL instead of Frankfurter's rescaled TRY and RON (`REDENOMINATED`,
  `restoreOldUnits`, applied by `parseRates`). `ECB_CODES` and `hasRatesBeforeReplacement` tell
  which replaced currencies any table can serve. `formatAmount` switches to significant digits
  below the currency's smallest unit (one yen, not one cent, for JPY).
- `convert/unit-converter`: eleven categories instead of four (area, speed, time, data size,
  pressure, energy and power join length, weight, temperature and volume), with micrometres,
  nautical miles, carats, quintals, US tons, cubic metres and feet, and imperial (UK) fluid
  ounces, pints and gallons next to the US ones. US volume labels now say "US". `amount` is
  rounded to 7 significant digits below 1,000,000 and to a whole number from there to 10¹⁵,
  and `value` is a plain number in that range ("1609344", not "1.6093e+6"); exponents are
  used only below 10⁻⁶ and from 10¹⁵ ("6.213712e-7"). Temperatures below absolute zero give
  the new error `below-absolute-zero`. New exports `UNIT_CATEGORIES`, `allUnits`, `convertOne`,
  `roundAmount`, `splitAmount`, `formatAmount`; `UnitDef` gains `symbol` and `system`.
- `convert/json-to-csv-converter`: reads the JSON with its own parser, so numbers reach the
  CSV exactly as written (19-digit IDs keep every digit) and errors carry a code, line and
  column (`errorInfo`, `JsonSyntaxError`). New options `flatten` (address.city columns),
  `arrays: "columns"` (tags.0, tags.1), `decimalComma`, `escapeFormulas` and `recordsPath`.
  An object that wraps an array of objects ({"data": [...]}) gives that array as rows
  (`candidates` lists the choices; `recordsPath: null` keeps the old one-row result), and JSON Lines input is read line by line. An empty
  array or objects without keys give a `notice` instead of an error. `parseJsonValues` and
  `stringifyJson` are exported.
- `convert/csv-to-json-converter`: nothing is dropped silently any more. A quote inside
  unquoted text is a character (`5" disk`), a quoted part followed by more text keeps its
  quotes (`"Pro" model`), a quote that is never closed is re-read as a
  character instead of swallowing the rest of the file, duplicate headers become `name_2`,
  empty ones `column_N`, and cells beyond the header are kept under `column_N`; each repair is
  reported in `warnings`. A leading BOM and an Excel `sep=` line are honoured, delimiter
  detection ignores quoted text, and TRUE/FALSE and ИСТИНА/ЛОЖЬ are booleans.
- `math/mortgage-calculator`: built on the `math/loan-calculator` schedule. New inputs `type`
  (`"annuity" | "differentiated"`), `extraMonthly`, `lumpSums` and `extraMode` (extra payments
  that shorten the term or lower the payment), `grant` (a sum such as Russian maternity capital
  paid with the down payment, month 0, or later as an extra payment), `insuranceRatePct` and
  `insuranceCoverPct` (insurance charged yearly on the balance at the start of each loan year).
  Invalid input sets a named `error` (`MortgageErrorCode`) instead of an unexplained empty
  result, with limits in `MORTGAGE_LIMITS` (price up to 1e12, rate up to 500%, term up to 50
  years); a negative tax, insurance or HOA is now an error (`"invalid-cost"`) rather than
  ignored; a one-off extra without a valid month is `"lump-month"`, and a grant that pushes the
  down payment over the price is `"grant-too-large"`. PMI's automatic end still follows the
  initial schedule; `pmiRequestMonth` gives the payment after which the balance is at 80% of
  the price (extra payments bring it forward), and `paymentAfterPmi` the first payment without
  PMI. PMI now applies whenever the loan is above 80% of the price (it was skipped for a down
  payment of 19.95–19.99%, which rounded to 20%). New
  result fields `type`, `firstPayment`, `lastPayment`, `payments`, `totalExtra`,
  `interestSaved`, `monthsSaved`, `withoutExtra`, `grantAtPurchase`, `insuranceByYear`,
  `totalInsurance`; `totalPrincipalInterest` now includes extra payments. New
  `mortgageRows`, `mortgageColumns`, `mortgageCsv` and `mortgageTsv` for the schedule table.
- `dev/css-grid-generator`: rebuilt around named areas. New `parseTrack` reads one track size
  (`fr`, lengths, `%`, `auto`, `min-content`, `max-content`, `minmax()`, `fit-content()`, a bare
  number as `fr`, a decimal comma) and returns a named `error` (`empty`, `invalid`, `negative`,
  `fr-min`, `several`, `math` for `calc()`/`min()`/`max()`/`clamp()`); `buildFixedGrid` writes
  `grid-template-areas` or `grid-area` lines with the matching HTML and an optional one-column
  `@media` stack, and refuses areas outside the grid or overlapping; `fitAreas` cuts areas to a
  smaller grid; `buildAutoGrid` writes `repeat(auto-fit | auto-fill, minmax(…, 1fr))` with an
  optional `min(…, 100%)` guard, and `autoLayout` gives the tracks, the visible `columns` and the
  card width at a container width. **Breaking:** `buildGridCss`, `formatTrack`,
  `buildItemDeclarations` and the `GridTrack` type are removed, and `buildTrackTemplate` now takes
  the tracks' CSS strings (`string[]`).

- `math/time-card-calculator`: a day is now refused with a named `error` instead of being
  counted wrong — `"overlap"` when the two punch pairs share any minute (also a second pair that
  starts before the first In, unless the whole span fits in 24 hours, as on a split night
  shift), `"break"` when the break is not whole minutes or `h:mm` (`"0.5"` is no longer half a
  minute), `"longBreak"` when the break is longer than the punches (it used to be clamped to a
  0:00 day); the result gains `hasOverlap`, `hasBadBreak` and `hasLongBreak`. An overtime
  multiplier below 1, or text that is not a number, sets `invalidRate` and every money figure
  to 0. **Breaking:** `overtimeTierMultiplier: 0` used to mean "no second step" and is now
  `invalidRate`; omit it or pass `""` instead. Each day result gains `pay` (with its daily
  overtime).

- `text/text-to-ascii-art-generator`: the FIGlet fonts Standard, Slant, Big and Small with lowercase,
  the full printable ASCII set and the Latin-1 letters, laid out with FIGlet's own fitting and
  smushing rules (output matches the `figlet` command); letters with other accents fall back to
  the plain letter. The 5×7 styles are one `pixel` font with options `fill`, `size` (`large`,
  `small`) and `effect` (`shadow`, `lean`), now with lowercase Latin and Cyrillic; the old ids
  `block`, `banner`, `stars`, `shadow` and `mini` still work, while `slant` is now the FIGlet
  font. Center and right alignment shift every row of a banner line by the same amount (rows
  used to be padded one by one, which sheared the letters). `AsciiArtFontInfo` gains `kind` and
  `lowercase`.

- `math/tip-calculator`: new `computeTip(bill, tipPercent, options)` works in whole minor units with
  exact decimal arithmetic, so half cents round up (10 % of 10.25 is 1.03, was 1.02); a total that
  does not split evenly is returned as `perPerson` / `tipPerPerson` splits (`highCount` people pay
  one cent more, the shares add up to the total); options `people` (whole, 1 to `MAX_PEOPLE`), `tax`
  and `tipOn` (tip on the bill before tax), `round` (`total` or `share`) with `roundStep`,
  `decimals` (0 for yen); named errors instead of silently counting 0 or 2.5 people as 1 or 2.
  `calculateTip` is kept with the same shape, now with exact half-up cents.

- `math/percentage-calculator`: new `calcWhole` (X is P% of what), `addPercent`,
  `subtractPercent` and `removeAddedPercent` (the number before P% was added, null at −100 %);
  `solvePercent(mode, a, b, lang)` parses the two fields in EN or RU notation and returns every
  result line with its calculation written out ("200 × 15 ÷ 100 = 30"), or a named error
  (`invalid`, `zero-whole`, `zero-percent`, `zero-from`, `minus-100`, `overflow`) instead of
  Infinity or a silent 0; `PERCENT_MODES`. `formatResult` / `resultText` write a real minus sign,
  no sign on 0, at least six significant digits for small values (0.0000001 % is no longer "0 %"),
  "m × 10ⁿ" beyond 1e21 and below 1e-12, and mark rounded answers with "≈". `calcPercentOf`
  multiplies before dividing, so 8.5 % of 1200 is exactly 102. The formula functions return
  null on overflow instead of Infinity.

- `image/image-resizer`: `parsePixels` (whole pixels, 1 to `MAX_SIDE`, named errors instead of
  silently using 0, -5, 1e3 or 12.7) and `parsePercent` (decimal comma, 1 to 1000 %);
  `targetSize` for a picture by size (one side with proportions, the typed side drives) or by
  percent, with `too-large` / `too-many-pixels` errors (`MAX_SIDE` 16000, `MAX_PIXELS` 100 MP);
  `planResize` places a picture of another shape by `crop` (centre), `pad` (margins) or
  `stretch`; `shapeDiffers`; `downscaleSteps` halves a large reduction so a single bilinear
  draw does not alias; `SIZE_PRESETS` / `sizePreset`, `PERCENT_PRESETS`, `outputFormat`
  ("keep" maps a file to JPEG / PNG / WebP), `resizeFormat`, `DEFAULT_QUALITY`, `JPEG_MATTE`;
  `RESIZE_FORMATS` entries carry `alpha`; re-exports `buildZip`, `zipEntryNames`, `ZipEntry`.
  `getResizeFilename` names an extension-only file "image".

- `image/image-cropper`: all geometry is in the picture's own pixels with whole-pixel results.
  `ASPECT_PRESETS` is replaced by `RATIO_PRESETS` (free, original, 1:1, 4:5, 3:4, 2:3, 9:16,
  16:9, 3:2, 4:3) with `presetRatio`, `parseRatio` (typed sides, decimal comma, 1:100 to 100:1)
  and `ratioLabel` ("4:3", or "1.33:1" when the reduced sides are large); `scaleCropRect` is
  removed. New: `moveCrop`, `resizeCrop` (eight handles, free or ratio-locked, the opposite edge
  or corner stays), `applyCropField` (typed width, height, left, top), `reshapeCrop` (new ratio,
  same area and centre), `cropOutputSize` (scale down to a width, never up), `defaultCropFormat`
  (a file keeps JPEG / PNG / WebP, anything else starts as PNG), `cropFormat`, `CROP_HANDLES`,
  `CROP_QUALITY`, `JPEG_MATTE`, `mmToPx` and `inchToPx`. `CROP_FORMATS` entries carry `alpha`.

- `utility/text-to-speech`: `chunkText` packs whole sentences from the new `splitSentences`,
  which ends a sentence only at ".", "!", "?" or "…" followed by a space and a capital letter, a
  digit, a quote or a dash, never after a known English or Russian abbreviation ("Dr.", "Jan.",
  "г.", "ул.", "т. е.") or a capital initial, so "3.14159", "belun.app" and "Dr. Smith" stay
  whole; an over-long sentence is cut at a comma, semicolon, colon or dash before words, and a
  cut between words never leaves "Dr." or "г." behind. The split is linear in the text length.
  `analyzeSpeech` counts words with Intl.Segmenter and times Chinese, Japanese and Korean by
  characters (`CJK_CPM`). `pickDefaultVoice` prefers a local voice of the language;
  `voiceLabel(voice, onlineSuffix)`. New `dominantScript`, `langScripts`, `voiceFitsText`,
  `voiceFitsScript`, `voiceSpeaks`, `endedWithoutSpeaking(letters, ms, rate)` (judged against
  `MAX_LETTERS_PER_SECOND`), and for an audio file made in the browser with Piper:
  `PIPER_VOICES` (pinned public-domain and CC0 voices with SHA-256 of model and config),
  `piperVoiceUrls`, `PIPER_ENGINE_FILES` (with SHA-256), `sha256Hex`, `matchesPin`,
  `piperDownloadSizes`, `megabytes`, `pickPiperVoice`, `pickPiperVoiceForScript`, `piperTextIssue`,
  `piperSentenceIds` (piper-phonemize ids to a voice's ids, merging Piper 1.5 vowel pairs),
  `piperScales`, `joinAudio`, `encodeWav`, `wavBytesPerSecond` and `audioFileName`.

- `utility/qr-code-generator`: versions 1-40 (was 1-10) and error correction levels L, M, Q and H
  (was M only); `generateQrCode(text, { ecLevel, boost, minVersion })` raises the level while the
  version stays the same and returns `errorCode`, `bytes`, `capacity`, `maxBytes`, `ecLevel` and
  `mask`; a lone surrogate is encoded as U+FFFD. New `qrCapacity`, `dataCodewords`, `fitVersion`,
  `alignmentPositions`, `utf8Length`, `QR_MAX_BYTES`, `QR_EC_LEVELS`, `QR_EC_RECOVERY`, payload
  builders `buildWifiPayload`, `buildVcardPayload` (vCard 3.0) and `buildMailtoPayload` with their
  issues, `contrastRatio`, `relativeLuminance`, `colourIssues`, `qrLogoPad`, `printedSideMm`.

- `utility/online-notepad`: `noteStats` counts characters as grapheme clusters without line
  breaks (empty lines add none) and words only with a letter or digit. New `noteToText` (plain
  text of a `contenteditable` tree, one line per drawn line, "- " / "1. " list markers, a map
  back to text nodes), `noteTitle`, `findMatches` (`MAX_MATCHES`), `textToNoteHtml`,
  `decodeTextFile` (UTF-8, UTF-16 with BOM, Windows-1251 fallback, `MAX_OPEN_BYTES`),
  `parseStoredNote`, `syncAction` (what a tab does when another tab saved or deleted its note)
  and `sortNotes`.

- `utility/click-speed-test`: `CLICK_TEST_DURATIONS` adds 15 and 100 seconds; new
  `DEFAULT_CLICK_TEST_DURATION`, `CLICK_SPEED_BANDS` (the rank table), `isInsideRun` (a run covers
  [0, duration) from the first click), `steadyRunClicks`, `clicksPerSecondSeries` (clicks in each
  second), `halvesCps` (first against second half) and `countDoubleClicks` (gaps under
  `DOUBLE_CLICK_GAP_MS`, 30 ms).

- `text/plagiarism-checker`: new `compareTexts(a, b, minWords)`: passages of at least
  `minWords` words (3-12, `MIN_WORDS`) or whole sentences found in both texts, with their
  positions in each, highlight spans per text, the share of each text found in the other
  (`foundPercent`), matching sentences, shared words with counts and the Jaccard index. Sentences
  also end at line breaks, "ё" is read as "е", NFD text is compared as NFC. Empty input and texts
  over `MAX_WORDS` (100,000) return an error code instead of zeros. `checkPlagiarism` keeps its
  result shape (deprecated); new `tokenize`, `countWords`, `normalizeWord`, `clampMinWords`.

- `text/lorem-ipsum-generator`: new `generatePlaceholder` with units `paragraphs`, `sentences`,
  `words`, `characters` (exact length, ending on a whole word) and `list`; a Russian (Cyrillic)
  vocabulary opening with a 33-letter pangram (`language: "ru"`); HTML output (`<p>`, `<ul>`) and
  `formatPlaceholder`; limits per unit in `LOREM_LIMITS`. No word follows itself and longer
  sentences get commas. `MAX_PARAGRAPHS` is now 100 (was 20); `generateLoremIpsum` keeps its
  signature.

- `seo/meta-tag-generator`: address fields are parsed: a bare host gets `https://`, a relative
  image path is resolved against the page URL, and a relative canonical, a non-http(s) scheme or
  an address with spaces is left out and reported in `issues` (`MetaTagIssue`). Title and
  description whitespace is collapsed; `normalizeTwitterHandle` accepts profile links and returns
  `null` for a name that is not 1-15 letters, digits or `_`. New inputs `imageAlt`, `locale`,
  `index`, `follow`, `basics`; the result has `serp` (pixel-measured desktop snippet), `tagCount`
  and the values used. Length statuses now follow the pixel width. New `parseAddress`,
  `collapseWhitespace`, `normalizeKeywords` (new `keywords` input), `robotsContent`,
  `imageSizeAdvice`, `imageCropPercent` and `displayHost`. A non-ASCII address gets the issue code
  `encoded` (it is written as Punycode and %-escapes).
- `seo/serp-snippet-preview`: an internationalised domain is shown in Unicode (пример.рф), not
  as `xn--` Punycode, in `url.domain` and `url.breadcrumb`.

- `pdf/pdf-splitter`: new modes `ranges` (each range is its own file, in the order typed),
  `bookmarks` (a file per top-level bookmark, named after it) and `size` (`maxBytes`, as many
  pages per file as fit; a page larger than the limit alone is marked `oversize`). Errors are
  codes (`SplitError`) with `errorToken` for a bad range instead of English sentences. Files
  that only have an owner password open; a file cut short is refused as `damaged`. Parts keep
  bookmarks, internal links, named destinations, form fields, page labels and the title of
  their pages. Output names follow the source (`report-1-p1-3.pdf`, `report-p3_7.pdf`,
  `report-split.zip` as `zipName`). `readPdfInfo` returns `restricted`, `chapters`,
  `bookmarkCount` and `hasForm`; new `openPdfForSplit`/`splitOpened` (parse once),
  `planSplit`, `parseRangeGroups`, `formatPageList`, `rangesFromStarts`, `halvesRanges`,
  `baseNameOf`, `partName`; `onProgress` option. `zipPdfFiles(files)` drops its unused name
  argument.
- `pdf/_pdf-lib`: `buildPdf(doc, selections, { keepDocument: true })` carries the
  document-level parts above with page references remapped; without the option output is
  unchanged. `parsePageRanges` accepts em dashes and minus signs. `PdfDocument` gains `root`
  and `info`; new `missingPageContent(doc)`.

- `math/loan-calculator`: new `calculateLoanMonths(principal, ratePct, months, options?)` with
  `type: "annuity" | "differentiated"` (equal principal, declining payments), `extraMonthly`,
  `lumpSums` (one-off extra payments by month) and `extraMode: "term" | "payment"` (an extra
  shortens the loan or lowers the payments after it). `calculateLoan(principal, ratePct, years,
  options?)` keeps its rounding of fractional years. The result gains `type`, `firstPayment`,
  `lastPayment`, `payments` (made, fewer than `months` when extras end the loan early),
  `totalExtra`, `withoutExtra`, `interestSaved` and `monthsSaved`; schedule rows gain `extra`.
  Inputs are capped by `LOAN_LIMITS` (600 months, 500% a year, 10^12) with new error codes
  `term-too-long`, `rate-too-high`, `principal-too-large` and `invalid-extra`. New helpers:
  `termToMonths`, `parseMoney` (reads "25,000" as 25000 on a Russian page and says so),
  `scheduleByYear`, `scheduleCsv`, `scheduleTsv` and `annuityPayment`.
- `dev/text-to-binary`: more encodings: `utf-16` (16-bit code units), `koi8-r`, `ibm866` and
  `code-points` (each character's Unicode number in base 2, the 0.2.0 form, so binary that
  other converters write that way can be read back; `byteCount` is `null` there, so its type
  is now `number | null`). New `breakdown(text, encoding, limit?)` (each character's code point
  and bits), `suggestEncodings(binary, current, currentResult?)` (the encodings the binary
  more likely came from when it reads badly: every encoding is tried and its text scored,
  close candidates are all returned) and `textScore(text)` behind it. A run of millions of
  bits without separators no longer overflows the call stack.
- `math/bmi-calculator`: `calculateBmi(weightKg, heightCm, scale?)` now refuses numbers that
  cannot be a person (height 50–272 cm, weight 2–650 kg, BMI 7–200; a height of 0.5–2.72 is read
  as metres) and returns no BMI with an `error` code instead; the result gains `bmiClass` (WHO
  thinness grades and obesity classes) and `error`. The healthy range is now the smallest to the
  largest weight whose displayed BMI is normal, so its upper end agrees with the category
  (72.1 kg at 170 cm shows 24.9 and is inside the range). New: `readBmiInput` (metric or
  feet/inches/stones/pounds fields, with the field to point at), `healthyRange(heightCm, scale,
  "kg" | "lb")`, `toHealthyRange`, `classify`, `scaleRows`, `shownBmi`, `SCALES` with the lower
  NICE NG246 thresholds (`"lower"`: overweight from 23, obesity from 27.5) and `LIMITS`.
- `math/calorie-calculator`: `calculateCalories(age, sex, heightCm, weightKg, activity, options?)`
  now refuses ages under 18 and over 120 and numbers that cannot be a person (the BMI
  calculator's height and weight checks): `bmr` and `tdee` are `null` with an `error` code
  instead of zeros. The fixed `mildLoss` / `loss` / `mildGain` / `gain` fields are replaced by
  `targets`: 0.25, 0.5 and 1 kg a week (7,700 kcal/kg) or 0.5, 1 and 2 lb (3,500 kcal/lb, option
  `unit: "lb"`), each with a `flag` when a loss goal falls under 1,200 kcal (women) / 1,500 kcal
  (men) or the BMI is under 18.5. Options pick the revised Harris-Benedict or the Katch-McArdle
  equation (`formula`, `bodyFatPct`). New: `readCalorieInput`, `computeCalories`, `bmrOf`,
  `calorieTargets`, `dailyChangeKcal`, `macroRanges` (IOM 2005 AMDR grams and the protein RDA),
  `GOALS`, `FLOOR_KCAL`, `CALORIE_LIMITS`, `AMDR`, `KCAL_PER_LB`.
- `math/fraction-calculator`: new `simplifyFraction(input, lang?)` brings one number to lowest
  terms with the working; `primeFactors(n)`. Repeating decimals are read in school notation
  (`0.(3)`, `0,1(6)`; fixed digits and period together up to `MAX_INPUT_PLACES` = 9) and shown
  exactly with the period in brackets when it fits in `MAX_REPEAT_DIGITS` = 20 places:
  `decimalExpansion` now reduces its input, returns `repeating` and gives `"0.1(6)"` for 1/6
  where it gave the rounded `"0.166667"`. The working gains a `repeating` step and a `factor`
  step (prime factors of both numbers and the GCD, when both are composite and up to
  `MAX_FACTOR`). `FractionResult.operands` is now `string[]`, the result gains `kinds`, and
  `localizeDecimal` keeps a bracketed period.

### Fixed

- `pdf/pdf-lib`, `pdf/pdf-filters`: a Flate content stream that breaks off keeps its operators up
  to the last whole one (the page is still reported as damaged), and a picture's Flate stream
  with no final block keeps the bytes it holds.

Still not read (see the README of
[`pdf-to-docx-browser`](https://github.com/belun-app/pdf-to-docx-browser#limits) for the full
list): JBIG2 pictures, fonts that store only glyph numbers, predefined byte CMaps such as
`ETenms-B5-H`, and text clip modes.

## [0.3.0] - 2026-12-12

Ten engines were rewritten or extended with their tools, and five of them change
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

[0.4.0]: https://github.com/belun-app/tool-engines/releases/tag/v0.4.0
[0.3.0]: https://github.com/belun-app/tool-engines/releases/tag/v0.3.0
[0.2.0]: https://github.com/belun-app/tool-engines/releases/tag/v0.2.0
[0.1.1]: https://github.com/belun-app/tool-engines/releases/tag/v0.1.1
[0.1.0]: https://github.com/belun-app/tool-engines/releases/tag/v0.1.0
