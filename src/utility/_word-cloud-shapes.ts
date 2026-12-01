/**
 * Shapes a word cloud can fill: outlines as polygons in a unit box, and a mask that tells in
 * constant time whether a rectangle lies inside the shape (a summed-area table).
 */

export type CloudShape =
  | "rectangle"
  | "ellipse"
  | "circle"
  | "heart"
  | "star"
  | "diamond"
  | "triangle"
  | "bubble"
  | "cloud";

export interface Point {
  x: number;
  y: number;
}

/** Stretches the points to the box 0–1 on both axes. */
function normalize(points: readonly Point[]): Point[] {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const w = Math.max(...xs) - x0;
  const h = Math.max(...ys) - y0;
  return points.map((p) => ({ x: (p.x - x0) / w, y: (p.y - y0) / h }));
}

const around = (n: number, f: (angle: number) => Point): Point[] =>
  Array.from({ length: n }, (_, i) => f((i / n) * Math.PI * 2));

function heart(): Point[] {
  return normalize(
    around(120, (t) => ({
      x: 16 * Math.sin(t) ** 3,
      y: -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)),
    })),
  );
}

function star(): Point[] {
  return normalize(
    Array.from({ length: 10 }, (_, i) => {
      const r = i % 2 === 0 ? 1 : 0.52;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      return { x: r * Math.cos(a), y: r * Math.sin(a) };
    }),
  );
}

/** Rounded rectangle with a tail under its left part. */
function bubble(): Point[] {
  const bottom = 0.8;
  const rx = 0.13;
  const ry = 0.19;
  const corner = (cx: number, cy: number, from: number): Point[] =>
    Array.from({ length: 25 }, (_, i) => {
      const a = from + (i / 24) * (Math.PI / 2);
      return { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) };
    });
  return [
    ...corner(1 - rx, ry, -Math.PI / 2),
    ...corner(1 - rx, bottom - ry, 0),
    { x: 0.42, y: bottom },
    { x: 0.2, y: 1 },
    { x: 0.24, y: bottom },
    ...corner(rx, bottom - ry, Math.PI / 2),
    ...corner(rx, ry, Math.PI),
  ];
}

/** Outline of a union of circles seen from a point inside all of it (a star-shaped union). */
function cloudOutline(): Point[] {
  const circles = [
    { x: 0.5, y: 0.36, r: 0.3 },
    { x: 0.25, y: 0.5, r: 0.21 },
    { x: 0.76, y: 0.48, r: 0.22 },
    { x: 0.36, y: 0.64, r: 0.2 },
    { x: 0.62, y: 0.64, r: 0.21 },
  ];
  const cx = 0.5;
  const cy = 0.53;
  return normalize(
    around(180, (a) => {
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      let far = 0.05;
      for (const c of circles) {
        const ox = cx - c.x;
        const oy = cy - c.y;
        const b = ox * dx + oy * dy;
        const disc = b * b - (ox * ox + oy * oy - c.r * c.r);
        if (disc >= 0) far = Math.max(far, -b + Math.sqrt(disc));
      }
      return { x: cx + dx * far, y: cy + dy * far };
    }),
  );
}

interface ShapeInfo {
  /** Width to height; 0 stretches the shape to the frame. */
  aspect: number;
  points: readonly Point[];
}

const ROUND = around(96, (a) => ({ x: 0.5 + Math.cos(a) / 2, y: 0.5 + Math.sin(a) / 2 }));

const SHAPES: Readonly<Record<Exclude<CloudShape, "rectangle">, ShapeInfo>> = {
  ellipse: { aspect: 0, points: ROUND },
  circle: { aspect: 1, points: ROUND },
  heart: { aspect: 1.08, points: heart() },
  star: { aspect: 1.05, points: star() },
  diamond: {
    aspect: 1,
    points: [
      { x: 0.5, y: 0 },
      { x: 1, y: 0.5 },
      { x: 0.5, y: 1 },
      { x: 0, y: 0.5 },
    ],
  },
  triangle: {
    aspect: 1.15,
    points: [
      { x: 0.5, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ],
  },
  bubble: { aspect: 1.5, points: bubble() },
  cloud: { aspect: 1.5, points: cloudOutline() },
};

export const CLOUD_SHAPES: readonly CloudShape[] = [
  "rectangle",
  ...(Object.keys(SHAPES) as Array<Exclude<CloudShape, "rectangle">>),
];

/** Width to height of a shape; 0 when it takes the proportions of the frame. */
export function shapeAspect(shape: CloudShape): number {
  return shape === "rectangle" ? 0 : SHAPES[shape].aspect;
}

/** Empty edge around a shape, px. */
const MARGIN = 6;

/** The outline in frame pixels, centred and as large as the frame allows; null = the frame. */
export function shapeOutline(shape: CloudShape, width: number, height: number): Point[] | null {
  if (shape === "rectangle") return null;
  const { aspect, points } = SHAPES[shape];
  const roomW = Math.max(1, width - 2 * MARGIN);
  const roomH = Math.max(1, height - 2 * MARGIN);
  const w = aspect === 0 ? roomW : Math.min(roomW, roomH * aspect);
  const h = aspect === 0 ? roomH : w / aspect;
  const x0 = (width - w) / 2;
  const y0 = (height - h) / 2;
  return points.map((p) => ({ x: x0 + p.x * w, y: y0 + p.y * h }));
}

/** Area of a polygon (shoelace). */
export function polygonArea(points: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

export interface ShapeMask {
  /** Is the whole rectangle inside the shape? */
  inside(x: number, y: number, w: number, h: number): boolean;
  /** Area of the shape, px². */
  area: number;
  /** Where the spiral starts. */
  centre: Point;
  /** Bounding box. */
  box: { x: number; y: number; w: number; h: number };
}

/** Mask from a grid of cells (1 = inside), each `cell` px wide; null when nothing is inside. */
export function maskFromCells(
  cells: ArrayLike<number>,
  gridW: number,
  gridH: number,
  cell: number,
): ShapeMask | null {
  const stride = gridW + 1;
  const table = new Int32Array(stride * (gridH + 1));
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  let x0 = gridW;
  let y0 = gridH;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < gridH; y++) {
    let row = 0;
    for (let x = 0; x < gridW; x++) {
      if (cells[y * gridW + x]) {
        row++;
        count++;
        sumX += x;
        sumY += y;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
      table[(y + 1) * stride + x + 1] = table[y * stride + x + 1] + row;
    }
  }
  if (count === 0) return null;
  return {
    area: count * cell * cell,
    centre: { x: (sumX / count + 0.5) * cell, y: (sumY / count + 0.5) * cell },
    box: { x: x0 * cell, y: y0 * cell, w: (x1 - x0 + 1) * cell, h: (y1 - y0 + 1) * cell },
    inside(x, y, w, h) {
      const left = Math.floor(x / cell);
      const top = Math.floor(y / cell);
      const right = Math.ceil((x + w) / cell);
      const bottom = Math.ceil((y + h) / cell);
      if (left < 0 || top < 0 || right > gridW || bottom > gridH) return false;
      const full =
        table[bottom * stride + right] -
        table[top * stride + right] -
        table[bottom * stride + left] +
        table[top * stride + left];
      return full === (right - left) * (bottom - top);
    },
  };
}

/** Cell size of the masks, px of the frame. */
export const MASK_CELL = 2;

/** Polygon → cells, by the even-odd rule at cell centres. */
export function rasterize(
  points: readonly Point[],
  width: number,
  height: number,
  cell = MASK_CELL,
): { cells: Uint8Array; gridW: number; gridH: number } {
  const gridW = Math.floor(width / cell);
  const gridH = Math.floor(height / cell);
  const cells = new Uint8Array(gridW * gridH);
  for (let row = 0; row < gridH; row++) {
    const y = (row + 0.5) * cell;
    const cuts: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      if (a.y <= y !== b.y <= y) cuts.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    cuts.sort((p, q) => p - q);
    for (let k = 0; k + 1 < cuts.length; k += 2) {
      const from = Math.max(0, Math.ceil(cuts[k] / cell - 0.5));
      const to = Math.min(gridW - 1, Math.floor(cuts[k + 1] / cell - 0.5));
      for (let x = from; x <= to; x++) cells[row * gridW + x] = 1;
    }
  }
  return { cells, gridW, gridH };
}

/** Mask of a built-in shape in a frame; null for the rectangle (the whole frame). */
export function shapeMask(shape: CloudShape, width: number, height: number): ShapeMask | null {
  const outline = shapeOutline(shape, width, height);
  if (!outline) return null;
  const { cells, gridW, gridH } = rasterize(outline, width, height);
  return maskFromCells(cells, gridW, gridH, MASK_CELL);
}
