/**
 * OMML as the writer must write it (ECMA-376 `shared-math.xsd`), for the tests of the formula
 * writer (`_pdf-math-write.ts`) and of the equations of the Word file (`_docx.ts`).
 */
import { type XmlNode, textOf } from "./_xml.js";

/**
 * The children of each `m:` element in the order of ECMA-376 `shared-math.xsd`, and those it
 * must have. Properties are optional; arguments are required unless listed as optional.
 */
const SCHEMA: Record<string, { order: string[]; required: string[] }> = {
  "m:oMath": { order: [], required: [] },
  "m:oMathPara": { order: ["m:oMathParaPr", "m:oMath"], required: ["m:oMath"] },
  "m:oMathParaPr": { order: ["m:jc"], required: [] },
  "m:eqArr": { order: ["m:eqArrPr", "m:e"], required: ["m:e"] },
  "m:eqArrPr": {
    order: ["m:baseJc", "m:maxDist", "m:objDist", "m:rSpRule", "m:rSp"],
    required: [],
  },
  "m:r": { order: ["m:rPr", "w:rPr", "m:t"], required: ["m:t"] },
  "m:rPr": { order: ["m:lit", "m:nor", "m:scr", "m:sty"], required: [] },
  "m:f": { order: ["m:fPr", "m:num", "m:den"], required: ["m:num", "m:den"] },
  "m:fPr": { order: ["m:type"], required: [] },
  "m:rad": { order: ["m:radPr", "m:deg", "m:e"], required: ["m:deg", "m:e"] },
  "m:radPr": { order: ["m:degHide"], required: [] },
  "m:nary": { order: ["m:naryPr", "m:sub", "m:sup", "m:e"], required: ["m:sub", "m:sup", "m:e"] },
  "m:naryPr": {
    order: ["m:chr", "m:limLoc", "m:grow", "m:subHide", "m:supHide"],
    required: [],
  },
  "m:d": { order: ["m:dPr", "m:e"], required: ["m:e"] },
  "m:dPr": { order: ["m:begChr", "m:sepChr", "m:endChr", "m:grow", "m:shp"], required: [] },
  "m:sSub": { order: ["m:sSubPr", "m:e", "m:sub"], required: ["m:e", "m:sub"] },
  "m:sSup": { order: ["m:sSupPr", "m:e", "m:sup"], required: ["m:e", "m:sup"] },
  "m:sSubSup": {
    order: ["m:sSubSupPr", "m:e", "m:sub", "m:sup"],
    required: ["m:e", "m:sub", "m:sup"],
  },
  "m:acc": { order: ["m:accPr", "m:e"], required: ["m:e"] },
  "m:accPr": { order: ["m:chr"], required: [] },
  "m:bar": { order: ["m:barPr", "m:e"], required: ["m:e"] },
  "m:barPr": { order: ["m:pos"], required: [] },
  "m:m": { order: ["m:mPr", "m:mr"], required: ["m:mr"] },
  "m:mPr": {
    order: ["m:baseJc", "m:plcHide", "m:rSpRule", "m:cGpRule", "m:rSp", "m:cSp", "m:cGp", "m:mcs"],
    required: [],
  },
  "m:mcs": { order: ["m:mc"], required: ["m:mc"] },
  "m:mc": { order: ["m:mcPr"], required: [] },
  "m:mcPr": { order: ["m:count", "m:mcJc"], required: [] },
  "m:mr": { order: ["m:e"], required: ["m:e"] },
  "m:func": { order: ["m:funcPr", "m:fName", "m:e"], required: ["m:fName", "m:e"] },
  "m:limLow": { order: ["m:limLowPr", "m:e", "m:lim"], required: ["m:e", "m:lim"] },
  "m:limUpp": { order: ["m:limUppPr", "m:e", "m:lim"], required: ["m:e", "m:lim"] },
};

/** Argument elements: their content is a sequence of math, in any order. */
const ARGUMENTS = new Set(["m:e", "m:num", "m:den", "m:sub", "m:sup", "m:deg", "m:lim", "m:fName"]);
/** Elements with a value and no children. */
const LEAVES = new Set([
  "m:t",
  "m:type",
  "m:degHide",
  "m:chr",
  "m:limLoc",
  "m:grow",
  "m:subHide",
  "m:supHide",
  "m:begChr",
  "m:sepChr",
  "m:endChr",
  "m:shp",
  "m:pos",
  "m:count",
  "m:mcJc",
  "m:baseJc",
  "m:plcHide",
  "m:nor",
  "m:sty",
  "m:scr",
  "m:lit",
  "m:jc",
  "m:maxDist",
]);

/**
 * The breaches of the schema under `node`: an `m:` child out of order or missing, an element the
 * writer has no business writing. A `w:` element is looked into for the equations it holds.
 */
export function schemaBreaches(node: XmlNode, out: string[] = []): string[] {
  const name = node.name;
  // Word's own markup is walked through for the equations in it; a picture's holds none.
  if (!name.startsWith("m:")) {
    if (name.startsWith("w:")) for (const c of node.children) schemaBreaches(c, out);
    return out;
  }
  if (LEAVES.has(name)) {
    // A character property holds one character.
    const value = node.attrs["m:val"];
    if (/^m:(chr|begChr|sepChr|endChr)$/.test(name) && value !== undefined && [...value].length > 1)
      out.push(`${name} holds "${value}", more than one character`);
    return out;
  }
  const names = node.children.map((c) => c.name);
  const rule = SCHEMA[name];
  if (rule) {
    let at = 0;
    for (const n of names) {
      const k = rule.order.indexOf(n, at);
      if (k < 0 && name !== "m:oMath") out.push(`${n} out of order in ${name}: ${names.join(" ")}`);
      else at = n === "m:e" || n === "m:mr" || n === "m:mc" ? k : k + 1;
    }
    for (const r of rule.required)
      if (!names.includes(r)) out.push(`${name} has no ${r}: ${names.join(" ")}`);
  } else if (!ARGUMENTS.has(name)) out.push(`${name} is no element the writer should write`);
  for (const c of node.children) schemaBreaches(c, out);
  return out;
}

/** Arguments Word draws whatever they hold: an empty one shows a dashed box. */
const REQUIRED = new Set(["m:num", "m:den", "m:e", "m:lim", "m:fName"]);

/** The property that hides an argument when on. */
const HIDES: Record<string, [string, string]> = {
  "m:sub": ["m:naryPr", "m:subHide"],
  "m:sup": ["m:naryPr", "m:supHide"],
  "m:deg": ["m:radPr", "m:degHide"],
};

/** M7 over a whole part: every argument Word shows holds something (U+200B at least). */
export function emptyArguments(node: XmlNode, parent: XmlNode | null = null, out: string[] = []) {
  const hide = HIDES[node.name];
  const pr = hide && parent?.children.find((c) => c.name === hide[0]);
  const hidden = pr?.children.find((c) => c.name === hide[1])?.attrs["m:val"] === "1";
  const visible = REQUIRED.has(node.name) || (hide !== undefined && !hidden);
  if (visible && textOf(node) === "") out.push(`an empty ${node.name} in ${parent?.name}`);
  for (const c of node.children) emptyArguments(c, node, out);
  return out;
}
