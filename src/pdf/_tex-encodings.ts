/**
 * Built-in encodings of the Computer Modern fonts, for LaTeX PDFs whose Type 1 fonts carry
 * neither a /ToUnicode map nor /Differences. Read as WinAnsi, "{", "fi" and Greek letters come
 * out as unrelated characters.
 */

const spread = (start: number, text: string): Array<[number, string]> =>
  [...text].map((c, i) => [start + i, c]);

/** OT1: the text faces (CMR, CMBX, CMTI, CMSS and so on). */
const OT1 = new Map<number, string>([
  ...spread(0, "ΓΔΘΛΞΠΣΥΦΨΩ"),
  [0x0b, "ff"],
  [0x0c, "fi"],
  [0x0d, "fl"],
  [0x0e, "ffi"],
  [0x0f, "ffl"],
  [0x10, "ı"],
  [0x13, "´"],
  [0x15, "˘"],
  [0x16, "¯"],
  [0x18, "¸"],
  [0x19, "ß"],
  [0x1a, "æ"],
  [0x1b, "œ"],
  [0x1c, "ø"],
  [0x1d, "Æ"],
  [0x1e, "Œ"],
  [0x1f, "Ø"],
  [0x22, "”"],
  [0x27, "’"],
  [0x3c, "¡"],
  [0x3e, "¿"],
  [0x5c, "“"],
  [0x5e, "ˆ"],
  [0x5f, "˙"],
  [0x60, "‘"],
  [0x7b, "–"],
  [0x7c, "—"],
  [0x7d, "˝"],
  [0x7e, "˜"],
  [0x7f, "¨"],
]);

/** The typewriter faces keep ASCII where OT1 does not. */
const OT1_TT = new Map<number, string>([
  [0x22, '"'],
  [0x27, "’"],
  [0x3c, "<"],
  [0x3e, ">"],
  [0x5c, "\\"],
  [0x5f, "_"],
  [0x60, "‘"],
  [0x7b, "{"],
  [0x7c, "|"],
  [0x7d, "}"],
]);

/** OML: math italic (CMMI). */
const OML = new Map<number, string>([
  ...spread(0x00, "ΓΔΘΛΞΠΣΥΦΨΩαβγδεζηθικλμνξπρστυφχψωεϑϖϱςϕ"),
  [0x3a, "."],
  [0x3b, ","],
  [0x3c, "<"],
  [0x3d, "/"],
  [0x3e, ">"],
  [0x3f, "⋆"],
  [0x40, "∂"],
  [0x60, "ℓ"],
  [0x7b, "ı"],
  [0x7d, "℘"],
]);

/** OMS: math symbols (CMSY). */
const OMS = new Map<number, string>([
  ...spread(0x00, "−·×∗÷⋄±∓⊕⊖⊗⊘⊙○∘•≍≡⊆⊇≤≥≼≽∼≈⊂⊃≪≫≺≻←→↑↓↔↗↘≃⇐⇒⇑⇓⇔↖↙∝′∞∈∋△▽"),
  [0x36, "̸"],
  [0x38, "∀"],
  [0x39, "∃"],
  [0x3a, "¬"],
  [0x3b, "∅"],
  [0x3c, "ℜ"],
  [0x3d, "ℑ"],
  [0x3e, "⊤"],
  [0x3f, "⊥"],
  [0x5b, "∪"],
  [0x5c, "∩"],
  [0x5e, "∧"],
  [0x5f, "∨"],
  [0x62, "⌊"],
  [0x63, "⌋"],
  [0x64, "⌈"],
  [0x65, "⌉"],
  [0x66, "{"],
  [0x67, "}"],
  [0x68, "⟨"],
  [0x69, "⟩"],
  [0x6a, "|"],
  [0x6b, "∥"],
  [0x6e, "\\"],
  [0x70, "√"],
  [0x72, "∇"],
  [0x73, "∫"],
  [0x78, "§"],
  [0x79, "†"],
  [0x7a, "‡"],
  [0x7b, "¶"],
]);

/** OMX: big operators and extensible delimiters (CMEX). */
const OMX = new Map<number, string>([
  ...spread(0x00, "()[]⌊⌋⌈⌉{}⟨⟩|∥/\\()()[]⌊⌋⌈⌉{}⟨⟩/\\()"),
  [0x50, "∑"],
  [0x51, "∏"],
  [0x52, "∫"],
  [0x53, "∪"],
  [0x54, "∩"],
  [0x58, "∑"],
  [0x59, "∏"],
  [0x5a, "∫"],
  [0x70, "√"],
  [0x71, "√"],
  [0x72, "√"],
  [0x73, "√"],
]);

/** The built-in encoding of a Computer Modern face by its PostScript name, or null. */
export function texEncoding(fontName: string): Map<number, string> | null {
  const name = fontName.toLowerCase();
  if (/^cm(sy|bsy)\d/.test(name)) return OMS;
  if (/^cm(mi|mib)\d/.test(name)) return OML;
  if (/^cmex/.test(name)) return OMX;
  if (/^cm(tt|sltt|itt|tcsc)/.test(name)) return OT1_TT;
  if (/^cm(r|bx|ti|sl|ss|csc|b|u|bxti|bxsl|dunh|ssbx|ssi|ssdc)[a-z]*\d/.test(name)) return OT1;
  return null;
}
