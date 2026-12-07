import earcut from 'earcut';
import type {
  BevelPreset,
  BoundingBox3D,
  PolygonNode,
  ResolvedBevelConfig,
  TriangleMesh,
  Vec2,
} from '../types.js';
import {
  MIN_EDGE_LEN_MM,
  MIN_POLY_AREA_MM2,
  clonePolygonNodes,
  pointInRing,
  signedArea,
} from '../geometry/clipper.js';

export function resolveBevelConfig(options: {
  bevel?: BevelPreset;
  bevelEnabled?: boolean;
  bevelSizeMm?: number;
  bevelThicknessMm?: number;
  bevelSegments?: number;
}): ResolvedBevelConfig {
  if (options.bevel === 'none') {
    return { enabled: false, sizeMm: 0, thicknessMm: 0, segments: 1 };
  }
  if (options.bevel === 'soft') {
    return {
      enabled: true,
      sizeMm: options.bevelSizeMm ?? 0.4,
      thicknessMm: options.bevelThicknessMm ?? 0.4,
      segments: options.bevelSegments ?? 2,
    };
  }
  if (options.bevel === 'bold') {
    return {
      enabled: true,
      sizeMm: options.bevelSizeMm ?? 1.0,
      thicknessMm: options.bevelThicknessMm ?? 1.0,
      segments: options.bevelSegments ?? 2,
    };
  }
  if (options.bevel === 'fillet') {
    return {
      enabled: true,
      sizeMm: options.bevelSizeMm ?? 0.7,
      thicknessMm: options.bevelThicknessMm ?? 0.7,
      segments: options.bevelSegments ?? 3,
    };
  }
  if (options.bevelEnabled) {
    return {
      enabled: true,
      sizeMm: options.bevelSizeMm ?? 0.4,
      thicknessMm: options.bevelThicknessMm ?? 0.4,
      segments: options.bevelSegments ?? 2,
    };
  }
  return { enabled: false, sizeMm: 0, thicknessMm: 0, segments: 1 };
}

function segmentsProperlyIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const minAx = Math.min(a[0], b[0]);
  const maxAx = Math.max(a[0], b[0]);
  const minCx = Math.min(c[0], d[0]);
  const maxCx = Math.max(c[0], d[0]);
  if (maxAx < minCx || maxCx < minAx) return false;
  const minAy = Math.min(a[1], b[1]);
  const maxAy = Math.max(a[1], b[1]);
  const minCy = Math.min(c[1], d[1]);
  const maxCy = Math.max(c[1], d[1]);
  if (maxAy < minCy || maxCy < minAy) return false;

  const orient = (p: Vec2, q: Vec2, r: Vec2) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);

  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);

  return (
    ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) &&
    ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))
  );
}

function ringSelfIntersects(ring: Vec2[]): boolean {
  const n = ring.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = ring[j];
      const d = ring[(j + 1) % n];
      if (segmentsProperlyIntersect(a, b, c, d)) return true;
    }
  }
  return false;
}

function ringsIntersect(r1: Vec2[], r2: Vec2[]): boolean {
  const n1 = r1.length;
  const n2 = r2.length;
  for (let i = 0; i < n1; i++) {
    const a = r1[i];
    const b = r1[(i + 1) % n1];
    for (let j = 0; j < n2; j++) {
      const c = r2[j];
      const d = r2[(j + 1) % n2];
      if (segmentsProperlyIntersect(a, b, c, d)) return true;
    }
  }
  return false;
}

function computeInwardMiterVectors(ring: Vec2[]): Vec2[] {
  const n = ring.length;
  const edgeNormals: Vec2[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const p0 = ring[i];
    const p1 = ring[(i + 1) % n];
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const len = Math.hypot(dx, dy) || 1;
    edgeNormals[i] = [-dy / len, dx / len];
  }

  const miters: Vec2[] = new Array(n);
  const maxMiter = 2.2;
  for (let i = 0; i < n; i++) {
    const nPrev = edgeNormals[(i - 1 + n) % n];
    const nCurr = edgeNormals[i];
    const bx = nPrev[0] + nCurr[0];
    const by = nPrev[1] + nCurr[1];
    const bLen = Math.hypot(bx, by);
    if (bLen < 1e-5) {
      miters[i] = [nCurr[0], nCurr[1]];
    } else {
      const ux = bx / bLen;
      const uy = by / bLen;
      const cosHalf = ux * nCurr[0] + uy * nCurr[1];
      const scale = Math.min(maxMiter, 1 / Math.max(0.25, cosHalf));
      miters[i] = [ux * scale, uy * scale];
    }
  }
  return miters;
}

function computeSafeBevelInset(
  outer: Vec2[],
  holes: Vec2[][],
  requestedSizeMm: number
): { safeSizeMm: number; outerMiters: Vec2[]; holeMiters: Vec2[][] } {
  const outerMiters = computeInwardMiterVectors(outer);
  const holeMiters = holes.map(computeInwardMiterVectors);

  if (requestedSizeMm <= 0.005) {
    return { safeSizeMm: 0, outerMiters, holeMiters };
  }

  let edgeUpperBound = requestedSizeMm;
  const checkEdgeLimits = (ring: Vec2[], miters: Vec2[]) => {
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const p0 = ring[i];
      const p1 = ring[(i + 1) % n];
      const m0 = miters[i];
      const m1 = miters[(i + 1) % n];
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const len = Math.hypot(dx, dy);
      if (len < MIN_EDGE_LEN_MM * 1.5) {
        edgeUpperBound = 0;
        return;
      }
      const ux = dx / len;
      const uy = dy / len;
      const shrinkRate = (m0[0] - m1[0]) * ux + (m0[1] - m1[1]) * uy;
      if (shrinkRate > 1e-6) {
        const maxD = (len - Math.max(MIN_EDGE_LEN_MM * 1.5, len * 0.25)) / shrinkRate;
        if (maxD < edgeUpperBound) edgeUpperBound = Math.max(0, maxD);
      }
    }
  };

  checkEdgeLimits(outer, outerMiters);
  for (let h = 0; h < holes.length; h++) {
    checkEdgeLimits(holes[h], holeMiters[h]);
  }

  if (edgeUpperBound < 0.015) {
    return { safeSizeMm: 0, outerMiters, holeMiters };
  }

  const origOuterArea = signedArea(outer);
  const offsetRing = (ring: Vec2[], miters: Vec2[], d: number): Vec2[] =>
    ring.map((p, idx) => [p[0] + miters[idx][0] * d, p[1] + miters[idx][1] * d]);

  const isValidInset = (d: number): boolean => {
    if (d <= 0) return true;
    const oIn = offsetRing(outer, outerMiters, d);
    const areaO = signedArea(oIn);
    if (areaO <= Math.max(MIN_POLY_AREA_MM2, origOuterArea * 0.08)) return false;
    if (ringSelfIntersects(oIn)) return false;

    const hIns: Vec2[][] = [];
    for (let h = 0; h < holes.length; h++) {
      const hIn = offsetRing(holes[h], holeMiters[h], d);
      if (signedArea(hIn) >= -MIN_POLY_AREA_MM2) return false;
      if (ringSelfIntersects(hIn)) return false;
      if (ringsIntersect(oIn, hIn)) return false;
      if (!pointInRing(hIn[0], oIn)) return false;
      for (let prev = 0; prev < hIns.length; prev++) {
        if (ringsIntersect(hIns[prev], hIn)) return false;
        if (pointInRing(hIn[0], hIns[prev]) || pointInRing(hIns[prev][0], hIn)) return false;
      }
      hIns.push(hIn);
    }
    return true;
  };

  if (isValidInset(edgeUpperBound)) {
    return { safeSizeMm: edgeUpperBound, outerMiters, holeMiters };
  }

  let lo = 0;
  let hi = edgeUpperBound;
  for (let step = 0; step < 8; step++) {
    const mid = (lo + hi) * 0.5;
    if (isValidInset(mid)) lo = mid;
    else hi = mid;
  }

  return {
    safeSizeMm: lo >= 0.015 ? lo : 0,
    outerMiters,
    holeMiters,
  };
}

/**
 * Pure-TypeScript indexed mesh builder (zero Three.js dependency).
 * Generates watertight Euler-verified `earcut` caps, diagonal sliver flips, quad walls,
 * and crease-shaded Float32 normals.
 */
export class IndexedMeshBuilder {
  positions: number[] = [];
  indices: number[] = [];

  addVertex(x: number, y: number, z: number): number {
    const id = this.positions.length / 3;
    this.positions.push(x, y, z);
    return id;
  }

  addRingVertices(ring: Vec2[], z: number): number[] {
    const ids: number[] = new Array(ring.length);
    for (let i = 0; i < ring.length; i++) {
      ids[i] = this.addVertex(ring[i][0], ring[i][1], z);
    }
    return ids;
  }

  addTriangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  addCap(
    outerRing: Vec2[],
    outerIds: number[],
    holeRings: Vec2[][],
    holeIds: number[][],
    flipWinding: boolean
  ): void {
    const rawPts: Vec2[] = [];
    const vertIdLookup: number[] = [];
    const holeIndices: number[] = [];

    for (let i = 0; i < outerRing.length; i++) {
      rawPts.push(outerRing[i]);
      vertIdLookup.push(outerIds[i]);
    }

    for (let h = 0; h < holeRings.length; h++) {
      holeIndices.push(vertIdLookup.length);
      const hr = holeRings[h];
      const hid = holeIds[h];
      for (let i = 0; i < hr.length; i++) {
        rawPts.push(hr[i]);
        vertIdLookup.push(hid[i]);
      }
    }

    // Exact Euler triangle count for a planar polygon with V vertices and H holes: V + 2H - 2
    const expectedTriCount = rawPts.length + 2 * holeRings.length - 2;
    const attempts: Array<{ ang: number; jitter: number }> = [
      { ang: 0, jitter: 0 },
      { ang: 0.371923, jitter: 0 },
      { ang: 1.192837, jitter: 0 },
      { ang: 2.048193, jitter: 0 },
      { ang: 2.718281, jitter: 0 },
      { ang: 3.481927, jitter: 0 },
      { ang: 4.319823, jitter: 0 },
      { ang: 5.182934, jitter: 0 },
      { ang: 0.819273, jitter: 1e-4 },
      { ang: 1.638546, jitter: 2e-4 },
      { ang: 2.457819, jitter: 5e-4 },
      { ang: 3.918274, jitter: 1e-3 },
      { ang: 4.829173, jitter: 1.5e-3 },
      { ang: 5.619284, jitter: 2.5e-3 },
      { ang: 0.512341, jitter: 3.5e-3 },
      { ang: 1.912341, jitter: 4.5e-3 },
      { ang: 3.112341, jitter: 5e-3 },
    ];

    let bestTris: number[] = [];
    let bestZeroCount = Infinity;

    const triArea2 = (ia: number, ib: number, ic: number) => {
      const a = rawPts[ia];
      const b = rawPts[ib];
      const c = rawPts[ic];
      return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * 0.5;
    };

    const countZeroTris = (tris: number[]) => {
      let z = 0;
      for (let i = 0; i < tris.length; i += 3) {
        if (triArea2(tris[i], tris[i + 1], tris[i + 2]) <= 1e-7) z++;
      }
      return z;
    };

    for (let aIdx = 0; aIdx < attempts.length; aIdx++) {
      const { ang, jitter } = attempts[aIdx];
      const flatCoords: number[] = new Array(rawPts.length * 2);
      if (ang === 0 && jitter === 0) {
        for (let i = 0; i < rawPts.length; i++) {
          flatCoords[i * 2] = rawPts[i][0];
          flatCoords[i * 2 + 1] = rawPts[i][1];
        }
      } else {
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        for (let i = 0; i < rawPts.length; i++) {
          const x = rawPts[i][0];
          const y = rawPts[i][1];
          let rx = x * ca - y * sa;
          let ry = x * sa + y * ca;
          if (jitter > 0) {
            const h1 = Math.sin((i + 1) * 12.9898 + aIdx * 78.233) * 43758.5453;
            const h2 = Math.sin((i + 1) * 93.9898 + aIdx * 19.191) * 24634.6345;
            rx += (h1 - Math.floor(h1) - 0.5) * jitter;
            ry += (h2 - Math.floor(h2) - 0.5) * jitter;
          }
          flatCoords[i * 2] = rx;
          flatCoords[i * 2 + 1] = ry;
        }
      }

      const tris = earcut(flatCoords, holeIndices.length > 0 ? holeIndices : undefined, 2);
      const zc = countZeroTris(tris);
      const exactCount = tris.length / 3 === expectedTriCount;
      const bestExact = bestTris.length / 3 === expectedTriCount;

      if (
        bestTris.length === 0 ||
        (exactCount && !bestExact) ||
        (exactCount === bestExact &&
          (tris.length > bestTris.length || (tris.length === bestTris.length && zc < bestZeroCount)))
      ) {
        bestTris = tris;
        bestZeroCount = zc;
      }
      if (exactCount && zc === 0) {
        break;
      }
    }

    // Topological 2D diagonal edge-flipper to eliminate any remaining collinear earcut slivers
    const triList: Array<[number, number, number]> = [];
    for (let i = 0; i < bestTris.length; i += 3) {
      triList.push([bestTris[i], bestTris[i + 1], bestTris[i + 2]]);
    }

    if (bestZeroCount > 0) {
      const maxPasses = Math.max(32, bestZeroCount * 4);
      for (let pass = 0; pass < maxPasses; pass++) {
        let flippedAny = false;
        const halfEdgeToTri = new Map<string, number>();
        for (let t = 0; t < triList.length; t++) {
          const [a, b, c] = triList[t];
          halfEdgeToTri.set(`${a}_${b}`, t);
          halfEdgeToTri.set(`${b}_${c}`, t);
          halfEdgeToTri.set(`${c}_${a}`, t);
        }

        for (let t = 0; t < triList.length; t++) {
          const [a, b, c] = triList[t];
          if (triArea2(a, b, c) > 1e-6) continue;

          const pa = rawPts[a];
          const pb = rawPts[b];
          const pc = rawPts[c];
          const edgeCandidates: Array<{ u: number; v: number; w: number; len: number }> = [
            { u: a, v: b, w: c, len: Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) },
            { u: b, v: c, w: a, len: Math.hypot(pc[0] - pb[0], pc[1] - pb[1]) },
            { u: c, v: a, w: b, len: Math.hypot(pa[0] - pc[0], pa[1] - pc[1]) },
          ].sort((x, y) => y.len - x.len);

          const signed2 = (i0: number, i1: number, i2: number) => {
            const p0 = rawPts[i0];
            const p1 = rawPts[i1];
            const p2 = rawPts[i2];
            return ((p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0])) * 0.5;
          };

          for (const { u, v, w } of edgeCandidates) {
            const nbIdx = halfEdgeToTri.get(`${v}_${u}`);
            if (nbIdx === undefined || nbIdx === t) continue;
            const nb = triList[nbIdx];
            const d =
              nb[0] !== u && nb[0] !== v ? nb[0] : nb[1] !== u && nb[1] !== v ? nb[1] : nb[2];
            const s1 = signed2(u, d, w);
            const s2 = signed2(d, v, w);
            if (s1 > 1e-6 && s2 > 1e-6) {
              triList[t] = [u, d, w];
              triList[nbIdx] = [d, v, w];
              flippedAny = true;
              break;
            }
          }
          if (flippedAny) break;
        }
        if (!flippedAny) break;
      }
    }

    for (let t = 0; t < triList.length; t++) {
      const a = vertIdLookup[triList[t][0]];
      const b = vertIdLookup[triList[t][1]];
      const c = vertIdLookup[triList[t][2]];
      if (flipWinding) {
        this.addTriangle(a, c, b);
      } else {
        this.addTriangle(a, b, c);
      }
    }
  }

  addQuadStrip(botIds: number[], topIds: number[]): void {
    const n = botIds.length;
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      const b0 = botIds[i];
      const b1 = botIds[next];
      const t0 = topIds[i];
      const t1 = topIds[next];
      this.addTriangle(b0, b1, t1);
      this.addTriangle(b0, t1, t0);
    }
  }

  /**
   * Emits a compact, crease-shaded Float32 indexed `TriangleMesh` seated on its exact Z bounds.
   */
  toTriangleMesh(creaseAngleDeg = 38): TriangleMesh {
    const rawVertCount = Math.floor(this.positions.length / 3);
    const triCount = Math.floor(this.indices.length / 3);
    if (rawVertCount === 0 || triCount === 0) {
      return {
        positions: new Float32Array(0),
        normals: new Float32Array(0),
        indices: new Uint32Array(0),
        vertexCount: 0,
        triangleCount: 0,
        boundingBoxMm: {
          min: { x: 0, y: 0, z: 0 },
          max: { x: 0, y: 0, z: 0 },
          size: { x: 0, y: 0, z: 0 },
        },
      };
    }

    const cosThreshold = Math.cos((creaseAngleDeg * Math.PI) / 180);
    const faceNormals = new Float32Array(triCount * 3);
    const vertFaces: number[][] = Array.from({ length: rawVertCount }, () => []);

    for (let t = 0; t < triCount; t++) {
      const i0 = this.indices[t * 3];
      const i1 = this.indices[t * 3 + 1];
      const i2 = this.indices[t * 3 + 2];

      const ax = this.positions[i0 * 3];
      const ay = this.positions[i0 * 3 + 1];
      const az = this.positions[i0 * 3 + 2];
      const bx = this.positions[i1 * 3];
      const by = this.positions[i1 * 3 + 1];
      const bz = this.positions[i1 * 3 + 2];
      const cx = this.positions[i2 * 3];
      const cy = this.positions[i2 * 3 + 1];
      const cz = this.positions[i2 * 3 + 2];

      const abx = bx - ax;
      const aby = by - ay;
      const abz = bz - az;
      const acx = cx - ax;
      const acy = cy - ay;
      const acz = cz - az;

      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      const len = Math.hypot(nx, ny, nz) || 1;

      faceNormals[t * 3] = nx / len;
      faceNormals[t * 3 + 1] = ny / len;
      faceNormals[t * 3 + 2] = nz / len;

      vertFaces[i0].push(t);
      vertFaces[i1].push(t);
      vertFaces[i2].push(t);
    }

    // Deduplicate vertices that share both raw index AND quantized crease normal
    const splitMap = new Map<string, number>();
    const outPositions: number[] = [];
    const outNormals: number[] = [];
    const outIndices = new Uint32Array(triCount * 3);

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (let t = 0; t < triCount; t++) {
      const fnx = faceNormals[t * 3];
      const fny = faceNormals[t * 3 + 1];
      const fnz = faceNormals[t * 3 + 2];

      for (let corner = 0; corner < 3; corner++) {
        const vi = this.indices[t * 3 + corner];
        let nx = fnx;
        let ny = fny;
        let nz = fnz;
        const adj = vertFaces[vi];
        for (let k = 0; k < adj.length; k++) {
          const other = adj[k];
          if (other === t) continue;
          const onx = faceNormals[other * 3];
          const ony = faceNormals[other * 3 + 1];
          const onz = faceNormals[other * 3 + 2];
          if (fnx * onx + fny * ony + fnz * onz >= cosThreshold) {
            nx += onx;
            ny += ony;
            nz += onz;
          }
        }
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;

        const qnx = Math.round(nx * 1000) || 0;
        const qny = Math.round(ny * 1000) || 0;
        const qnz = Math.round(nz * 1000) || 0;
        const key = `${vi}|${qnx},${qny},${qnz}`;

        let outIdx = splitMap.get(key);
        if (outIdx === undefined) {
          outIdx = outPositions.length / 3;
          splitMap.set(key, outIdx);

          const px = this.positions[vi * 3];
          const py = this.positions[vi * 3 + 1];
          const pz = this.positions[vi * 3 + 2];
          outPositions.push(px, py, pz);
          outNormals.push(nx, ny, nz);

          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
          if (pz < minZ) minZ = pz;
          if (pz > maxZ) maxZ = pz;
        }

        outIndices[t * 3 + corner] = outIdx;
      }
    }

    const boundingBoxMm: BoundingBox3D = {
      min: { x: minX, y: minY, z: minZ },
      max: { x: maxX, y: maxY, z: maxZ },
      size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ },
    };

    return {
      positions: new Float32Array(outPositions),
      normals: new Float32Array(outNormals),
      indices: outIndices,
      vertexCount: outPositions.length / 3,
      triangleCount: triCount,
      boundingBoxMm,
    };
  }
}

/**
 * Resolves 2D pinch-contact vertices (where two contours kiss at a single shared point,
 * which would extrude into a 4-triangle non-manifold vertical edge) by micro-nudging 14 microns.
 */
export function resolvePinchVertices(roots: PolygonNode[]): void {
  interface VertexRef {
    node: PolygonNode;
    idx: number;
    isHole: boolean;
  }

  const QUANT = 2000;
  const ptMap = new Map<string, VertexRef[]>();

  const collect = (node: PolygonNode) => {
    for (let i = 0; i < node.ring.length; i++) {
      const [x, y] = node.ring[i];
      const k = `${Math.round(x * QUANT) || 0},${Math.round(y * QUANT) || 0}`;
      let list = ptMap.get(k);
      if (!list) {
        list = [];
        ptMap.set(k, list);
      }
      list.push({ node, idx: i, isHole: node.isHole });
    }
    for (const c of node.children) collect(c);
  };
  for (const r of roots) collect(r);

  const NUDGE_MM = 0.014;
  const miterCache = new Map<PolygonNode, Vec2[]>();
  const getMiters = (node: PolygonNode): Vec2[] => {
    let m = miterCache.get(node);
    if (!m) {
      m = computeInwardMiterVectors(node.ring);
      miterCache.set(node, m);
    }
    return m;
  };

  for (const refs of ptMap.values()) {
    if (refs.length < 2) continue;
    const hasHole = refs.some((r) => r.isHole);
    for (const r of refs) {
      const miters = getMiters(r.node);
      const mv = miters[r.idx];
      const mLen = Math.hypot(mv[0], mv[1]) || 1;
      const ux = mv[0] / mLen;
      const uy = mv[1] / mLen;
      if (hasHole) {
        if (r.isHole) {
          r.node.ring[r.idx] = [
            r.node.ring[r.idx][0] - ux * NUDGE_MM,
            r.node.ring[r.idx][1] - uy * NUDGE_MM,
          ];
        }
      } else {
        r.node.ring[r.idx] = [
          r.node.ring[r.idx][0] + ux * NUDGE_MM,
          r.node.ring[r.idx][1] + uy * NUDGE_MM,
        ];
      }
    }
  }

  // Pass 2: Same-ring Vertex-on-Edge pinch detection (< 4 microns)
  const allNodes: PolygonNode[] = [];
  const collectNodes = (n: PolygonNode) => {
    allNodes.push(n);
    for (const c of n.children) collectNodes(c);
  };
  for (const r of roots) collectNodes(r);

  const EDGE_PINCH_EPS = 0.004;
  for (const node of allNodes) {
    const ring = node.ring;
    const n = ring.length;
    if (n < 4) continue;

    for (let i = 0; i < n; i++) {
      const p = ring[i];
      let pushX = 0;
      let pushY = 0;

      for (let j = 0; j < n; j++) {
        const jNext = (j + 1) % n;
        if (j === i || jNext === i) continue;
        const a = ring[j];
        const b = ring[jNext];
        const minX = (a[0] < b[0] ? a[0] : b[0]) - EDGE_PINCH_EPS;
        const maxX = (a[0] > b[0] ? a[0] : b[0]) + EDGE_PINCH_EPS;
        if (p[0] < minX || p[0] > maxX) continue;
        const minY = (a[1] < b[1] ? a[1] : b[1]) - EDGE_PINCH_EPS;
        const maxY = (a[1] > b[1] ? a[1] : b[1]) + EDGE_PINCH_EPS;
        if (p[1] < minY || p[1] > maxY) continue;

        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len = Math.hypot(dx, dy);
        if (len < 1e-4) continue;
        const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (len * len);
        if (t <= 0.002 || t >= 0.998) continue;
        const projX = a[0] + t * dx;
        const projY = a[1] + t * dy;
        if (Math.hypot(p[0] - projX, p[1] - projY) < EDGE_PINCH_EPS) {
          pushX = -dy / len;
          pushY = dx / len;
          break;
        }
      }

      if (pushX !== 0 || pushY !== 0) {
        ring[i] = [p[0] + pushX * NUDGE_MM, p[1] + pushY * NUDGE_MM];
      }
    }
  }
}

function extrudeSolidRecursive(
  builder: IndexedMeshBuilder,
  solidNode: PolygonNode,
  zBottom: number,
  zTop: number,
  bevel: ResolvedBevelConfig,
  stitchBottomMap?: Map<PolygonNode, number[]>
): void {
  const outer = solidNode.ring;
  const holeNodes = solidNode.children;
  const holes = holeNodes.map((h) => h.ring);

  const botOuterIds = stitchBottomMap?.get(solidNode) ?? builder.addRingVertices(outer, zBottom);
  const botHoleIds = holeNodes.map(
    (h) => stitchBottomMap?.get(h) ?? builder.addRingVertices(h.ring, zBottom)
  );

  if (!stitchBottomMap) {
    builder.addCap(outer, botOuterIds, holes, botHoleIds, true);
  }

  const depth = zTop - zBottom;
  const wantBevel = bevel.enabled && bevel.sizeMm > 0.01 && bevel.thicknessMm > 0.01;
  const clampedThickness = wantBevel ? Math.min(bevel.thicknessMm, depth * 0.45) : 0;
  const bevelSegs = Math.max(1, Math.min(5, Math.round(bevel.segments || 2)));

  let safeBevelSize = 0;
  let outerMiters: Vec2[] = [];
  let holeMiters: Vec2[][] = [];

  if (wantBevel && clampedThickness > 0.01) {
    const safe = computeSafeBevelInset(outer, holes, bevel.sizeMm);
    safeBevelSize = safe.safeSizeMm;
    outerMiters = safe.outerMiters;
    holeMiters = safe.holeMiters;
  }

  if (safeBevelSize > 0) {
    const zShoulder = zTop - clampedThickness;
    const shOuterIds = builder.addRingVertices(outer, zShoulder);
    const shHoleIds = holes.map((h) => builder.addRingVertices(h, zShoulder));
    builder.addQuadStrip(botOuterIds, shOuterIds);
    for (let h = 0; h < holes.length; h++) {
      builder.addQuadStrip(botHoleIds[h], shHoleIds[h]);
    }

    let prevOuterIds = shOuterIds;
    let prevHoleIds = shHoleIds;
    let topOuterRing = outer;
    let topHoleRings = holes;

    for (let s = 1; s <= bevelSegs; s++) {
      let insetFrac: number;
      let zFrac: number;
      if (bevelSegs === 1) {
        insetFrac = 1;
        zFrac = 1;
      } else {
        const theta = (s / bevelSegs) * (Math.PI / 2);
        insetFrac = 1 - Math.cos(theta);
        zFrac = Math.sin(theta);
      }
      const d = safeBevelSize * insetFrac;
      const zStep = zShoulder + clampedThickness * zFrac;

      const curOuterRing: Vec2[] = outer.map((p, idx) => [
        p[0] + outerMiters[idx][0] * d,
        p[1] + outerMiters[idx][1] * d,
      ]);
      const curHoleRings: Vec2[][] = holes.map((hr, hi) =>
        hr.map((p, idx) => [
          p[0] + holeMiters[hi][idx][0] * d,
          p[1] + holeMiters[hi][idx][1] * d,
        ])
      );

      const curOuterIds = builder.addRingVertices(curOuterRing, zStep);
      const curHoleIds = curHoleRings.map((hr) => builder.addRingVertices(hr, zStep));

      builder.addQuadStrip(prevOuterIds, curOuterIds);
      for (let h = 0; h < holes.length; h++) {
        builder.addQuadStrip(prevHoleIds[h], curHoleIds[h]);
      }

      prevOuterIds = curOuterIds;
      prevHoleIds = curHoleIds;
      topOuterRing = curOuterRing;
      topHoleRings = curHoleRings;
    }

    builder.addCap(topOuterRing, prevOuterIds, topHoleRings, prevHoleIds, false);
  } else {
    const topOuterIds = builder.addRingVertices(outer, zTop);
    const topHoleIds = holes.map((h) => builder.addRingVertices(h, zTop));

    builder.addQuadStrip(botOuterIds, topOuterIds);
    for (let h = 0; h < holes.length; h++) {
      builder.addQuadStrip(botHoleIds[h], topHoleIds[h]);
    }
    builder.addCap(outer, topOuterIds, holes, topHoleIds, false);
  }

  for (const holeNode of holeNodes) {
    for (const nestedIsland of holeNode.children) {
      extrudeSolidRecursive(builder, nestedIsland, zBottom, zTop, bevel, stitchBottomMap);
    }
  }
}

function addArtworkHoleFloorCaps(
  builder: IndexedMeshBuilder,
  artworkSolid: PolygonNode,
  stitchMap: Map<PolygonNode, number[]>
): void {
  for (const holeNode of artworkSolid.children) {
    const holeVertIds = stitchMap.get(holeNode)!;
    const floorOuterRing = [...holeNode.ring].reverse();
    const floorOuterIds = [...holeVertIds].reverse();

    const floorHoleRings: Vec2[][] = [];
    const floorHoleIds: number[][] = [];
    for (const island of holeNode.children) {
      const islandIds = stitchMap.get(island)!;
      floorHoleRings.push([...island.ring].reverse());
      floorHoleIds.push([...islandIds].reverse());
    }

    builder.addCap(floorOuterRing, floorOuterIds, floorHoleRings, floorHoleIds, false);

    for (const island of holeNode.children) {
      addArtworkHoleFloorCaps(builder, island, stitchMap);
    }
  }
}

/**
 * Extrudes clean `PolygonNode` contours from `zBottom` to `zTop` into a watertight Float32 `TriangleMesh`.
 */
export function extrudeContours(
  roots: PolygonNode[],
  zBottom: number,
  zTop: number,
  bevelOptions?: Partial<ResolvedBevelConfig>
): TriangleMesh {
  if (roots.length === 0) {
    throw new Error('Cannot extrude empty contour set.');
  }
  const workRoots = clonePolygonNodes(roots);
  resolvePinchVertices(workRoots);
  const bevel: ResolvedBevelConfig = {
    enabled: bevelOptions?.enabled ?? false,
    sizeMm: bevelOptions?.sizeMm ?? 0,
    thicknessMm: bevelOptions?.thicknessMm ?? 0,
    segments: bevelOptions?.segments ?? 2,
  };
  const builder = new IndexedMeshBuilder();
  for (const solid of workRoots) {
    extrudeSolidRecursive(builder, solid, zBottom, zTop, bevel);
  }
  return builder.toTriangleMesh();
}

export interface BottomPocketSpec {
  /** CCW circular/polygonal pocket rings carved upward from Z = 0 to Z = depthMm. */
  rings: Vec2[][];
  depthMm: number;
}

export interface SteppedBaseWithReliefOptions {
  baseThicknessMm: number;
  reliefHeightMm: number;
  bevel?: ResolvedBevelConfig;
  bottomPockets?: BottomPocketSpec;
}

/**
 * Watertight single-shell stepped extrusion of `baseRoots` (Z = 0..baseThicknessMm) with raised
 * `topArtworkRoots` seamlessly stitched onto Z = baseThicknessMm..top, plus optional blind
 * underside pockets carved from Z = 0 upward (e.g., 6x2 / 8x2 mm magnet pockets).
 */
export function extrudeSteppedBaseWithRelief(
  rawBaseRoots: PolygonNode[],
  rawTopArtworkRoots: PolygonNode[],
  options: SteppedBaseWithReliefOptions
): TriangleMesh {
  if (rawBaseRoots.length === 0) {
    throw new Error('Base plate polygon set cannot be empty.');
  }

  const baseRoots = clonePolygonNodes(rawBaseRoots);
  const artworkRoots = clonePolygonNodes(rawTopArtworkRoots);
  resolvePinchVertices(baseRoots);
  if (artworkRoots.length > 0) {
    resolvePinchVertices(artworkRoots);
  }

  const baseH = Math.max(0.6, options.baseThicknessMm);
  const reliefH = Math.max(0, options.reliefHeightMm);
  const topH = baseH + reliefH;
  const bevel: ResolvedBevelConfig = options.bevel ?? {
    enabled: false,
    sizeMm: 0,
    thicknessMm: 0,
    segments: 1,
  };

  const pocketDepth =
    options.bottomPockets && options.bottomPockets.rings.length > 0
      ? Math.max(0.4, Math.min(options.bottomPockets.depthMm, baseH - 0.6))
      : 0;
  const validPocketRings: Vec2[][] =
    pocketDepth > 0 && options.bottomPockets
      ? options.bottomPockets.rings.filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > 0.5)
      : [];

  const builder = new IndexedMeshBuilder();

  const stitchMap = new Map<PolygonNode, number[]>();
  const allocArtworkBottom = (node: PolygonNode) => {
    stitchMap.set(node, builder.addRingVertices(node.ring, baseH));
    for (const child of node.children) allocArtworkBottom(child);
  };
  if (reliefH > 0.01) {
    for (const root of artworkRoots) allocArtworkBottom(root);
  }

  const padToArtwork = new Map<PolygonNode, PolygonNode[]>();
  for (const pad of baseRoots) padToArtwork.set(pad, []);

  const uncontainedArtwork: PolygonNode[] = [];
  if (reliefH > 0.01) {
    for (const art of artworkRoots) {
      let container: PolygonNode | undefined;
      for (const pad of baseRoots) {
        if (pointInRing(art.ring[0], pad.ring)) {
          container = pad;
          break;
        }
      }
      if (container) {
        padToArtwork.get(container)!.push(art);
      } else {
        uncontainedArtwork.push(art);
      }
    }
  }

  for (const pad of baseRoots) {
    const padOuter = pad.ring;
    const padHoles = pad.children.map((h) => h.ring);

    const botOuterIds = builder.addRingVertices(padOuter, 0);
    const botThroughHoleIds = padHoles.map((h) => builder.addRingVertices(h, 0));

    const botAllHoleRings: Vec2[][] = [...padHoles];
    const botAllHoleIds: number[][] = [...botThroughHoleIds];

    for (const pocketCcw of validPocketRings) {
      const insidePad = pocketCcw.every(
        (pt) => pointInRing(pt, padOuter) && !padHoles.some((h) => pointInRing(pt, h))
      );
      if (!insidePad) continue;

      const pocketCw = [...pocketCcw].reverse();
      const botPocketCwIds = builder.addRingVertices(pocketCw, 0);
      const ceilPocketCwIds = builder.addRingVertices(pocketCw, pocketDepth);

      botAllHoleRings.push(pocketCw);
      botAllHoleIds.push(botPocketCwIds);

      builder.addQuadStrip(botPocketCwIds, ceilPocketCwIds);

      const ceilPocketCcwIds = [...ceilPocketCwIds].reverse();
      builder.addCap(pocketCcw, ceilPocketCcwIds, [], [], true);
    }

    builder.addCap(padOuter, botOuterIds, botAllHoleRings, botAllHoleIds, true);

    const topOuterIds = builder.addRingVertices(padOuter, baseH);
    const topHoleIds = padHoles.map((h) => builder.addRingVertices(h, baseH));

    builder.addQuadStrip(botOuterIds, topOuterIds);
    for (let h = 0; h < padHoles.length; h++) {
      builder.addQuadStrip(botThroughHoleIds[h], topHoleIds[h]);
    }

    const topAnnulusHoleRings: Vec2[][] = [...padHoles];
    const topAnnulusHoleIds: number[][] = [...topHoleIds];

    const contained = padToArtwork.get(pad)!;
    for (const art of contained) {
      const artIds = stitchMap.get(art)!;
      topAnnulusHoleRings.push([...art.ring].reverse());
      topAnnulusHoleIds.push([...artIds].reverse());
    }

    builder.addCap(padOuter, topOuterIds, topAnnulusHoleRings, topAnnulusHoleIds, false);

    for (const art of contained) {
      addArtworkHoleFloorCaps(builder, art, stitchMap);
      extrudeSolidRecursive(builder, art, baseH, topH, bevel, stitchMap);
    }
  }

  for (const art of uncontainedArtwork) {
    extrudeSolidRecursive(builder, art, 0, topH, bevel);
  }

  return builder.toTriangleMesh();
}

/**
 * Watertight single-shell concave / recessed plaque extrusion:
 * - Solid floor from Z = 0..floorH
 * - Debossed lettering cavities carved from Z = topH down to Z = floorH
 * - Letter interior counters (`o`, `a`, `e`, `0`, `8`) rise cleanly as solid islands back up to Z = topH!
 */
export function extrudeInvertedCavity(
  frameRoots: PolygonNode[],
  artworkRoots: PolygonNode[],
  floorH: number,
  cavityDepthMm: number
): TriangleMesh {
  const workFrame = clonePolygonNodes(frameRoots);
  const workArt = clonePolygonNodes(artworkRoots);
  resolvePinchVertices(workFrame);
  resolvePinchVertices(workArt);

  const topH = floorH + cavityDepthMm;
  const builder = new IndexedMeshBuilder();

  const padToArt = new Map<PolygonNode, PolygonNode[]>();
  for (const pad of workFrame) padToArt.set(pad, []);
  for (const art of workArt) {
    for (const pad of workFrame) {
      if (pointInRing(art.ring[0], pad.ring)) {
        padToArt.get(pad)!.push(art);
        break;
      }
    }
  }

  const emitCavityIsland = (
    islandNode: PolygonNode,
    zFloor: number,
    zTop: number,
    floorIds: number[]
  ) => {
    const topOuterIds = builder.addRingVertices(islandNode.ring, zTop);
    builder.addQuadStrip(floorIds, topOuterIds);

    const subHoleNodes = islandNode.children;
    const subHoleRings = subHoleNodes.map((h) => h.ring);
    const subHoleTopIds = subHoleNodes.map((h) => builder.addRingVertices(h.ring, zTop));

    builder.addCap(islandNode.ring, topOuterIds, subHoleRings, subHoleTopIds, false);

    for (let h = 0; h < subHoleNodes.length; h++) {
      const subHole = subHoleNodes[h];
      const subFloorIds = builder.addRingVertices(subHole.ring, zFloor);
      builder.addQuadStrip(subFloorIds, subHoleTopIds[h]);
      const revRing = [...subHole.ring].reverse();
      const revIds = [...subFloorIds].reverse();
      builder.addCap(revRing, revIds, [], [], false);
    }
  };

  for (const pad of workFrame) {
    const padOuter = pad.ring;
    const padHoles = pad.children.map((h) => h.ring);

    const botOuterIds = builder.addRingVertices(padOuter, 0);
    const botHoleIds = padHoles.map((h) => builder.addRingVertices(h, 0));
    builder.addCap(padOuter, botOuterIds, padHoles, botHoleIds, true);

    const topOuterIds = builder.addRingVertices(padOuter, topH);
    const topHoleIds = padHoles.map((h) => builder.addRingVertices(h, topH));

    builder.addQuadStrip(botOuterIds, topOuterIds);
    for (let h = 0; h < padHoles.length; h++) {
      builder.addQuadStrip(botHoleIds[h], topHoleIds[h]);
    }

    const contained = padToArt.get(pad)!;
    const topFrameHoleRings: Vec2[][] = [...padHoles];
    const topFrameHoleIds: number[][] = [...topHoleIds];

    for (const art of contained) {
      const cavTopCwRing = [...art.ring].reverse();
      const cavTopCwIds = builder.addRingVertices(cavTopCwRing, topH);
      topFrameHoleRings.push(cavTopCwRing);
      topFrameHoleIds.push(cavTopCwIds);

      const cavBotCwIds = builder.addRingVertices(cavTopCwRing, floorH);
      builder.addQuadStrip(cavBotCwIds, cavTopCwIds);

      const floorOuterIds = [...cavBotCwIds].reverse();
      const floorHoleRings: Vec2[][] = [];
      const floorHoleIds: number[][] = [];
      const islandsToRise: Array<{ node: PolygonNode; floorIds: number[] }> = [];

      for (const artHole of art.children) {
        const islandCcwRing = [...artHole.ring].reverse();
        const islandFloorCcwIds = builder.addRingVertices(islandCcwRing, floorH);
        floorHoleRings.push(artHole.ring);
        floorHoleIds.push([...islandFloorCcwIds].reverse());

        const islandNode: PolygonNode = {
          ring: islandCcwRing,
          isHole: false,
          children: artHole.children.map((sub) => ({
            ring: [...sub.ring].reverse(),
            isHole: true,
            children: [],
          })),
        };
        islandsToRise.push({ node: islandNode, floorIds: islandFloorCcwIds });
      }

      builder.addCap(art.ring, floorOuterIds, floorHoleRings, floorHoleIds, false);

      for (const isl of islandsToRise) {
        emitCavityIsland(isl.node, floorH, topH, isl.floorIds);
      }
    }

    builder.addCap(padOuter, topOuterIds, topFrameHoleRings, topFrameHoleIds, false);
  }

  return builder.toTriangleMesh();
}
