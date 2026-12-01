/** Points and lines of a solved triangle: what the drawing needs. */

import type { TriangleResult } from "./triangle.js";

export interface Point {
  x: number;
  y: number;
}

export interface Vertices {
  A: Point;
  B: Point;
  C: Point;
}

export interface TriangleGeometry extends Vertices {
  /** Foot of the height from A on the line BC, and so on. */
  feet: Vertices;
  /** Middle of the side opposite each vertex. */
  middles: Vertices;
  /** Where the bisector of each angle meets the opposite side. */
  bisectorFeet: Vertices;
  centroid: Point;
  incenter: Point;
  circumcenter: Point;
  inradius: number;
  circumradius: number;
}

/** C at the origin, side a along the x axis, A above it. */
export function placeTriangle(r: Pick<TriangleResult, "a" | "b" | "angleC">): Vertices {
  const angle = (r.angleC * Math.PI) / 180;
  return {
    C: { x: 0, y: 0 },
    B: { x: r.a, y: 0 },
    A: { x: r.b * Math.cos(angle), y: r.b * Math.sin(angle) },
  };
}

const lerp = (p: Point, q: Point, t: number): Point => ({
  x: p.x + (q.x - p.x) * t,
  y: p.y + (q.y - p.y) * t,
});

/** The projection of p on the line qr (outside the segment when an angle is obtuse). */
function foot(p: Point, q: Point, r: Point): Point {
  const dx = r.x - q.x;
  const dy = r.y - q.y;
  return lerp(q, r, ((p.x - q.x) * dx + (p.y - q.y) * dy) / (dx * dx + dy * dy));
}

/** `at`: the vertices as given (coordinate mode); otherwise the triangle is placed. */
export function triangleGeometry(r: TriangleResult, at?: Vertices): TriangleGeometry {
  const { A, B, C } = at ?? placeTriangle(r);
  const { a, b, c } = r;
  const p = a + b + c;
  // Circumcentre relative to C, so far-away coordinates keep their precision.
  const ax = A.x - C.x;
  const ay = A.y - C.y;
  const bx = B.x - C.x;
  const by = B.y - C.y;
  const d = 2 * (ax * by - ay * bx);
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  return {
    A,
    B,
    C,
    feet: { A: foot(A, B, C), B: foot(B, C, A), C: foot(C, A, B) },
    middles: { A: lerp(B, C, 0.5), B: lerp(C, A, 0.5), C: lerp(A, B, 0.5) },
    // The bisector splits the opposite side in the ratio of the adjacent sides.
    bisectorFeet: {
      A: lerp(B, C, c / (b + c)),
      B: lerp(C, A, a / (a + c)),
      C: lerp(A, B, b / (a + b)),
    },
    centroid: { x: (A.x + B.x + C.x) / 3, y: (A.y + B.y + C.y) / 3 },
    incenter: {
      x: (a * A.x + b * B.x + c * C.x) / p,
      y: (a * A.y + b * B.y + c * C.y) / p,
    },
    circumcenter: {
      x: C.x + (by * a2 - ay * b2) / d,
      y: C.y + (ax * b2 - bx * a2) / d,
    },
    inradius: r.inradius,
    circumradius: r.circumradius,
  };
}
