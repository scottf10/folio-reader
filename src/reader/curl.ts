/**
 * Page-curl geometry.
 *
 * The page is a W x H rectangle hinged on its left edge (the spine). Its free
 * corner C (top-right or bottom-right) is dragged to point P. The fold line is
 * the perpendicular bisector of C-P:
 *   - the part of the page on P's side of the line stays flat ("front"),
 *   - the part on C's side is folded over: mirrored across the line ("flap"),
 *   - the uncovered area on C's side reveals the page underneath.
 */

export interface Pt {
  x: number;
  y: number;
}

export interface CurlGeometry {
  /** clip-path polygon for the flat part of the turning page */
  frontClip: string;
  /** clip-path polygon (in unmirrored page coordinates) for the folded part */
  flapClip: string;
  /** CSS matrix() that mirrors the folded part across the fold line */
  flapTransform: string;
  /** Midpoint of C-P, a point on the fold line */
  mid: Pt;
  /** Unit vector from P toward C (perpendicular to the fold line) */
  normal: Pt;
  /** Rotation of the normal, for positioning shading strips */
  angleDeg: number;
  /** Distance from C to P */
  reach: number;
}

const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;

/** Clip a polygon to the half-plane where side * ((p - m) . n) >= 0. */
function clipPolygon(poly: Pt[], m: Pt, n: Pt, side: 1 | -1): Pt[] {
  const f = (p: Pt) => side * dot({ x: p.x - m.x, y: p.y - m.y }, n);
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const fa = f(a);
    const fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) {
      const t = fa / (fa - fb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

const polygon = (pts: Pt[]) =>
  pts.length ? `polygon(${pts.map((p) => `${p.x.toFixed(2)}px ${p.y.toFixed(2)}px`).join(', ')})` : 'polygon(0 0)';

/**
 * Keep the dragged corner physically possible: the page can't stretch away from
 * the spine, so P stays within W of the spine point beside C and within the
 * page diagonal of the opposite spine corner.
 */
export function constrain(p: Pt, corner: Pt, w: number, h: number): Pt {
  let q = { ...p };
  const pull = (anchor: Pt, radius: number) => {
    const dx = q.x - anchor.x;
    const dy = q.y - anchor.y;
    const d = Math.hypot(dx, dy);
    if (d > radius) q = { x: anchor.x + (dx * radius) / d, y: anchor.y + (dy * radius) / d };
  };
  pull({ x: 0, y: corner.y }, w);
  pull({ x: 0, y: corner.y === 0 ? h : 0 }, Math.hypot(w, h));
  return q;
}

export function curlGeometry(p: Pt, corner: Pt, w: number, h: number): CurlGeometry | null {
  const dx = corner.x - p.x;
  const dy = corner.y - p.y;
  const reach = Math.hypot(dx, dy);
  if (reach < 0.5) return null;
  const normal = { x: dx / reach, y: dy / reach };
  const mid = { x: (corner.x + p.x) / 2, y: (corner.y + p.y) / 2 };
  const rect: Pt[] = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];

  // Reflection across the fold line: x' = x - 2((x - mid) . n) n
  const { x: nx, y: ny } = normal;
  const k = 2 * dot(mid, normal);
  const a = 1 - 2 * nx * nx;
  const b = -2 * nx * ny;
  const d = 1 - 2 * ny * ny;

  return {
    frontClip: polygon(clipPolygon(rect, mid, normal, -1)),
    flapClip: polygon(clipPolygon(rect, mid, normal, 1)),
    flapTransform: `matrix(${a}, ${b}, ${b}, ${d}, ${k * nx}, ${k * ny})`,
    mid,
    normal,
    angleDeg: (Math.atan2(ny, nx) * 180) / Math.PI,
    reach,
  };
}

export const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
export const easeOut = (t: number) => 1 - (1 - t) ** 3;
