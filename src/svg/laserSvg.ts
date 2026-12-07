import type {
  LaserSvgMode,
  LaserSvgOptions,
  LaserSvgResult,
  PolygonNode,
  WeldTextResult,
} from '../types.js';
import { getBoundsOfNodes } from '../geometry/clipper.js';

function isWeldTextResult(
  input: PolygonNode[] | WeldTextResult
): input is WeldTextResult {
  return !Array.isArray(input) && typeof input === 'object' && input !== null && 'roots' in input;
}

/**
 * Exports clean CAD Y-up welded contours into a 1:1 physical millimeter closed SVG document
 * ready for Glowforge, LightBurn, xTool, and Cricut Design Space.
 *
 * Guarantees:
 * - Exact physical `width="XX.XXmm" height="YY.YYmm" viewBox="0 0 XX.XX YY.YY"` matching live bounds
 * - Strictly closed `<path d="M...L...Z" />` compound vector loops (0 open segments, 0 internal seams)
 * - Supports hairline cut (`mode: 'cut'`), solid even-odd fill (`mode: 'fill'`), or `'cut-and-fill'`
 */
export function contoursToLaserSvg(
  input: PolygonNode[] | WeldTextResult,
  options: LaserSvgOptions = {}
): LaserSvgResult {
  const t0 = performance.now();
  const roots = isWeldTextResult(input) ? input.roots : input;
  if (!roots || roots.length === 0) {
    throw new Error('Cannot export laser SVG: contour list is empty.');
  }

  const mode: LaserSvgMode = options.mode ?? 'cut';
  const strokeColor = options.strokeColor ?? '#FF0000';
  const strokeWidthMm = Math.max(0.01, options.strokeWidthMm ?? 0.1);
  const fillColor = options.fillColor ?? '#0F172A';
  const paddingMm = Math.max(0, options.paddingMm ?? 0);
  const precision = Math.max(1, Math.min(5, Math.round(options.precision ?? 3)));
  const scale = 10 ** precision;
  const pathId = options.pathId ?? 'font-weld-paths';

  const b = getBoundsOfNodes(roots);
  const widthMm = Math.max(0.01, b.width + paddingMm * 2);
  const heightMm = Math.max(0.01, b.height + paddingMm * 2);

  const fmtSize = (n: number): string => {
    const r = Math.round(n * 1000) / 1000;
    return (Object.is(r, -0) ? 0 : r).toFixed(2);
  };

  const fmtCoord = (n: number): string => {
    const r = Math.round(n * scale) / scale;
    return Object.is(r, -0) ? '0' : String(r);
  };

  const subpaths: string[] = [];
  let closedLoopCount = 0;
  let holeCount = 0;

  const emitNode = (node: PolygonNode) => {
    if (node.ring.length >= 3) {
      let d = '';
      for (let i = 0; i < node.ring.length; i++) {
        const sx = node.ring[i][0] - b.minX + paddingMm;
        const sy = b.maxY - node.ring[i][1] + paddingMm;
        d += (i === 0 ? 'M' : 'L') + `${fmtCoord(sx)} ${fmtCoord(sy)}`;
      }
      d += 'Z';
      subpaths.push(d);
      closedLoopCount++;
      if (node.isHole) holeCount++;
    }
    for (const child of node.children) {
      emitNode(child);
    }
  };

  for (const root of roots) {
    emitNode(root);
  }

  if (closedLoopCount === 0) {
    throw new Error('Cannot export laser SVG: no valid closed loops found.');
  }

  const wStr = fmtSize(widthMm);
  const hStr = fmtSize(heightMm);

  let styleAttrs: string;
  if (mode === 'fill') {
    styleAttrs = `fill="${fillColor}" fill-rule="evenodd" stroke="none"`;
  } else if (mode === 'cut-and-fill') {
    styleAttrs = `fill="${fillColor}" fill-rule="evenodd" stroke="${strokeColor}" stroke-width="${strokeWidthMm}" stroke-linejoin="round"`;
  } else {
    styleAttrs = `fill="none" stroke="${strokeColor}" stroke-width="${strokeWidthMm}" stroke-linejoin="round"`;
  }

  const svgMarkup = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${wStr}mm" height="${hStr}mm" viewBox="0 0 ${wStr} ${hStr}">`,
    `  <path id="${pathId}" d="${subpaths.join(' ')}" ${styleAttrs} />`,
    `</svg>`,
  ].join('\n');

  const fileSizeBytes = new TextEncoder().encode(svgMarkup).byteLength;

  return {
    svgMarkup,
    fileSizeBytes,
    widthMm,
    heightMm,
    closedLoopCount,
    holeCount,
    openSegmentCount: 0,
    conversionTimeMs: performance.now() - t0,
  };
}
