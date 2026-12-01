/**
 * Letters as outlines: the edge of drawn text (marching squares on its opacity), so that an
 * SVG looks the same on a computer without the font.
 */

import type { Point } from "./_word-cloud-shapes.js";

/** Opacity at which the edge of a letter runs. */
const EDGE = 127.5;

/**
 * Closed contours of a `width` × `height` opacity map (0–255, row by row); holes are contours
 * of their own, so fill them by the even-odd rule. Pixel (0, 0) has its centre at (0.5, 0.5).
 * What touches the border of the map is closed along it.
 */
export function traceContours(
  alpha: ArrayLike<number>,
  width: number,
  height: number,
  tolerance = 0,
): Point[][] {
  // One clear row and column all around keeps every contour closed.
  const w = width + 2;
  const h = height + 2;
  const field = new Float32Array(w * h);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) field[(y + 1) * w + x + 1] = alpha[y * width + x];
  }

  // An edge of the grid is named by its first corner: even = to the right, odd = down.
  const next = new Int32Array(2 * w * h).fill(-1);
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      const a = field[i];
      const b = field[i + 1];
      const c = field[i + w + 1];
      const d = field[i + w];
      const kind =
        (a > EDGE ? 8 : 0) | (b > EDGE ? 4 : 0) | (c > EDGE ? 2 : 0) | (d > EDGE ? 1 : 0);
      if (kind === 0 || kind === 15) continue;
      const top = 2 * i;
      const left = top + 1;
      const right = 2 * (i + 1) + 1;
      const bottom = 2 * (i + w);
      // The ink is on the right of the direction of travel.
      switch (kind) {
        case 1:
          next[bottom] = left;
          break;
        case 2:
          next[right] = bottom;
          break;
        case 3:
          next[right] = left;
          break;
        case 4:
          next[top] = right;
          break;
        case 6:
          next[top] = bottom;
          break;
        case 7:
          next[top] = left;
          break;
        case 8:
          next[left] = top;
          break;
        case 9:
          next[bottom] = top;
          break;
        case 11:
          next[right] = top;
          break;
        case 12:
          next[left] = right;
          break;
        case 13:
          next[bottom] = right;
          break;
        case 14:
          next[left] = bottom;
          break;
        default: {
          // Two opposite corners: joined when the middle of the cell is ink.
          const joined = a + b + c + d > EDGE * 4;
          if (kind === 5) {
            next[top] = joined ? left : right;
            next[bottom] = joined ? right : left;
          } else {
            next[left] = joined ? bottom : top;
            next[right] = joined ? top : bottom;
          }
        }
      }
    }
  }

  const pointOn = (edge: number): Point => {
    const i = edge >> 1;
    const x = i % w;
    const y = (i - x) / w;
    const down = (edge & 1) === 1;
    const from = field[i];
    const to = field[down ? i + w : i + 1];
    const t = (EDGE - from) / (to - from);
    // Minus the added border, plus half a pixel: the centre of the first pixel is (0.5, 0.5).
    return { x: x - 0.5 + (down ? 0 : t), y: y - 0.5 + (down ? t : 0) };
  };

  const contours: Point[][] = [];
  for (let start = 0; start < next.length; start++) {
    if (next[start] < 0) continue;
    const points: Point[] = [];
    let edge = start;
    while (next[edge] >= 0) {
      points.push(pointOn(edge));
      const following = next[edge];
      next[edge] = -1;
      edge = following;
    }
    const kept = tolerance > 0 ? simplifyClosed(points, tolerance) : points;
    if (kept.length >= 3) contours.push(kept);
  }
  return contours;
}

/** Distance of `p` from the segment a–b, squared. */
function distance2(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t =
    length === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
  return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2;
}

/** Fewer points, none of the left-out ones farther than `tolerance` (Douglas–Peucker). */
function simplifyClosed(points: readonly Point[], tolerance: number): Point[] {
  const n = points.length;
  if (n < 4) return [...points];
  // The contour is cut in two at the point farthest from the first one.
  let far = 0;
  let best = -1;
  for (let i = 1; i < n; i++) {
    const d = (points[i].x - points[0].x) ** 2 + (points[i].y - points[0].y) ** 2;
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const at = (i: number) => points[i % n];
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[far] = 1;
  const limit = tolerance * tolerance;
  const stack: Array<[number, number]> = [
    [0, far],
    [far, n],
  ];
  for (let span = stack.pop(); span; span = stack.pop()) {
    const [from, to] = span;
    let worst = limit;
    let index = -1;
    for (let i = from + 1; i < to; i++) {
      const d = distance2(at(i), at(from), at(to));
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (index < 0) continue;
    keep[index] = 1;
    stack.push([from, index], [index, to]);
  }
  return points.filter((_, i) => keep[i] === 1);
}
