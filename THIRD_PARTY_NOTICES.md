# Third-party notices

The code in this package is original work under the MIT licence (see [LICENSE](LICENSE)).
A few modules contain data, or follow rules, that come from third parties. Their notices follow.

| Module | What is reused | Licence |
| --- | --- | --- |
| `text/text-to-ascii-art-generator` | Glyphs of the FIGlet fonts `standard.flf`, `slant.flf`, `big.flf`, `small.flf`, `lean.flf`, `script.flf`, `bubble.flf`, `digital.flf` and `smslant.flf` (printable ASCII and Latin-1 letters), and FIGlet's horizontal smushing rules from `figlet.c` | [BSD 3-Clause](#figlet-fonts-and-figletc) |
| `pdf/_pdf-lib` | Advance widths (code points 32–126) of Helvetica, Helvetica-Bold, Times-Roman, Times-Bold, Times-Italic, Times-BoldItalic and Courier, and the widths of the WinAnsi typographic characters in Helvetica and Times-Roman, from the Adobe Core 14 AFM files | [Adobe AFM notice](#adobe-core-14-afm-font-metrics) |
| `pdf/pdf-to-jpg` | Advance widths (code points 32–126) of Helvetica and Times-Roman from the Adobe Core 14 AFM files | [Adobe AFM notice](#adobe-core-14-afm-font-metrics) |
| `pdf/_pdf-contents` | The rules, not the code, of OpenDataLoader PDF's `TableOfContentsProcessor.java` (at commit `f4993de3`): a contents item is a line that ends in a page number with text before it, the numbers of one list end at one right edge within 0.3 of their size, and the lines between two items belong to the item after them | [Apache License 2.0](#opendataloader-pdf) |
| `pdf/_pdf-agl`, `pdf/_pdf-font-decode` | The Adobe Glyph List 2.0 (glyph name → Unicode, e.g. `quoteleft` → `‘`), and the characters of its private-use values derived from it (`bracelefttp` U+F8F1 → `⎧`); the ITC Zapf Dingbats Glyph List 2.0 of the same repository (`a20` → `✔`), read through the glyph names of Zapf Dingbats' built-in encoding | [BSD 3-Clause](#adobe-glyph-list) |
| `pdf/_tex-encodings` | Six codes of the TeX math font encodings, taken from LaTeXML's font maps (`lib/LaTeXML/Engine/TeX_Fonts.pool.ltxml` at commit `0db6f47e`): OML 0x0F `ϵ`, 0x1E `ϕ`, 0x27 `φ`; OMS 0x01 `⋅`, 0x16 `⪯`, 0x17 `⪰`. The other codes were checked against the same maps. | [Public domain](#latexml) |
| `pdf/_pdf-math` | The large operators (class L) and relations (class R) of the Unicode Character Database's `MathClass-15.txt` (UTR #25, revision 15), as code point ranges | [Unicode License v3](#unicode-data-files) |
| `pdf/_pdf-math-write` | The rules, not the code, of QuireKit's OMML writer (`packages/math-omml` at commit `d856b4fc`): a matrix's rows padded to the widest, one column group with `m:count`, and the property defaults Word assumes (`m:barPr` bottom, `m:accPr` U+0302) | [MIT](#quirekit-math-omml) |
| `pdf/_pdf-model.fixture` | TeX's font parameters (axis height, numerator and denominator shifts, script shifts, rule thickness, big-operator spacing) as KaTeX's `src/fontMetrics.js` gives them, numbers only, for test fixtures | [MIT](#katex-font-metrics) |
| `pdf/_tex-metrics` | The vertical extents of the ink boxes (`B` llY and urY, 1/1000 em) of every glyph of CMEX7, CMEX8, CMEX9 and CMEX10 and of the radical sign of CMSY5 to CMSY10, from the AMS Type 1 AFM files as docling-parse ships them (`docling_parse/pdf_resources/fonts/custom/TeX/` at commit `63a79a3a`). That file is data under the OFL, not under this package's MIT licence. | [SIL Open Font License 1.1](#computer-modern-font-metrics) |
| `pdf/_pdf-walk` | The walk of Docling's rule-based reading order, ported to TypeScript (`docling/models/postprocessing/reading_order_rb.py` at commit `a0bd0155`): the links to the boxes directly below and to the right in a row, the widening of a box to its one neighbour above or below by at most 0.15 of the page's width, the order of neighbours, and the depth-first walk that climbs to the highest unread box first | [MIT](#docling) |
| `pdf/_pdf-ccitt` | The CCITT fax decoder (Group 3 and Group 4, `CCITTFaxDecode`) of pdf.js's `src/core/ccitt.js` at tag v5.4.530 (commit `50cc4ada`), ported to TypeScript with its code tables; pdf.js's port of the decoder of Xpdf. That module is licensed under the Apache License 2.0, not under this package's MIT licence, and its file says what was changed. | [Apache License 2.0](#pdfjs-ccitt-decoder) |
| `pdf/_pdf-japan1` | The character of each CID of the Adobe-Japan1 character collection and the CIDs UniJIS-UTF16-H gives some characters, derived from the Adobe-Japan1-7 CMaps of Adobe's cmap-resources (`Adobe-Japan1-7/CMap/` at commit `f5cf3bca`: the UniJIS Unicode CMaps, and the legacy CMaps decoded as Shift-JIS, EUC-JP and JIS X 0208) | [BSD 3-Clause](#adobe-cmap-resources) |
| `pdf/_pdf-cns1`, `pdf/_pdf-gb1`, `pdf/_pdf-korea1` | The character of each CID of the Adobe-CNS1, Adobe-GB1 and Adobe-Korea1 character collections, derived from the CMaps of Adobe's cmap-resources at the same revision (`Adobe-CNS1-7/CMap/`, `Adobe-GB1-6/CMap/`, `Adobe-Korea1-2/CMap/`: the UniCNS, UniGB and UniKS UTF-32 CMaps, and the legacy CMaps decoded as Big5, GBK, GB 18030 and EUC-KR) | [BSD 3-Clause](#adobe-cmap-resources) |
| `pdf/_pdf-mtpro2` | The character of each code of MathTime Professional 2's math italic, symbol and extension fonts, built from mtp2otf's design data (`tools/data/slots.tsv`, `stretch.tsv` and `constructed.tsv` at commit `8faea7b9`, v2.1) | [0BSD](#mtp2otf) |
| `pdf/_pdf-font-family` | The code positions of esint's integral signs (`esint.dtx` 1.2d: its `\DeclareMathSymbol` lines and the `charlist` of its METAFONT source) and of latexsym's eleven symbols in lasy (`latexsym.dtx`, `\DeclareMathSymbol`): which code is which sign, no code or file copied | [LaTeX Project Public License 1.3c](#esint-and-latexsym) |
| `pdf/_pdf-lattice` | The rules, not the code, of pdf2docx's stream-table borders (`pdf2docx/table/Border.py` at commit `3e1c2319`): a column edge is a range, the white between the two columns beside it, and takes the place of a rule in it first, of an edge of shading (not white) second, else its middle, with 1 pt of slack | [MIT](#pdf2docx) |
| `pdf/_pdf-jpx` | The JPEG 2000 decoder (`JPXDecode`) of pdf.js's `src/core/jpx.js` and its arithmetic decoder `src/core/arithmetic_decoder.js` at tag v4.1.392 (commit `fcb76a78`), the last release before pdf.js replaced them with OpenJPEG, ported to TypeScript with their probability and context tables. That module is licensed under the Apache License 2.0, not under this package's MIT licence, and its file says what was changed. | [Apache License 2.0](#pdfjs-jpeg-2000-decoder) |
| `pdf/_pdf-segment` | The rules, not the code, of Tesseract's tab-stop finder (`src/textord/tabfind.cpp`, `tabvector.cpp` and `alignedblob.cpp` at commit `c4d116e9`): candidate gutters at the right edges of lines as well as at their left edges, a ragged candidate held to more lines and a wider gutter than an aligned one, the median gutter of a candidate's lines, and the lines at its ends with less than half of it trimmed off | [Apache License 2.0](#tesseract-tab-stops) |
| `pdf/_pdf-figures` | The rules, not the code, of pdffigures2's figure proposals (`FigureDetector.scala` at commit `3d7ad467`): a caption's figure lies in the region beside it that reaches up to the nearest body text, other caption or table, and all in that region but body text (the graphics and the text set in them, such as a note between a plot and its caption) belongs to the figure | [Apache License 2.0](#pdffigures2) |
| `pdf/_jpeg-encoder` | The baseline JPEG encoder of jpeg-js's `lib/encoder.js` at commit `1031ccd7`, Andreas Ritter's JavaScript port of Adobe's ActionScript encoder, ported to TypeScript with its quantisation and Huffman tables, colour conversion and forward DCT. That module is licensed under the BSD 3-Clause licences below, not under this package's MIT licence, and its file says what was changed. | [BSD 3-Clause](#jpeg-js-encoder) |
| `pdf/_pdf-lattice` | The rules, not the code, of img2table (`src/img2table` at commit `fba48730`): the row step by regularity of `tables/common.py` `compute_row_ranges` (candidate steps, the most even row heights, a new row past 0.75 of the step), and the two measures of `tables/borderless/tables/filter`: network connectivity (filled cells whose row and column both hold two, under 0.35 no table) and text columns (two thirds of the lines filling 0.9 of their column, phrases of 25 characters or more) | [MIT](#img2table) |
| `pdf/_pdf-lattice` | The rules, not the code, of Camelot's hybrid parser (`camelot/parsers/hybrid.py` at commit `cc60ee97`): the aligned rows (a line that fills two columns or more), a line of one column goes on in the row above, and the rows of rules trusted from 0.55 of the aligned rows | [MIT](#camelot) |
| `pdf/_pdf-lattice` | The rule, not the code, of pdfplumber's alignment edges (`pdfplumber/table.py` `words_to_edges_v` at commit `af4c1b14`): words whose left or right edges lie within 1 pt stand on one edge of a column | [MIT](#pdfplumber) |
| `seo/serp-snippet-preview` | Advance widths of Liberation Sans Regular (an Arial-compatible font) for printable ASCII, Cyrillic U+0401, U+0410–U+044F and U+0451, and 16 punctuation marks, read from the font's `hmtx` table and scaled to 1/1000 em. The ASCII widths are identical to Helvetica's in the Adobe Core 14 AFM files. | [SIL Open Font License 1.1](#liberation-sans-font-metrics) |
| `utility/emoji-picker` | The emoji catalogue `_emoji-data.ts`: every fully-qualified emoji of the Unicode `emoji-test.txt` 18.0 with its group and version, and the English and Russian names and keywords of the CLDR 49.1 annotations (`common/annotations` and `common/annotationsDerived`), built by `scripts/build-emoji-data.mjs` | [Unicode License v3](#unicode-data-files) |

Not included in the package, used only by the test suite (installed as dev dependencies):
the Hunspell dictionaries `dictionary-en` (SCOWL, MIT AND BSD) and `dictionary-ru`
(Alexander Lebedev, BSD 3-Clause).

### Other data: where it comes from

These data sets are listed for transparency. They are original work of this package (MIT)
or uncopyrightable facts; no third-party file was copied.

- `utility/emoji-picker`: the extra search words added to the CLDR keywords (slang,
  emoticons, Russian everyday words) and the Russian names of the two emoji CLDR 49.1 does
  not name were written for this package (`scripts/emoji-extra-keywords.tsv`).
- `utility/typing-speed-test`: the 200 English words follow the order of Edward Fry's
  "Instant Words" frequency list of common English words; the first ~150 Russian words
  follow the lemma frequency ranking of the Russian National Corpus (Lyashevskaya and
  Sharov, 2009) and the rest are everyday nouns chosen for this package. Only single common
  words in frequency order are used.
- `text/stop-words`: the English list is the widely circulated "default English stop words"
  list of function words (pronouns, auxiliaries, prepositions and their contractions); the
  Russian list of pronouns, prepositions, conjunctions, particles and forms of the verb "to be" was
  compiled for this package.
- `text/text-to-ascii-art-generator`, 5×7 Pixel font: the Latin letters (capital and small),
  digits and punctuation follow the common 5×7 dot-matrix character shapes (as in the Hitachi
  HD44780 LCD character set) and were drawn by hand as `#`/`.` rows; the Cyrillic letters were
  drawn for this package.
- `pdf/_pdf-font-decode`: the family names Word knows Chinese, Japanese and Korean fonts by
  (MingLiU, SimSun, MS Mincho, Malgun Gothic, Noto Sans CJK JP, Kozuka Mincho Pro R and so on),
  matched to the fonts' PostScript names and to their own names in Chinese, Japanese and
  Korean, are facts taken from the font lists that Microsoft (the fonts of Windows and Office),
  Adobe (Acrobat's Asian fonts, Source Han, Kozuka), Google (Noto CJK), Apple (macOS) and Naver
  (Nanum) publish. `pdf/_pdf-blocks`: the line heights of `CJK_LINE_HEIGHTS` (ascender,
  descender and line gap of the font's `hhea` table) and the advances of `FIXED_ADVANCE_EM` (its
  `hmtx` table) are numbers read from the fonts. `pdf/_pdf-tags`: the PDFDocEncoding table is
  the one in annex D of ISO 32000-1.

Published formulas, constants and format tables (Flesch and Oborneva readability,
Mifflin-St Jeor, US Navy body fat, GS1 check digits, ISO/IEC 18004 QR
code tables, CRC-32, the PDF and ZIP specifications, and so on) are not listed here.

## FIGlet fonts and figlet.c

```
Copyright (C) 1991, 1993, 1994 Glenn Chappell and Ian Chai
Copyright (C) 1996, 1997, 1998, 1999, 2000, 2001 John Cowan
Copyright (C) 2002 Christiaan Keet
Copyright (C) 2011 Claudio Matsuoka
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:

1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.
3. Neither the name of the copyright holders nor the names of their
   contributors may be used to endorse or promote products derived
   from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS
FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE
COPYRIGHT HOLDERS OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT,
INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING,
BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS
OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR
TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE
USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## Adobe Core 14 AFM font metrics

Only the advance widths are used, transcribed into number tables; the AFM files
themselves are not distributed. Their notice:

```
Copyright (c) 1985, 1987, 1989, 1990, 1991, 1992, 1993, 1997 Adobe Systems Incorporated. All Rights Reserved.

This file and the 14 PostScript(R) AFM files it accompanies may be used,
copied, and distributed for any purpose and without charge, with or without
modification, provided that all copyright notices are retained; that the AFM
files are not distributed without this file; that all modifications to this
file or any of the AFM files are prominently noted in the modified file(s);
and that this paragraph is not modified. Adobe Systems has no responsibility
or obligation to support the use of the AFM files.
```

## Computer Modern font metrics

Only the vertical extents of glyph ink boxes are used, transcribed into a number table in
`pdf/_tex-metrics` from the AMS Type 1 AFM files of CMEX7–CMEX10 and CMSY5–CMSY10 (Version
003.002) as docling-parse ships them (https://github.com/docling-project/docling-parse, commit
`63a79a3a59af7250be4d546468137248b95fbdd2`); the fonts themselves are not distributed. That
module is licensed under the SIL Open Font License 1.1 and carries the same notices and licence
text. Their copyright and licence:

```
Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>),
    with Reserved Font Name CMEX7.
Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>),
    with Reserved Font Name CMEX8.
Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>),
    with Reserved Font Name CMEX9.
Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>),
    with Reserved Font Name CMEX10.
Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>),
    with Reserved Font Name CMSY5.
Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>),
    with Reserved Font Name CMSY6.
Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>),
    with Reserved Font Name CMSY7.
Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>),
    with Reserved Font Name CMSY8.
Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>),
    with Reserved Font Name CMSY9.
Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>),
    with Reserved Font Name CMSY10.

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://openfontlicense.org

-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

## Liberation Sans font metrics

Only advance widths are used, transcribed into number tables from LiberationSans-Regular.ttf
(the copy in the standard_fonts folder of the pdfjs-dist 4.10.38 npm package); the font
itself is not distributed. Its copyright and licence:

```
Digitized data copyright (c) 2010 Google Corporation
    with Reserved Font Arimo, Tinos and Cousine.
Copyright (c) 2012 Red Hat, Inc.
    with Reserved Font Name Liberation.

This Font Software is licensed under the SIL Open Font License,
Version 1.1.

This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL

SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007

PREAMBLE The goals of the Open Font License (OFL) are to stimulate
worldwide development of collaborative font projects, to support the font
creation efforts of academic and linguistic communities, and to provide
a free and open framework in which fonts may be shared and improved in
partnership with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves.
The fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works.  The fonts and derivatives,
however, cannot be released under any other type of license.  The
requirement for fonts to remain under this license does not apply to
any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such.
This may include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components
as distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting ? in part or in whole ?
any of the components of the Original Version, by changing formats or
by porting the Font Software to a new environment.

"Author" refers to any designer, engineer, programmer, technical writer
or other person who contributed to the Font Software.

PERMISSION & CONDITIONS

Permission is hereby granted, free of charge, to any person obtaining a
copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,in
   Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
   redistributed and/or sold with any software, provided that each copy
   contains the above copyright notice and this license. These can be
   included either as stand-alone text files, human-readable headers or
   in the appropriate machine-readable metadata fields within text or
   binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
   Name(s) unless explicit written permission is granted by the
   corresponding Copyright Holder. This restriction only applies to the
   primary font name as presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
   Software shall not be used to promote, endorse or advertise any
   Modified Version, except to acknowledge the contribution(s) of the
   Copyright Holder(s) and the Author(s) or with their explicit written
   permission.

5) The Font Software, modified or unmodified, in part or in whole, must
   be distributed entirely under this license, and must not be distributed
   under any other license. The requirement for fonts to remain under
   this license does not apply to any document created using the Font
   Software.

TERMINATION
This license becomes null and void if any of the above conditions are not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT.  IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM OTHER
DEALINGS IN THE FONT SOFTWARE.
```

## Adobe Glyph List

The Adobe Glyph List and the ITC Zapf Dingbats Glyph List (https://github.com/adobe-type-tools/agl-aglfn)
carry this notice.

```
Copyright 2002-2019 Adobe (http://www.adobe.com/).

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

Redistributions of source code must retain the above copyright notice, this
list of conditions and the following disclaimer.

Redistributions in binary form must reproduce the above copyright notice,
this list of conditions and the following disclaimer in the documentation
and/or other materials provided with the distribution.

Neither the name of Adobe nor the names of its contributors may be used to
endorse or promote products derived from this software without specific
prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE
LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.
```

## Unicode data files

```
UNICODE LICENSE V3

COPYRIGHT AND PERMISSION NOTICE

Copyright © 1991-2026 Unicode, Inc.

NOTICE TO USER: Carefully read the following legal agreement. BY
DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS.

IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall
not be used in advertising or otherwise to promote the sale, use or other
dealings in these Data Files or Software without prior written
authorization of the copyright holder.
```

## LaTeXML

Six codes of its TeX font maps are used as data (https://github.com/brucemiller/LaTeXML). Its licence:

```

THIS SOFTWARE IS IN THE PUBLIC DOMAIN:
  This software was developed at the National Institute of Standards and
Technology by employees of the Federal Government in the course of their
official duties. Pursuant to title 17 Section 105 of the United States
Code, this software is not subject to copyright protection in the U.S.
and is in the public domain.

To the extent that any copyright protections may be considered to be held
by the authors of this sofware in some jurisdiction outside the United
States, the authors hereby waive those copyright protections and dedicate
the software to the public domain. Thus, this license may be considered
equivalent to Creative Commons 0: "No Rights Reserved".
See http://creativecommons.org/about/cc0.

Note that, according to http://www.gnu.org/licences/license-list.html#PublicDomain,
public domain is compatible with GPL.

We would appreciate acknowledgement if the software is used.

CONTRIBUTOR NOTICE:
  Contributions of software patches and enhancements to this project
are welcome; such contributions are assumed to be under the same terms
as the software itself.  Specifically, if you contribute code, documention,
text samples or any other material, you are asserting and acknowledging that:
you are the copyright holder of the material or that it is in the public domain;
it does not contain any patented material; and that you waive any copyright
protections and dedicate the material to the public domain.

DISCLAIMER:
  LaTeXML is an experimental system provided by NIST as a public service.

The software is expressly provided "AS IS." NIST makes NO warranty of
any kind, express, implied, in fact or arising by operation of law,
including, without limitation, the implied warranty of
merchantability, fitness for a particular purpose, non-infringement
and data accuracy. nist neither represents nor warrants that the
operation of the software will be uninterrupted or error-free, or that
any defects will be corrected. NIST does not warrant or make any
representations regarding the use of the software or the results
thereof, including but not limited to the correctness, accuracy,
reliability, or usefulness of the software.

You are solely responsible for determining the appropriateness of
using and distributing the software and you assume all risks
associated with its use, including but not limited to the risks and
costs of program errors, compliance with applicable laws, damage to or
loss of data, programs or equipment, and the unavailability or
interruption of operation. This software is not intended to be used in
any situation where a failure could cause risk of injury or damage to
property.
```

## OpenDataLoader PDF

The rules of its contents-list detection are followed; none of its code is copied (https://github.com/opendataloader-project/opendataloader-pdf). It is licensed under the Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0). The copyright lines of the file and of the project's NOTICE:

```
Copyright 2025-2026 Hancom Inc.

Copyright 2025-2026 Hancom, Inc.
```

## Tesseract tab stops

The rules of its tab-stop finder are followed; none of its code is copied (https://github.com/tesseract-ocr/tesseract). It is licensed under the Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0). The copyright line of the three files:

```
(C) Copyright 2008, Google Inc.
```

## QuireKit math-omml

The rules of its OMML writer are followed; none of its code is copied (https://github.com/quirekit/quirekit).

```
MIT License

Copyright (c) 2026 Wang Yishuai, 上海轻书远行信息科技有限公司 and QuireKit contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## KaTeX font metrics

Numbers of its font metrics are used in test fixtures (https://github.com/KaTeX/KaTeX).

```
The MIT License (MIT)

Copyright (c) 2013-2020 Khan Academy and other contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## pdf.js CCITT decoder

`pdf/_pdf-ccitt` is a TypeScript port of `src/core/ccitt.js` of pdf.js
(https://github.com/mozilla/pdf.js, tag v5.4.530, commit
`50cc4adac01b8f35cf7d311b9eced150502936fe`). Its tests (`pdf/_pdf-ccitt.test`) hold the six
picture streams of pdf.js's `test/pdfs/ccitt_EndOfBlock_false.pdf` at the same tag, a file its
contributor made for pdf.js pull request 8901 (2017) and that pdf.js keeps in its repository
under the licence below. pdf.js has no NOTICE file. The copyright lines of `ccitt.js`:

```
Copyright 2012 Mozilla Foundation

Copyright 1996-2003 Glyph & Cog, LLC

The CCITT stream implementation contained in this file is a JavaScript port
of XPDF's implementation, made available under the Apache 2.0 open source
license.
```

Its licence:

```
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS
```

## pdf.js JPEG 2000 decoder

`pdf/_pdf-jpx` is a TypeScript port of `src/core/jpx.js` and `src/core/arithmetic_decoder.js` of
pdf.js (https://github.com/mozilla/pdf.js, tag v4.1.392, commit
`fcb76a78ddbbbb3b23d95b5866f0af3ccf834c7e`). Its tests (`pdf/_pdf-jpx.test`, pictures in
`pdf/_pdf-jpx.fixture`) hold the picture stream of pdf.js's `test/pdfs/jp2k-resetprob.pdf` at the
same tag, a file added with pdf.js pull request 14610 (2022, Mozilla's Bugzilla report 1731483)
and kept in pdf.js's repository under the licence below. pdf.js has no NOTICE file. The
copyright line of `jpx.js` and of `arithmetic_decoder.js`:

```
Copyright 2012 Mozilla Foundation
```

Its licence:

```
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS
```

## Docling

The reading-order walk of `pdf/_pdf-walk` is ported from Docling (https://github.com/docling-project/docling), `docling/models/postprocessing/reading_order_rb.py` at commit `a0bd0155522ad8d058d78a642f65b7fb4335a652`.

```
MIT License

Copyright The Docling Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Adobe CMap resources

The Adobe-Japan1, Adobe-CNS1, Adobe-GB1 and Adobe-Korea1 CMaps of cmap-resources
(https://github.com/adobe-type-tools/cmap-resources, commit
`f5cf3bca7fdfeaceb77aa82847e974f2306c20b4`), from which the data of `pdf/_pdf-japan1`,
`pdf/_pdf-cns1`, `pdf/_pdf-gb1` and `pdf/_pdf-korea1` is built.

```
Copyright 1990-2023 Adobe. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

Redistributions of source code must retain the above copyright notice,
this list of conditions and the following disclaimer.

Redistributions in binary form must reproduce the above copyright
notice, this list of conditions and the following disclaimer in the
documentation and/or other materials provided with the distribution.

Neither the name of Adobe nor the names of its contributors may be
used to endorse or promote products derived from this software without
specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## jpeg-js encoder

`pdf/_jpeg-encoder` is a TypeScript port of `lib/encoder.js` of jpeg-js
(https://github.com/jpeg-js/jpeg-js, commit `1031ccd7a63c641c16afb2430279d1598530a85c`, package licence
BSD-3-Clause). That file is "JPEG encoder ported to JavaScript and optimized by Andreas Ritter,
www.bytestrom.eu, 11/2009" from Adobe's encoder, and carries Adobe's notice:

```
Copyright (c) 2008, Adobe Systems Incorporated
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

* Redistributions of source code must retain the above copyright notice,
  this list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright
  notice, this list of conditions and the following disclaimer in the
  documentation and/or other materials provided with the distribution.

* Neither the name of Adobe Systems Incorporated nor the names of its
  contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS
IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

The licence of jpeg-js:

```
Copyright (c) 2014, Eugene Ware
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.
3. Neither the name of Eugene Ware nor the names of its contributors
   may be used to endorse or promote products derived from this software
   without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY EUGENE WARE ''AS IS'' AND ANY
EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL EUGENE WARE BE LIABLE FOR ANY
DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## mtp2otf

The design data of mtp2otf (https://github.com/satom-zk/mtp2otf, commit
`8faea7b970f6fecfa2a1e5a5f1d27703b31e8d2a`, v2.1; the same tables as v2.0 on CTAN,
`fonts/utilities/mtp2otf`), from which the data of `pdf/_pdf-mtpro2` is built. No file of the
MathTime fonts or of their LaTeX package is used. MathTime is a trademark of Publish or Perish, Inc.

```
BSD Zero Clause License

Copyright (C) 2026 Mizuki Sato

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

## esint and latexsym

`pdf/_pdf-font-family` reads which code of the esint10 and lasy fonts is which sign from the
sources of two LaTeX packages, both under the LaTeX Project Public License 1.3c
(https://www.latex-project.org/lppl/lppl-1-3c/): `esint.dtx` version 1.2d (2019/08/27) by Eddie
Saudrais (CTAN `macros/latex/contrib/esint`) and `latexsym.dtx` of the LaTeX base distribution
(Copyright 1993-2026 The LaTeX Project). Only those facts are used; no part of either file is in
this package.

## pdf2docx

The rules of its stream-table borders are followed; none of its code is copied (https://github.com/ArtifexSoftware/pdf2docx, `pdf2docx/table/Border.py` at commit `3e1c2319d6a3fbf2ae4d46c3ab734b7fc87bd9b4`).

```
Copyright (c) 2026 Artifex Software, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## pdffigures2

The rules of its figure proposals are followed; none of its code is copied (https://github.com/allenai/pdffigures2, `src/main/scala/org/allenai/pdffigures2/FigureDetector.scala` at commit `3d7ad46753d4a315cccd1c2bcab398380e88c534`, by the Allen Institute for Artificial Intelligence). It is licensed under the Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0); its licence file holds no copyright line of its own.

## img2table

The rules of its row ranges and of two of its table filter measures are followed; none of its code is copied (https://github.com/xavctn/img2table, at commit `fba48730e31debb85581f45d74c5a363b0f728a7`).

```
MIT License

Copyright (c) 2023 Xavier Canton

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## Camelot

The rules of its hybrid parser's aligned rows are followed; none of its code is copied (https://github.com/camelot-dev/camelot, `camelot/parsers/hybrid.py` at commit `cc60ee97bceca671bd70fb4ee99b0665adf3d77c`).

```
MIT License

Copyright (c) 2019-2024 Camelot Developers
Copyright (c) 2018-2019 Peeply Private Ltd (Singapore)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## pdfplumber

The rule of its alignment edges is followed; none of its code is copied (https://github.com/jsvine/pdfplumber, `pdfplumber/table.py` at commit `af4c1b149d736e876197c345a6b0378d17b3d189`).

```
The MIT License (MIT)

Copyright (c) 2015, Jeremy Singer-Vine

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
