/**
 * Solves a triangle from three known sides and angles (SSS, SAS, ASA, AAS, or SSA with its
 * ambiguous case), or a right triangle from two sides.
 *
 * Triangle solver: three sides (SSS), two sides and the angle between them
 * (SAS), two angles and the side between them (ASA), two angles and a side
 * opposite one of them (AAS), two sides and an angle opposite one of them
 * (SSA, the ambiguous case with 0, 1 or 2 triangles) and a right triangle from
 * any two sides or a side and an acute angle. Also isosceles and equilateral
 * triangles, three vertices by their coordinates, and the area alone from a base
 * and its height (those two do not fix the triangle).
 *
 * Naming follows the school convention: side a is opposite angle A, b is
 * opposite B, c is opposite C. Angles are in degrees.
 *
 * Errors are returned as codes; pages show them in their own language.
 * `error` keeps an English sentence for logs and build-time tables.
 */

import type { Vertices } from "./_triangle-geometry.js";

export { ANGLE_UNITS, type AngleUnit, formatAngle, parseAngle } from "./_triangle-angle.js";
export {
  type Surd,
  exactArea,
  formatSurd,
  simplifySqrt,
  surd,
  surdValue,
} from "./_triangle-exact.js";
export {
  type Point,
  type TriangleGeometry,
  type Vertices,
  placeTriangle,
  triangleGeometry,
} from "./_triangle-geometry.js";
export { parseLength, splitUnit } from "./_triangle-number.js";
export {
  type SolutionStep,
  type TriangleSteps,
  formatSolutionText,
  formatTriangleValue,
  triangleSteps,
} from "./_triangle-steps.js";

export interface TriangleResult {
  valid: true;
  a: number;
  b: number;
  c: number;
  area: number;
  perimeter: number;
  semiperimeter: number;
  angleA: number;
  angleB: number;
  angleC: number;
  /** Height to side a (from vertex A), and so on. */
  heightA: number;
  heightB: number;
  heightC: number;
  /** Median to side a (from vertex A). */
  medianA: number;
  medianB: number;
  medianC: number;
  /** Bisector of angle A, from A to side a. */
  bisectorA: number;
  bisectorB: number;
  bisectorC: number;
  /** Radius of the inscribed circle. */
  inradius: number;
  /** Radius of the circumscribed circle. */
  circumradius: number;
  shape: "equilateral" | "isosceles" | "scalene";
  angleType: "right" | "acute" | "obtuse";
}

export type TriangleErrorCode =
  /** A side is zero, negative or not a number. */
  | "non-positive"
  /** The sides break the triangle inequality (or meet it with equality). */
  | "inequality"
  /** Too large or too small to compute in double precision. */
  | "out-of-range"
  /** An angle is not between 0° and 180°. */
  | "bad-angle"
  /** The given angles add up to 180° or more. */
  | "angle-sum"
  /** SSA: the side opposite the angle is too short to reach. */
  | "no-solution"
  /** Right triangle: the hypotenuse is not the longest side. */
  | "hypotenuse"
  /** Right triangle: three sides typed, but a² + b² ≠ c². */
  | "not-right"
  /** An "any two" case with more values than it needs. */
  | "too-many"
  /** Angles only: nothing sets the size. */
  | "no-length"
  /** Right or isosceles triangle: the given acute angle is 90° or more. */
  | "not-acute"
  /** Isosceles: the height is not shorter than the equal side. */
  | "height"
  /** Isosceles: the base is not shorter than the two equal sides together. */
  | "iso-base"
  /** The three points lie on one line. */
  | "collinear"
  /** A coordinate is not a number. */
  | "bad-coordinate"
  /** A value the mode needs is missing. */
  | "missing";

export interface TriangleError {
  valid: false;
  code: TriangleErrorCode;
  error: string;
}

export const TRIANGLE_ERROR_TEXT: Record<TriangleErrorCode, string> = {
  "non-positive": "All sides must be positive numbers.",
  inequality: "These side lengths cannot form a valid triangle (triangle inequality violated).",
  "out-of-range": "These values are too large or too small to calculate.",
  "bad-angle": "Angles must be greater than 0° and less than 180°.",
  "angle-sum": "The two angles must add up to less than 180°.",
  "no-solution": "No triangle has these values: the side opposite the angle is too short.",
  hypotenuse: "The hypotenuse must be longer than either leg.",
  "not-right": "These sides do not make a right triangle: a² + b² ≠ c².",
  "too-many": "Too many values: fill in only as many fields as this case needs.",
  "no-length": "Angles alone do not set the size: add at least one length.",
  "not-acute": "This angle must be less than 90°.",
  height: "The height must be shorter than the equal side.",
  "iso-base": "The base must be shorter than the two equal sides together.",
  collinear: "The three points lie on one line.",
  "bad-coordinate": "Coordinates must be numbers.",
  missing: "Fill in every value this mode needs.",
};

function fail(code: TriangleErrorCode): TriangleError {
  return { valid: false, code, error: TRIANGLE_ERROR_TEXT[code] };
}

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;
/** Sides equal to 1e-9 of the shortest one count as equal (see `sameSide`). */
const EPS = 1e-9;
/** A cosine this small is a right angle: √2 typed as 1.414213562 still makes one. */
const RIGHT_COS = 1e-9;
/** The same for an angle that is known in degrees. */
const RIGHT_DEG = 1e-9;
/** The rounding of three decimal lengths: 0.1 + 0.2 is 0.30000000000000004 in a double. */
const ROUNDING = 8 * Number.EPSILON;

interface Angles {
  A: number;
  B: number;
  C: number;
}

/** p + q − r with no cancellation when r is close to one of them (Kahan). */
const excess = (p: number, q: number, r: number) => Math.min(p, q) - (r - Math.max(p, q));

/** The area from the largest angle up to 90°: sines near 180° lose their digits. */
function areaByAngle(x: number, y: number, z: number, { A, B, C }: Angles): number {
  const fit = Math.max(...[A, B, C].filter((v) => v <= 90));
  const pair = fit === C ? x * y : fit === B ? x * z : y * z;
  return (pair * Math.sin(fit * RAD)) / 2;
}

/**
 * Everything about a triangle with sides a, b, c. `known`: the angles in degrees when the
 * case gives them — the sides of a needle rounded to a double no longer carry them.
 * `givenArea`: the area when it is known exactly (coordinates).
 */
function build(
  a: number,
  b: number,
  c: number,
  known?: Angles,
  givenArea?: number,
): TriangleResult | TriangleError {
  if (![a, b, c].every((v) => Number.isFinite(v) && v > 0)) {
    return fail(known ? "out-of-range" : "non-positive");
  }

  // Scaled by a power of two (exact) so Heron's product neither overflows (1e200)
  // nor underflows (1e-200); the results are scaled back.
  const m = 2 ** Math.min(1023, Math.floor(Math.log2(Math.max(a, b, c))));
  const x = a / m;
  const y = b / m;
  const z = c / m;
  const [lo, mid, hi] = [x, y, z].sort((p, q) => p - q);
  const sum = hi + mid + lo;
  const fx = excess(y, z, x);
  const fy = excess(x, z, y);
  const fz = excess(x, y, z);

  // Two equal longest sides always close, however short the third one is.
  if (!known && hi !== mid && Math.min(fx, fy, fz) <= ROUNDING * hi) return fail("inequality");

  let areaN: number;
  if (givenArea !== undefined) areaN = givenArea / m / m;
  else if (known) areaN = areaByAngle(x, y, z, known);
  else areaN = Math.sqrt(sum * fx * fy * fz) / 4;
  const area = areaN * m * m;
  const perimeter = a + b + c;
  if (!Number.isFinite(area) || !Number.isFinite(perimeter) || area === 0) {
    return fail("out-of-range");
  }

  // Half-angle tangents keep the digits that acos loses near 0° and 180°.
  const angle = (opposite: number, f1: number, f2: number) =>
    2 * Math.atan2(Math.sqrt(f1 * f2), Math.sqrt(sum * opposite)) * DEG;
  let { A, B, C } = known ?? { A: angle(fx, fy, fz), B: angle(fy, fx, fz), C: angle(fz, fx, fy) };

  const largest = Math.max(A, B, C);
  let angleType: TriangleResult["angleType"];
  if (known) {
    if (Math.abs(largest - 90) <= RIGHT_DEG) angleType = "right";
    else angleType = largest < 90 ? "acute" : "obtuse";
  } else {
    // lo² + mid² − hi² = 2 · lo · mid · cos of the largest angle.
    const d = lo * lo - (hi - mid) * (hi + mid);
    if (hi !== mid && Math.abs(d) <= 2 * lo * mid * RIGHT_COS + ROUNDING * hi * hi) {
      angleType = "right";
    } else angleType = d > 0 ? "acute" : "obtuse";
  }
  if (angleType === "right") {
    if (largest === C) C = 90;
    else if (largest === B) B = 90;
    else A = 90;
  }

  const angleGap = 1e-6 * Math.min(A, B, C) + 1e-12;
  const sameSide = (p: number, q: number, P: number, Q: number) =>
    Math.abs(p - q) <= EPS * lo + ROUNDING * hi && (!known || Math.abs(P - Q) <= angleGap);
  const equal = [sameSide(x, y, A, B), sameSide(y, z, B, C), sameSide(x, z, A, C)];
  let shape: TriangleResult["shape"];
  if (equal[0] && equal[1]) shape = "equilateral";
  else shape = equal.includes(true) ? "isosceles" : "scalene";

  /** To the side p; q and r are the other two, `f` is q + r − p. */
  const median = (q: number, r: number, f: number) =>
    0.5 * Math.sqrt((q - r) ** 2 + Math.max(0, f) * sum) * m;
  const bisector = (q: number, r: number, f: number) =>
    (Math.sqrt(q * r * Math.max(0, f) * sum) / (q + r)) * m;

  return {
    valid: true,
    a,
    b,
    c,
    area,
    perimeter,
    semiperimeter: perimeter / 2,
    angleA: A,
    angleB: B,
    angleC: C,
    heightA: (2 * areaN * m) / x,
    heightB: (2 * areaN * m) / y,
    heightC: (2 * areaN * m) / z,
    medianA: median(y, z, fx),
    medianB: median(x, z, fy),
    medianC: median(x, y, fz),
    bisectorA: bisector(y, z, fx),
    bisectorB: bisector(x, z, fy),
    bisectorC: bisector(x, y, fz),
    inradius: (2 * areaN * m) / sum,
    circumradius: ((x * y * z) / (4 * areaN)) * m,
    shape,
    angleType,
  };
}

/** Solves a triangle from its three sides. */
export function calculateTriangle(a: number, b: number, c: number): TriangleResult | TriangleError {
  return build(a, b, c);
}

export type TriangleMode =
  | "sss"
  | "sas"
  | "asa"
  | "aas"
  | "ssa"
  | "right"
  /** Isosceles: base a, equal sides b = c, height h to the base, apex angle A, base angle B. */
  | "iso"
  /** Equilateral: one of side a, height h, area S. */
  | "equi"
  /** Three vertices. */
  | "coords"
  /** Base a and its height h: the area only. */
  | "base";

/** Which inputs each mode reads. Angle C in SAS lies between sides a and b. */
export const TRIANGLE_MODE_FIELDS: Record<TriangleMode, ReadonlyArray<TriangleField>> = {
  sss: ["a", "b", "c"],
  sas: ["a", "b", "C"],
  asa: ["c", "A", "B"],
  aas: ["a", "A", "B"],
  ssa: ["a", "b", "A"],
  right: ["a", "b", "c", "A"],
  iso: ["a", "b", "h", "A", "B"],
  equi: ["a", "h", "S"],
  coords: ["x1", "y1", "x2", "y2", "x3", "y3"],
  base: ["a", "h"],
};

/** How many of a mode's fields must be filled; the other modes need all of theirs. */
const ANY_OF: Partial<Record<TriangleMode, number>> = { right: 2, iso: 2, equi: 1 };

export type TriangleField =
  | "a"
  | "b"
  | "c"
  | "A"
  | "B"
  | "C"
  | "h"
  | "S"
  | "x1"
  | "y1"
  | "x2"
  | "y2"
  | "x3"
  | "y3";

export interface TriangleInput {
  mode: TriangleMode;
  a?: number;
  b?: number;
  c?: number;
  /** Angles in degrees. */
  A?: number;
  B?: number;
  C?: number;
  /** Height to side a. */
  h?: number;
  /** Area (equilateral case). */
  S?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  x3?: number;
  y3?: number;
}

export type TriangleSolution =
  | {
      valid: true;
      mode: TriangleMode;
      /** One triangle, two in the ambiguous SSA case, none in "base" mode. */
      solutions: TriangleResult[];
      /** "base" mode: the area, the only thing a base and a height fix. */
      area?: number;
      /** "coords" mode: the vertices as given. */
      vertices?: Vertices;
    }
  | TriangleError;

const given = (n: number | undefined): n is number => typeof n === "number" && !Number.isNaN(n);
const sideOk = (n: number) => Number.isFinite(n) && n > 0;
const angleOk = (n: number) => Number.isFinite(n) && n > 0 && n < 180;

function one(r: TriangleResult | TriangleError, mode: TriangleMode): TriangleSolution {
  return r.valid ? { valid: true, mode, solutions: [r] } : r;
}

/** From two angles (degrees) and the side opposite the first one. */
function fromAngles(
  A: number,
  B: number,
  side: number,
  sideIs: "a" | "c",
  mode: TriangleMode,
): TriangleSolution {
  if (!sideOk(side)) return fail("non-positive");
  if (!angleOk(A) || !angleOk(B)) return fail("bad-angle");
  const C = 180 - A - B;
  if (C <= 1e-9) return fail("angle-sum");
  const sA = Math.sin(A * RAD);
  const sB = Math.sin(B * RAD);
  const sC = Math.sin(C * RAD);
  // Law of sines: a / sin A = b / sin B = c / sin C.
  const k = sideIs === "a" ? side / sA : side / sC;
  return one(build(k * sA, k * sB, k * sC, { A, B, C }), mode);
}

/** Right triangle (C = 90°) from its three sides: the angles come from the legs. */
function rightFromSides(a: number, b: number, c: number): TriangleSolution {
  const known = { A: Math.atan2(a, b) * DEG, B: Math.atan2(b, a) * DEG, C: 90 };
  return one(build(a, b, c, known), "right");
}

/** Right triangle (C = 90°) from an acute angle A and one side. */
function rightFromAngle(input: TriangleInput, present: number): TriangleSolution {
  const { a, b, c } = input;
  const A = input.A as number;
  if (present > 2) return fail("too-many");
  if (!angleOk(A)) return fail("bad-angle");
  if (A >= 90) return fail("not-acute");
  const rad = A * RAD;
  let hyp: number;
  if (given(c)) hyp = c;
  else if (given(a)) hyp = a / Math.sin(rad);
  else hyp = (b as number) / Math.cos(rad);
  const legA = given(a) ? a : hyp * Math.sin(rad);
  const legB = given(b) ? b : hyp * Math.cos(rad);
  return one(build(legA, legB, hyp, { A, B: 90 - A, C: 90 }), "right");
}

/** Isosceles triangle (b = c) from two of: base, equal side, height to the base, an angle. */
function solveIsosceles(input: TriangleInput, present: number): TriangleSolution {
  const { a, b, h, A, B } = input;
  for (const v of [a, b, h]) if (given(v) && !sideOk(v)) return fail("non-positive");
  for (const v of [A, B]) if (given(v) && !angleOk(v)) return fail("bad-angle");
  if (given(B) && B >= 90) return fail("not-acute");
  if (!given(a) && !given(b) && !given(h)) return fail("no-length");
  if (present > 2) return fail("too-many");

  let base: number;
  let leg: number;
  let height: number;
  if (given(A) || given(B)) {
    const half = (given(A) ? A / 2 : 90 - (B as number)) * RAD;
    if (given(b)) leg = b;
    else if (given(a)) leg = a / 2 / Math.sin(half);
    else leg = (h as number) / Math.cos(half);
    base = given(a) ? a : 2 * leg * Math.sin(half);
    const known = given(A)
      ? { A, B: (180 - A) / 2, C: (180 - A) / 2 }
      : { A: 180 - 2 * (B as number), B: B as number, C: B as number };
    return one(build(base, leg, leg, known), "iso");
  }
  if (given(a) && given(b)) {
    if (a >= 2 * b) return fail("iso-base");
    base = a;
    leg = b;
    height = Math.sqrt((b - a / 2) * (b + a / 2));
  } else if (given(a)) {
    base = a;
    height = h as number;
    leg = Math.hypot(a / 2, height);
  } else {
    leg = b as number;
    height = h as number;
    if (height >= leg) return fail("height");
    base = 2 * Math.sqrt((leg - height) * (leg + height));
  }
  const atBase = Math.atan2(height, base / 2) * DEG;
  const known = { A: 2 * Math.atan2(base / 2, height) * DEG, B: atBase, C: atBase };
  return one(build(base, leg, leg, known), "iso");
}

/**
 * Solves a triangle from the three values (two for a right triangle) the mode
 * asks for. SSA can have two solutions; both are returned, the acute-B one first.
 */
export function solveTriangle(input: TriangleInput): TriangleSolution {
  const { mode } = input;
  const fields = TRIANGLE_MODE_FIELDS[mode];
  const need = ANY_OF[mode] ?? fields.length;
  const present = fields.filter((f) => given(input[f])).length;
  if (present < need) return fail("missing");

  switch (mode) {
    case "sss":
      return one(calculateTriangle(input.a as number, input.b as number, input.c as number), mode);

    case "sas": {
      const a = input.a as number;
      const b = input.b as number;
      const C = input.C as number;
      if (!sideOk(a) || !sideOk(b)) return fail("non-positive");
      if (!angleOk(C)) return fail("bad-angle");
      const m = Math.max(a, b);
      const x = a / m;
      const y = b / m;
      // The law of cosines with 1 − cos C = 2 sin² (C/2): no digits lost at a small angle.
      const v = 2 * Math.sin((C * RAD) / 2) ** 2;
      const c = Math.sqrt((x - y) ** 2 + 2 * x * y * v) * m;
      const sin = Math.sin(C * RAD);
      const A = Math.atan2(x * sin, y - x + x * v) * DEG;
      const B = Math.atan2(y * sin, x - y + y * v) * DEG;
      return one(build(a, b, c, { A, B, C }), mode);
    }

    case "asa":
      return fromAngles(input.A as number, input.B as number, input.c as number, "c", mode);

    case "aas":
      return fromAngles(input.A as number, input.B as number, input.a as number, "a", mode);

    case "ssa": {
      const a = input.a as number;
      const b = input.b as number;
      const A = input.A as number;
      if (!sideOk(a) || !sideOk(b)) return fail("non-positive");
      if (!angleOk(A)) return fail("bad-angle");
      // Law of sines for the angle opposite b.
      const sinB = (b * Math.sin(A * RAD)) / a;
      if (sinB > 1 + 1e-12) return fail("no-solution");
      const B1 = Math.asin(Math.min(1, sinB)) * DEG;
      let candidates = [B1, 180 - B1];
      // Equal sides have equal angles; near 90° the arcsine would not tell.
      if (a === b) candidates = [A];
      else if (Math.abs(sinB - 1) <= 1e-12) candidates = [90];
      const solutions: TriangleResult[] = [];
      for (const B of candidates) {
        const C = 180 - A - B;
        if (C <= 1e-9) continue;
        const c = (a * Math.sin(C * RAD)) / Math.sin(A * RAD);
        const r = build(a, b, c, { A, B, C });
        if (r.valid) solutions.push(r);
      }
      if (solutions.length === 0) return fail("no-solution");
      return { valid: true, mode, solutions };
    }

    case "right": {
      // Angle C = 90°: a and b are the legs, c the hypotenuse.
      const { a, b, c, A } = input;
      for (const v of [a, b, c]) if (given(v) && !sideOk(v)) return fail("non-positive");
      if (given(A)) return rightFromAngle(input, present);
      if (given(a) && given(b) && !given(c)) {
        return rightFromSides(a, b, Math.hypot(a, b));
      }
      if (given(c) && (given(a) || given(b))) {
        const leg = (given(a) ? a : b) as number;
        if (given(a) && given(b)) {
          // All three typed: they must agree with Pythagoras.
          const r = calculateTriangle(a, b, c);
          if (!r.valid) return r;
          return r.angleC === 90 ? one(r, mode) : fail("not-right");
        }
        if (c <= leg) return fail("hypotenuse");
        const other = Math.sqrt((c - leg) * (c + leg));
        return given(a) ? rightFromSides(leg, other, c) : rightFromSides(other, leg, c);
      }
      return fail("missing");
    }

    case "iso":
      return solveIsosceles(input, present);

    case "equi": {
      if (present > 1) return fail("too-many");
      const { a, h, S } = input;
      for (const v of [a, h, S]) if (given(v) && !sideOk(v)) return fail("non-positive");
      let side: number;
      if (given(a)) side = a;
      else if (given(h)) side = (2 * h) / Math.sqrt(3);
      else side = 2 * Math.sqrt((S as number) / Math.sqrt(3));
      return one(calculateTriangle(side, side, side), mode);
    }

    case "coords": {
      const v = fields.map((f) => input[f] as number);
      if (!v.every((n) => Number.isFinite(n))) return fail("bad-coordinate");
      const [x1, y1, x2, y2, x3, y3] = v;
      const a = Math.hypot(x3 - x2, y3 - y2);
      const b = Math.hypot(x3 - x1, y3 - y1);
      const c = Math.hypot(x2 - x1, y2 - y1);
      if (a === 0 || b === 0 || c === 0) return fail("collinear");
      // The cross product against its own rounding and that of the typed coordinates.
      const p = (x2 - x1) * (y3 - y1);
      const q = (x3 - x1) * (y2 - y1);
      const cross = Math.abs(p - q);
      const far = Math.max(...v.map(Math.abs));
      const noise = Math.abs(p) + Math.abs(q) + far * Math.max(a, b, c);
      if (cross <= ROUNDING * noise) return fail("collinear");
      // Area and angles from the vectors: exact for whole coordinates, and no loss when flat.
      const angle = (ux: number, uy: number, vx: number, vy: number) =>
        Math.atan2(cross, ux * vx + uy * vy) * DEG;
      const known = {
        A: angle(x2 - x1, y2 - y1, x3 - x1, y3 - y1),
        B: angle(x1 - x2, y1 - y2, x3 - x2, y3 - y2),
        C: angle(x1 - x3, y1 - y3, x2 - x3, y2 - y3),
      };
      const r = build(a, b, c, known, cross / 2);
      if (!r.valid) return r;
      const vertices = { A: { x: x1, y: y1 }, B: { x: x2, y: y2 }, C: { x: x3, y: y3 } };
      return { valid: true, mode, solutions: [r], vertices };
    }

    case "base": {
      const a = input.a as number;
      const h = input.h as number;
      if (!sideOk(a) || !sideOk(h)) return fail("non-positive");
      const area = (a / 2) * h;
      if (!Number.isFinite(area) || area === 0) return fail("out-of-range");
      return { valid: true, mode, solutions: [], area };
    }
  }
}
