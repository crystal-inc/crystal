export type {
  GeometryProjectionEnvironment,
  TextMeasureContext,
} from "./environment";
export {
  projectSceneGeometry,
  type ProjectSceneGeometryOptions,
  type ProjectSceneGeometryResult,
  type SceneGeometryProjectionDiagnostic,
  type SceneGeometryTransformPatch,
} from "./projectSceneGeometry";
export { createDefaultGeometryStages } from "../systems/sceneGeometry/defaultStages";
export { resolveTextFirstLineBaseline } from "./resolveTextFirstLineBaseline";
export type { GeometryStage } from "../systems/sceneGeometry/types";
export {
  createFontTableMeasureContextFactory,
  createFontTableTextLayoutMetricsProvider,
  preparedFaceCount,
  MissingFontFaceError,
  UnusableFontFaceError,
  FONT_TABLE_MEASURE_PROFILE_ID,
  FONT_TABLE_MEASURE_PROFILE_VERSION,
  type FontTableTextLayoutMetricsProvider,
  type MeasurableFontFace,
} from "./fontTableMeasure";
export type {
  TextLayoutMetrics,
  TextLayoutMetricsProvider,
  TextLayoutMetricsRequest,
} from "../text-metrics/types";
