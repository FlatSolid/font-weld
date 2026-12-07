#!/usr/bin/env node
/**
 * Reproducible Node.js benchmark measuring real wall-clock timings, component welding
 * (raw -> welded -> connected), 1:1 mm laser SVG output, triangle counts, Binary STL bytes,
 * and round-trip half-edge watertight topology verification (0/0/0).
 */
import * as opentypeNs from 'opentype.js';
import { weldTextToStl } from '../dist/index.mjs';

const ot =
  typeof opentypeNs.Font === 'function' ? opentypeNs : opentypeNs.default;

function buildSyntheticCursiveFont() {
  const makeRect = (p, x0, y0, x1, y1) => {
    p.moveTo(x0, y0);
    p.lineTo(x1, y0);
    p.lineTo(x1, y1);
    p.lineTo(x0, y1);
    p.close();
  };
  const makeHole = (p, x0, y0, x1, y1) => {
    p.moveTo(x0, y0);
    p.lineTo(x0, y1);
    p.lineTo(x1, y1);
    p.lineTo(x1, y0);
    p.close();
  };
  const notdef = new ot.Path();
  makeRect(notdef, 0, 0, 500, 700);
  const s = new ot.Path();
  makeRect(s, 60, 0, 440, 480);
  makeRect(s, 380, 90, 620, 190);
  const a = new ot.Path();
  makeRect(a, 40, 0, 500, 480);
  makeHole(a, 150, 120, 390, 360);
  makeRect(a, 440, 90, 620, 190);
  const r = new ot.Path();
  makeRect(r, 40, 0, 210, 480);
  makeRect(r, 160, 330, 460, 480);
  makeRect(r, 160, 90, 560, 190);
  const i = new ot.Path();
  makeRect(i, 40, 0, 210, 460);
  makeRect(i, 160, 90, 400, 190);
  makeRect(i, 45, 570, 205, 720);
  const h = new ot.Path();
  makeRect(h, 40, 0, 190, 740);
  makeRect(h, 160, 320, 470, 460);
  makeRect(h, 340, 0, 490, 460);

  return new ot.Font({
    familyName: 'BenchCursive',
    styleName: 'Regular',
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    glyphs: [
      new ot.Glyph({ name: '.notdef', unicode: 0, advanceWidth: 500, path: notdef }),
      new ot.Glyph({ name: 'space', unicode: 32, advanceWidth: 320, path: new ot.Path() }),
      new ot.Glyph({ name: 's', unicode: 115, advanceWidth: 500, path: s }),
      new ot.Glyph({ name: 'a', unicode: 97, advanceWidth: 500, path: a }),
      new ot.Glyph({ name: 'r', unicode: 114, advanceWidth: 420, path: r }),
      new ot.Glyph({ name: 'i', unicode: 105, advanceWidth: 280, path: i }),
      new ot.Glyph({ name: 'h', unicode: 104, advanceWidth: 520, path: h }),
    ],
  }).toArrayBuffer();
}

const cursiveBuf = buildSyntheticCursiveFont();

const scenarios = [
  {
    name: 'Cursive overlap weld (`"sari sarah"`)',
    modeLabel: 'standalone + auto-bridge',
    opts: {
      text: 'sari sarah',
      font: cursiveBuf,
      mode: 'standalone',
      connectMode: 'auto-bridge',
      totalWidthMm: 110,
      textHeightMm: 3.6,
      bridgeWidthMm: 2.6,
    },
  },
  {
    name: 'Bold tracking weld (`"STUDIO"`)',
    modeLabel: 'standalone + cursiveOverlapMm: 2.8',
    opts: {
      text: 'STUDIO',
      mode: 'standalone',
      cursiveOverlapMm: 2.8,
      totalWidthMm: 100,
      textHeightMm: 3.6,
    },
  },
  {
    name: 'Multi-line cake-topper (`"Happy 30th\\nSarah"`)',
    modeLabel: 'standalone + auto-bridge',
    opts: {
      text: 'Happy 30th\nSarah',
      mode: 'standalone',
      connectMode: 'auto-bridge',
      totalWidthMm: 130,
      textHeightMm: 3.6,
      bridgeWidthMm: 2.8,
    },
  },
  {
    name: 'Single-piece bar sign (`"MAKER LAB"`)',
    modeLabel: 'standalone + backing-bar (soft bevel)',
    opts: {
      text: 'MAKER LAB',
      mode: 'standalone',
      connectMode: 'backing-bar',
      totalWidthMm: 110,
      textHeightMm: 4.0,
      bevel: 'soft',
    },
  },
  {
    name: 'Standing desk sign (`"FLAT SOLID"`)',
    modeLabel: 'standing-sign (soft bevel)',
    opts: {
      text: 'FLAT SOLID',
      mode: 'standing-sign',
      totalWidthMm: 110,
      baseThicknessMm: 6.5,
      textHeightMm: 2.2,
      bevel: 'soft',
    },
  },
  {
    name: 'Magnet nameplate (`"WRENCHES"`)',
    modeLabel: 'nameplate + border + 2x 6x2 magnets',
    opts: {
      text: 'WRENCHES',
      mode: 'nameplate',
      totalWidthMm: 100,
      baseThicknessMm: 3.4,
      textHeightMm: 1.5,
      raisedBorder: true,
      mountType: 'magnet-pockets',
      magnetSize: '6x2',
    },
  },
  {
    name: 'Engraved plaque (`"STUDIO 08"`)',
    modeLabel: 'recessed-plaque + 2 screw holes',
    opts: {
      text: 'STUDIO 08',
      mode: 'recessed-plaque',
      totalWidthMm: 105,
      baseThicknessMm: 2.8,
      engraveDepthMm: 1.2,
      mountType: 'screw-holes',
    },
  },
];

// Warm up V8 JIT + bundled font cache
weldTextToStl({ text: 'WARMUP', mode: 'standalone', totalWidthMm: 80 });

console.log(`Node ${process.version} (${process.platform}/${process.arch}) — @flatsolid/font-weld benchmark\n`);
console.log(
  '| Scenario | Mode / Strategy | Time (ms) | Components (Raw → Final) | Laser SVG | Triangles | Binary STL | Watertight (open/nm/deg) |'
);
console.log('| :--- | :--- | ---: | :---: | ---: | ---: | ---: | :---: |');

for (const s of scenarios) {
  // Run 3 iterations and report median wall-clock time for stability
  const times = [];
  let lastRes;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    lastRes = weldTextToStl(s.opts);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const medianMs = times[1];
  const m = lastRes.verifiedMetrics;
  const rawC = lastRes.contours.rawComponentCount;
  const weldC = lastRes.contours.weldedComponentCount;
  const finalC = lastRes.componentCount;
  const compStr =
    weldC !== rawC && weldC !== finalC
      ? `${rawC} → ${weldC} → ${finalC}`
      : `${rawC} → ${finalC}`;
  const loopCount = lastRes.laserSvg.closedLoopCount;
  const svgKb = `${(lastRes.laserSvg.fileSizeBytes / 1024).toFixed(1)} KB (${loopCount} ${loopCount === 1 ? 'loop' : 'loops'})`;
  const stlKb = `${(lastRes.stlSizeBytes / 1024).toFixed(1)} KB`;
  const wt = `${m.boundaryEdges}/${m.nonManifoldEdges}/${m.degenerateTriangles} ${m.isWatertight ? 'PASS' : 'FAIL'}`;

  console.log(
    `| ${s.name} | ${s.modeLabel} | ${medianMs.toFixed(1)} | ${compStr} | ${svgKb} | ${m.triangleCount.toLocaleString()} | ${stlKb} | ${wt} |`
  );
}
