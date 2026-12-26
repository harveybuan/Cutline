// The sums behind the handles on the picture: where a clip, a layer or a mask sits, and what the
// pointer asks for. Nothing here holds or changes the edit.
export type Point = [number, number];
/** x' = a·x + c·y + e, y' = b·x + d·y + f, as SVG orders them. */
export type Matrix = [number, number, number, number, number, number];
export type Transform = {
  position: Point;
  anchor: Point;
  /** Percent. `scale` is the height, and the width too while the two are locked. */
  scale: number;
  scaleWidth: number;
  /** Degrees, clockwise on screen. */
  rotation: number;
  /** The width of the file's pixels. */
  par: number;
  /** Extra size of a clip set to fill the frame by itself. */
  fit: number;
};
export type Path = { closed: boolean; vertices: { p: Point; in: Point; out: Point }[] };

const radians = (degrees: number) => (degrees * Math.PI) / 180;
export const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
export const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
export const apply = ([a, b, c, d, e, f]: Matrix, [x, y]: Point): Point => [
  a * x + c * y + e,
  b * x + d * y + f,
];
export const scaling = (k: number): Matrix => [k, 0, 0, k, 0, 0];
/** `inner` first, then `outer`. */
export const join = (outer: Matrix, inner: Matrix): Matrix => {
  const [a, b, c, d] = outer;
  const [x, y] = apply(outer, [inner[4], inner[5]]);
  return [
    a * inner[0] + c * inner[1],
    b * inner[0] + d * inner[1],
    a * inner[2] + c * inner[3],
    b * inner[2] + d * inner[3],
    x,
    y,
  ];
};
export function invert([a, b, c, d, e, f]: Matrix): Matrix {
  // A clip scaled to nothing has no way back; any answer keeps the handles from breaking.
  const det = a * d - b * c || 1e-9;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
export function matrixOf(t: Transform): Matrix {
  const sx = (t.scaleWidth * t.par * t.fit) / 100;
  const sy = (t.scale * t.fit) / 100;
  const cos = Math.cos(radians(t.rotation));
  const sin = Math.sin(radians(t.rotation));
  const [a, b, c, d] = [cos * sx, sin * sx, -sin * sy, cos * sy];
  const [x, y] = t.anchor;
  return [a, b, c, d, t.position[0] - a * x - c * y, t.position[1] - b * x - d * y];
}

/** "1440 x 1080 (1.3333)", as the engine describes a file. */
export function sizeOf(info: string) {
  const found = /(\d+) x (\d+)(?: \(([\d.]+)\))?/.exec(info);
  if (!found) return undefined;
  return { width: Number(found[1]), height: Number(found[2]), par: Number(found[3] ?? 1) || 1 };
}

const tidy = (n: number) => Math.round(n * 100) / 100;
/** The scale that puts `corner` of the picture under the pointer, given in the parent's space. */
export function scaled(t: Transform, corner: Point, pointer: Point, locked: boolean) {
  const [x, y] = minus(pointer, t.position);
  const cos = Math.cos(radians(t.rotation));
  const sin = Math.sin(radians(t.rotation));
  const [qx, qy] = [cos * x + sin * y, cos * y - sin * x];
  const cx = (corner[0] - t.anchor[0]) * t.par * t.fit;
  const cy = (corner[1] - t.anchor[1]) * t.fit;
  if (locked) {
    const [vx, vy] = [(cx * t.scaleWidth) / 100, (cy * t.scale) / 100];
    const length = vx * vx + vy * vy;
    const k = length > 1e-9 ? Math.max(0, (qx * vx + qy * vy) / length) : 1;
    return { scale: tidy(t.scale * k), scaleWidth: tidy(t.scaleWidth * k) };
  }
  return {
    scale: Math.abs(cy) > 1e-9 ? tidy(Math.max(0, (qy / cy) * 100)) : t.scale,
    scaleWidth: Math.abs(cx) > 1e-9 ? tidy(Math.max(0, (qx / cx) * 100)) : t.scaleWidth,
  };
}
/** The rotation after the pointer went from `from` to `to` around `centre`. */
export function turned(start: number, centre: Point, from: Point, to: Point, snap: boolean) {
  const angle = (p: Point) => Math.atan2(p[1] - centre[1], p[0] - centre[0]);
  const swept = ((angle(to) - angle(from)) * 180) / Math.PI;
  const next = start + ((((swept + 180) % 360) + 360) % 360) - 180;
  return snap ? Math.round(next / 15) * 15 : Math.round(next * 10) / 10;
}
export const axis = ([x, y]: Point, locked: boolean): Point => {
  if (!locked) return [x, y];
  return Math.abs(x) >= Math.abs(y) ? [x, 0] : [0, y];
};
export const box = (from: Point, to: Point) => ({
  center: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] as Point,
  size: [Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])] as Point,
});

/** Each segment as its four Bézier points. Tangents are offsets from their vertex. */
function segments({ closed, vertices }: Path) {
  const count = closed ? vertices.length : vertices.length - 1;
  return vertices.slice(0, count).map((from, i) => {
    const to = vertices[(i + 1) % vertices.length];
    return [from.p, add(from.p, from.out), add(to.p, to.in), to.p];
  });
}
export function pathData(path: Path, m: Matrix) {
  if (!path.vertices.length) return '';
  const at = (p: Point) => apply(m, p).map(tidy).join(' ');
  const curves = segments(path).map(([, a, b, c]) => `C${at(a)} ${at(b)} ${at(c)}`);
  return `M${at(path.vertices[0].p)}${curves.join('')}${path.closed ? 'Z' : ''}`;
}
/** The segment closest to a point, and how far along it that is. */
export function nearest(path: Path, to: Point) {
  let best = { after: 0, split: 0.5, far: Infinity };
  segments(path).forEach(([a, b, c, d], after) => {
    for (let step = 1; step < 50; step += 1) {
      const s = step / 50;
      const r = 1 - s;
      const at = (i: 0 | 1) =>
        r * r * r * a[i] + 3 * r * r * s * b[i] + 3 * r * s * s * c[i] + s * s * s * d[i];
      const far = Math.hypot(at(0) - to[0], at(1) - to[1]);
      if (far < best.far) best = { after, split: s, far };
    }
  });
  return best;
}

/**
 * A move adjusted so that one of the box's places (its edges and middle, across and down) lands on
 * a line within reach.
 */
export function snapMove(
  delta: Point,
  places: number[][],
  lines: { x: number[]; y: number[] },
  reach: number
): Point {
  return delta.map((moved, axis) => {
    let best = reach;
    let by = 0;
    for (const line of axis ? lines.y : lines.x)
      for (const place of places[axis]) {
        const off = line - place - moved;
        if (Math.abs(off) <= best) {
          best = Math.abs(off);
          by = off;
        }
      }
    return moved + by;
  }) as Point;
}
