export type {
  AnalyzeConnectedComponentsOptions,
  BevelPreset,
  BinaryStlWriteOptions,
  BoundingBox2D,
  BoundingBox3D,
  ClipperJoinType,
  ConnectedComponentsReport,
  FontCategory,
  FontSource,
  LaserSvgMode,
  LaserSvgOptions,
  LaserSvgResult,
  MagnetSizePreset,
  MeshTopologyMetrics,
  OflFontPreset,
  OpenTypeFontLike,
  OpenTypeGlyphLike,
  OpenTypePathCommand,
  OpenTypePathLike,
  ParsedBinaryStl,
  PolygonNode,
  ResolvedBevelConfig,
  TextAlign,
  TextMountType,
  TextStlMode,
  TriangleMesh,
  TriangleMeshLike,
  Vec2,
  Vec3,
  WeldConnectMode,
  WeldTextOptions,
  WeldTextResult,
  WeldTextToStlOptions,
  WeldTextToStlResult,
} from './types.js';

export {
  buildSafeGlyphPath,
  getBundledFallbackFont,
  opentypePathToRings,
  parseFontBuffer,
  weldTextToContours,
} from './text/textEngine.js';

export { weldTextToStl } from './text/weldTextToStl.js';

export {
  BUNDLED_FALLBACK_FONT_META,
  getBundledFallbackFontBuffer,
} from './text/fallbackFontData.js';

export {
  RECOMMENDED_OFL_FONTS,
  getRecommendedFontById,
  loadFontFromUrl,
  normalizeFontSource,
} from './text/fontCatalog.js';

export { contoursToLaserSvg } from './svg/laserSvg.js';

export {
  analyzeConnectedComponents,
  attachBackingBar,
  bridgeDisconnectedComponents,
  cleanRing,
  computePolygonAreaMm2,
  countPolygonNodes,
  differencePolygons,
  getBoundsOfNodes,
  intersectPolygons,
  mirrorPolygonNodesX,
  offsetContours,
  scalePolygonNodes,
  translatePolygonNodes,
  unionPolygons,
  type BackingBarOptions,
} from './geometry/clipper.js';

export {
  IndexedMeshBuilder,
  extrudeContours,
  extrudeInvertedCavity,
  extrudeSteppedBaseWithRelief,
  resolveBevelConfig,
  resolvePinchVertices,
  type BottomPocketSpec,
  type SteppedBaseWithReliefOptions,
} from './mesh/extrude.js';

export { verifyWatertightMesh } from './mesh/topology.js';

export {
  meshToBinaryStl,
  parseBinaryStl,
  verifyBinaryStl,
} from './mesh/binaryStl.js';
