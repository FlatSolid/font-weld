import { Clipper, FillRule, Paths64 } from 'clipper2-js';
import type {
  MagnetSizePreset,
  PolygonNode,
  TextMountType,
  TextStlMode,
  Vec2,
  WeldTextToStlOptions,
  WeldTextToStlResult,
} from '../types.js';
import {
  analyzeConnectedComponents,
  bridgeDisconnectedComponents,
  cleanRing,
  differencePolygons,
  getBoundsOfNodes,
  inflateRingOutward,
  makeCircleRing,
  makeRoundedRectRing,
  paths64ToPolygonNodes,
  polygonNodesToPaths64,
  toPath64,
  translatePolygonNodes,
  unionPolygons,
} from '../geometry/clipper.js';
import {
  extrudeContours,
  extrudeInvertedCavity,
  extrudeSteppedBaseWithRelief,
  resolveBevelConfig,
  type BottomPocketSpec,
} from '../mesh/extrude.js';
import { meshToBinaryStl, verifyBinaryStl } from '../mesh/binaryStl.js';
import { verifyWatertightMesh } from '../mesh/topology.js';
import { contoursToLaserSvg } from '../svg/laserSvg.js';
import { weldTextToContours } from './textEngine.js';

function getMagnetDimensions(preset: MagnetSizePreset): {
  pocketDiaMm: number;
  pocketDepthMm: number;
} {
  // +0.2 mm FDM press-fit radial & depth clearance for 6x2 mm / 8x2 mm neodymium disc magnets
  if (preset === '8x2') {
    return { pocketDiaMm: 8.2, pocketDepthMm: 2.2 };
  }
  return { pocketDiaMm: 6.2, pocketDepthMm: 2.2 };
}

/**
 * End-to-end zero-Three.js text welding -> 1:1 mm laser SVG -> 100% watertight Binary STL pipeline.
 *
 * Modes:
 * - `'standalone'`: extrudes welded text directly (supports `connectMode: 'none' | 'auto-bridge' | 'backing-bar' | 'contour-backing'`)
 * - `'standing-sign'`: flat-bottomed architectural pedestal bar + contoured letter halo fused cleanly with beveled raised text
 * - `'nameplate'`: rounded label plate with optional raised perimeter border + screw holes or underside magnet pockets
 * - `'recessed-plaque'`: solid plaque with Clipper2 boolean-carved debossed lettering & optional screw holes
 */
export function weldTextToStl(options: WeldTextToStlOptions): WeldTextToStlResult {
  const t0 = performance.now();
  const warnings: string[] = [];

  const text = (options.text ?? '').trim();
  if (!text) {
    throw new Error('Enter at least one non-whitespace character to generate 3D text.');
  }

  const mode: TextStlMode = options.mode ?? 'standalone';
  const mountType: TextMountType =
    mode === 'nameplate'
      ? (options.mountType ?? 'none')
      : mode === 'recessed-plaque' && options.mountType === 'screw-holes'
        ? 'screw-holes'
        : 'none';

  const align = options.align ?? 'center';
  const letterSpacingMm = options.letterSpacingMm ?? 0;
  const cursiveOverlapMm = options.cursiveOverlapMm ?? 0;
  const lineHeight = Math.max(0.8, Math.min(2.0, options.lineHeight ?? 1.2));
  const totalWidthMm = Math.max(20, Math.min(250, options.totalWidthMm ?? 100));
  const defaultBaseH = mode === 'standing-sign' ? 6.0 : 2.6;
  const rawBaseThicknessMm = Math.max(1.4, Math.min(20.0, options.baseThicknessMm ?? defaultBaseH));
  const defaultTextH = mode === 'standalone' ? 3.6 : 2.0;
  const textHeightMm = Math.max(0.6, Math.min(24.0, options.textHeightMm ?? defaultTextH));
  const engraveDepthMm = Math.max(0.4, Math.min(4.0, options.engraveDepthMm ?? 1.2));
  const defaultBevel = mode === 'standing-sign' ? 'soft' : 'none';
  const bevel = resolveBevelConfig({ bevel: options.bevel ?? defaultBevel });
  const raisedBorder = Boolean(options.raisedBorder);
  const screwHoleDiaMm = Math.max(2.4, Math.min(6.5, options.screwHoleDiaMm ?? 3.5));
  const magnetSize: MagnetSizePreset = options.magnetSize ?? '6x2';
  const curveSegments = options.curveSegments ?? 12;
  const weldOverlaps = options.weldOverlaps ?? true;
  const mirrorX = Boolean(options.mirrorX);

  const screwWingExtraMm = mountType === 'screw-holes' ? screwHoleDiaMm + 7.5 : 0;
  const nameplatePadX = 6.0 + (raisedBorder ? 3.2 : 0) + screwWingExtraMm;
  const plaquePadX = 6.5 + screwWingExtraMm;

  let textTargetWidthMm = totalWidthMm;
  if (mode === 'standing-sign') {
    textTargetWidthMm = Math.max(16, totalWidthMm - 8.0);
  } else if (mode === 'nameplate') {
    textTargetWidthMm = Math.max(16, totalWidthMm - nameplatePadX * 2);
  } else if (mode === 'recessed-plaque') {
    textTargetWidthMm = Math.max(16, totalWidthMm - plaquePadX * 2);
  }

  // 1) Weld OpenType glyph outlines via Clipper2 (+ optional standalone single-piece connection)
  const contours = weldTextToContours({
    text,
    font: options.font,
    fontSizeMm: 22,
    targetWidthMm: textTargetWidthMm,
    letterSpacingMm,
    cursiveOverlapMm,
    lineHeight,
    align,
    curveSegments,
    weldOverlaps,
    connectMode: mode === 'standalone' ? (options.connectMode ?? 'none') : 'none',
    bridgeWidthMm: options.bridgeWidthMm,
    backingBarHeightMm: options.backingBarHeightMm,
    backingBarOverlapMm: options.backingBarOverlapMm,
    backingMarginMm: options.backingMarginMm,
    mirrorX,
  });

  // Mode 1: Standalone welded contours (with optional auto-bridge / backing-bar / contour-backing)
  if (mode === 'standalone') {
    const mesh = extrudeContours(contours.roots, 0, textHeightMm, bevel);
    const stl = meshToBinaryStl(mesh, { header: options.stlHeader, seatOnZ0: true });
    const metrics = verifyWatertightMesh(mesh);
    const verifiedMetrics = verifyBinaryStl(stl);
    const laserSvg = contoursToLaserSvg(contours.roots);

    if (!contours.isSinglePiece) {
      warnings.push(
        `Text has ${contours.componentCount} disconnected pieces; pass connectMode: 'auto-bridge' or 'backing-bar' for a single-piece print/cut.`
      );
    }

    return {
      mesh,
      baseMesh: null,
      topMesh: null,
      stl,
      stlBuffer: stl.buffer,
      stlSizeBytes: stl.byteLength,
      metrics,
      verifiedMetrics,
      baseMetrics: null,
      topMetrics: null,
      contours,
      laserSvg,
      componentCount: contours.componentCount,
      isSinglePiece: contours.isSinglePiece,
      mode,
      mountType: 'none',
      screwHoleCount: 0,
      magnetPocketCount: 0,
      baseThicknessMm: 0,
      textHeightMm,
      conversionTimeMs: performance.now() - t0,
      warnings,
    };
  }

  let textRoots = contours.roots;
  const tb = getBoundsOfNodes(textRoots);

  // Mode 2: Standing Sign (flat-bottomed architectural bar + letter halo + raised beveled text)
  if (mode === 'standing-sign') {
    const baseDepth = Math.max(3.0, rawBaseThicknessMm);
    const haloMargin = 1.45;
    const barDropMm = Math.max(4.6, Math.min(7.5, tb.height * 0.28));
    const barOverlapMm = Math.min(2.6, tb.height * 0.16);

    const haloPieces = new Paths64();
    for (const r of textRoots) {
      let coarse: Vec2[] = r.ring;
      if (r.ring.length > 24) {
        const dec: Vec2[] = [r.ring[0]];
        for (let i = 1; i < r.ring.length; i++) {
          const prev = dec[dec.length - 1];
          if (Math.hypot(r.ring[i][0] - prev[0], r.ring[i][1] - prev[1]) >= 0.42) {
            dec.push(r.ring[i]);
          }
        }
        if (dec.length >= 3) coarse = dec;
      }
      const expanded = inflateRingOutward(coarse, haloMargin, 'round');
      for (const p of expanded) haloPieces.push(p);
    }

    const barMinX = tb.minX - 4.0;
    const barMaxX = tb.maxX + 4.0;
    const barMinY = tb.minY - barDropMm;
    const barMaxY = tb.minY + barOverlapMm;
    const barRing = cleanRing(
      [
        [barMinX, barMinY],
        [barMaxX, barMinY],
        [barMaxX, barMaxY - 1.2],
        [barMaxX - 1.2, barMaxY],
        [barMinX + 1.2, barMaxY],
        [barMinX, barMaxY - 1.2],
      ],
      true
    );
    haloPieces.push(toPath64(barRing));

    const mergedBase = Clipper.Union(haloPieces, undefined, FillRule.NonZero);
    const solidOuterBase = paths64ToPolygonNodes(mergedBase).map((n) => ({
      ring: n.ring,
      isHole: false,
      children: [] as PolygonNode[],
    }));
    let baseRoots = bridgeDisconnectedComponents(solidOuterBase, 3.6).roots.map((n) => ({
      ring: n.ring,
      isHole: false,
      children: [] as PolygonNode[],
    }));

    const bb = getBoundsOfNodes(baseRoots);
    const shiftX = -(bb.minX + bb.maxX) * 0.5;
    const shiftY = -(bb.minY + bb.maxY) * 0.5;
    baseRoots = translatePolygonNodes(baseRoots, shiftX, shiftY);
    textRoots = translatePolygonNodes(textRoots, shiftX, shiftY);

    const mesh = extrudeSteppedBaseWithRelief(baseRoots, textRoots, {
      baseThicknessMm: baseDepth,
      reliefHeightMm: textHeightMm,
      bevel,
    });
    const stl = meshToBinaryStl(mesh, { header: options.stlHeader, seatOnZ0: true });
    const metrics = verifyWatertightMesh(mesh);
    const verifiedMetrics = verifyBinaryStl(stl);

    const baseMesh = extrudeContours(baseRoots, 0, baseDepth);
    const topMesh = extrudeContours(textRoots, baseDepth, baseDepth + textHeightMm, bevel);
    const baseMetrics = verifyWatertightMesh(baseMesh);
    const topMetrics = verifyWatertightMesh(topMesh);
    const baseCc = analyzeConnectedComponents(baseRoots);
    const laserSvg = contoursToLaserSvg(baseRoots);

    return {
      mesh,
      baseMesh,
      topMesh,
      stl,
      stlBuffer: stl.buffer,
      stlSizeBytes: stl.byteLength,
      metrics,
      verifiedMetrics,
      baseMetrics,
      topMetrics,
      contours,
      laserSvg,
      componentCount: baseCc.count,
      isSinglePiece: baseCc.isSinglePiece,
      mode,
      mountType: 'none',
      screwHoleCount: 0,
      magnetPocketCount: 0,
      baseThicknessMm: baseDepth,
      textHeightMm,
      conversionTimeMs: performance.now() - t0,
      warnings,
    };
  }

  // Mode 3: Nameplate (rounded backing plate + optional raised border + screw holes / magnet pockets)
  if (mode === 'nameplate') {
    const padY = Math.max(5.0, raisedBorder ? 7.2 : 5.2);
    const minPlateH =
      mountType === 'magnet-pockets'
        ? Math.max(tb.height + padY * 2, getMagnetDimensions(magnetSize).pocketDiaMm + 6.0)
        : Math.max(tb.height + padY * 2, screwHoleDiaMm + 7.0);

    const cy = (tb.minY + tb.maxY) * 0.5;
    const minY = cy - minPlateH * 0.5;
    const maxY = cy + minPlateH * 0.5;
    const minX = tb.minX - nameplatePadX;
    const maxX = tb.maxX + nameplatePadX;
    const plateH = maxY - minY;
    const plateW = maxX - minX;
    const cornerR = Math.min(4.8, plateH * 0.25, plateW * 0.14);

    const plateRing = cleanRing(makeRoundedRectRing(minX, minY, maxX, maxY, cornerR, 12), true);
    let baseRoots: PolygonNode[] = [{ ring: plateRing, isHole: false, children: [] }];
    let screwHoleCount = 0;
    let magnetPocketCount = 0;
    let bottomPockets: BottomPocketSpec | undefined;

    let effectiveBaseH = rawBaseThicknessMm;
    if (mountType === 'magnet-pockets') {
      const mag = getMagnetDimensions(magnetSize);
      effectiveBaseH = Math.max(rawBaseThicknessMm, mag.pocketDepthMm + 1.0);
      const magR = mag.pocketDiaMm * 0.5;
      const edgeInset = Math.max(magR + 3.2, plateW * 0.14);
      const leftMx = minX + edgeInset;
      const rightMx = maxX - edgeInset;

      const pocketRings: Vec2[][] = [];
      if (rightMx - leftMx >= mag.pocketDiaMm + 4.0) {
        pocketRings.push(cleanRing(makeCircleRing(leftMx, cy, magR, 40), true));
        pocketRings.push(cleanRing(makeCircleRing(rightMx, cy, magR, 40), true));
      } else {
        pocketRings.push(cleanRing(makeCircleRing((minX + maxX) * 0.5, cy, magR, 40), true));
      }
      magnetPocketCount = pocketRings.length;
      bottomPockets = { rings: pocketRings, depthMm: mag.pocketDepthMm };
    } else if (mountType === 'screw-holes') {
      const holeR = screwHoleDiaMm * 0.5;
      const holeInset = Math.max(holeR + 3.2, screwWingExtraMm * 0.52);
      const leftHx = minX + holeInset;
      const rightHx = maxX - holeInset;

      const holeClip = new Paths64();
      holeClip.push(toPath64(makeCircleRing(leftHx, cy, holeR, 40)));
      holeClip.push(toPath64(makeCircleRing(rightHx, cy, holeR, 40)));
      const punched = Clipper.Difference(
        polygonNodesToPaths64(baseRoots),
        holeClip,
        FillRule.NonZero
      );
      baseRoots = paths64ToPolygonNodes(punched);
      screwHoleCount = 2;
    }

    let topRoots = textRoots;
    if (raisedBorder) {
      const frameInsetX = mountType === 'screw-holes' ? screwWingExtraMm + 1.4 : 1.5;
      const frameInsetY = 1.5;
      const borderWidth = 1.6;
      const bMinX = minX + frameInsetX;
      const bMaxX = maxX - frameInsetX;
      const bMinY = minY + frameInsetY;
      const bMaxY = maxY - frameInsetY;

      if (bMaxX - bMinX > borderWidth * 4 && bMaxY - bMinY > borderWidth * 4) {
        const outerR = Math.max(1.2, cornerR - 1.2);
        const innerR = Math.max(0.6, outerR - borderWidth);
        const outerRect: PolygonNode[] = [
          {
            ring: cleanRing(makeRoundedRectRing(bMinX, bMinY, bMaxX, bMaxY, outerR, 10), true),
            isHole: false,
            children: [],
          },
        ];
        const innerRect: PolygonNode[] = [
          {
            ring: cleanRing(
              makeRoundedRectRing(
                bMinX + borderWidth,
                bMinY + borderWidth,
                bMaxX - borderWidth,
                bMaxY - borderWidth,
                innerR,
                10
              ),
              true
            ),
            isHole: false,
            children: [],
          },
        ];
        const borderFrame = differencePolygons(outerRect, innerRect);
        topRoots = unionPolygons([textRoots, borderFrame]);
      }
    }

    const bb = getBoundsOfNodes(baseRoots);
    const shiftX = -(bb.minX + bb.maxX) * 0.5;
    const shiftY = -(bb.minY + bb.maxY) * 0.5;
    baseRoots = translatePolygonNodes(baseRoots, shiftX, shiftY);
    topRoots = translatePolygonNodes(topRoots, shiftX, shiftY);
    if (bottomPockets) {
      bottomPockets = {
        ...bottomPockets,
        rings: bottomPockets.rings.map((ring) => ring.map(([x, y]) => [x + shiftX, y + shiftY])),
      };
    }

    const mesh = extrudeSteppedBaseWithRelief(baseRoots, topRoots, {
      baseThicknessMm: effectiveBaseH,
      reliefHeightMm: textHeightMm,
      bevel,
      bottomPockets,
    });
    const stl = meshToBinaryStl(mesh, { header: options.stlHeader, seatOnZ0: true });
    const metrics = verifyWatertightMesh(mesh);
    const verifiedMetrics = verifyBinaryStl(stl);

    const baseMesh = extrudeSteppedBaseWithRelief(baseRoots, [], {
      baseThicknessMm: effectiveBaseH,
      reliefHeightMm: 0,
      bottomPockets,
    });
    const topMesh = extrudeContours(topRoots, effectiveBaseH, effectiveBaseH + textHeightMm, bevel);
    const baseMetrics = verifyWatertightMesh(baseMesh);
    const topMetrics = verifyWatertightMesh(topMesh);
    const baseCc = analyzeConnectedComponents(baseRoots);
    const laserSvg = contoursToLaserSvg(baseRoots);

    return {
      mesh,
      baseMesh,
      topMesh,
      stl,
      stlBuffer: stl.buffer,
      stlSizeBytes: stl.byteLength,
      metrics,
      verifiedMetrics,
      baseMetrics,
      topMetrics,
      contours,
      laserSvg,
      componentCount: baseCc.count,
      isSinglePiece: baseCc.isSinglePiece,
      mode,
      mountType,
      screwHoleCount,
      magnetPocketCount,
      baseThicknessMm: effectiveBaseH,
      textHeightMm,
      conversionTimeMs: performance.now() - t0,
      warnings,
    };
  }

  // Mode 4: Recessed / Engraved Plaque (Clipper2 boolean carved text into top face)
  const floorThicknessMm = Math.max(1.4, rawBaseThicknessMm);
  const padY = 6.0;
  const cy = (tb.minY + tb.maxY) * 0.5;
  const minPlateH = Math.max(tb.height + padY * 2, screwHoleDiaMm + 7.5);
  const minY = cy - minPlateH * 0.5;
  const maxY = cy + minPlateH * 0.5;
  const minX = tb.minX - plaquePadX;
  const maxX = tb.maxX + plaquePadX;
  const plateH = maxY - minY;
  const plateW = maxX - minX;
  const cornerR = Math.min(4.8, plateH * 0.25, plateW * 0.14);

  let plateRoots: PolygonNode[] = [
    {
      ring: cleanRing(makeRoundedRectRing(minX, minY, maxX, maxY, cornerR, 12), true),
      isHole: false,
      children: [],
    },
  ];
  let screwHoleCount = 0;

  if (mountType === 'screw-holes') {
    const holeR = screwHoleDiaMm * 0.5;
    const holeInset = Math.max(holeR + 3.2, screwWingExtraMm * 0.52);
    const leftHx = minX + holeInset;
    const rightHx = maxX - holeInset;
    const holeClip = new Paths64();
    holeClip.push(toPath64(makeCircleRing(leftHx, cy, holeR, 40)));
    holeClip.push(toPath64(makeCircleRing(rightHx, cy, holeR, 40)));
    const punched = Clipper.Difference(
      polygonNodesToPaths64(plateRoots),
      holeClip,
      FillRule.NonZero
    );
    plateRoots = paths64ToPolygonNodes(punched);
    screwHoleCount = 2;
  }

  const bb = getBoundsOfNodes(plateRoots);
  const shiftX = -(bb.minX + bb.maxX) * 0.5;
  const shiftY = -(bb.minY + bb.maxY) * 0.5;
  plateRoots = translatePolygonNodes(plateRoots, shiftX, shiftY);
  textRoots = translatePolygonNodes(textRoots, shiftX, shiftY);

  const mesh = extrudeInvertedCavity(plateRoots, textRoots, floorThicknessMm, engraveDepthMm);
  const stl = meshToBinaryStl(mesh, { header: options.stlHeader, seatOnZ0: true });
  const metrics = verifyWatertightMesh(mesh);
  const verifiedMetrics = verifyBinaryStl(stl);
  const plateCc = analyzeConnectedComponents(plateRoots);
  const laserSvg = contoursToLaserSvg(plateRoots);

  return {
    mesh,
    baseMesh: null,
    topMesh: null,
    stl,
    stlBuffer: stl.buffer,
    stlSizeBytes: stl.byteLength,
    metrics,
    verifiedMetrics,
    baseMetrics: null,
    topMetrics: null,
    contours,
    laserSvg,
    componentCount: plateCc.count,
    isSinglePiece: plateCc.isSinglePiece,
    mode,
    mountType,
    screwHoleCount,
    magnetPocketCount: 0,
    baseThicknessMm: floorThicknessMm,
    textHeightMm: engraveDepthMm,
    conversionTimeMs: performance.now() - t0,
    warnings,
  };
}
