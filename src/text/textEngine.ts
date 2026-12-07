import * as opentypeNs from 'opentype.js';
import { Clipper, FillRule, Paths64 } from 'clipper2-js';
import type {
  FontSource,
  OpenTypeFontLike,
  OpenTypeGlyphLike,
  OpenTypePathLike,
  PolygonNode,
  Vec2,
  WeldConnectMode,
  WeldTextOptions,
  WeldTextResult,
} from '../types.js';
import {
  analyzeConnectedComponents,
  attachBackingBar,
  bridgeDisconnectedComponents,
  chunkedUnionPaths64,
  getBoundsOfNodes,
  mirrorPolygonNodesX,
  offsetContours,
  paths64ToPolygonNodes,
  scalePolygonNodes,
  toPath64,
  translatePolygonNodes,
} from '../geometry/clipper.js';
import { getBundledFallbackFontBuffer } from './fallbackFontData.js';
import { normalizeFontSource } from './fontCatalog.js';

interface OpentypeRuntimeApi {
  parse: (buffer: ArrayBuffer) => OpenTypeFontLike;
  Path: new () => OpenTypePathLike;
}

/**
 * Dual-environment interop shim for opentype.js:
 * - Browser / bundlers resolve `"module": "./dist/opentype.mjs"` -> named exports on namespace
 * - Node ESM resolves `"main": "./dist/opentype.js"` (CJS) -> exports nested under `.default`
 * - Node CJS resolves `require("opentype.js")` -> named exports directly on namespace
 */
function getOpentypeApi(): OpentypeRuntimeApi {
  const ns = opentypeNs as unknown as {
    parse?: OpentypeRuntimeApi['parse'];
    Path?: OpentypeRuntimeApi['Path'];
    default?: OpentypeRuntimeApi;
  };
  if (typeof ns.parse === 'function' && typeof ns.Path === 'function') {
    return { parse: ns.parse, Path: ns.Path };
  }
  if (ns.default && typeof ns.default.parse === 'function' && typeof ns.default.Path === 'function') {
    return ns.default;
  }
  throw new Error('Unable to resolve opentype.js runtime API.');
}

const parsedFontCache = new WeakMap<ArrayBuffer, OpenTypeFontLike>();

/**
 * Parses an OpenType/TrueType font `ArrayBuffer` or `Uint8Array` into a cached OpenType font handle.
 */
export function parseFontBuffer(source: FontSource): OpenTypeFontLike {
  const buffer = normalizeFontSource(source);
  const cached = parsedFontCache.get(buffer);
  if (cached) return cached;
  const font = getOpentypeApi().parse(buffer);
  parsedFontCache.set(buffer, font);
  return font;
}

/**
 * Returns the parsed bundled OFL-1.1 Fredoka Bold fallback font.
 */
export function getBundledFallbackFont(): OpenTypeFontLike {
  return parseFontBuffer(getBundledFallbackFontBuffer());
}

/**
 * Robust text-to-path generator that gracefully bypasses opentype.js 1.3.x's
 * unsupported GSUB LookupType 6 Format 2 error on modern static Google Font builds
 * by falling back to kerning-aware `charToGlyph` layout.
 */
export function buildSafeGlyphPath(
  font: OpenTypeFontLike,
  text: string,
  x: number,
  y: number,
  fontSize: number,
  letterSpacing = 0
): { path: OpenTypePathLike; advanceWidth: number; glyphCount: number } {
  const ot = getOpentypeApi();
  const scale = fontSize / (font.unitsPerEm || 1000);
  const chars = Array.from(text);

  const buildManual = () => {
    const combined = new ot.Path();
    let cursorX = x;
    let prevGlyph: OpenTypeGlyphLike | null = null;
    let glyphCount = 0;

    for (let i = 0; i < chars.length; i++) {
      const glyph = font.charToGlyph(chars[i]);
      if (prevGlyph) {
        cursorX += font.getKerningValue(prevGlyph, glyph) * scale;
      }
      const gPath = glyph.getPath(cursorX, y, fontSize);
      for (const cmd of gPath.commands) {
        combined.commands.push(cmd);
      }
      const adv = (glyph.advanceWidth ?? font.unitsPerEm * 0.5) * scale;
      cursorX += adv + (i < chars.length - 1 ? letterSpacing : 0);
      prevGlyph = glyph;
      if (chars[i].trim()) glyphCount++;
    }
    return { path: combined, advanceWidth: cursorX - x, glyphCount };
  };

  if (Math.abs(letterSpacing) > 1e-4) {
    return buildManual();
  }

  try {
    const path = font.getPath(text, x, y, fontSize, { kerning: true });
    const advanceWidth = font.getAdvanceWidth(text, fontSize, { kerning: true });
    const glyphCount = chars.filter((c) => c.trim().length > 0).length;
    return { path, advanceWidth, glyphCount };
  } catch {
    return buildManual();
  }
}

/**
 * Discretizes an opentype.js Path (`M`, `L`, `Q`, `C`, `Z`) into closed 2D polylines
 * in the exact coordinate space of the opentype Path (Y-down typography space).
 */
export function opentypePathToRings(otPath: OpenTypePathLike, curveSegments = 12): Vec2[][] {
  const segs = Math.max(4, Math.min(32, Math.round(curveSegments)));
  const rings: Vec2[][] = [];
  let current: Vec2[] = [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;

  const pushPt = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (current.length === 0) {
      current.push([x, y]);
    } else {
      const prev = current[current.length - 1];
      if (Math.hypot(x - prev[0], y - prev[1]) > 1e-5) {
        current.push([x, y]);
      }
    }
  };

  const flushRing = () => {
    if (current.length >= 3) {
      const first = current[0];
      const last = current[current.length - 1];
      if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-4 && current.length > 3) {
        current.pop();
      }
      if (current.length >= 3) {
        rings.push(current);
      }
    }
    current = [];
  };

  for (const cmd of otPath.commands) {
    switch (cmd.type) {
      case 'M': {
        flushRing();
        cx = cmd.x ?? 0;
        cy = cmd.y ?? 0;
        sx = cx;
        sy = cy;
        pushPt(cx, cy);
        break;
      }
      case 'L': {
        cx = cmd.x ?? cx;
        cy = cmd.y ?? cy;
        pushPt(cx, cy);
        break;
      }
      case 'Q': {
        const x0 = cx;
        const y0 = cy;
        const x1 = cmd.x1 ?? cx;
        const y1 = cmd.y1 ?? cy;
        const x2 = cmd.x ?? cx;
        const y2 = cmd.y ?? cy;
        for (let i = 1; i <= segs; i++) {
          const t = i / segs;
          const mt = 1 - t;
          const px = mt * mt * x0 + 2 * mt * t * x1 + t * t * x2;
          const py = mt * mt * y0 + 2 * mt * t * y1 + t * t * y2;
          pushPt(px, py);
        }
        cx = x2;
        cy = y2;
        break;
      }
      case 'C': {
        const x0 = cx;
        const y0 = cy;
        const x1 = cmd.x1 ?? cx;
        const y1 = cmd.y1 ?? cy;
        const x2 = cmd.x2 ?? cx;
        const y2 = cmd.y2 ?? cy;
        const x3 = cmd.x ?? cx;
        const y3 = cmd.y ?? cy;
        for (let i = 1; i <= segs; i++) {
          const t = i / segs;
          const mt = 1 - t;
          const px =
            mt * mt * mt * x0 +
            3 * mt * mt * t * x1 +
            3 * mt * t * t * x2 +
            t * t * t * x3;
          const py =
            mt * mt * mt * y0 +
            3 * mt * mt * t * y1 +
            3 * mt * t * t * y2 +
            t * t * t * y3;
          pushPt(px, py);
        }
        cx = x3;
        cy = y3;
        break;
      }
      case 'Z': {
        cx = sx;
        cy = sy;
        flushRing();
        break;
      }
    }
  }
  flushRing();

  return rings;
}

/**
 * Converts single-line or multi-line text into clean, Clipper2-welded CAD Y-up contours
 * with optional cursive tracking overlap and single-piece structural connecting modes
 * (`'auto-bridge'`, `'backing-bar'`, `'contour-backing'`).
 */
export function weldTextToContours(options: WeldTextOptions): WeldTextResult {
  const t0 = performance.now();
  const rawText = options.text ?? '';
  if (!rawText.trim()) {
    throw new Error('Enter at least one non-whitespace character to weld.');
  }

  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const font = options.font ? parseFontBuffer(options.font) : getBundledFallbackFont();

  const fontSizeMm = Math.max(2, options.fontSizeMm ?? 24);
  const cursiveOverlapMm = Math.max(0, options.cursiveOverlapMm ?? 0);
  const effectiveLetterSpacingMm = (options.letterSpacingMm ?? 0) - cursiveOverlapMm;
  const lineHeightMult = Math.max(0.7, options.lineHeight ?? 1.25);
  const align = options.align ?? 'center';
  const curveSegments = options.curveSegments ?? 12;
  const weldOverlaps = options.weldOverlaps ?? true;
  const connectMode: WeldConnectMode = options.connectMode ?? 'none';

  // Measure each line to align left/center/right cleanly
  const measured = lines.map((line) => {
    const res = buildSafeGlyphPath(font, line, 0, 0, fontSizeMm, effectiveLetterSpacingMm);
    return { line, advanceWidth: res.advanceWidth, glyphCount: res.glyphCount };
  });
  const maxAdvance = Math.max(1, ...measured.map((m) => m.advanceWidth));

  // Resolve each glyph individually first so overlapping cursive tails NEVER invert counter fill rules!
  const allPaths = new Paths64();
  let totalGlyphs = 0;
  let rawComponentCount = 0;
  const scale = fontSizeMm / (font.unitsPerEm || 1000);

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const lineAdv = measured[lineIdx].advanceWidth;
    let startX = 0;
    if (align === 'center') startX = (maxAdvance - lineAdv) * 0.5;
    else if (align === 'right') startX = maxAdvance - lineAdv;
    const baselineY = lineIdx * fontSizeMm * lineHeightMult;

    let cursorX = startX;
    let prevGlyph: OpenTypeGlyphLike | null = null;
    const chars = Array.from(line);

    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const glyph = font.charToGlyph(ch);
      if (prevGlyph) {
        cursorX += font.getKerningValue(prevGlyph, glyph) * scale;
      }

      if (ch.trim().length > 0) {
        totalGlyphs++;
        const gPath = glyph.getPath(cursorX, baselineY, fontSizeMm);
        const rings = opentypePathToRings(gPath, curveSegments);
        if (rings.length > 0) {
          const glyphPaths = new Paths64();
          for (const ring of rings) {
            const cadRing: Vec2[] = ring.map(([px, py]) => [px, -py]);
            glyphPaths.push(toPath64(cadRing));
          }
          // Resolve this glyph's own holes using NonZero (TTF standard), fallback EvenOdd
          let resolved = Clipper.Union(glyphPaths, undefined, FillRule.NonZero);
          if (resolved.length === 0) {
            resolved = Clipper.Union(glyphPaths, undefined, FillRule.EvenOdd);
          }
          const glyphNodes = paths64ToPolygonNodes(resolved);
          rawComponentCount += analyzeConnectedComponents(glyphNodes).count;
          for (const p of resolved) allPaths.push(p);
        }
      }

      const adv = (glyph.advanceWidth ?? font.unitsPerEm * 0.5) * scale;
      cursorX += adv + (i < chars.length - 1 ? effectiveLetterSpacingMm : 0);
      prevGlyph = glyph;
    }
  }

  if (allPaths.length === 0) {
    throw new Error('Text produced no renderable glyph contours.');
  }

  const weldedPaths = weldOverlaps
    ? chunkedUnionPaths64(allPaths, 120, FillRule.NonZero)
    : allPaths;

  let textRoots = paths64ToPolygonNodes(weldedPaths);
  if (textRoots.length === 0) {
    throw new Error('Text contours collapsed to empty after polygon cleaning.');
  }

  // Center around origin (0, 0)
  let textBounds = getBoundsOfNodes(textRoots);
  textRoots = translatePolygonNodes(
    textRoots,
    -(textBounds.minX + textBounds.maxX) * 0.5,
    -(textBounds.minY + textBounds.maxY) * 0.5
  );

  // Scale to physical targetWidthMm BEFORE adding physical-mm bridges or backing bars
  if (options.targetWidthMm && options.targetWidthMm > 0 && textBounds.width > 1e-4) {
    const s = options.targetWidthMm / textBounds.width;
    textRoots = scalePolygonNodes(textRoots, s);
  }

  if (options.mirrorX) {
    textRoots = mirrorPolygonNodesX(textRoots);
  }

  const weldedCc = analyzeConnectedComponents(textRoots);
  const weldedComponentCount = weldedCc.count;

  let finalRoots: PolygonNode[] = textRoots;
  let bridgesAdded = 0;

  if (connectMode === 'auto-bridge') {
    const bridged = bridgeDisconnectedComponents(textRoots, options.bridgeWidthMm ?? 2.8);
    finalRoots = bridged.roots;
    bridgesAdded = bridged.bridgesAdded;
  } else if (connectMode === 'backing-bar') {
    const withBar = attachBackingBar(textRoots, {
      barHeightMm: options.backingBarHeightMm,
      barOverlapMm: options.backingBarOverlapMm,
      bridgeWidthMm: options.bridgeWidthMm ?? 2.8,
    });
    finalRoots = withBar.roots;
    bridgesAdded = withBar.bridgesAdded;
  } else if (connectMode === 'contour-backing') {
    const margin = Math.max(1.2, options.backingMarginMm ?? 3.0);
    let expanded = offsetContours(textRoots, margin, 'round', true);
    if (analyzeConnectedComponents(expanded).count > 1) {
      const bridged = bridgeDisconnectedComponents(expanded, Math.max(2.4, options.bridgeWidthMm ?? 2.8));
      expanded = bridged.roots;
      bridgesAdded = bridged.bridgesAdded;
    }
    finalRoots = expanded;
  }

  // Re-center final silhouette cleanly at (0, 0) and apply same shift to textRoots
  const finalBoundsPre = getBoundsOfNodes(finalRoots);
  const shiftX = -(finalBoundsPre.minX + finalBoundsPre.maxX) * 0.5;
  const shiftY = -(finalBoundsPre.minY + finalBoundsPre.maxY) * 0.5;
  if (Math.abs(shiftX) > 1e-6 || Math.abs(shiftY) > 1e-6) {
    finalRoots = translatePolygonNodes(finalRoots, shiftX, shiftY);
    textRoots = translatePolygonNodes(textRoots, shiftX, shiftY);
  }

  const boundsMm = getBoundsOfNodes(finalRoots);
  const components = analyzeConnectedComponents(finalRoots);

  return {
    roots: finalRoots,
    textRoots,
    boundsMm,
    glyphCount: totalGlyphs,
    rawComponentCount,
    weldedComponentCount,
    componentCount: components.count,
    components,
    isSinglePiece: components.isSinglePiece,
    weldedOverlaps: weldedComponentCount < rawComponentCount,
    bridgesAdded,
    conversionTimeMs: performance.now() - t0,
  };
}
