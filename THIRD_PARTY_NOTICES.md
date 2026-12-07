# Third-Party Notices

`@flatsolid/font-weld` is licensed under the **MIT License** (see [`LICENSE`](./LICENSE)).

This library relies strictly on **permissively licensed, commercially safe** runtime dependencies and a single bundled SIL Open Font License 1.1 (`OFL-1.1`) fallback typeface so text welding works offline in both Browser and Node.js without external CDN dependencies. All dependencies are audited automatically in CI via `npm run verify:licenses`.

---

## 1. Runtime Dependencies

### `opentype.js`
- **License**: MIT License (`MIT`)
- **Copyright**: Copyright (c) Frederik De Bleser and contributors
- **Source**: https://github.com/opentypejs/opentype.js
- **Usage**: OpenType / TrueType (`.ttf`, `.otf`, `.woff`) glyph outline extraction and kerning metrics.

### `clipper2-js`
- **License**: Boost Software License 1.0 (`BSL-1.0`)
- **Copyright**: Angus Johnson (Clipper2) and `clipper2-js` contributors
- **Source**: https://github.com/CounterWorks/clipper2-js
- **Usage**: Exact integer-grid 2D boolean union, difference, intersection, and cursive stroke welding. (Bundled directly inside `dist/index.cjs` for Node 18/20 CommonJS compatibility; kept external in `dist/index.mjs`.)

### `earcut`
- **License**: ISC License (`ISC`)
- **Copyright**: Copyright (c) Mapbox
- **Source**: https://github.com/mapbox/earcut
- **Usage**: Fast planar polygon triangulation with holes for watertight top/bottom mesh caps. (Bundled directly inside `dist/index.cjs` for Node 18/20 CommonJS compatibility; kept external in `dist/index.mjs`.)

---

## 2. Bundled Fallback Font

### Fredoka Bold (`Fredoka-Bold.ttf`, Version 2.001, 48.5 KB)
- **License**: SIL Open Font License 1.1 (`OFL-1.1`) — https://scripts.sil.org/OFL
- **Copyright**: Copyright 2016 The Fredoka Project Authors (https://github.com/hafontia/Fredoka-One)
- **Usage**: Embedded as a compact Base64 fallback in `src/text/fallbackFontData.ts` so zero-config `weldTextToContours` and `weldTextToStl` calls succeed offline without requiring users to pre-fetch a font file. Users can pass any custom `.ttf` / `.otf` `ArrayBuffer` or `Uint8Array` via the `font` option.

---

## 3. Development & Build Tooling (`devDependencies` Only)

Local development, typechecking, bundling, and testing use permissive open-source tooling (`esbuild`, `typescript`, `vitest`, `@types/earcut`, `@types/node`, `@types/opentype.js` — MIT / Apache-2.0 / BSD / ISC), verified in CI by `npm run verify:licenses`.
