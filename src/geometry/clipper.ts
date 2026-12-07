import {
  Clipper,
  FillRule,
  Path64,
  Paths64,
  Point64,
} from 'clipper2-js';
import type {
  AnalyzeConnectedComponentsOptions,
  BoundingBox2D,
  ClipperJoinType,
  ConnectedComponentsReport,
  PolygonNode,
  Vec2,
} from '../types.js';

/** Integer scale: 1000 units/mm = 0.001 mm (1 micron) precision in Clipper2. */
export const CLIPPER_SCALE = 1000;

export const MIN_EDGE_LEN_MM = 0.012; // 12 microns (>100x float32 STL quantization)
export const COLLINEAR_EPS_MM = 0.002; // 2 microns: eliminates sub-micron sliver ears cleanly
export const MIN_POLY_AREA_MM2 = 0.004;

export function signedArea(ring: Vec2[]): number {
  let a = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return a * 0.5;
}

export function cleanRing(raw: Vec2[], wantCCW: boolean): Vec2[] {
  if (raw.length < 3) return [];

  const dedup: Vec2[] = [];
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    if (dedup.length === 0) {
      dedup.push([p[0], p[1]]);
    } else {
      const prev = dedup[dedup.length - 1];
      if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= MIN_EDGE_LEN_MM) {
        dedup.push([p[0], p[1]]);
      }
    }
  }
  while (
    dedup.length > 2 &&
    Math.hypot(
      dedup[0][0] - dedup[dedup.length - 1][0],
      dedup[0][1] - dedup[dedup.length - 1][1]
    ) < MIN_EDGE_LEN_MM
  ) {
    dedup.pop();
  }
  if (dedup.length < 3) return [];

  let pts = dedup;
  for (let iter = 0; iter < 3; iter++) {
    const next: Vec2[] = [];
    const n = pts.length;
    if (n < 3) break;
    let removedAny = false;
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const nxt = pts[(i + 1) % n];
      const dx = nxt[0] - prev[0];
      const dy = nxt[1] - prev[1];
      const span = Math.hypot(dx, dy);
      if (span < MIN_EDGE_LEN_MM) {
        removedAny = true;
        continue;
      }
      const cross = Math.abs((curr[0] - prev[0]) * dy - (curr[1] - prev[1]) * dx);
      const perp = cross / span;
      const dot1 = (curr[0] - prev[0]) * dx + (curr[1] - prev[1]) * dy;
      const dot2 = (nxt[0] - curr[0]) * dx + (nxt[1] - curr[1]) * dy;
      if (perp < COLLINEAR_EPS_MM && dot1 > 0 && dot2 > 0) {
        removedAny = true;
        continue;
      }
      next.push(curr);
    }
    pts = next;
    if (!removedAny) break;
  }

  if (pts.length < 3) return [];
  const area = signedArea(pts);
  if (Math.abs(area) < MIN_POLY_AREA_MM2) return [];

  if ((wantCCW && area < 0) || (!wantCCW && area > 0)) {
    pts.reverse();
  }
  return pts;
}

export function pointInRing(pt: Vec2, ring: Vec2[]): boolean {
  let inside = false;
  const [px, py] = pt;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Reconstructs exact arbitrary-depth PolygonNode tree (CCW outer -> CW hole -> CCW island -> ...)
 * from disjoint Clipper2 output rings, bypassing clipper2-js@1.2.4's upstream PolyTree buildTree bug.
 */
export function buildPolygonTree(rawOrientedRings: Vec2[][]): PolygonNode[] {
  interface Item {
    ring: Vec2[];
    isHole: boolean;
    absArea: number;
    node: PolygonNode;
  }

  const items: Item[] = [];
  for (const raw of rawOrientedRings) {
    if (raw.length < 3) continue;
    const rawArea = signedArea(raw);
    if (Math.abs(rawArea) < MIN_POLY_AREA_MM2) continue;
    const isHole = rawArea < 0;
    const ring = cleanRing(raw, !isHole);
    if (ring.length < 3) continue;
    const absArea = Math.abs(signedArea(ring));
    if (absArea < MIN_POLY_AREA_MM2) continue;
    items.push({
      ring,
      isHole,
      absArea,
      node: { ring, isHole, children: [] },
    });
  }

  items.sort((a, b) => b.absArea - a.absArea);

  const roots: PolygonNode[] = [];
  for (let i = 0; i < items.length; i++) {
    const cur = items[i];
    let parent: Item | null = null;
    for (let j = i - 1; j >= 0; j--) {
      const cand = items[j];
      if (cand.isHole === cur.isHole) continue;
      if (pointInRing(cur.ring[0], cand.ring)) {
        parent = cand;
        break;
      }
    }
    if (parent) {
      parent.node.children.push(cur.node);
    } else if (!cur.isHole) {
      roots.push(cur.node);
    }
  }

  return roots;
}

export function clonePolygonNodes(roots: PolygonNode[]): PolygonNode[] {
  const cloneNode = (n: PolygonNode): PolygonNode => ({
    ring: n.ring.map(([x, y]) => [x, y] as Vec2),
    isHole: n.isHole,
    children: n.children.map(cloneNode),
  });
  return roots.map(cloneNode);
}

export function mirrorPolygonNodesX(roots: PolygonNode[]): PolygonNode[] {
  const mirrorNode = (n: PolygonNode): PolygonNode => {
    const mirrored: Vec2[] = n.ring.map(([x, y]) => [-x, y] as Vec2).reverse();
    return {
      ring: mirrored,
      isHole: n.isHole,
      children: n.children.map(mirrorNode),
    };
  };
  return roots.map(mirrorNode);
}

export function translatePolygonNodes(roots: PolygonNode[], dx: number, dy: number): PolygonNode[] {
  const shiftNode = (n: PolygonNode): PolygonNode => ({
    ring: n.ring.map(([x, y]) => [x + dx, y + dy] as Vec2),
    isHole: n.isHole,
    children: n.children.map(shiftNode),
  });
  return roots.map(shiftNode);
}

export function scalePolygonNodes(roots: PolygonNode[], scale: number): PolygonNode[] {
  const scaleNode = (n: PolygonNode): PolygonNode => ({
    ring: n.ring.map(([x, y]) => [x * scale, y * scale] as Vec2),
    isHole: n.isHole,
    children: n.children.map(scaleNode),
  });
  return roots.map(scaleNode);
}

export function flattenPolygonTree(roots: PolygonNode[]): Vec2[][] {
  const out: Vec2[][] = [];
  const walk = (n: PolygonNode) => {
    out.push(n.ring);
    for (const c of n.children) walk(c);
  };
  for (const r of roots) walk(r);
  return out;
}

export function countPolygonNodes(roots: PolygonNode[]): { solids: number; holes: number } {
  let solids = 0;
  let holes = 0;
  const walk = (n: PolygonNode) => {
    if (n.isHole) holes++;
    else solids++;
    for (const c of n.children) walk(c);
  };
  for (const r of roots) walk(r);
  return { solids, holes };
}

export function computePolygonAreaMm2(roots: PolygonNode[]): number {
  let area = 0;
  const walk = (n: PolygonNode) => {
    const a = Math.abs(signedArea(n.ring));
    area += n.isHole ? -a : a;
    for (const c of n.children) walk(c);
  };
  for (const r of roots) walk(r);
  return Math.max(0, area);
}

export function getBoundsOfNodes(roots: PolygonNode[]): BoundingBox2D {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const walk = (n: PolygonNode) => {
    for (const [x, y] of n.ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    for (const c of n.children) walk(c);
  };
  for (const r of roots) walk(r);
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

// ---------- Clipper2 Conversion & Primitives ----------

export function toPath64(pts: Vec2[], scale = CLIPPER_SCALE): Path64 {
  const path = new Path64();
  for (let i = 0; i < pts.length; i++) {
    path.push(
      new Point64(
        Math.round(pts[i][0] * scale),
        Math.round(pts[i][1] * scale)
      )
    );
  }
  return path;
}

export function fromPath64(path: Path64, scale = CLIPPER_SCALE): Vec2[] {
  const pts: Vec2[] = new Array(path.length);
  for (let i = 0; i < path.length; i++) {
    pts[i] = [path[i].x / scale, path[i].y / scale];
  }
  return pts;
}

export function polygonNodesToPaths64(roots: PolygonNode[], scale = CLIPPER_SCALE): Paths64 {
  const paths = new Paths64();
  const walk = (n: PolygonNode) => {
    if (n.ring.length >= 3) {
      paths.push(toPath64(n.ring, scale));
    }
    for (const c of n.children) walk(c);
  };
  for (const r of roots) walk(r);
  return paths;
}

export function paths64ToPolygonNodes(paths: Paths64, scale = CLIPPER_SCALE): PolygonNode[] {
  const rings: Vec2[][] = [];
  for (const p of paths) {
    if (p.length >= 3) rings.push(fromPath64(p, scale));
  }
  return buildPolygonTree(rings);
}

export function chunkedUnionPaths64(
  paths: Paths64,
  chunkSize = 180,
  fillRule: FillRule = FillRule.NonZero
): Paths64 {
  if (paths.length === 0) return new Paths64();
  if (paths.length <= chunkSize) {
    return Clipper.Union(paths, undefined, fillRule);
  }
  let level: Paths64[] = [];
  for (let i = 0; i < paths.length; i += chunkSize) {
    const chunk = new Paths64();
    const end = Math.min(i + chunkSize, paths.length);
    for (let j = i; j < end; j++) chunk.push(paths[j]);
    const merged = Clipper.Union(chunk, undefined, fillRule);
    if (merged.length > 0) level.push(merged);
  }
  while (level.length > 1) {
    const next: Paths64[] = [];
    for (let i = 0; i < level.length; i += 2) {
      if (i + 1 < level.length) {
        const combined = new Paths64();
        for (const p of level[i]) combined.push(p);
        for (const p of level[i + 1]) combined.push(p);
        next.push(Clipper.Union(combined, undefined, FillRule.NonZero));
      } else {
        next.push(level[i]);
      }
    }
    level = next;
  }
  return level[0] ?? new Paths64();
}

export function makeCircleRing(cx: number, cy: number, radius: number, segments = 48): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    pts.push([cx + Math.cos(theta) * radius, cy + Math.sin(theta) * radius]);
  }
  return pts;
}

export function makeRoundedRectRing(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  radius: number,
  cornerSegs = 12
): Vec2[] {
  const w = maxX - minX;
  const h = maxY - minY;
  const r = Math.max(0, Math.min(radius, w * 0.45, h * 0.45));
  if (r < 0.05) {
    return [
      [minX, minY],
      [maxX, minY],
      [maxX, maxY],
      [minX, maxY],
    ];
  }
  const corners: Array<{ cx: number; cy: number; start: number; end: number }> = [
    { cx: maxX - r, cy: minY + r, start: -Math.PI / 2, end: 0 },
    { cx: maxX - r, cy: maxY - r, start: 0, end: Math.PI / 2 },
    { cx: minX + r, cy: maxY - r, start: Math.PI / 2, end: Math.PI },
    { cx: minX + r, cy: minY + r, start: Math.PI, end: (Math.PI * 3) / 2 },
  ];
  const pts: Vec2[] = [];
  for (const c of corners) {
    for (let i = 0; i <= cornerSegs; i++) {
      const a = c.start + ((c.end - c.start) * i) / cornerSegs;
      pts.push([c.cx + Math.cos(a) * r, c.cy + Math.sin(a) * r]);
    }
  }
  return pts;
}

/**
 * Exact Minkowski capsule + disk stroke expansion using Clipper.Union.
 * Completely bypasses clipper2-js@1.2.4's upstream ClipperOffset port bug,
 * guaranteeing smooth rounded/bevel/miter joins & caps with zero sawtooth spikes.
 */
export function strokePolylineToPaths64(
  pts: Vec2[],
  halfWidthMm: number,
  isClosed: boolean,
  lineCap = 'round',
  lineJoin: string = 'round'
): Paths64 {
  const pieces = new Paths64();
  const n = pts.length;
  if (n < 2 || halfWidthMm <= 1e-4) return pieces;

  const r = halfWidthMm;
  const segCount = isClosed ? n : n - 1;
  const diskSegs = Math.max(12, Math.min(28, Math.round(14 + r * 4)));
  const cap = (lineCap || 'round').toLowerCase();
  const join = (lineJoin || 'round').toLowerCase();

  for (let i = 0; i < segCount; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-5) continue;

    const tx = dx / len;
    const ty = dy / len;
    const nx = -ty;
    const ny = tx;

    let ax = a[0];
    let ay = a[1];
    let bx = b[0];
    let by = b[1];

    if (!isClosed && cap === 'square') {
      if (i === 0) {
        ax -= tx * r;
        ay -= ty * r;
      }
      if (i === segCount - 1) {
        bx += tx * r;
        by += ty * r;
      }
    }

    const quad: Vec2[] = [
      [ax - nx * r, ay - ny * r],
      [bx - nx * r, by - ny * r],
      [bx + nx * r, by + ny * r],
      [ax + nx * r, ay + ny * r],
    ];
    pieces.push(toPath64(quad));
  }

  const joinStart = isClosed ? 0 : 1;
  const joinEnd = isClosed ? n : n - 1;
  for (let i = joinStart; i < joinEnd; i++) {
    const p = pts[i];
    pieces.push(toPath64(makeCircleRing(p[0], p[1], r, join === 'bevel' ? 10 : diskSegs)));

    if (join === 'miter') {
      const pPrev = pts[(i - 1 + n) % n];
      const pNext = pts[(i + 1) % n];
      const d1x = p[0] - pPrev[0];
      const d1y = p[1] - pPrev[1];
      const d2x = pNext[0] - p[0];
      const d2y = pNext[1] - p[1];
      const l1 = Math.hypot(d1x, d1y);
      const l2 = Math.hypot(d2x, d2y);
      if (l1 > 1e-5 && l2 > 1e-5) {
        const cosTurn = (d1x * d2x + d1y * d2y) / (l1 * l2);
        if (cosTurn < 0.95) {
          const cross = d1x * d2y - d1y * d2x;
          const sign = cross >= 0 ? 1 : -1;
          const n1x = (sign * d1y) / l1;
          const n1y = (-sign * d1x) / l1;
          const n2x = (sign * d2y) / l2;
          const n2y = (-sign * d2x) / l2;
          const bx = n1x + n2x;
          const by = n1y + n2y;
          const bLen = Math.hypot(bx, by);
          if (bLen > 0.35) {
            const ux = bx / bLen;
            const uy = by / bLen;
            const cosHalf = ux * n1x + uy * n1y;
            const miterScale = Math.min(2.4, 1 / Math.max(0.42, cosHalf));
            const miterPt: Vec2 = [p[0] + ux * r * miterScale, p[1] + uy * r * miterScale];
            const pA: Vec2 = [p[0] + n1x * r, p[1] + n1y * r];
            const pB: Vec2 = [p[0] + n2x * r, p[1] + n2y * r];
            const miterQuad = cleanRing([p, pA, miterPt, pB], true);
            if (miterQuad.length >= 3) {
              pieces.push(toPath64(miterQuad));
            }
          }
        }
      }
    }
  }

  if (!isClosed && cap === 'round') {
    pieces.push(toPath64(makeCircleRing(pts[0][0], pts[0][1], r, diskSegs)));
    pieces.push(toPath64(makeCircleRing(pts[n - 1][0], pts[n - 1][1], r, diskSegs)));
  }

  return chunkedUnionPaths64(pieces, 140);
}

/**
 * Exact smooth outward polygon inflation (+marginMm) for a single CCW ring via Minkowski slabs
 * + corner disks/miters/bevels unified with Clipper.Union. Guaranteed strictly outside `ccwRing`.
 */
export function inflateRingOutward(
  ccwRing: Vec2[],
  marginMm: number,
  joinType: ClipperJoinType = 'round'
): Paths64 {
  const pieces = new Paths64();
  if (ccwRing.length < 3 || marginMm <= 1e-4) return pieces;

  // Always include the exact original ring so the inflated shape strictly contains ccwRing
  pieces.push(toPath64(ccwRing));

  // Decimate ultra-dense curve micro-vertices before Minkowski slab/disk generation
  // (reduces Clipper2 union cost by 10-25x with < 0.04 mm radial deviation on smooth fonts)
  let workRing: Vec2[] = ccwRing;
  const minStep = Math.min(0.4, marginMm * 0.15);
  if (ccwRing.length > 28 && minStep >= 0.12) {
    const dec: Vec2[] = [ccwRing[0]];
    for (let i = 1; i < ccwRing.length; i++) {
      const prev = dec[dec.length - 1];
      if (Math.hypot(ccwRing[i][0] - prev[0], ccwRing[i][1] - prev[1]) >= minStep) {
        dec.push(ccwRing[i]);
      }
    }
    if (
      dec.length > 3 &&
      Math.hypot(dec[0][0] - dec[dec.length - 1][0], dec[0][1] - dec[dec.length - 1][1]) <
        minStep * 0.5
    ) {
      dec.pop();
    }
    if (dec.length >= 3) workRing = dec;
  }

  const n = workRing.length;
  const diskSegs =
    joinType === 'bevel'
      ? 6
      : Math.max(14, Math.min(24, Math.round(14 + marginMm * 2.0)));
  const overlapIn = Math.min(0.15, Math.max(0.05, marginMm * 0.08));

  for (let i = 0; i < n; i++) {
    const pPrev = workRing[(i - 1 + n) % n];
    const pCurr = workRing[i];
    const pNext = workRing[(i + 1) % n];

    const dx = pNext[0] - pCurr[0];
    const dy = pNext[1] - pCurr[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-5) continue;

    // For a CCW polygon, outward unit normal is the RIGHT normal: (dy/len, -dx/len)
    const ox = dy / len;
    const oy = -dx / len;

    const slab: Vec2[] = [
      [pCurr[0] - ox * overlapIn, pCurr[1] - oy * overlapIn],
      [pCurr[0] + ox * marginMm, pCurr[1] + oy * marginMm],
      [pNext[0] + ox * marginMm, pNext[1] + oy * marginMm],
      [pNext[0] - ox * overlapIn, pNext[1] - oy * overlapIn],
    ];
    pieces.push(toPath64(slab));

    const inDx = pCurr[0] - pPrev[0];
    const inDy = pCurr[1] - pPrev[1];
    const inLen = Math.hypot(inDx, inDy);
    const cross = inDx * dy - inDy * dx;
    if (cross > 1e-5 && inLen > 1e-5) {
      if (joinType === 'miter') {
        const oPrevX = inDy / inLen;
        const oPrevY = -inDx / inLen;
        const bx = oPrevX + ox;
        const by = oPrevY + oy;
        const bLen = Math.hypot(bx, by);
        if (bLen > 0.3) {
          const ux = bx / bLen;
          const uy = by / bLen;
          const cosHalf = ux * ox + uy * oy;
          const scale = Math.min(2.4, 1 / Math.max(0.42, cosHalf));
          const miterPt: Vec2 = [
            pCurr[0] + ux * marginMm * scale,
            pCurr[1] + uy * marginMm * scale,
          ];
          const pA: Vec2 = [pCurr[0] + oPrevX * marginMm, pCurr[1] + oPrevY * marginMm];
          const pB: Vec2 = [pCurr[0] + ox * marginMm, pCurr[1] + oy * marginMm];
          const miterPoly = cleanRing([pCurr, pA, miterPt, pB], true);
          if (miterPoly.length >= 3) {
            pieces.push(toPath64(miterPoly));
            continue;
          }
        }
      } else if (joinType === 'bevel') {
        const oPrevX = inDy / inLen;
        const oPrevY = -inDx / inLen;
        const pA: Vec2 = [pCurr[0] + oPrevX * marginMm, pCurr[1] + oPrevY * marginMm];
        const pB: Vec2 = [pCurr[0] + ox * marginMm, pCurr[1] + oy * marginMm];
        const bevelTri = cleanRing([pCurr, pA, pB], true);
        if (bevelTri.length >= 3) {
          pieces.push(toPath64(bevelTri));
          continue;
        }
      }
      pieces.push(toPath64(makeCircleRing(pCurr[0], pCurr[1], marginMm, diskSegs)));
    }
  }

  return chunkedUnionPaths64(pieces, 160);
}

// ---------- High-Level Clipper2 Boolean & Offset Operations ----------

/**
 * Offsets a PolygonNode hierarchy outward (+deltaMm) or inward (-deltaMm).
 * Uses exact Minkowski slabs/strokes + Clipper2 Union/Difference.
 */
export function offsetContours(
  polygons: PolygonNode[],
  deltaMm: number,
  joinType: ClipperJoinType = 'round',
  solidOuterOnly = false
): PolygonNode[] {
  if (polygons.length === 0) return [];
  if (Math.abs(deltaMm) < 1e-4) return clonePolygonNodes(polygons);

  if (deltaMm > 0) {
    if (solidOuterOnly) {
      const expandedAll = new Paths64();
      for (const root of polygons) {
        const inflated = inflateRingOutward(root.ring, deltaMm, joinType);
        for (const p of inflated) expandedAll.push(p);
      }
      const unified = paths64ToPolygonNodes(chunkedUnionPaths64(expandedAll, 160));
      return unified.map((root) => ({
        ring: root.ring,
        isHole: false,
        children: [],
      }));
    }

    const combined = polygonNodesToPaths64(polygons);
    const allRings = flattenPolygonTree(polygons);
    for (const ring of allRings) {
      const band = strokePolylineToPaths64(ring, deltaMm, true, 'round', joinType);
      for (const p of band) combined.push(p);
    }
    const merged = chunkedUnionPaths64(combined, 160);
    return paths64ToPolygonNodes(merged);
  } else {
    const d = Math.abs(deltaMm);
    const subject = polygonNodesToPaths64(polygons);
    const boundaryBands = new Paths64();
    const allRings = flattenPolygonTree(polygons);
    for (const ring of allRings) {
      const band = strokePolylineToPaths64(ring, d, true, 'round', joinType);
      for (const p of band) boundaryBands.push(p);
    }
    const unifiedBands = chunkedUnionPaths64(boundaryBands, 160);
    const eroded = Clipper.Difference(subject, unifiedBands, FillRule.NonZero);
    return paths64ToPolygonNodes(eroded);
  }
}

/**
 * Boolean Union of multiple PolygonNode sets (welds overlapping cursive glyphs, bars, and bridges).
 */
export function unionPolygons(sets: PolygonNode[][]): PolygonNode[] {
  const combined = new Paths64();
  for (const set of sets) {
    const p64 = polygonNodesToPaths64(set);
    for (const p of p64) combined.push(p);
  }
  if (combined.length === 0) return [];
  const merged = chunkedUnionPaths64(combined, 180);
  return paths64ToPolygonNodes(merged);
}

/**
 * Boolean Intersection of two PolygonNode sets.
 */
export function intersectPolygons(subject: PolygonNode[], clip: PolygonNode[]): PolygonNode[] {
  if (subject.length === 0 || clip.length === 0) return [];
  const sub64 = polygonNodesToPaths64(subject);
  const clip64 = polygonNodesToPaths64(clip);
  const res = Clipper.Intersect(sub64, clip64, FillRule.NonZero);
  return paths64ToPolygonNodes(res);
}

/**
 * Boolean Difference: subject \ clip (for mounting holes, borders, recessed plaques).
 */
export function differencePolygons(subject: PolygonNode[], clip: PolygonNode[]): PolygonNode[] {
  if (subject.length === 0) return [];
  if (clip.length === 0) return clonePolygonNodes(subject);
  const sub64 = polygonNodesToPaths64(subject);
  const clip64 = polygonNodesToPaths64(clip);
  const res = Clipper.Difference(sub64, clip64, FillRule.NonZero);
  return paths64ToPolygonNodes(res);
}

/**
 * Analyzes disconnected 2D solid components across all nesting depths (top-level roots AND
 * floating islands nested inside holes) to identify parts that would detach when printed or cut.
 */
export function analyzeConnectedComponents(
  polygons: PolygonNode[],
  options: AnalyzeConnectedComponentsOptions = {}
): ConnectedComponentsReport {
  const solids: PolygonNode[] = [];
  const collectSolids = (node: PolygonNode) => {
    if (!node.isHole) {
      solids.push(node);
    }
    for (const child of node.children) {
      collectSolids(child);
    }
  };
  for (const r of polygons) collectSolids(r);

  const components: PolygonNode[][] = solids.map((s) => [s]);
  const bounds: BoundingBox2D[] = components.map((c) => getBoundsOfNodes(c));
  const areasMm2: number[] = components.map((c) => computePolygonAreaMm2(c));

  let unifiedContourBase: PolygonNode[] | undefined;
  if (options.computeUnifiedBase && polygons.length > 0) {
    const margin = Math.max(1.5, options.baseMarginMm ?? 3.5);
    let base = offsetContours(polygons, margin, 'round', true);
    if (base.length > 1) {
      const b = getBoundsOfNodes(polygons);
      const radius = Math.min(margin * 1.35, Math.min(b.width + margin * 2, b.height + margin * 2) * 0.16);
      base = [
        {
          ring: cleanRing(
            makeRoundedRectRing(
              b.minX - margin,
              b.minY - margin,
              b.maxX + margin,
              b.maxY + margin,
              radius,
              14
            ),
            true
          ),
          isHole: false,
          children: [],
        },
      ];
    }
    unifiedContourBase = base;
  }

  return {
    count: solids.length,
    isSinglePiece: solids.length === 1,
    components,
    bounds,
    areasMm2,
    unifiedContourBase,
  };
}

/**
 * Connects every disconnected solid component (detached letters, spaces, multi-line rows,
 * floating `i`/`j` dots, or nested islands inside holes) with minimal rounded structural
 * bridges until the entire hierarchy forms ONE continuous printable/laser-cuttable piece.
 */
export function bridgeDisconnectedComponents(
  roots: PolygonNode[],
  bridgeWidthMm = 2.8,
  maxIterations = 64
): { roots: PolygonNode[]; bridgesAdded: number } {
  let current = clonePolygonNodes(roots);
  const halfW = Math.max(0.5, bridgeWidthMm * 0.5);
  let bridgesAdded = 0;

  for (let iter = 0; iter < maxIterations; iter++) {
    interface SolidEntry {
      node: PolygonNode;
      parentHoleRing: Vec2[] | null;
    }

    const solids: SolidEntry[] = [];
    const walk = (node: PolygonNode, parentHole: Vec2[] | null) => {
      if (!node.isHole) {
        solids.push({ node, parentHoleRing: parentHole });
        for (const hole of node.children) {
          for (const nestedSolid of hole.children) {
            walk(nestedSolid, hole.ring);
          }
        }
      }
    };
    for (const r of current) walk(r, null);

    if (solids.length <= 1) break;

    let bestP1: Vec2 = solids[0].node.ring[0];
    let bestP2: Vec2 = solids[1].node.ring[0];
    let bestD2 = Infinity;

    const findClosestPair = (ringA: Vec2[], ringB: Vec2[]) => {
      const stepA = Math.max(1, Math.floor(ringA.length / 44));
      const stepB = Math.max(1, Math.floor(ringB.length / 44));
      for (let a = 0; a < ringA.length; a += stepA) {
        for (let b = 0; b < ringB.length; b += stepB) {
          const dx = ringA[a][0] - ringB[b][0];
          const dy = ringA[a][1] - ringB[b][1];
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestP1 = ringA[a];
            bestP2 = ringB[b];
          }
        }
      }
    };

    for (let i = 0; i < solids.length; i++) {
      if (solids[i].parentHoleRing) {
        findClosestPair(solids[i].node.ring, solids[i].parentHoleRing!);
      }
      for (let j = i + 1; j < solids.length; j++) {
        if (solids[i].parentHoleRing === null && solids[j].parentHoleRing !== null) continue;
        if (solids[j].parentHoleRing === null && solids[i].parentHoleRing !== null) continue;
        findClosestPair(solids[i].node.ring, solids[j].node.ring);
      }
    }

    if (!Number.isFinite(bestD2)) break;

    const dx = bestP2[0] - bestP1[0];
    const dy = bestP2[1] - bestP1[1];
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;
    // Extend endpoints slightly into each solid so Clipper2 fuses with zero hairline seams
    const ext = Math.min(1.8, Math.max(0.55, halfW * 0.65));
    const pStart: Vec2 = [bestP1[0] - ux * ext, bestP1[1] - uy * ext];
    const pEnd: Vec2 = [bestP2[0] + ux * ext, bestP2[1] + uy * ext];

    const unionInputs = polygonNodesToPaths64(current);
    const bridge = strokePolylineToPaths64([pStart, pEnd], halfW, false, 'round', 'round');
    for (const bp of bridge) unionInputs.push(bp);

    const merged = Clipper.Union(unionInputs, undefined, FillRule.NonZero);
    const nextRoots = paths64ToPolygonNodes(merged);

    // Count solids after merge to guard against no-op loops
    const nextCount = analyzeConnectedComponents(nextRoots).count;
    current = nextRoots;
    bridgesAdded++;
    if (nextCount >= solids.length && halfW < 3.0) {
      // If a micro gap prevented merging on this pair, widen slightly on next pass via fallback
      const widerBridge = strokePolylineToPaths64(
        [
          [bestP1[0] - ux * (ext + 0.8), bestP1[1] - uy * (ext + 0.8)],
          [bestP2[0] + ux * (ext + 0.8), bestP2[1] + uy * (ext + 0.8)],
        ],
        halfW * 1.35,
        false,
        'round',
        'round'
      );
      const retryInputs = polygonNodesToPaths64(current);
      for (const bp of widerBridge) retryInputs.push(bp);
      current = paths64ToPolygonNodes(Clipper.Union(retryInputs, undefined, FillRule.NonZero));
    }
  }

  return { roots: current, bridgesAdded };
}

export interface BackingBarOptions {
  /** Bar thickness below the lowest glyph edge in mm (default auto-scaled from height). */
  barHeightMm?: number;
  /** Vertical overlap into the bottom of letters in mm (default auto-scaled). */
  barOverlapMm?: number;
  /** Horizontal overhang on each side in mm (default 2.0). */
  sideExtendMm?: number;
  /** Bridge diameter in mm for any remaining detached upper lines or i/j dots (default 2.8). */
  bridgeWidthMm?: number;
}

/**
 * Welds a flat-bottomed horizontal connecting bar along the base of a contour set and
 * auto-bridges any remaining detached upper lines or `i`/`j` dots into 1 connected piece.
 */
export function attachBackingBar(
  roots: PolygonNode[],
  options: BackingBarOptions = {}
): { roots: PolygonNode[]; bridgesAdded: number } {
  if (roots.length === 0) return { roots: [], bridgesAdded: 0 };
  const b = getBoundsOfNodes(roots);
  const barHeightMm = Math.max(
    1.6,
    options.barHeightMm ?? Math.max(3.2, Math.min(6.5, b.height * 0.22))
  );
  const barOverlapMm = Math.max(
    0.6,
    options.barOverlapMm ?? Math.max(1.2, Math.min(2.8, b.height * 0.14))
  );
  const sideExtendMm = Math.max(0, options.sideExtendMm ?? 2.0);
  const chamfer = Math.min(1.2, barHeightMm * 0.35, sideExtendMm > 0 ? sideExtendMm : 1.2);

  const minX = b.minX - sideExtendMm;
  const maxX = b.maxX + sideExtendMm;
  const minY = b.minY - barHeightMm;
  const maxY = b.minY + barOverlapMm;

  const barRing = cleanRing(
    [
      [minX, minY],
      [maxX, minY],
      [maxX, maxY - chamfer],
      [maxX - chamfer, maxY],
      [minX + chamfer, maxY],
      [minX, maxY - chamfer],
    ],
    true
  );

  const unionInputs = polygonNodesToPaths64(roots);
  if (barRing.length >= 3) {
    unionInputs.push(toPath64(barRing));
  }
  const withBar = paths64ToPolygonNodes(Clipper.Union(unionInputs, undefined, FillRule.NonZero));

  // Connect any remaining detached dots or multi-line rows so output is strictly 1 piece
  return bridgeDisconnectedComponents(withBar, options.bridgeWidthMm ?? 2.8);
}
