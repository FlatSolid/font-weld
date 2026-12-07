# `@flatsolid/font-weld`

> **Auto-weld OpenType fonts & cursive scripts into single-piece contours, 1:1 mm laser-ready closed SVGs, and 100% watertight Binary STL meshes.**  
> Zero Three.js · Zero JSZip · Runs identically in Browser, Web Workers, and Node.js · MIT licensed.

[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg?style=flat-square)](./LICENSE)
[![Zero Three.js](https://img.shields.io/badge/Three.js-0_deps-2563eb.svg?style=flat-square)](./package.json)
[![Try it live — Text to STL](https://img.shields.io/badge/Try_it_live_(no_install)-Text_to_STL-ea580c.svg?style=flat-square)](https://svgtostl.org/text-to-stl)
[![Try it live — Cake Topper](https://img.shields.io/badge/Try_it_live_(no_install)-Cake_Topper-ea580c.svg?style=flat-square)](https://svgtostl.org/cake-topper-maker)

**Try it live (no install):**
- **[Text to 3D STL Generator → svgtostl.org/text-to-stl](https://svgtostl.org/text-to-stl)**
- **[Welded Cake Topper & Laser SVG Maker → svgtostl.org/cake-topper-maker](https://svgtostl.org/cake-topper-maker)**

---

## Why Standard Font-to-SVG / Font-to-STL Fails on Real Fabrication

Converting `.ttf` / `.otf` typography straight into a 3D print or laser cut breaks in four predictable ways:

1. **Overlapping cursive strokes cut right through each other** — Laser cutters trace every internal overlap seam (chopping script words into confetti), and naive 3D extruders emit self-intersecting, non-manifold meshes that fail in slicers.
2. **Detached letters, spaces, multi-line rows, and floating `i`/`j` dots fall apart** — Without structural bridging or a fused backing bar, multi-word signs and cake toppers collapse into dozens of loose fragments the moment they leave the build plate or laser bed.
3. **Counter-winding bugs invert holes in `a`, `e`, `o`, `B`, `8`** — Combining overlapping glyphs under naive `EvenOdd` fill rules turns overlapping cursive joins into inverted cutouts.
4. **Heavy 3D engine dependencies & DPI scale drift** — Pulling Three.js into a CLI, Worker, or serverless pipeline bloats bundles, while exporting unitless SVG viewBoxes causes 72/96 DPI size mismatch in LightBurn, Glowforge, xTool, and Cricut.

`@flatsolid/font-weld` fixes all four in a lean, pure-TypeScript geometry pipeline:

- **Per-glyph NonZero hole resolution + Clipper2 integer-grid boolean union** (1 µm resolution) welds overlapping script swashes cleanly while keeping every interior counter hole intact.
- **Automatic connected-component analysis & single-piece connectors** (`auto-bridge`, `backing-bar`, `contour-backing`) detect floating dots, spaces, and multi-line rows and fuse them into **1 single connected piece**.
- **Exact 1:1 physical mm Laser SVG serializer** emits closed compound `<path d="M...L...Z" />` loops (`width="XX.XXmm" height="YY.YYmm"`, 0 open segments) ready for Glowforge, LightBurn, xTool, and Cricut.
- **Zero-Three.js watertight Float32 extruder + Binary STL writer + half-edge topology verifier** resolves 2D pinch vertices, checks Euler triangle counts (`V + 2H - 2`) with diagonal sliver flipping, seats models flush on `Z = 0`, and round-trip verifies **0 open edges / 0 non-manifold edges / 0 degenerate triangles**.
- **Bundled OFL-1.1 fallback font (`Fredoka-Bold`, 48.5 KB)** works 100% offline out of the box, with first-class custom `ArrayBuffer` / `Uint8Array` `.ttf` & `.otf` font loading.

---

## Install

```bash
npm install @flatsolid/font-weld
```

Works in Node.js (≥ 18, both ESM and CommonJS with zero `ERR_REQUIRE_ESM`), Web Workers, and modern browsers.

---

## Quick Start

### 1. Weld Text into a Single-Piece 1:1 mm Laser-Ready SVG

```ts
import { weldTextToContours, contoursToLaserSvg } from '@flatsolid/font-weld';

// Omit `font` to use the bundled offline OFL-1.1 Fredoka Bold font,
// or pass any custom .ttf / .otf ArrayBuffer or Uint8Array.
const welded = weldTextToContours({
  text: 'Happy 30th\nSarah',
  targetWidthMm: 130,
  cursiveOverlapMm: 1.8,     // Tighten tracking so adjacent strokes overlap & union
  connectMode: 'auto-bridge', // 'none' | 'auto-bridge' | 'backing-bar' | 'contour-backing'
  bridgeWidthMm: 2.8,
});

console.log(welded.rawComponentCount, '→', welded.componentCount, welded.isSinglePiece);
// 14 → 1 true

const svg = contoursToLaserSvg(welded, {
  mode: 'cut',         // 'cut' (hairline #FF0000) | 'fill' | 'cut-and-fill'
  strokeColor: '#FF0000',
  strokeWidthMm: 0.1,
});

console.log(`${svg.widthMm.toFixed(2)}mm x ${svg.heightMm.toFixed(2)}mm (${svg.closedLoopCount} closed loops)`);
// Exact 1:1 mm closed SVG string ready for Glowforge / LightBurn / Cricut:
// svg.svgMarkup
```

### 2. Generate a 100% Watertight Binary STL (Zero Three.js)

```ts
import fs from 'node:fs';
import { weldTextToStl } from '@flatsolid/font-weld';

// Optional: load any custom .ttf / .otf font from disk, fetch(), or file upload
const customFont = fs.readFileSync('./Pacifico-Regular.ttf'); // Buffer / Uint8Array / ArrayBuffer

const result = weldTextToStl({
  text: 'Sarah',
  font: customFont,           // Optional — falls back to bundled OFL-1.1 Fredoka Bold
  mode: 'standing-sign',      // 'standalone' | 'standing-sign' | 'nameplate' | 'recessed-plaque'
  totalWidthMm: 110,
  baseThicknessMm: 6.5,
  textHeightMm: 2.2,
  bevel: 'soft',              // 'none' | 'soft' | 'bold' | 'fillet'
});

console.log(result.verifiedMetrics);
// {
//   isWatertight: true,
//   isPrintableReady: true,
//   boundaryEdges: 0,
//   nonManifoldEdges: 0,
//   orientationMismatches: 0,
//   degenerateTriangles: 0,
//   ...
// }

fs.writeFileSync('sarah-sign.stl', result.stl);
fs.writeFileSync('sarah-sign.svg', result.laserSvg.svgMarkup);
```

### 3. Nameplates with Screw Holes, Back Magnet Pockets, or Engraved Plaques

```ts
import { weldTextToStl } from '@flatsolid/font-weld';

// Drawer nameplate with raised border + 2 underside 6x2 mm magnet pockets
const nameplate = weldTextToStl({
  text: 'WRENCHES',
  mode: 'nameplate',
  totalWidthMm: 100,
  baseThicknessMm: 3.4,
  textHeightMm: 1.5,
  raisedBorder: true,
  mountType: 'magnet-pockets', // 'none' | 'screw-holes' | 'magnet-pockets'
  magnetSize: '6x2',           // '6x2' | '8x2' (+0.2 mm FDM press-fit clearance)
});

// Recessed / debossed workshop plaque with 2 mounting screw holes
const plaque = weldTextToStl({
  text: 'STUDIO 08',
  mode: 'recessed-plaque',
  totalWidthMm: 105,
  baseThicknessMm: 2.8,
  engraveDepthMm: 1.2,
  mountType: 'screw-holes',
  screwHoleDiaMm: 3.5,
});
```

### 4. Zero-Overhead Three.js / WebGL Preview Interop

Because `result.mesh` outputs pure `Float32Array` positions, crease-shaded normals, and `Uint32Array` indices with zero 3D runtime dependencies, wrapping it in Three.js takes 3 lines:

```ts
import * as THREE from 'three';

const geometry = new THREE.BufferGeometry();
geometry.setAttribute('position', new THREE.BufferAttribute(result.mesh.positions, 3));
geometry.setAttribute('normal', new THREE.BufferAttribute(result.mesh.normals, 3));
geometry.setIndex(new THREE.BufferAttribute(result.mesh.indices, 1));
```

---

## Real Measured Node.js Benchmark

Measured on Node `v22.19.0` (`darwin/arm64`) running the end-to-end pipeline (OpenType glyph extraction → Clipper2 boolean welding & single-piece bridging → 1:1 mm laser SVG → watertight Float32 extrusion → Binary STL serialization → round-trip half-edge STL verification). Reproduce locally via `npm run bench`:

| Scenario | Mode / Strategy | Time (ms) | Components (Raw → Final) | Laser SVG | Triangles | Binary STL | Watertight (open/nm/deg) |
| :--- | :--- | ---: | :---: | ---: | ---: | ---: | :---: |
| Cursive overlap weld (`"sari sarah"`) | standalone + auto-bridge | 5.5 | 10 → 3 → 1 | 1.8 KB (6 loops) | 476 | 23.3 KB | 0/0/0 PASS |
| Bold tracking weld (`"STUDIO"`) | standalone + cursiveOverlapMm: 2.8 | 14.4 | 6 → 1 | 12.6 KB (3 loops) | 3,812 | 186.2 KB | 0/0/0 PASS |
| Multi-line cake-topper (`"Happy 30th\nSarah"`) | standalone + auto-bridge | 101.3 | 14 → 1 | 32.4 KB (7 loops) | 9,700 | 473.7 KB | 0/0/0 PASS |
| Single-piece bar sign (`"MAKER LAB"`) | standalone + backing-bar (soft bevel) | 23.5 | 8 → 1 | 7.8 KB (10 loops) | 4,784 | 233.7 KB | 0/0/0 PASS |
| Standing desk sign (`"FLAT SOLID"`) | standing-sign (soft bevel) | 83.2 | 9 → 1 | 7.4 KB (1 loop) | 13,296 | 649.3 KB | 0/0/0 PASS |
| Magnet nameplate (`"WRENCHES"`) | nameplate + border + 2x 6x2 magnets | 22.7 | 8 → 1 | 0.9 KB (1 loop) | 4,816 | 235.2 KB | 0/0/0 PASS |
| Engraved plaque (`"STUDIO 08"`) | recessed-plaque + 2 screw holes | 19.3 | 8 → 1 | 1.9 KB (3 loops) | 6,920 | 338.0 KB | 0/0/0 PASS |

---

## Core API Overview

- **`weldTextToContours(options)`** — Extracts OpenType glyph outlines, resolves per-glyph holes safely, applies optional `cursiveOverlapMm` / `letterSpacingMm`, Clipper2-unions overlapping strokes, and optionally fuses floating islands via `connectMode` (`'auto-bridge'`, `'backing-bar'`, `'contour-backing'`).
- **`contoursToLaserSvg(contours, options?)`** — Serializes CAD contours into exact 1:1 physical mm closed SVG (`'cut'`, `'fill'`, or `'cut-and-fill'`).
- **`weldTextToStl(options)`** — Full end-to-end pipeline supporting `'standalone'`, `'standing-sign'`, `'nameplate'`, and `'recessed-plaque'` modes, returning pure-TS `Float32Array` meshes (`mesh`, optional 2-part `baseMesh` & `topMesh`), Binary STL (`stl`, `stlBuffer`), exact `laserSvg`, and verified half-edge topology metrics.
- **`analyzeConnectedComponents(polygons, options?)`** — Counts disconnected solid components at any nesting depth (including islands nested inside holes) with bounds and areas.
- **`bridgeDisconnectedComponents(roots, bridgeWidthMm?)`** / **`attachBackingBar(roots, options?)`** — Composable 2D single-piece connectors.
- **`verifyWatertightMesh(mesh)`** / **`verifyBinaryStl(stlBytes)`** — Exact half-edge manifold verifier checking boundary edges, non-manifold edges, winding mismatches, degenerate triangles, and enclosed volume.
- **`meshToBinaryStl(mesh, options?)`** / **`parseBinaryStl(stlBytes)`** — Pure-TS Binary STL writer and parser.
- **`getBundledFallbackFontBuffer()`** / **`parseFontBuffer(source)`** / **`loadFontFromUrl(url)`** / **`RECOMMENDED_OFL_FONTS`** — Font utilities with zero private CDN URLs.

---

## Minimal Permissive Dependency Stack

Audited automatically in CI via `npm run verify:licenses` (zero Three.js, zero JSZip, zero GPL/AGPL/LGPL, zero non-commercial assets):

| Component | Package / Asset | License | Role |
| :--- | :--- | :---: | :--- |
| **Font Parsing** | `opentype.js` | **MIT** | `.ttf` / `.otf` / `.woff` glyph outline extraction & kerning |
| **2D Boolean Welding** | `clipper2-js` | **BSL-1.0** | 1 µm integer-grid union, difference, offset & cursive welding |
| **Cap Triangulation** | `earcut` | **ISC** | Planar polygon-with-holes triangulation |
| **Offline Fallback Font** | `Fredoka-Bold.ttf` (48.5 KB) | **OFL-1.1** | Bundled zero-config fallback typeface |

---

## Development & Verification

```bash
npm install
npm run ci     # typecheck -> build (ESM, CJS, .d.ts) -> vitest -> verify:licenses
npm run bench  # run reproducible Node.js benchmark table
```

---

## License

Code: [MIT License](./LICENSE) (`Copyright (c) 2026 FlatSolid`).  
Third-party runtime dependencies and bundled OFL-1.1 font attributions: see [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).

---

*Part of FlatSolid — [https://flatsolid.org](https://flatsolid.org)*
