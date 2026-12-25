/**
 * Ink boxes of the glyphs of TeX's math extension font (CMEX7-10) and of the radical sign of
 * its symbol font (CMSY5-10), as the AMS Type 1 versions of the Computer Modern fonts give them:
 * for each code, the bottom and the top of its ink (`B` llY and urY of the AFM, 1/1000 em, y up
 * from the glyph's origin). TeX draws these glyphs from an origin at their top, their ink
 * hanging under it: a summation sign of CMEX10 hangs one
 * em under its origin, a big parenthesis 1.159 em, the largest radical 2.96 em.
 *
 * Source: the AFM files `cmex7.afm` … `cmex10.afm` and `cmsy5.afm` … `cmsy10.afm` of
 * docling-parse (https://github.com/docling-project/docling-parse, commit
 * 63a79a3a59af7250be4d546468137248b95fbdd2, `docling_parse/pdf_resources/fonts/custom/TeX/`),
 * Version 003.002 of the fonts. Only the vertical extents of the boxes are kept; nothing else of
 * the files is used. This file is data derived from the Font Software and is licensed under the
 * SIL Open Font License 1.1, not under the MIT licence of the rest of this package
 * (oss/THIRD_PARTY_NOTICES.md). Its copyright notices, one for each font, as the AFM files give
 * them:
 *
 *   Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>), with
 *   Reserved Font Name CMEX7.
 *   Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>), with
 *   Reserved Font Name CMEX8.
 *   Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>), with
 *   Reserved Font Name CMEX9.
 *   Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>), with
 *   Reserved Font Name CMEX10.
 *   Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>), with
 *   Reserved Font Name CMSY5.
 *   Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>), with
 *   Reserved Font Name CMSY6.
 *   Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>), with
 *   Reserved Font Name CMSY7.
 *   Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>), with
 *   Reserved Font Name CMSY8.
 *   Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>), with
 *   Reserved Font Name CMSY9.
 *   Copyright (c) 1997, 2009 American Mathematical Society (<http://www.ams.org>), with
 *   Reserved Font Name CMSY10.
 *
 * This Font Software is licensed under the SIL Open Font License, Version 1.1.
 * This license is copied below, and is also available with a FAQ at:
 * https://openfontlicense.org
 *
 * -----------------------------------------------------------
 * SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
 * -----------------------------------------------------------
 *
 * PREAMBLE
 * The goals of the Open Font License (OFL) are to stimulate worldwide
 * development of collaborative font projects, to support the font creation
 * efforts of academic and linguistic communities, and to provide a free and
 * open framework in which fonts may be shared and improved in partnership
 * with others.
 *
 * The OFL allows the licensed fonts to be used, studied, modified and
 * redistributed freely as long as they are not sold by themselves. The
 * fonts, including any derivative works, can be bundled, embedded,
 * redistributed and/or sold with any software provided that any reserved
 * names are not used by derivative works. The fonts and derivatives,
 * however, cannot be released under any other type of license. The
 * requirement for fonts to remain under this license does not apply
 * to any document created using the fonts or their derivatives.
 *
 * DEFINITIONS
 * "Font Software" refers to the set of files released by the Copyright
 * Holder(s) under this license and clearly marked as such. This may
 * include source files, build scripts and documentation.
 *
 * "Reserved Font Name" refers to any names specified as such after the
 * copyright statement(s).
 *
 * "Original Version" refers to the collection of Font Software components as
 * distributed by the Copyright Holder(s).
 *
 * "Modified Version" refers to any derivative made by adding to, deleting,
 * or substituting -- in part or in whole -- any of the components of the
 * Original Version, by changing formats or by porting the Font Software to a
 * new environment.
 *
 * "Author" refers to any designer, engineer, programmer, technical
 * writer or other person who contributed to the Font Software.
 *
 * PERMISSION & CONDITIONS
 * Permission is hereby granted, free of charge, to any person obtaining
 * a copy of the Font Software, to use, study, copy, merge, embed, modify,
 * redistribute, and sell modified and unmodified copies of the Font
 * Software, subject to the following conditions:
 *
 * 1) Neither the Font Software nor any of its individual components,
 * in Original or Modified Versions, may be sold by itself.
 *
 * 2) Original or Modified Versions of the Font Software may be bundled,
 * redistributed and/or sold with any software, provided that each copy
 * contains the above copyright notice and this license. These can be
 * included either as stand-alone text files, human-readable headers or
 * in the appropriate machine-readable metadata fields within text or
 * binary files as long as those fields can be easily viewed by the user.
 *
 * 3) No Modified Version of the Font Software may use the Reserved Font
 * Name(s) unless explicit written permission is granted by the corresponding
 * Copyright Holder. This restriction only applies to the primary font name as
 * presented to the users.
 *
 * 4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
 * Software shall not be used to promote, endorse or advertise any
 * Modified Version, except to acknowledge the contribution(s) of the
 * Copyright Holder(s) and the Author(s) or with their explicit written
 * permission.
 *
 * 5) The Font Software, modified or unmodified, in part or in whole,
 * must be distributed entirely under this license, and must not be
 * distributed under any other license. The requirement for fonts to
 * remain under this license does not apply to any document created
 * using the Font Software.
 *
 * TERMINATION
 * This license becomes null and void if any of the above conditions are
 * not met.
 *
 * DISCLAIMER
 * THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
 * EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
 * MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
 * OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
 * COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
 * INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
 * DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
 * FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
 * OTHER DEALINGS IN THE FONT SOFTWARE.
 */

/** Code, bottom and top of the ink, 1/1000 em, for each font: `code bottom top` separated by commas. */
const INK: Record<string, string> = {
  CMEX7: [
    "0 -1150 49,1 -1150 49,2 -1150 49,3 -1150 49,4 -1150 49,5 -1150 49,6 -1150 49,7 -1150 49",
    "8 -1150 49,9 -1150 49,10 -1150 49,11 -1150 49,12 -626 26,13 -626 26,14 -1150 49,15 -1150 49",
    "16 -1750 49,17 -1750 49,18 -2350 49,19 -2350 49,20 -2350 49,21 -2350 49,22 -2350 49,23 -2350 49",
    "24 -2350 49,25 -2350 49,26 -2350 49,27 -2350 49,28 -2350 49,29 -2350 49,30 -2350 49,31 -2350 49",
    "32 -2950 49,33 -2950 49,34 -2950 49,35 -2950 49,36 -2950 49,37 -2950 49,38 -2950 49,39 -2950 49",
    "40 -2950 49,41 -2950 49,42 -2951 49,43 -2951 49,44 -2950 49,45 -2950 49,46 -1750 49,47 -1750 49",
    "48 -1763 48,49 -1763 48,50 -1751 48,51 -1751 48,52 -1750 49,53 -1750 49,54 -601 1,55 -601 1",
    "56 -912 -1,57 -912 -1,58 -899 12,59 -899 12,60 -1812 12,61 -1812 12,62 -312 12,63 -601 1",
    "64 -1750 61,65 -1750 61,66 -612 12,67 -612 12,68 -1750 49,69 -1750 49,70 -1000 0,71 -1400 0",
    "72 -1111 0,73 -2222 0,74 -1000 0,75 -1400 0,76 -1000 0,77 -1400 0,78 -1000 0,79 -1400 0",
    "80 -1000 0,81 -1000 0,82 -1111 0,83 -1000 0,84 -1000 0,85 -1000 0,86 -1000 0,87 -1000 0",
    "88 -1400 0,89 -1400 0,90 -2222 0,91 -1400 0,92 -1400 0,93 -1400 0,94 -1400 0,95 -1400 0",
    "96 -1000 0,97 -1400 0,98 555 742,99 568 770,100 567 770,101 603 722,102 618 750,103 617 750",
    "104 -1750 49,105 -1750 49,106 -1750 49,107 -1750 49,108 -1750 49,109 -1750 49,110 -1750 49,111 -1750 49",
    "112 -1151 49,113 -1751 49,114 -2351 49,115 -2951 49,116 -1800 25,117 -625 25,118 -576 49,119 -601 1",
    "120 -600 0,121 -600 0,122 -231 146,123 -231 146,124 0 377,125 0 377,126 -600 -1,127 -599 0",
    "128 -2950 49,159 -951 49,160 0 0,161 -1150 49,162 -1150 49,163 -1150 49,164 -1150 49,165 -1150 49",
    "166 -1150 49,167 -1150 49,168 -1150 49,169 -1150 49,170 -1150 49,173 -1150 49,174 -1150 49,175 -626 26",
    "176 -626 26,177 -1150 49,178 -1150 49,179 -1750 49,180 -1750 49,181 -2350 49,182 -2350 49,183 -2350 49",
    "184 -2350 49,185 -2350 49,186 -2350 49,187 -2350 49,188 -2350 49,189 -2350 49,190 -2350 49,191 -2350 49",
    "192 -2350 49,193 -2350 49,194 -2350 49,195 -2950 49,196 -599 0,208 0 679,209 0 713,210 -20 703",
    "211 0 713,212 0 676,213 0 679,214 0 683,215 0 703,216 0 683,217 0 683,218 0 703",
  ].join(","),
  CMEX8: [
    "0 -1154 45,1 -1154 45,2 -1154 45,3 -1154 45,4 -1154 45,5 -1154 45,6 -1154 45,7 -1154 45",
    "8 -1154 45,9 -1154 45,10 -1155 45,11 -1155 45,12 -624 24,13 -624 24,14 -1154 45,15 -1154 45",
    "16 -1754 45,17 -1754 45,18 -2354 45,19 -2354 45,20 -2354 45,21 -2354 45,22 -2354 45,23 -2354 45",
    "24 -2354 45,25 -2354 45,26 -2354 45,27 -2354 45,28 -2355 45,29 -2355 45,30 -2354 45,31 -2354 45",
    "32 -2954 45,33 -2954 45,34 -2954 45,35 -2954 45,36 -2954 45,37 -2954 45,38 -2954 45,39 -2954 45",
    "40 -2954 45,41 -2954 45,42 -2954 45,43 -2954 45,44 -2954 45,45 -2954 45,46 -1754 45,47 -1754 45",
    "48 -1767 44,49 -1767 44,50 -1755 44,51 -1755 44,52 -1754 45,53 -1754 45,54 -601 1,55 -601 1",
    "56 -912 -1,57 -912 -1,58 -899 12,59 -899 12,60 -1812 12,61 -1812 12,62 -312 12,63 -601 1",
    "64 -1754 57,65 -1754 57,66 -612 12,67 -612 12,68 -1755 45,69 -1755 45,70 -1000 0,71 -1400 0",
    "72 -1111 0,73 -2222 0,74 -1000 0,75 -1400 0,76 -1000 0,77 -1400 0,78 -1000 0,79 -1400 0",
    "80 -1000 0,81 -1000 0,82 -1111 0,83 -1000 0,84 -1000 0,85 -1000 0,86 -1000 0,87 -1000 0",
    "88 -1400 0,89 -1400 0,90 -2222 0,91 -1400 0,92 -1400 0,93 -1400 0,94 -1400 0,95 -1400 0",
    "96 -1000 0,97 -1400 0,98 557 743,99 570 771,100 570 771,101 603 722,102 618 750,103 617 750",
    "104 -1754 45,105 -1754 45,106 -1754 45,107 -1754 45,108 -1754 45,109 -1754 45,110 -1754 45,111 -1754 45",
    "112 -1155 46,113 -1755 46,114 -2355 46,115 -2955 46,116 -1800 23,117 -623 23,118 -578 46,119 -601 1",
    "120 -600 -1,121 -599 0,122 -224 136,123 -224 136,124 0 360,125 0 360,126 -600 -1,127 -599 0",
    "128 -2954 45,159 -955 46,160 0 0,161 -1154 45,162 -1154 45,163 -1154 45,164 -1154 45,165 -1154 45",
    "166 -1154 45,167 -1154 45,168 -1154 45,169 -1154 45,170 -1154 45,173 -1155 45,174 -1155 45,175 -624 24",
    "176 -624 24,177 -1154 45,178 -1154 45,179 -1754 45,180 -1754 45,181 -2354 45,182 -2354 45,183 -2354 45",
    "184 -2354 45,185 -2354 45,186 -2354 45,187 -2354 45,188 -2354 45,189 -2354 45,190 -2354 45,191 -2355 45",
    "192 -2355 45,193 -2354 45,194 -2354 45,195 -2954 45,196 -599 0,208 0 680,209 0 714,210 -21 704",
    "211 0 714,212 0 676,213 0 680,214 0 683,215 0 704,216 0 683,217 0 683,218 0 704",
  ].join(","),
  CMEX9: [
    "0 -1157 42,1 -1157 42,2 -1157 42,3 -1157 42,4 -1157 42,5 -1157 42,6 -1157 42,7 -1157 42",
    "8 -1157 42,9 -1157 42,10 -1157 42,11 -1157 42,12 -623 23,13 -623 23,14 -1157 42,15 -1157 42",
    "16 -1757 42,17 -1757 42,18 -2357 42,19 -2357 42,20 -2357 42,21 -2357 42,22 -2357 42,23 -2357 42",
    "24 -2357 42,25 -2357 42,26 -2357 42,27 -2357 42,28 -2357 42,29 -2357 42,30 -2357 42,31 -2357 42",
    "32 -2957 42,33 -2957 42,34 -2957 42,35 -2957 42,36 -2957 42,37 -2957 42,38 -2957 42,39 -2957 42",
    "40 -2957 42,41 -2957 42,42 -2958 42,43 -2958 42,44 -2957 42,45 -2957 42,46 -1757 42,47 -1757 42",
    "48 -1769 41,49 -1769 41,50 -1758 41,51 -1758 41,52 -1757 42,53 -1757 42,54 -601 1,55 -601 1",
    "56 -911 -1,57 -911 -1,58 -899 11,59 -899 11,60 -1811 11,61 -1811 11,62 -311 11,63 -601 1",
    "64 -1757 53,65 -1757 53,66 -611 11,67 -611 11,68 -1757 42,69 -1757 42,70 -1000 0,71 -1400 0",
    "72 -1111 0,73 -2222 0,74 -1000 0,75 -1400 0,76 -1000 0,77 -1400 0,78 -1000 0,79 -1400 0",
    "80 -1000 0,81 -1000 0,82 -1111 0,83 -1000 0,84 -1000 0,85 -1000 0,86 -1000 0,87 -1000 0",
    "88 -1400 0,89 -1400 0,90 -2222 0,91 -1400 0,92 -1400 0,93 -1400 0,94 -1400 0,95 -1400 0",
    "96 -1000 0,97 -1400 0,98 559 744,99 573 772,100 572 772,101 605 722,102 621 750,103 620 750",
    "104 -1757 42,105 -1757 42,106 -1757 42,107 -1757 42,108 -1757 42,109 -1757 42,110 -1757 42,111 -1757 42",
    "112 -1158 43,113 -1758 43,114 -2358 43,115 -2958 43,116 -1800 21,117 -621 21,118 -579 43,119 -601 1",
    "120 -600 0,121 -600 0,122 -218 127,123 -218 127,124 0 345,125 0 345,126 -600 -1,127 -599 0",
    "128 -2957 42,159 -958 43,160 0 0,161 -1157 42,162 -1157 42,163 -1157 42,164 -1157 42,165 -1157 42",
    "166 -1157 42,167 -1157 42,168 -1157 42,169 -1157 42,170 -1157 42,173 -1157 42,174 -1157 42,175 -623 23",
    "176 -623 23,177 -1157 42,178 -1157 42,179 -1757 42,180 -1757 42,181 -2357 42,182 -2357 42,183 -2357 42",
    "184 -2357 42,185 -2357 42,186 -2357 42,187 -2357 42,188 -2357 42,189 -2357 42,190 -2357 42,191 -2357 42",
    "192 -2357 42,193 -2357 42,194 -2357 42,195 -2957 42,196 -599 0,208 0 680,209 0 716,210 -22 705",
    "211 0 716,212 0 677,213 0 680,214 0 683,215 0 705,216 0 683,217 0 683,218 0 705",
  ].join(","),
  CMEX10: [
    "0 -1159 40,1 -1159 40,2 -1159 40,3 -1159 40,4 -1159 40,5 -1159 40,6 -1159 40,7 -1159 40",
    "8 -1159 40,9 -1159 40,10 -1160 40,11 -1160 40,12 -621 21,13 -621 21,14 -1159 40,15 -1159 40",
    "16 -1759 40,17 -1759 40,18 -2359 40,19 -2359 40,20 -2359 40,21 -2359 40,22 -2359 40,23 -2359 40",
    "24 -2359 40,25 -2359 40,26 -2359 40,27 -2359 40,28 -2359 40,29 -2359 40,30 -2359 40,31 -2359 40",
    "32 -2959 40,33 -2959 40,34 -2959 40,35 -2959 40,36 -2959 40,37 -2959 40,38 -2959 40,39 -2959 40",
    "40 -2959 40,41 -2959 40,42 -2960 40,43 -2960 40,44 -2959 40,45 -2959 40,46 -1759 40,47 -1759 40",
    "48 -1770 39,49 -1770 39,50 -1760 39,51 -1760 39,52 -1759 40,53 -1759 40,54 -601 1,55 -601 1",
    "56 -910 -1,57 -910 -1,58 -899 10,59 -899 10,60 -1810 10,61 -1810 10,62 -310 10,63 -601 1",
    "64 -1759 50,65 -1759 50,66 -610 10,67 -610 10,68 -1759 40,69 -1759 40,70 -1000 0,71 -1400 0",
    "72 -1111 0,73 -2222 0,74 -1000 0,75 -1400 0,76 -1000 0,77 -1400 0,78 -1000 0,79 -1400 0",
    "80 -1000 0,81 -1000 0,82 -1111 0,83 -1000 0,84 -1000 0,85 -1000 0,86 -1000 0,87 -1000 0",
    "88 -1400 0,89 -1400 0,90 -2222 0,91 -1400 0,92 -1400 0,93 -1400 0,94 -1400 0,95 -1400 0",
    "96 -1000 0,97 -1400 0,98 562 744,99 575 772,100 575 772,101 608 722,102 624 750,103 623 750",
    "104 -1759 40,105 -1759 40,106 -1759 40,107 -1759 40,108 -1759 40,109 -1759 40,110 -1759 40,111 -1759 40",
    "112 -1160 40,113 -1760 40,114 -2360 40,115 -2960 40,116 -1800 20,117 -620 20,118 -580 40,119 -601 1",
    "120 -600 0,121 -600 0,122 -214 120,123 -214 120,124 0 334,125 0 334,126 -600 -1,127 -599 0",
    "128 -2959 40,159 -960 40,160 0 0,161 -1159 40,162 -1159 40,163 -1159 40,164 -1159 40,165 -1159 40",
    "166 -1159 40,167 -1159 40,168 -1159 40,169 -1159 40,170 -1159 40,173 -1160 40,174 -1160 40,175 -621 21",
    "176 -621 21,177 -1159 40,178 -1159 40,179 -1759 40,180 -1759 40,181 -2359 40,182 -2359 40,183 -2359 40",
    "184 -2359 40,185 -2359 40,186 -2359 40,187 -2359 40,188 -2359 40,189 -2359 40,190 -2359 40,191 -2359 40",
    "192 -2359 40,193 -2359 40,194 -2359 40,195 -2959 40,196 -599 0,208 0 680,209 0 716,210 -22 705",
    "211 0 716,212 0 677,213 0 680,214 0 683,215 0 705,216 0 683,217 0 683,218 0 705",
  ].join(","),
  CMSY5: "112 -944 56",
  CMSY6: "112 -948 52",
  CMSY7: "112 -951 49",
  CMSY8: "112 -955 46",
  CMSY9: "112 -958 43",
  CMSY10: "112 -960 40",
};

/** The ink of a glyph: bottom and top, in em, y up from its origin. */
export type GlyphInk = readonly [number, number];

/** The tables read, by font name: at most one a font of `INK`. */
const cache = new Map<string, ReadonlyMap<number, GlyphInk>>();

/**
 * The ink boxes of a font by its PostScript name (no subset prefix), code by code, or null for a
 * font this table does not hold: CMEX7-10 (every glyph) and CMSY5-10 (the radical sign, code 0x70).
 */
export function texInk(fontName: string): ReadonlyMap<number, GlyphInk> | null {
  const name = fontName.toUpperCase();
  const known = cache.get(name);
  if (known !== undefined) return known;
  // A name the table does not hold is not kept: the names come from the PDFs read.
  const data = Object.hasOwn(INK, name) ? INK[name] : undefined;
  if (!data) return null;
  const map = new Map<number, GlyphInk>();
  for (const entry of data.split(",")) {
    const [code, bottom, top] = entry.split(" ").map(Number);
    map.set(code, [bottom / 1000, top / 1000]);
  }
  cache.set(name, map);
  return map;
}
