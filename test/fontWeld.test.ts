import * as opentypeNs from 'opentype.js';
import { describe, expect, it } from 'vitest';
import {
  BUNDLED_FALLBACK_FONT_META,
  RECOMMENDED_OFL_FONTS,
  analyzeConnectedComponents,
  attachBackingBar,
  bridgeDisconnectedComponents,
  contoursToLaserSvg,
  extrudeContours,
  getBundledFallbackFont,
  getBundledFallbackFontBuffer,
  getRecommendedFontById,
  loadFontFromUrl,
  meshToBinaryStl,
  parseBinaryStl,
  parseFontBuffer,
  verifyBinaryStl,
  verifyWatertightMesh,
  weldTextToContours,
  weldTextToStl,
} from '../src/index.js';

const ot = (
  typeof (opentypeNs as unknown as { Font?: unknown }).Font === 'function'
    ? opentypeNs
    : (opentypeNs as unknown as { default: typeof opentypeNs }).default
);

/**
 * Builds a valid in-memory OpenType TrueType font buffer mimicking a real cursive script
 * typeface: lowercase glyphs have connecting entry/exit swashes that extend past `advanceWidth`
 * so adjacent letters physically overlap (requiring Clipper2 union), `'o'` has a counter hole,
 * and `'i'` has a detached floating dot above its stem!
 */
function createSyntheticCursiveFontBuffer(): ArrayBuffer {
  const notdefPath = new ot.Path();
  notdefPath.moveTo(0, 0);
  notdefPath.lineTo(500, 0);
  notdefPath.lineTo(500, 700);
  notdefPath.lineTo(0, 700);
  notdefPath.close();

  const makeRect = (p: opentypeNs.Path, x0: number, y0: number, x1: number, y1: number) => {
    p.moveTo(x0, y0);
    p.lineTo(x1, y0);
    p.lineTo(x1, y1);
    p.lineTo(x0, y1);
    p.close();
  };

  // Counter-clockwise outer rect in TTF Y-up font space, clockwise inner rect for hole
  const makeHoleRect = (p: opentypeNs.Path, x0: number, y0: number, x1: number, y1: number) => {
    p.moveTo(x0, y0);
    p.lineTo(x0, y1);
    p.lineTo(x1, y1);
    p.lineTo(x1, y0);
    p.close();
  };

  // 's': body + right connecting swash extending past advanceWidth (500 -> 620)
  const sPath = new ot.Path();
  makeRect(sPath, 60, 0, 440, 480);
  makeRect(sPath, 380, 90, 620, 190); // exit tail overlaps next glyph!

  // 'a': left entry swash + body with inner counter hole + right exit tail
  const aPath = new ot.Path();
  makeRect(aPath, 40, 0, 500, 480);
  makeHoleRect(aPath, 150, 120, 390, 360);
  makeRect(aPath, 440, 90, 620, 190);

  // 'r': stem + short top hook (clears next glyph) + overlapping lower exit tail
  const rPath = new ot.Path();
  makeRect(rPath, 40, 0, 210, 480);
  makeRect(rPath, 160, 330, 360, 480);
  makeRect(rPath, 160, 90, 560, 190);

  // 'i': stem with exit tail + floating dot well above the stem
  const iPath = new ot.Path();
  makeRect(iPath, 40, 0, 210, 460);
  makeRect(iPath, 160, 90, 400, 190); // exit tail overlaps next glyph
  makeRect(iPath, 45, 570, 205, 720); // detached floating dot!

  // 'o': rounded ring with hole + exit tail
  const oPath = new ot.Path();
  makeRect(oPath, 40, 0, 480, 480);
  makeHoleRect(oPath, 150, 120, 370, 360);
  makeRect(oPath, 420, 90, 600, 190);

  // 'h': tall ascender stem + arch + exit tail
  const hPath = new ot.Path();
  makeRect(hPath, 40, 0, 190, 740);
  makeRect(hPath, 160, 320, 470, 460);
  makeRect(hPath, 340, 0, 490, 460);

  const spacePath = new ot.Path();

  const glyphs = [
    new ot.Glyph({ name: '.notdef', unicode: 0, advanceWidth: 500, path: notdefPath }),
    new ot.Glyph({ name: 'space', unicode: 32, advanceWidth: 320, path: spacePath }),
    new ot.Glyph({ name: 's', unicode: 115, advanceWidth: 500, path: sPath }),
    new ot.Glyph({ name: 'a', unicode: 97, advanceWidth: 500, path: aPath }),
    new ot.Glyph({ name: 'r', unicode: 114, advanceWidth: 420, path: rPath }),
    new ot.Glyph({ name: 'i', unicode: 105, advanceWidth: 280, path: iPath }),
    new ot.Glyph({ name: 'o', unicode: 111, advanceWidth: 480, path: oPath }),
    new ot.Glyph({ name: 'h', unicode: 104, advanceWidth: 520, path: hPath }),
  ];

  const font = new ot.Font({
    familyName: 'TestCursive',
    styleName: 'Regular',
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    glyphs,
  });

  return font.toArrayBuffer();
}

describe('@flatsolid/font-weld — Fallback Font & Catalog', () => {
  it('loads the bundled OFL-1.1 Fredoka Bold fallback font offline with valid glyphs', () => {
    expect(BUNDLED_FALLBACK_FONT_META.license).toBe('OFL-1.1');
    expect(BUNDLED_FALLBACK_FONT_META.byteLength).toBe(48588);

    const buf = getBundledFallbackFontBuffer();
    expect(buf.byteLength).toBe(48588);

    const font = getBundledFallbackFont();
    expect(font.unitsPerEm).toBe(1000);
    expect(font.glyphs.length).toBeGreaterThan(200);

    // Uint8Array input also parses cleanly via normalizeFontSource
    const parsedFromView = parseFontBuffer(new Uint8Array(buf));
    expect(parsedFromView.unitsPerEm).toBe(1000);
  });

  it('exposes clean OFL-1.1 font presets without private CDN or app paths', () => {
    expect(RECOMMENDED_OFL_FONTS.length).toBeGreaterThanOrEqual(10);
    for (const preset of RECOMMENDED_OFL_FONTS) {
      expect(preset.license).toBe('OFL-1.1');
      expect(preset.googleFontsUrl.startsWith('https://fonts.google.com/specimen/')).toBe(true);
    }
    expect(getRecommendedFontById('pacifico')?.isScript).toBe(true);
    expect(getRecommendedFontById('nonexistent')).toBeUndefined();
  });

  it('loadFontFromUrl loads font bytes using a custom fetch implementation and rejects bad status', async () => {
    const sampleBuf = getBundledFallbackFontBuffer();
    const okFetch = (async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      arrayBuffer: async () => sampleBuf,
    })) as unknown as typeof fetch;

    const loaded = await loadFontFromUrl('https://example.com/font.ttf', okFetch);
    expect(loaded.byteLength).toBe(sampleBuf.byteLength);

    const failFetch = (async () => ({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      arrayBuffer: async () => new ArrayBuffer(0),
    })) as unknown as typeof fetch;

    await expect(loadFontFromUrl('https://example.com/missing.ttf', failFetch)).rejects.toThrow(
      /HTTP 404/
    );
  });
});

describe('@flatsolid/font-weld — Cursive Union & Single-Piece Welding', () => {
  it('welds overlapping cursive glyphs via Clipper2 while preserving inner counters and detecting floating i-dots', () => {
    const cursiveFont = createSyntheticCursiveFontBuffer();

    // "sarah" -> all 5 overlapping glyphs should weld into 1 single piece!
    const weldedWord = weldTextToContours({
      text: 'sarah',
      font: cursiveFont,
      targetWidthMm: 95,
    });

    expect(weldedWord.glyphCount).toBe(5);
    expect(weldedWord.rawComponentCount).toBe(5);
    expect(weldedWord.weldedComponentCount).toBe(1);
    expect(weldedWord.componentCount).toBe(1);
    expect(weldedWord.isSinglePiece).toBe(true);
    expect(weldedWord.weldedOverlaps).toBe(true);
    expect(weldedWord.boundsMm.width).toBeCloseTo(95, 1);

    // Two 'a' letters must retain their 2 interior counter holes cleanly!
    expect(weldedWord.roots[0].children.length).toBe(2);

    // "sari" -> 4 glyphs with 5 raw parts (because 'i' has a detached dot):
    // Clipper2 welds the 4 connected stems into 1 body, leaving 2 components (word + floating i-dot)
    const withDot = weldTextToContours({
      text: 'sari',
      font: cursiveFont,
      targetWidthMm: 80,
    });
    expect(withDot.rawComponentCount).toBe(5);
    expect(withDot.weldedComponentCount).toBe(2);
    expect(withDot.isSinglePiece).toBe(false);

    // auto-bridge fuses the floating i-dot smoothly into 1 printable piece!
    const bridgedDot = weldTextToContours({
      text: 'sari',
      font: cursiveFont,
      targetWidthMm: 80,
      connectMode: 'auto-bridge',
      bridgeWidthMm: 2.6,
    });
    expect(bridgedDot.componentCount).toBe(1);
    expect(bridgedDot.isSinglePiece).toBe(true);
    expect(bridgedDot.bridgesAdded).toBe(1);
  });

  it('reduces floating islands via cursiveOverlapMm on the bundled Fredoka Bold font', () => {
    const separated = weldTextToContours({
      text: 'STUDIO',
      targetWidthMm: 100,
    });
    expect(separated.glyphCount).toBe(6);
    expect(separated.componentCount).toBe(6);
    expect(separated.isSinglePiece).toBe(false);

    const overlapped = weldTextToContours({
      text: 'STUDIO',
      targetWidthMm: 100,
      cursiveOverlapMm: 2.8,
    });
    expect(overlapped.weldedComponentCount).toBeLessThan(separated.componentCount);
    expect(overlapped.weldedOverlaps).toBe(true);
    expect(overlapped.componentCount).toBe(1);
    expect(overlapped.isSinglePiece).toBe(true);
  });

  it('connects multi-line text with spaces & i-dots into 1 single piece under auto-bridge, backing-bar, and contour-backing', () => {
    for (const connectMode of ['auto-bridge', 'backing-bar', 'contour-backing'] as const) {
      const res = weldTextToContours({
        text: 'Hi Studio\nLab 01',
        targetWidthMm: 110,
        connectMode,
        bridgeWidthMm: 2.8,
        backingMarginMm: 3.0,
      });

      expect(res.rawComponentCount, `${connectMode} raw count`).toBeGreaterThan(10);
      expect(res.componentCount, `${connectMode} final single piece`).toBe(1);
      expect(res.isSinglePiece, `${connectMode} isSinglePiece`).toBe(true);

      const cc = analyzeConnectedComponents(res.roots, { computeUnifiedBase: true });
      expect(cc.count).toBe(1);
      expect(cc.isSinglePiece).toBe(true);
      expect(cc.unifiedContourBase?.length).toBe(1);
    }
  });

  it('exposes standalone bridgeDisconnectedComponents and attachBackingBar helpers', () => {
    const detached = weldTextToContours({ text: 'A B', targetWidthMm: 60 });
    expect(detached.componentCount).toBe(2);

    const bridged = bridgeDisconnectedComponents(detached.roots, 2.8);
    expect(analyzeConnectedComponents(bridged.roots).count).toBe(1);
    expect(bridged.bridgesAdded).toBe(1);

    const barred = attachBackingBar(detached.roots, { barHeightMm: 4.0, barOverlapMm: 1.5 });
    expect(analyzeConnectedComponents(barred.roots).count).toBe(1);
  });

  it('supports left, center, and right multi-line alignment plus contour-backing and bold bevel in weldTextToStl', () => {
    for (const align of ['left', 'center', 'right'] as const) {
      const c = weldTextToContours({
        text: 'HI\nMAKER',
        align,
        targetWidthMm: 80,
      });
      expect(c.glyphCount).toBe(7);
      expect(c.boundsMm.width).toBeCloseTo(80, 1);
    }

    const backed = weldTextToStl({
      text: 'Hi!\nLab',
      mode: 'standalone',
      connectMode: 'contour-backing',
      backingMarginMm: 3.0,
      totalWidthMm: 85,
      textHeightMm: 3.2,
      bevel: 'bold',
    });
    expect(backed.isSinglePiece).toBe(true);
    expect(backed.verifiedMetrics.isWatertight).toBe(true);
    expect(backed.verifiedMetrics.boundaryEdges).toBe(0);
    expect(backed.verifiedMetrics.nonManifoldEdges).toBe(0);
    expect(backed.verifiedMetrics.degenerateTriangles).toBe(0);
  });

  it('produces warning when standalone mode has disconnected pieces without connectMode', () => {
    const detached = weldTextToStl({
      text: 'HI LAB',
      mode: 'standalone',
      connectMode: 'none',
      totalWidthMm: 80,
    });
    expect(detached.isSinglePiece).toBe(false);
    expect(detached.componentCount).toBeGreaterThan(1);
    expect(detached.warnings.some((w) => w.includes('disconnected'))).toBe(true);
    expect(detached.verifiedMetrics.isWatertight).toBe(true);
  });
});

describe('@flatsolid/font-weld — Exact 1:1 mm Laser-Ready SVG Export', () => {
  it('exports exact 1:1 mm closed SVG with 0 open segments for cut, fill, and cut-and-fill modes', () => {
    const welded = weldTextToContours({
      text: 'OPEN LAB',
      targetWidthMm: 100,
      connectMode: 'backing-bar',
    });

    const cutSvg = contoursToLaserSvg(welded, {
      mode: 'cut',
      strokeColor: '#FF0000',
      strokeWidthMm: 0.1,
    });
    expect(cutSvg.openSegmentCount).toBe(0);
    expect(cutSvg.closedLoopCount).toBeGreaterThanOrEqual(4); // outer + O/P/A/B counter holes
    expect(cutSvg.holeCount).toBeGreaterThanOrEqual(3);
    expect(Math.abs(cutSvg.widthMm - welded.boundsMm.width)).toBeLessThan(0.01);
    expect(Math.abs(cutSvg.heightMm - welded.boundsMm.height)).toBeLessThan(0.01);
    expect(cutSvg.svgMarkup).toContain(`width="${cutSvg.widthMm.toFixed(2)}mm"`);
    expect(cutSvg.svgMarkup).toContain(`height="${cutSvg.heightMm.toFixed(2)}mm"`);
    expect(cutSvg.svgMarkup).toContain('fill="none" stroke="#FF0000" stroke-width="0.1"');

    // Every single subpath in d="..." must be closed with Z
    const dMatch = cutSvg.svgMarkup.match(/\sd="([^"]+)"/);
    expect(dMatch).not.toBeNull();
    const subpaths = dMatch![1].trim().split(/\s+(?=M)/);
    expect(subpaths.length).toBe(cutSvg.closedLoopCount);
    for (const sp of subpaths) {
      expect(sp.startsWith('M')).toBe(true);
      expect(sp.endsWith('Z')).toBe(true);
    }

    // Fill mode & paddingMm
    const fillSvg = contoursToLaserSvg(welded.roots, {
      mode: 'fill',
      fillColor: '#1E293B',
      paddingMm: 2.5,
    });
    expect(fillSvg.widthMm).toBeCloseTo(welded.boundsMm.width + 5.0, 2);
    expect(fillSvg.heightMm).toBeCloseTo(welded.boundsMm.height + 5.0, 2);
    expect(fillSvg.svgMarkup).toContain('fill="#1E293B" fill-rule="evenodd" stroke="none"');

    const bothSvg = contoursToLaserSvg(welded, { mode: 'cut-and-fill' });
    expect(bothSvg.svgMarkup).toContain('fill-rule="evenodd" stroke="#FF0000"');
  });
});

describe('@flatsolid/font-weld — Zero-Three.js Watertight Binary STL & Topology', () => {
  it('generates 0/0/0 watertight Binary STL across ALL 4 structural modes and round-trip verifies', () => {
    const cases = [
      {
        label: 'standalone auto-bridge soft bevel',
        opts: {
          text: 'Happy 30th\nSarah',
          mode: 'standalone' as const,
          connectMode: 'auto-bridge' as const,
          totalWidthMm: 120,
          textHeightMm: 3.6,
          bevel: 'soft' as const,
        },
        expectSingle: true,
        expectTwoPart: false,
      },
      {
        label: 'standalone backing-bar fillet bevel',
        opts: {
          text: 'MAKER LAB',
          mode: 'standalone' as const,
          connectMode: 'backing-bar' as const,
          totalWidthMm: 105,
          textHeightMm: 4.0,
          bevel: 'fillet' as const,
        },
        expectSingle: true,
        expectTwoPart: false,
      },
      {
        label: 'standing-sign beveled desk sign',
        opts: {
          text: 'FLAT SOLID',
          mode: 'standing-sign' as const,
          totalWidthMm: 110,
          baseThicknessMm: 6.5,
          textHeightMm: 2.2,
          bevel: 'soft' as const,
        },
        expectSingle: true,
        expectTwoPart: true,
      },
      {
        label: 'nameplate with raised border & 2 screw holes',
        opts: {
          text: 'WRENCHES',
          mode: 'nameplate' as const,
          totalWidthMm: 96,
          baseThicknessMm: 2.6,
          textHeightMm: 1.4,
          raisedBorder: true,
          mountType: 'screw-holes' as const,
          screwHoleDiaMm: 3.5,
        },
        expectSingle: true,
        expectTwoPart: true,
      },
      {
        label: 'nameplate with 6x2 underside magnet pockets',
        opts: {
          text: 'TOOLBOX',
          mode: 'nameplate' as const,
          totalWidthMm: 100,
          baseThicknessMm: 3.4,
          textHeightMm: 1.6,
          raisedBorder: true,
          mountType: 'magnet-pockets' as const,
          magnetSize: '6x2' as const,
        },
        expectSingle: true,
        expectTwoPart: true,
      },
      {
        label: 'nameplate with 8x2 underside magnet pockets',
        opts: {
          text: 'BOLTS',
          mode: 'nameplate' as const,
          totalWidthMm: 96,
          baseThicknessMm: 3.4,
          textHeightMm: 1.4,
          mountType: 'magnet-pockets' as const,
          magnetSize: '8x2' as const,
        },
        expectSingle: true,
        expectTwoPart: true,
      },
      {
        label: 'recessed-plaque with carved counters & screw holes',
        opts: {
          text: 'STUDIO 08',
          mode: 'recessed-plaque' as const,
          totalWidthMm: 105,
          baseThicknessMm: 2.8,
          engraveDepthMm: 1.2,
          mountType: 'screw-holes' as const,
        },
        expectSingle: true,
        expectTwoPart: false,
      },
    ];

    for (const tc of cases) {
      const res = weldTextToStl(tc.opts);

      // Exact Binary STL size & non-"solid" header
      expect(res.stlSizeBytes, `${tc.label} byte length`).toBe(84 + res.mesh.triangleCount * 50);
      expect(res.stl.byteLength).toBe(res.stlSizeBytes);
      expect(res.stlBuffer.byteLength).toBe(res.stlSizeBytes);

      const parsed = parseBinaryStl(res.stl);
      expect(parsed.triangleCount).toBe(res.mesh.triangleCount);
      expect(parsed.header.toLowerCase().startsWith('solid')).toBe(false);
      expect(Math.abs(parsed.boundingBoxMm.min.z), `${tc.label} seated on Z=0`).toBeLessThan(0.01);

      // In-memory AND round-trip STL half-edge topology verification: strict 0/0/0 watertight!
      for (const m of [res.metrics, res.verifiedMetrics]) {
        expect(m.boundaryEdges, `${tc.label} open edges`).toBe(0);
        expect(m.nonManifoldEdges, `${tc.label} non-manifold edges`).toBe(0);
        expect(m.orientationMismatches, `${tc.label} orientation mismatches`).toBe(0);
        expect(m.degenerateTriangles, `${tc.label} degenerate tris`).toBe(0);
        expect(m.volumeCm3, `${tc.label} positive volume`).toBeGreaterThan(0);
        expect(m.isWatertight, `${tc.label} isWatertight`).toBe(true);
        expect(m.isPrintableReady, `${tc.label} isPrintableReady`).toBe(true);
      }

      expect(res.isSinglePiece, `${tc.label} single piece`).toBe(tc.expectSingle);
      expect(res.laserSvg.openSegmentCount).toBe(0);

      if (tc.expectTwoPart) {
        expect(res.baseMesh).not.toBeNull();
        expect(res.topMesh).not.toBeNull();
        expect(res.baseMetrics?.isWatertight, `${tc.label} base part`).toBe(true);
        expect(res.baseMetrics?.boundaryEdges).toBe(0);
        expect(res.baseMetrics?.nonManifoldEdges).toBe(0);
        expect(res.baseMetrics?.degenerateTriangles).toBe(0);
        expect(res.topMetrics?.isWatertight, `${tc.label} top part`).toBe(true);
        expect(res.topMetrics?.boundaryEdges).toBe(0);
        expect(res.topMetrics?.nonManifoldEdges).toBe(0);
        expect(res.topMetrics?.degenerateTriangles).toBe(0);
      }
    }
  });

  it('produces 0/0/0 watertight STL for synthetic cursive script font with mirrorX and custom header', () => {
    const cursiveFont = createSyntheticCursiveFontBuffer();
    const res = weldTextToStl({
      text: 'sari\nsarah',
      font: cursiveFont,
      mode: 'standalone',
      connectMode: 'auto-bridge',
      totalWidthMm: 90,
      textHeightMm: 3.2,
      mirrorX: true,
      stlHeader: 'solid should be safely prefixed',
    });

    expect(res.isSinglePiece).toBe(true);
    expect(res.contours.weldedOverlaps).toBe(true);
    expect(res.verifiedMetrics.isWatertight).toBe(true);
    expect(res.verifiedMetrics.boundaryEdges).toBe(0);
    expect(res.verifiedMetrics.nonManifoldEdges).toBe(0);
    expect(res.verifiedMetrics.degenerateTriangles).toBe(0);

    const parsed = parseBinaryStl(res.stl);
    expect(parsed.header.startsWith('FlatSolid solid')).toBe(true);
  });

  it('detects non-watertight and inside-out meshes accurately via verifyWatertightMesh', () => {
    // Open single triangle -> 3 boundary edges
    const singleTri = verifyWatertightMesh({
      positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]),
    });
    expect(singleTri.isWatertight).toBe(false);
    expect(singleTri.boundaryEdges).toBe(3);

    // Inverted extrusion -> negative signed volume
    const box = extrudeContours(
      [
        {
          ring: [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
          ],
          isHole: false,
          children: [],
        },
      ],
      0,
      5
    );
    const valid = verifyWatertightMesh(box);
    expect(valid.isWatertight).toBe(true);
    expect(valid.volumeCm3).toBeCloseTo(0.5, 4);

    // Flip winding of every triangle -> closed but negative volume => NOT watertight!
    const flippedIndices = new Uint32Array(box.indices.length);
    for (let i = 0; i < box.indices.length; i += 3) {
      flippedIndices[i] = box.indices[i];
      flippedIndices[i + 1] = box.indices[i + 2];
      flippedIndices[i + 2] = box.indices[i + 1];
    }
    const inverted = verifyWatertightMesh({ positions: box.positions, indices: flippedIndices });
    expect(inverted.boundaryEdges).toBe(0);
    expect(inverted.volumeCm3).toBeLessThan(0);
    expect(inverted.isWatertight).toBe(false);

    // Round-trip STL writer + verifier on custom mesh
    const stl = meshToBinaryStl(box, { seatOnZ0: true });
    expect(verifyBinaryStl(stl).isWatertight).toBe(true);
  });

  it('throws clear errors on empty text, empty contours, and malformed Binary STL buffers', () => {
    expect(() => weldTextToContours({ text: '   \n  ' })).toThrow(/non-whitespace/i);
    expect(() => weldTextToStl({ text: '' })).toThrow(/non-whitespace/i);
    expect(() => contoursToLaserSvg([])).toThrow(/empty/i);
    expect(() => parseBinaryStl(new Uint8Array(10))).toThrow(/too short/i);
    const wrongSize = new Uint8Array(90);
    new DataView(wrongSize.buffer).setUint32(80, 1, true); // expects 134 bytes
    expect(() => parseBinaryStl(wrongSize)).toThrow(/expected 134 bytes/i);
  });
});
