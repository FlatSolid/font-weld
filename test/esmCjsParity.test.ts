import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

describe('@flatsolid/font-weld — Built ESM & CJS Parity', () => {
  it('produces byte-identical Laser SVG and watertight Binary STL from dist/index.mjs and dist/index.cjs', async () => {
    const esm = await import(path.join(rootDir, 'dist', 'index.mjs'));
    const cjs = require(path.join(rootDir, 'dist', 'index.cjs'));

    const requiredExports = [
      'weldTextToContours',
      'contoursToLaserSvg',
      'weldTextToStl',
      'analyzeConnectedComponents',
      'verifyWatertightMesh',
      'verifyBinaryStl',
      'meshToBinaryStl',
      'parseBinaryStl',
      'getBundledFallbackFontBuffer',
      'getBundledFallbackFont',
      'RECOMMENDED_OFL_FONTS',
    ];

    for (const name of requiredExports) {
      expect(esm[name], `ESM export ${name}`).toBeDefined();
      expect(cjs[name], `CJS export ${name}`).toBeDefined();
    }

    const opts = {
      text: 'Hello\nWorld',
      mode: 'standalone' as const,
      connectMode: 'backing-bar' as const,
      cursiveOverlapMm: 2.0,
      totalWidthMm: 100,
      textHeightMm: 3.6,
      bevel: 'soft' as const,
    };

    const resEsm = esm.weldTextToStl(opts);
    const resCjs = cjs.weldTextToStl(opts);

    expect(resEsm.isSinglePiece).toBe(true);
    expect(resCjs.isSinglePiece).toBe(true);
    expect(resEsm.verifiedMetrics.isWatertight).toBe(true);
    expect(resCjs.verifiedMetrics.isWatertight).toBe(true);
    expect(resEsm.verifiedMetrics.boundaryEdges).toBe(0);
    expect(resCjs.verifiedMetrics.boundaryEdges).toBe(0);
    expect(resEsm.verifiedMetrics.nonManifoldEdges).toBe(0);
    expect(resCjs.verifiedMetrics.nonManifoldEdges).toBe(0);
    expect(resEsm.verifiedMetrics.degenerateTriangles).toBe(0);
    expect(resCjs.verifiedMetrics.degenerateTriangles).toBe(0);

    // Exact byte-for-byte parity between ESM and CJS outputs
    expect(resEsm.laserSvg.svgMarkup).toBe(resCjs.laserSvg.svgMarkup);
    expect(resEsm.stlSizeBytes).toBe(resCjs.stlSizeBytes);
    expect(Buffer.compare(Buffer.from(resEsm.stl), Buffer.from(resCjs.stl))).toBe(0);
  });
});
