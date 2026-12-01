/**
 * A written solution for a triangle: given / steps / answer, with the user's own
 * numbers substituted into every formula. Used live by the calculator and at build
 * time for the worked examples on its pages, so the two never differ.
 *
 * Lines are plain text; an index is written as `h_a` (pages show it as a subscript).
 */

import { formatNumber } from "../_num.js";
import { type AngleUnit, formatAngle } from "./_triangle-angle.js";
import { type Surd, exactArea, formatSurd, surd, whole } from "./_triangle-exact.js";
import type { TriangleInput, TriangleResult } from "./triangle.js";

export interface SolutionStep {
  title: string;
  lines: string[];
}

export interface TriangleSteps {
  givenLabel: string;
  given: string;
  steps: SolutionStep[];
  /** The first `core` steps find sides, angles and area; the rest is heights, radii, etc. */
  core: number;
  answerLabel: string;
  /** "a = 7", "A ≈ 48.19°", "S = 12√5 ≈ 26.8328", … */
  answer: string[];
  /** The area with a root kept, "12√5", when the sides give one. */
  exactArea: string | null;
}

export interface StepOptions {
  lang: "en" | "ru";
  unit?: AngleUnit;
  /** SSA: every triangle that fits, and which of them this is (0-based). */
  solutions?: readonly TriangleResult[];
  index?: number;
}

/** Up to `decimals` places; tiny non-zero values get enough places to stay visible. */
export function formatTriangleValue(n: number, lang: string, decimals = 4): string {
  const abs = Math.abs(n);
  const needed = abs > 0 && abs < 1 ? Math.ceil(-Math.log10(abs)) + 2 : 0;
  return formatNumber(n, lang, { maxDecimals: Math.min(12, Math.max(decimals, needed)) });
}

const RU = {
  given: "Дано",
  answer: "Ответ",
  exists: "Проверяем, что треугольник существует",
  longest: (sum: string, max: string) =>
    `${sum} > ${max}: две короткие стороны вместе длиннее самой длинной`,
  cosines: "Углы по теореме косинусов",
  thirdAngle: (full: string) => `Третий угол: сумма углов равна ${full}`,
  sideCos: "Третья сторона по теореме косинусов",
  sidesSin: "Стороны по теореме синусов",
  sideSin: "Третья сторона по теореме синусов",
  angleSin: "Второй угол по теореме синусов",
  ssaTwo: (b1: string, b2: string, n: number) =>
    `Подходят оба угла, ${b1} и ${b2}: вместе с A они меньше развёрнутого. Здесь треугольник ${n}.`,
  ssaOne: (b1: string, b2: string) =>
    `Второй вариант, ${b2}, не подходит: вместе с A получается развёрнутый угол или больше. Остаётся ${b1}.`,
  ssaRight: "Синус равен 1: угол прямой, треугольник один",
  heron: "Площадь по формуле Герона",
  areaSin: "Площадь по двум сторонам и углу между ними",
  areaLegs: "Площадь по двум катетам",
  areaBase: "Площадь по основанию и высоте",
  areaEqui: "Площадь равностороннего треугольника",
  areaCoords: "Площадь по координатам вершин",
  pythagoras: "По теореме Пифагора",
  pythagorasCheck: "Проверяем теорему Пифагора",
  acute: "Острые углы",
  byAngle: "Стороны через острый угол",
  isoAngles: "Углы: при основании они равны",
  isoSides: "Прямоугольная половина: высота делит основание пополам",
  equiSide: "Сторона и высота",
  equiAngles: "Все углы равны",
  lengths: "Длины сторон по координатам",
  centroid: "Точка пересечения медиан",
  perimeter: "Периметр и полупериметр",
  heights: "Высоты",
  radii: "Радиусы вписанной и описанной окружностей",
  medians: "Медианы и биссектрисы",
  kind: "Вид треугольника",
  kinds: {
    equilateral: "равносторонний",
    isosceles: "равнобедренный",
    scalene: "разносторонний",
    right: "прямоугольный",
    acute: "остроугольный",
    obtuse: "тупоугольный",
  },
  largest: (angle: string) => `наибольший угол ${angle}`,
  baseOnly:
    "Основание и высота задают только площадь: вершину можно двигать параллельно основанию, поэтому таких треугольников бесконечно много.",
  tan: "tg",
  arctan: "arctg",
};

type Texts = typeof RU;

const EN: Texts = {
  given: "Given",
  answer: "Answer",
  exists: "Check that the triangle exists",
  longest: (sum, max) =>
    `${sum} > ${max}: the two shorter sides together are longer than the longest`,
  cosines: "Angles by the law of cosines",
  thirdAngle: (full) => `Third angle: the angles add up to ${full}`,
  sideCos: "Third side by the law of cosines",
  sidesSin: "Sides by the law of sines",
  sideSin: "Third side by the law of sines",
  angleSin: "Second angle by the law of sines",
  ssaTwo: (b1, b2, n) =>
    `Both angles fit, ${b1} and ${b2}: with A they stay below a straight angle. This is triangle ${n}.`,
  ssaOne: (b1, b2) =>
    `The other candidate, ${b2}, does not fit: with A it reaches a straight angle. ${b1} remains.`,
  ssaRight: "The sine is 1: the angle is right and there is one triangle",
  heron: "Area by Heron's formula",
  areaSin: "Area from two sides and the angle between them",
  areaLegs: "Area from the two legs",
  areaBase: "Area from the base and height",
  areaEqui: "Area of an equilateral triangle",
  areaCoords: "Area from the coordinates",
  pythagoras: "By the Pythagorean theorem",
  pythagorasCheck: "Check the Pythagorean theorem",
  acute: "Acute angles",
  byAngle: "Sides from the acute angle",
  isoAngles: "Angles: the two at the base are equal",
  isoSides: "The right-angled half: the height halves the base",
  equiSide: "Side and height",
  equiAngles: "All angles are equal",
  lengths: "Side lengths from the coordinates",
  centroid: "Where the medians meet",
  perimeter: "Perimeter and semi-perimeter",
  heights: "Heights",
  radii: "Radii of the inscribed and circumscribed circles",
  medians: "Medians and bisectors",
  kind: "Type of triangle",
  kinds: {
    equilateral: "equilateral",
    isosceles: "isosceles",
    scalene: "scalene",
    right: "right",
    acute: "acute",
    obtuse: "obtuse",
  },
  largest: (angle) => `the largest angle is ${angle}`,
  baseOnly:
    "A base and a height fix only the area: the third vertex can slide parallel to the base, so infinitely many triangles fit.",
  tan: "tan",
  arctan: "arctan",
};

const RAD = Math.PI / 180;
/** Outside this range the written numbers stop being readable. */
const MIN_SIDE = 1e-4;
const MAX_SIDE = 1e7;

/** sin of the angles whose sine is √n / 2. */
const HALF_ROOT_SIN: Record<number, number> = { 30: 1, 45: 2, 60: 3, 120: 3, 135: 2, 150: 1 };

const has = (v: number | undefined): v is number => typeof v === "number" && !Number.isNaN(v);

/** √v as a simplified root when v is a whole number; null when there is nothing to keep. */
function exactRoot(v: number): Surd | null {
  const n = whole(v);
  return n === null ? null : surd(n);
}

/** ½·a·b·sin C with a root for the table angles. */
function exactAreaSin(a: number, b: number, C: number): Surd | null {
  const n = HALF_ROOT_SIN[C];
  if (!n || !Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return null;
  return surd(a * b * (a * b) * n, 4);
}

function areaSurd(input: TriangleInput, r: TriangleResult): Surd | null {
  if (input.mode === "sas") {
    return exactAreaSin(input.a as number, input.b as number, input.C as number);
  }
  return exactArea(r.a, r.b, r.c);
}

/**
 * The written solution; null when the numbers are too large or too small to write out.
 * `r` is the solved triangle (undefined in "base" mode, which has no triangle).
 */
export function triangleSteps(
  input: TriangleInput,
  r: TriangleResult | undefined,
  options: StepOptions,
): TriangleSteps | null {
  const { lang, unit = "deg" } = options;
  const t = lang === "ru" ? RU : EN;
  // A real minus sign, as in the formulas around it.
  const N = (v: number) => formatTriangleValue(v, lang).replace(/^-/, "−");
  const ang = (v: number) => formatAngle(v, unit, lang);
  const FULL = unit === "rad" ? "π" : "180°";
  const RIGHT = unit === "rad" ? "π/2" : "90°";

  /** "= 5" when the printed number is the value itself, "≈ 26.8328" when it is rounded. */
  const eq = (v: number): string => {
    const text = N(v);
    const shown = Number(v.toFixed(4));
    const exact = Math.abs(v) >= 1e-4 && Math.abs(v - shown) <= 1e-9 * Math.max(1, Math.abs(v));
    return `${exact || v === 0 ? "=" : "≈"} ${text}`;
  };
  const eqA = (deg: number): string => {
    const scale = unit === "dms" ? 60 : 100;
    const exact = unit !== "rad" && Math.abs(deg * scale - Math.round(deg * scale)) <= 1e-8;
    return `${exact ? "=" : "≈"} ${ang(deg)}`;
  };
  /** "= √720 = 12√5 ≈ 26.8328"; the simplified root only when it says something new. */
  const eqRoot = (square: number, exact: Surd | null = exactRoot(square)): string => {
    const value = eq(Math.sqrt(square));
    // A radicand that had to be rounded would make a false "= √…".
    if (!eq(square).startsWith("=")) return exact ? `= ${formatSurd(exact)} ${value}` : value;
    const root = `√${N(square)}`;
    const simple = exact && formatSurd(exact) !== root ? ` = ${formatSurd(exact)}` : "";
    return `= ${root}${simple} ${value}`;
  };
  /** A length: "= 5", "= 5√3 ≈ 8.6603" when its square is whole, "≈ 8.66" otherwise. */
  const eqL = (v: number): string => {
    const root = exactRoot(v * v);
    return root ? `= ${formatSurd(root)} ${eq(v)}` : eq(v);
  };
  const neg = (v: number) => (v < 0 ? `(${N(v)})` : N(v));

  const { mode } = input;

  if (mode === "base") {
    const a = input.a as number;
    const h = input.h as number;
    const big = Math.max(a, h);
    if (Math.min(a, h) < MIN_SIDE || big > MAX_SIDE) return null;
    const area = (a * h) / 2;
    return {
      givenLabel: t.given,
      given: `a ${eqL(a)}, h ${eqL(h)}`,
      steps: [
        {
          title: t.areaBase,
          lines: [`S = a · h / 2 = ${N(a)} · ${N(h)} / 2 ${eq(area)}`, t.baseOnly],
        },
      ],
      core: 1,
      answerLabel: t.answer,
      answer: [`S ${eq(area)}`],
      exactArea: null,
    };
  }

  if (!r) return null;
  const { a, b, c, angleA: A, angleB: B, angleC: C, area: S } = r;
  if (Math.min(a, b, c) < MIN_SIDE || Math.max(a, b, c) > MAX_SIDE) return null;
  const p = r.semiperimeter;
  const steps: SolutionStep[] = [];
  const add = (title: string, ...lines: string[]) => steps.push({ title, lines });
  const exact = areaSurd(input, r);
  const eqArea = exact ? `= ${formatSurd(exact)} ${eq(S)}` : eq(S);

  // One angle from three sides: "cos A = (b² + c² − a²) / (2bc) = … ".
  const cosLines = (name: "A" | "B"): string[] => {
    const [o, q, s] = name === "A" ? [a, b, c] : [b, a, c];
    const [lo, lq, ls] = name === "A" ? ["a", "b", "c"] : ["b", "a", "c"];
    // (far² − o²) as a product: near 90° the squares would cancel to 0.
    const [near, far] = q < s ? [q, s] : [s, q];
    const cos = (near * near + (far - o) * (far + o)) / (2 * q * s);
    return [
      `cos ${name} = (${lq}² + ${ls}² − ${lo}²) / (2${lq}${ls}) = (${N(q)}² + ${N(s)}² − ${N(o)}²) / (2 · ${N(q)} · ${N(s)}) ${eq(cos)}`,
      `${name} = arccos ${neg(cos)} ${eqA(name === "A" ? A : B)}`,
    ];
  };
  const thirdAngle = () => add(t.thirdAngle(FULL), `C = ${FULL} − ${ang(A)} − ${ang(B)} ${eqA(C)}`);
  const areaSin = () =>
    add(t.areaSin, `S = ½ · a · b · sin C = ½ · ${N(a)} · ${N(b)} · sin ${ang(C)} ${eqArea}`);
  const heron = () => {
    const square = p * (p - a) * (p - b) * (p - c);
    add(
      t.heron,
      `p = (a + b + c) / 2 = (${N(a)} + ${N(b)} + ${N(c)}) / 2 ${eq(p)}`,
      `S = √(p(p − a)(p − b)(p − c)) = √(${N(p)} · ${N(p - a)} · ${N(p - b)} · ${N(p - c)}) ${eqRoot(square, exact)}`,
    );
  };
  const byCosines = () => {
    add(t.cosines, ...cosLines("A"), ...cosLines("B"));
    thirdAngle();
  };

  let givenText = "";

  switch (mode) {
    case "sss": {
      givenText = `a ${eqL(a)}, b ${eqL(b)}, c ${eqL(c)}`;
      const [s1, s2, max] = [a, b, c].sort((x, y) => x - y);
      add(t.exists, t.longest(`${N(s1)} + ${N(s2)} = ${N(s1 + s2)}`, N(max)));
      byCosines();
      heron();
      break;
    }

    case "sas": {
      const angle = input.C as number;
      givenText = `a ${eqL(a)}, b ${eqL(b)}, C ${eqA(angle)}`;
      const square = a * a + b * b - 2 * a * b * Math.cos(angle * RAD);
      add(
        t.sideCos,
        `c² = a² + b² − 2ab · cos C = ${N(a)}² + ${N(b)}² − 2 · ${N(a)} · ${N(b)} · cos ${ang(angle)} ${eq(square)}`,
        `c ${eqRoot(square)}`,
      );
      add(t.cosines, ...cosLines("A"));
      add(t.thirdAngle(FULL), `B = ${FULL} − ${ang(A)} − ${ang(C)} ${eqA(B)}`);
      areaSin();
      break;
    }

    case "asa": {
      givenText = `c ${eqL(c)}, A ${eqA(A)}, B ${eqA(B)}`;
      thirdAngle();
      add(
        t.sidesSin,
        "a / sin A = b / sin B = c / sin C",
        `a = c · sin A / sin C = ${N(c)} · sin ${ang(A)} / sin ${ang(C)} ${eqL(a)}`,
        `b = c · sin B / sin C = ${N(c)} · sin ${ang(B)} / sin ${ang(C)} ${eqL(b)}`,
      );
      areaSin();
      break;
    }

    case "aas": {
      givenText = `a ${eqL(a)}, A ${eqA(A)}, B ${eqA(B)}`;
      thirdAngle();
      add(
        t.sidesSin,
        "a / sin A = b / sin B = c / sin C",
        `b = a · sin B / sin A = ${N(a)} · sin ${ang(B)} / sin ${ang(A)} ${eqL(b)}`,
        `c = a · sin C / sin A = ${N(a)} · sin ${ang(C)} / sin ${ang(A)} ${eqL(c)}`,
      );
      areaSin();
      break;
    }

    case "ssa": {
      const given = input.A as number;
      givenText = `a ${eqL(a)}, b ${eqL(b)}, A ${eqA(given)}`;
      const sinB = (b * Math.sin(given * RAD)) / a;
      const lines = [
        `sin B = b · sin A / a = ${N(b)} · sin ${ang(given)} / ${N(a)} ${eq(Math.min(1, sinB))}`,
      ];
      const b1 = Math.min(B, 180 - B);
      const two = (options.solutions?.length ?? 1) > 1;
      if (B === 90) lines.push(t.ssaRight);
      else if (two) {
        lines.push(
          t.ssaTwo(`B₁ ${eqA(b1)}`, `B₂ = ${FULL} − B₁ ${eqA(180 - b1)}`, (options.index ?? 0) + 1),
        );
      } else {
        lines.push(t.ssaOne(`B ${eqA(b1)}`, `${FULL} − ${ang(b1)} ${eqA(180 - b1)}`));
      }
      add(t.angleSin, ...lines);
      thirdAngle();
      add(
        t.sideSin,
        `c = a · sin C / sin A = ${N(a)} · sin ${ang(C)} / sin ${ang(given)} ${eqL(c)}`,
      );
      areaSin();
      break;
    }

    case "right": {
      const { a: ga, b: gb, c: gc, A: gA } = input;
      const parts: string[] = [];
      if (has(ga)) parts.push(`a ${eqL(ga)}`);
      if (has(gb)) parts.push(`b ${eqL(gb)}`);
      if (has(gc)) parts.push(`c ${eqL(gc)}`);
      if (has(gA)) parts.push(`A ${eqA(gA)}`);
      givenText = `${parts.join(", ")}, C = ${RIGHT}`;
      if (has(gA)) {
        add(t.acute, `B = ${RIGHT} − A = ${RIGHT} − ${ang(A)} ${eqA(B)}`);
        const lines: string[] = [];
        if (has(gc)) {
          lines.push(`a = c · sin A = ${N(c)} · sin ${ang(A)} ${eqL(a)}`);
          lines.push(`b = c · cos A = ${N(c)} · cos ${ang(A)} ${eqL(b)}`);
        } else if (has(ga)) {
          lines.push(`c = a / sin A = ${N(a)} / sin ${ang(A)} ${eqL(c)}`);
          lines.push(`b = a / ${t.tan} A = ${N(a)} / ${t.tan} ${ang(A)} ${eqL(b)}`);
        } else {
          lines.push(`c = b / cos A = ${N(b)} / cos ${ang(A)} ${eqL(c)}`);
          lines.push(`a = b · ${t.tan} A = ${N(b)} · ${t.tan} ${ang(A)} ${eqL(a)}`);
        }
        add(t.byAngle, ...lines);
      } else {
        if (has(ga) && has(gb) && has(gc)) {
          add(
            t.pythagorasCheck,
            `a² + b² = ${N(a)}² + ${N(b)}² ${eq(a * a + b * b)}, c² = ${N(c)}² ${eq(c * c)}`,
          );
        } else if (has(ga) && has(gb)) {
          add(t.pythagoras, `c = √(a² + b²) = √(${N(a)}² + ${N(b)}²) ${eqRoot(a * a + b * b)}`);
        } else {
          const [known, other, kv, ov] = has(ga) ? ["a", "b", a, b] : ["b", "a", b, a];
          add(
            t.pythagoras,
            `${other} = √(c² − ${known}²) = √(${N(c)}² − ${N(kv as number)}²) ${eqRoot(
              (ov as number) ** 2,
            )}`,
          );
        }
        add(
          t.acute,
          `sin A = a / c = ${N(a)} / ${N(c)} ${eq(a / c)}`,
          `A = arcsin ${N(a / c)} ${eqA(A)}`,
          `B = ${RIGHT} − ${ang(A)} ${eqA(B)}`,
        );
      }
      add(t.areaLegs, `S = a · b / 2 = ${N(a)} · ${N(b)} / 2 ${eqArea}`);
      break;
    }

    case "iso": {
      const { a: ga, b: gb, h: gh, A: gA, B: gB } = input;
      const h = r.heightA;
      const parts: string[] = [];
      if (has(ga)) parts.push(`a ${eqL(ga)}`);
      if (has(gb)) parts.push(`b = c ${eqL(gb)}`);
      if (has(gh)) parts.push(`h ${eqL(gh)}`);
      if (has(gA)) parts.push(`A ${eqA(gA)}`);
      if (has(gB)) parts.push(`B ${eqA(gB)}`);
      givenText = `${parts.join(", ")}${has(gb) ? "" : ", b = c"}`;
      const angles = has(gA) || has(gB);
      const half = ang(A / 2);
      if (angles) {
        add(
          t.isoAngles,
          has(gA)
            ? `B = C = (${FULL} − A) / 2 = (${FULL} − ${ang(A)}) / 2 ${eqA(B)}`
            : `C = B, A = ${FULL} − 2B = ${FULL} − 2 · ${ang(B)} ${eqA(A)}`,
        );
        if (has(gb)) {
          add(
            t.isoSides,
            `a = 2b · sin (A/2) = 2 · ${N(b)} · sin ${half} ${eqL(a)}`,
            `h = b · cos (A/2) = ${N(b)} · cos ${half} ${eqL(h)}`,
          );
        } else if (has(ga)) {
          add(
            t.isoSides,
            `b = (a/2) / sin (A/2) = ${N(a / 2)} / sin ${half} ${eqL(b)}`,
            `h = (a/2) / ${t.tan} (A/2) = ${N(a / 2)} / ${t.tan} ${half} ${eqL(h)}`,
          );
        } else {
          add(
            t.isoSides,
            `b = h / cos (A/2) = ${N(h)} / cos ${half} ${eqL(b)}`,
            `a = 2h · ${t.tan} (A/2) = 2 · ${N(h)} · ${t.tan} ${half} ${eqL(a)}`,
          );
        }
      } else {
        if (has(ga) && has(gb)) {
          add(
            t.isoSides,
            `h = √(b² − (a/2)²) = √(${N(b)}² − ${N(a / 2)}²) ${eqRoot(b * b - (a * a) / 4)}`,
          );
        } else if (has(ga)) {
          add(
            t.isoSides,
            `b = √((a/2)² + h²) = √(${N(a / 2)}² + ${N(h)}²) ${eqRoot((a * a) / 4 + h * h)}`,
          );
        } else {
          add(
            t.isoSides,
            `a/2 = √(b² − h²) = √(${N(b)}² − ${N(h)}²) ${eqRoot((a * a) / 4)}`,
            `a = 2 · ${N(a / 2)} ${eqL(a)}`,
          );
        }
        add(
          t.isoAngles,
          `cos B = (a/2) / b = ${N(a / 2)} / ${N(b)} ${eq(a / 2 / b)}`,
          `B = C = arccos ${N(a / 2 / b)} ${eqA(B)}`,
          `A = ${FULL} − 2B ${eqA(A)}`,
        );
      }
      add(t.areaBase, `S = a · h / 2 = ${N(a)} · ${N(h)} / 2 ${eqArea}`);
      break;
    }

    case "equi": {
      const h = r.heightA;
      if (has(input.a)) {
        givenText = `a = b = c ${eqL(a)}`;
        add(t.equiSide, `h = a · √3 / 2 = ${N(a)} · √3 / 2 ${eqL(h)}`);
      } else if (has(input.h)) {
        givenText = `h ${eqL(h)}, a = b = c`;
        add(t.equiSide, `a = 2h / √3 = 2 · ${N(h)} / √3 ${eqL(a)}`);
      } else {
        givenText = `S ${eqL(S)}, a = b = c`;
        add(
          t.equiSide,
          `a = √(4S / √3) = √(4 · ${N(S)} / √3) ${eqL(a)}`,
          `h = a · √3 / 2 = ${N(a)} · √3 / 2 ${eqL(h)}`,
        );
      }
      add(t.equiAngles, `A = B = C = ${FULL} / 3 ${eqA(60)}`);
      if (!has(input.S)) add(t.areaEqui, `S = a² · √3 / 4 = ${N(a)}² · √3 / 4 ${eqArea}`);
      break;
    }

    case "coords": {
      const [x1, y1, x2, y2, x3, y3] = [
        input.x1,
        input.y1,
        input.x2,
        input.y2,
        input.x3,
        input.y3,
      ] as number[];
      const point = (x: number, y: number) => `(${N(x)}; ${N(y)})`;
      givenText = `A${point(x1, y1)}, B${point(x2, y2)}, C${point(x3, y3)}`;
      const length = (name: string, qx: number, qy: number, px: number, py: number) =>
        `${name} = √((${N(qx)} − ${neg(px)})² + (${N(qy)} − ${neg(py)})²) ${eqRoot(
          (qx - px) ** 2 + (qy - py) ** 2,
        )}`;
      add(
        t.lengths,
        length("a = BC", x3, y3, x2, y2),
        length("b = AC", x3, y3, x1, y1),
        length("c = AB", x2, y2, x1, y1),
      );
      byCosines();
      add(
        t.areaCoords,
        "S = ½ · |x₁(y₂ − y₃) + x₂(y₃ − y₁) + x₃(y₁ − y₂)|",
        `S = ½ · |${neg(x1)} · ${neg(y2 - y3)} + ${neg(x2)} · ${neg(y3 - y1)} + ${neg(x3)} · ${neg(y1 - y2)}| ${eq(S)}`,
      );
      add(
        t.centroid,
        `M((x₁ + x₂ + x₃) / 3; (y₁ + y₂ + y₃) / 3) = M${point((x1 + x2 + x3) / 3, (y1 + y2 + y3) / 3)}`,
      );
      break;
    }
  }

  const core = steps.length;
  add(
    t.perimeter,
    `P = a + b + c = ${N(a)} + ${N(b)} + ${N(c)} ${eq(r.perimeter)}`,
    `p = P / 2 ${eq(p)}`,
  );
  add(
    t.heights,
    `h_a = 2S / a = 2 · ${N(S)} / ${N(a)} ${eq(r.heightA)}`,
    `h_b = 2S / b ${eq(r.heightB)}, h_c = 2S / c ${eq(r.heightC)}`,
  );
  add(
    t.radii,
    `r = S / p = ${N(S)} / ${N(p)} ${eq(r.inradius)}`,
    `R = abc / (4S) = ${N(a)} · ${N(b)} · ${N(c)} / (4 · ${N(S)}) ${eq(r.circumradius)}`,
  );
  add(
    t.medians,
    `m_a = ½ · √(2b² + 2c² − a²) ${eq(r.medianA)}, m_b ${eq(r.medianB)}, m_c ${eq(r.medianC)}`,
    `l_a = √(bc · (1 − a² / (b + c)²)) ${eq(r.bisectorA)}, l_b ${eq(r.bisectorB)}, l_c ${eq(r.bisectorC)}`,
  );
  const largest = Math.max(A, B, C);
  add(t.kind, `${t.kinds[r.shape]}, ${t.kinds[r.angleType]} (${t.largest(ang(largest))})`);

  return {
    givenLabel: t.given,
    given: givenText,
    steps,
    core,
    answerLabel: t.answer,
    answer: [
      `a ${eqL(a)}`,
      `b ${eqL(b)}`,
      `c ${eqL(c)}`,
      `A ${eqA(A)}`,
      `B ${eqA(B)}`,
      `C ${eqA(C)}`,
      `S ${eqArea}`,
      `P ${eq(r.perimeter)}`,
    ],
    exactArea: exact ? formatSurd(exact) : null,
  };
}

/** The whole solution as text for the clipboard. */
export function formatSolutionText(s: TriangleSteps): string {
  return [
    `${s.givenLabel}: ${s.given}`,
    "",
    ...s.steps.flatMap((step, i) => [`${i + 1}. ${step.title}`, ...step.lines, ""]),
    `${s.answerLabel}: ${s.answer.join("; ")}`,
  ].join("\n");
}
