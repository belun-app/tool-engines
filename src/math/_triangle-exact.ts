/** Exact square-root answers for the triangle calculator: 12√5 instead of 26.83. */

/** A number of the form (k / d) · √m, with m square-free and k/d reduced. */
export interface Surd {
  k: number;
  m: number;
  d: number;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** √n for a whole n as k√m with m square-free; null when n is too large to be exact. */
export function simplifySqrt(n: number): { k: number; m: number } | null {
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  let k = 1;
  let m = 1;
  let rest = n;
  // Above the cube root of what is left there is at most one squared prime.
  for (let p = 2; p * p * p <= rest; p++) {
    while (rest % (p * p) === 0) {
      k *= p;
      rest /= p * p;
    }
    if (rest % p === 0) {
      m *= p;
      rest /= p;
    }
  }
  const root = Math.round(Math.sqrt(rest));
  if (root * root === rest) k *= root;
  else m *= rest;
  return { k, m };
}

/** √n / d as a surd; null when it is a plain fraction (nothing to keep exact). */
export function surd(n: number, d = 1): Surd | null {
  const s = simplifySqrt(n);
  if (!s || s.m === 1) return null;
  const g = gcd(s.k, d);
  return { k: s.k / g, m: s.m, d: d / g };
}

/** The whole number v stands for, or null: 28.000000000000004 is 28, 28.0001 is not. */
export function whole(v: number): number | null {
  const n = Math.round(v);
  return Math.abs(v - n) <= 1e-12 * Math.max(1, n) ? n : null;
}

/**
 * The area of a triangle whose sides have whole squares (7, 8, 9 or √2, √3, 2), from
 * 16S² = 4a²b² − (a² + b² − c²)². Null when the area is rational or a square is not whole.
 */
export function exactArea(a: number, b: number, c: number): Surd | null {
  const a2 = whole(a * a);
  const b2 = whole(b * b);
  const c2 = whole(c * c);
  if (!a2 || !b2 || !c2) return null;
  const product = 4 * a2 * b2;
  const d = (a2 + b2 - c2) ** 2;
  if (!Number.isSafeInteger(product) || !Number.isSafeInteger(d)) return null;
  return surd(product - d, 4);
}

/** "12√5", "√3", "15√7/4". */
export function formatSurd(s: Surd): string {
  const top = `${s.k === 1 ? "" : s.k}√${s.m}`;
  return s.d === 1 ? top : `${top}/${s.d}`;
}

export function surdValue(s: Surd): number {
  return (s.k * Math.sqrt(s.m)) / s.d;
}
