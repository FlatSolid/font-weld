export type Vec2 = [number, number];

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BoundingBox2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface BoundingBox3D {
  min: Vec3;
  max: Vec3;
  size: Vec3;
}

export interface PolygonNode {
  /** Outer rings are CCW (signedArea > 0); hole rings are CW (signedArea < 0). */
  ring: Vec2[];
  isHole: boolean;
  children: PolygonNode[];
}

export type ClipperJoinType = 'round' | 'miter' | 'bevel';

export interface AnalyzeConnectedComponentsOptions {
  /** Also compute a unified solid contour backing pad covering all islands (default false). */
  computeUnifiedBase?: boolean;
  /** Outward offset margin in mm for `unifiedContourBase` (default 3.5). */
  baseMarginMm?: number;
}

export interface ConnectedComponentsReport {
  /** Total disconnected solid components across all nesting depths. */
  count: number;
  /** True when `count === 1` (single connected printable/laser-cuttable silhouette). */
  isSinglePiece: boolean;
  /** Each disconnected solid wrapped as a single-item PolygonNode root array. */
  components: PolygonNode[][];
  /** Axis-aligned 2D bounding box in mm for each component. */
  bounds: BoundingBox2D[];
  /** Approximate net 2D area in mm^2 for each component. */
  areasMm2: number[];
  /** Optional unified solid backing contour covering every component. */
  unifiedContourBase?: PolygonNode[];
}

// ---------- Font Loading & Catalog ----------

export type FontSource = ArrayBuffer | ArrayBufferView;

/** Minimal structural OpenType path command compatible with `opentype.js` without requiring `@types/opentype.js`. */
export interface OpenTypePathCommand {
  type: 'M' | 'L' | 'C' | 'Q' | 'Z';
  x?: number;
  y?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

export interface OpenTypePathLike {
  commands: OpenTypePathCommand[];
}

export interface OpenTypeGlyphLike {
  advanceWidth?: number;
  getPath(x: number, y: number, fontSize: number): OpenTypePathLike;
}

export interface OpenTypeFontLike {
  unitsPerEm: number;
  glyphs: { length: number };
  charToGlyph(c: string): OpenTypeGlyphLike;
  getKerningValue(leftGlyph: OpenTypeGlyphLike, rightGlyph: OpenTypeGlyphLike): number;
  getPath(
    text: string,
    x: number,
    y: number,
    fontSize: number,
    options?: { kerning?: boolean }
  ): OpenTypePathLike;
  getAdvanceWidth(
    text: string,
    fontSize: number,
    options?: { kerning?: boolean }
  ): number;
}

export type FontCategory =
  | 'bold-display'
  | 'rounded-friendly'
  | 'script-cursive'
  | 'technical-playful';

export interface OflFontPreset {
  id: string;
  name: string;
  family: string;
  category: FontCategory;
  isScript: boolean;
  license: 'OFL-1.1';
  /** Official Google Fonts repository reference URL (no private CDN endpoints). */
  googleFontsUrl: string;
}

// ---------- Text-to-Contour Welding ----------

export type TextAlign = 'left' | 'center' | 'right';

export type WeldConnectMode =
  | 'none'
  | 'auto-bridge'
  | 'backing-bar'
  | 'contour-backing';

export interface WeldTextOptions {
  /** Single-line or multi-line text (`\n` separated). */
  text: string;
  /**
   * Custom OpenType / TrueType font buffer (`.ttf`, `.otf`, `.woff`).
   * Omit to use the bundled offline OFL-1.1 Fredoka Bold fallback font.
   */
  font?: FontSource;
  /** Nominal em size in mm before optional `targetWidthMm` scaling (default 24). */
  fontSizeMm?: number;
  /** Optional physical target width in mm (scales text proportionally before bridging/backing). */
  targetWidthMm?: number;
  /** Extra tracking between characters in mm (default 0; negative values pull glyphs together). */
  letterSpacingMm?: number;
  /**
   * Positive cursive tracking overlap in mm subtracted from `letterSpacingMm` (default 0).
   * Tightens glyph spacing so adjacent strokes overlap cleanly for Clipper2 boolean welding.
   */
  cursiveOverlapMm?: number;
  /** Multi-line baseline step multiplier (default 1.25). */
  lineHeight?: number;
  /** Horizontal alignment for multi-line text (default 'center'). */
  align?: TextAlign;
  /** Discretization segments per quadratic/cubic Bezier curve (default 12, clamped 4..32). */
  curveSegments?: number;
  /** Boolean-union overlapping strokes via Clipper2 to remove internal seams (default true). */
  weldOverlaps?: boolean;
  /**
   * Optional single-piece connection strategy so detached letters, spaces, multi-line rows,
   * and floating `i`/`j` dots never fall apart (default 'none'):
   * - `'none'`: pure welded glyph contours
   * - `'auto-bridge'`: connects disconnected islands with minimal rounded structural bridges
   * - `'backing-bar'`: welds a flat-bottomed base bar under the text + bridges floating dots/lines
   * - `'contour-backing'`: wraps all letters in a unified outward-offset silhouette backing pad
   */
  connectMode?: WeldConnectMode;
  /** Rounded structural bridge diameter in mm for `'auto-bridge'` / `'backing-bar'` (default 2.8). */
  bridgeWidthMm?: number;
  /** Connecting bar height below the text baseline in mm for `'backing-bar'` (default auto). */
  backingBarHeightMm?: number;
  /** Vertical overlap of the connecting bar into the bottom of letters in mm (default auto). */
  backingBarOverlapMm?: number;
  /** Outward offset margin in mm for `'contour-backing'` (default 3.0). */
  backingMarginMm?: number;
  /** Mirror horizontally along X (useful for reverse stamps or back-etched acrylic, default false). */
  mirrorX?: boolean;
}

export interface WeldTextResult {
  /** Final clean CAD Y-up PolygonNode hierarchy centered at (0, 0) in mm. */
  roots: PolygonNode[];
  /** Welded typography contours prior to `connectMode` backing/bridges, aligned with `roots`. */
  textRoots: PolygonNode[];
  /** Physical bounding box of `roots` in mm. */
  boundsMm: BoundingBox2D;
  /** Number of non-whitespace glyphs processed. */
  glyphCount: number;
  /** Disconnected solid count BEFORE cross-glyph Clipper2 union & bridging. */
  rawComponentCount: number;
  /** Disconnected solid count AFTER Clipper2 overlap union (before `connectMode` connectors). */
  weldedComponentCount: number;
  /** Final disconnected solid count of `roots` (`1` whenever `connectMode !== 'none'`). */
  componentCount: number;
  /** Detailed connected-component analysis of `roots`. */
  components: ConnectedComponentsReport;
  /** True when `componentCount === 1`. */
  isSinglePiece: boolean;
  /** True when Clipper2 union merged overlapping strokes (`weldedComponentCount < rawComponentCount`). */
  weldedOverlaps: boolean;
  /** Number of structural bridges inserted to connect floating islands. */
  bridgesAdded: number;
  /** Elapsed conversion time in milliseconds. */
  conversionTimeMs: number;
}

// ---------- 1:1 mm Laser-Ready SVG Export ----------

export type LaserSvgMode = 'cut' | 'fill' | 'cut-and-fill';

export interface LaserSvgOptions {
  /** Output style: `'cut'` hairline vector (Glowforge/LightBurn), `'fill'` solid even-odd, or `'cut-and-fill'` (default `'cut'`). */
  mode?: LaserSvgMode;
  /** Hairline cut stroke hex color (default `'#FF0000'`). */
  strokeColor?: string;
  /** Hairline cut stroke width in mm (default `0.1`). */
  strokeWidthMm?: number;
  /** Solid fill hex color for `'fill'` and `'cut-and-fill'` modes (default `'#0F172A'`). */
  fillColor?: string;
  /** Optional symmetric outer margin in mm around the exact contour bounds (default `0`). */
  paddingMm?: number;
  /** Decimal digits for coordinate rounding (default `3`, 0.001 mm precision). */
  precision?: number;
  /** SVG `<path id="...">` attribute (default `'font-weld-paths'`). */
  pathId?: string;
}

export interface LaserSvgResult {
  /** Complete 1:1 physical mm SVG document (`width="XX.XXmm" height="YY.YYmm"`). */
  svgMarkup: string;
  /** UTF-8 byte length of `svgMarkup`. */
  fileSizeBytes: number;
  /** Physical SVG width in mm (exact contour width + 2 * paddingMm). */
  widthMm: number;
  /** Physical SVG height in mm (exact contour height + 2 * paddingMm). */
  heightMm: number;
  /** Number of closed `<path>` subpaths emitted (outer silhouettes + interior holes). */
  closedLoopCount: number;
  /** Number of interior cutout holes emitted. */
  holeCount: number;
  /** Always `0` — every loop is strictly closed (`M ... L ... Z`). */
  openSegmentCount: number;
  /** Elapsed serialization time in milliseconds. */
  conversionTimeMs: number;
}

// ---------- Zero-Three.js Watertight Mesh & Binary STL ----------

export type BevelPreset = 'none' | 'soft' | 'bold' | 'fillet';

export interface ResolvedBevelConfig {
  enabled: boolean;
  sizeMm: number;
  thicknessMm: number;
  segments: number;
}

/**
 * Pure-TypeScript Float32 indexed triangle mesh in Z-up millimeter coordinates (bottom flush at Z = 0).
 * Ready for direct upload into WebGL, Three.js, Babylon.js, Web Workers, or Node.js with zero 3D engine deps.
 */
export interface TriangleMesh {
  /** Interleaved vertex XYZ positions in mm (`vertexCount * 3`). */
  positions: Float32Array;
  /** Crease-shaded unit vertex normals (`vertexCount * 3`). */
  normals: Float32Array;
  /** Triangle vertex indices with outward CCW winding (`triangleCount * 3`). */
  indices: Uint32Array;
  vertexCount: number;
  triangleCount: number;
  boundingBoxMm: BoundingBox3D;
}

export interface TriangleMeshLike {
  positions: Float32Array;
  indices?: Uint32Array | Uint16Array | null;
}

export interface ParsedBinaryStl {
  header: string;
  triangleCount: number;
  /** Non-indexed triangle vertex positions (`triangleCount * 9` floats). */
  positions: Float32Array;
  /** Non-indexed per-vertex facet normals (`triangleCount * 9` floats). */
  normals: Float32Array;
  boundingBoxMm: BoundingBox3D;
}

export interface MeshTopologyMetrics {
  triangleCount: number;
  vertexCount: number;
  uniqueEdgeCount: number;
  boundaryEdges: number;
  nonManifoldEdges: number;
  orientationMismatches: number;
  degenerateTriangles: number;
  sizeXMm: number;
  sizeYMm: number;
  sizeZMm: number;
  volumeCm3: number;
  surfaceAreaCm2: number;
  isWatertight: boolean;
  isPrintableReady: boolean;
}

export interface BinaryStlWriteOptions {
  /** Custom 80-byte ASCII header (automatically prefixed if it begins with "solid"). */
  header?: string;
  /** Seat minimum Z flush on Z = 0 (default true, slicer Z-up convention). */
  seatOnZ0?: boolean;
}

// ---------- End-to-End Text-to-STL Pipeline ----------

export type TextStlMode =
  | 'standalone'
  | 'standing-sign'
  | 'nameplate'
  | 'recessed-plaque';

export type TextMountType = 'none' | 'screw-holes' | 'magnet-pockets';
export type MagnetSizePreset = '6x2' | '8x2';

export interface WeldTextToStlOptions {
  /** Single-line or multi-line text (`\n` separated). */
  text: string;
  /** Custom OpenType / TrueType font buffer; omit to use bundled OFL-1.1 Fredoka Bold. */
  font?: FontSource;
  /** Structural 3D-print layout mode (default `'standalone'`). */
  mode?: TextStlMode;
  /** Multi-line text alignment (default `'center'`). */
  align?: TextAlign;
  /** Extra letter spacing in mm (default `0`). */
  letterSpacingMm?: number;
  /** Positive cursive overlap in mm subtracted from letter spacing (default `0`). */
  cursiveOverlapMm?: number;
  /** Multi-line baseline step multiplier (default `1.2`). */
  lineHeight?: number;
  /** Overall physical width in mm (default `100`, clamped `20..250`). */
  totalWidthMm?: number;
  /** Base / pedestal / plaque floor thickness in mm (default `6.0` standing-sign, `2.6` nameplate/plaque). */
  baseThicknessMm?: number;
  /** Raised letter extrusion height in mm (default `3.6` standalone, `2.0` standing-sign/nameplate). */
  textHeightMm?: number;
  /** Carved letter cavity depth in mm for `'recessed-plaque'` (default `1.2`). */
  engraveDepthMm?: number;
  /** Top edge bevel style for extruded letters (default `'none'` standalone/recessed, `'soft'` standing-sign). */
  bevel?: BevelPreset;
  /** Single-piece contour connection strategy in `'standalone'` mode (default `'none'`). */
  connectMode?: WeldConnectMode;
  /** Structural bridge width in mm when `connectMode` adds bridges (default `2.8`). */
  bridgeWidthMm?: number;
  /** Connecting bar height in mm when `connectMode === 'backing-bar'`. */
  backingBarHeightMm?: number;
  /** Connecting bar overlap into text in mm when `connectMode === 'backing-bar'`. */
  backingBarOverlapMm?: number;
  /** Outward halo margin in mm when `connectMode === 'contour-backing'` (default `3.0`). */
  backingMarginMm?: number;
  /** Add a crisp raised perimeter frame in `'nameplate'` mode (default `false`). */
  raisedBorder?: boolean;
  /** Mounting hardware cutout for `'nameplate'` / `'recessed-plaque'` (default `'none'`). */
  mountType?: TextMountType;
  /** Through-hole screw diameter in mm when `mountType === 'screw-holes'` (default `3.5`). */
  screwHoleDiaMm?: number;
  /** Underside blind neodymium magnet pocket preset for `'nameplate'` (default `'6x2'`). */
  magnetSize?: MagnetSizePreset;
  /** Mirror horizontally along X before extrusion (default `false`). */
  mirrorX?: boolean;
  /** Discretization segments per glyph curve (default `12`). */
  curveSegments?: number;
  /** Run Clipper2 union on overlapping glyph contours (default `true`). */
  weldOverlaps?: boolean;
  /** Custom 80-byte Binary STL header string. */
  stlHeader?: string;
}

export interface WeldTextToStlResult {
  /** Single fused watertight Float32 mesh (bottom seated flush at Z = 0). */
  mesh: TriangleMesh;
  /** Optional independent base mesh (`standing-sign` and `nameplate` for 2-color workflows). */
  baseMesh: TriangleMesh | null;
  /** Optional independent top relief mesh (`standing-sign` and `nameplate` for 2-color workflows). */
  topMesh: TriangleMesh | null;
  /** Pure-TS Binary STL bytes (`84 + 50 * triangleCount` bytes). */
  stl: Uint8Array<ArrayBuffer>;
  /** Underlying Binary STL `ArrayBuffer` (convenience alias of `stl.buffer`). */
  stlBuffer: ArrayBuffer;
  /** Exact Binary STL byte size. */
  stlSizeBytes: number;
  /** In-memory half-edge topology metrics of `mesh`. */
  metrics: MeshTopologyMetrics;
  /** Round-trip half-edge topology metrics verified by re-parsing `stl`. */
  verifiedMetrics: MeshTopologyMetrics;
  /** Topology metrics for independent base part (if present). */
  baseMetrics: MeshTopologyMetrics | null;
  /** Topology metrics for independent top relief part (if present). */
  topMetrics: MeshTopologyMetrics | null;
  /** Welded 2D contour pipeline result (glyph count, raw vs welded components, bounds). */
  contours: WeldTextResult;
  /** Exact 1:1 mm laser-ready closed SVG of the final outer/text silhouette. */
  laserSvg: LaserSvgResult;
  /** Final connected solid component count (`1` for bridged/backed/sign/nameplate/plaque builds). */
  componentCount: number;
  /** True when the 3D print forms a single connected physical body. */
  isSinglePiece: boolean;
  mode: TextStlMode;
  mountType: TextMountType;
  screwHoleCount: number;
  magnetPocketCount: number;
  baseThicknessMm: number;
  textHeightMm: number;
  conversionTimeMs: number;
  warnings: string[];
}
