export type {
  GeometryProjectionEnvironment,
  GeometryInputDiagnostic,
  TextMeasureContext,
} from './environment';
export {
  GeometryInvalidInputError,
  GeometryMissingBoundsError,
  GeometryResourcePendingError,
} from './environment';
export {
  GeometryProjectionCache,
  SCENE_GEOMETRY_ABI,
  projectSceneGeometry,
  isSceneGeometryResultCurrent,
  type ProjectSceneGeometryOptions,
  type ProjectSceneGeometryResult,
  type SceneGeometryProjectionDiagnostic,
  type SceneGeometryTransformPatch,
  type SceneGeometryAbi,
} from './projectSceneGeometry';
export {
  createSceneGeometryRequestV1,
  executeSceneGeometryRequestV1,
  type CreateSceneGeometryRequestV1Options,
  type SceneGeometryRequestV1,
  type SceneGeometryRuntimeV1,
} from './reflowProtocol';
export { createDefaultGeometryStages } from '../systems/sceneGeometry/defaultStages';
export { MAX_TEXT_MEASUREMENT_BYTES_PER_PASS } from '../systems/SceneGeometryProjection';
export { resolveTextFirstLineBaseline } from './resolveTextFirstLineBaseline';
export { measureTextIntrinsic } from '../systems/sceneGeometry/textIntrinsicSize';
export type { GeometryStage } from '../systems/sceneGeometry/types';
export type {
  GeometryInvalidationFact,
  GeometryInvalidationReason,
  GeometryQuantity,
  GeometryQuantityRef,
} from '../systems/sceneGeometry/dependencyGraph';
export {
  createFontTableMeasureContextFactory,
  preparedFaceCount,
  MissingFontFaceError,
  UnusableFontFaceError,
  FONT_TABLE_MEASURE_PROFILE_ID,
  FONT_TABLE_MEASURE_PROFILE_VERSION,
  type MeasurableFontFace,
} from './fontTableMeasure';
export type {
  TextLayoutMetrics,
  TextLayoutMetricsProvider,
  TextLayoutMetricsRequest,
} from '../text-metrics';

export {
  createInstanceTextLayoutProjection,
  projectInstanceLayoutNode,
  type InstanceTextLayoutProjection,
} from '../systems/sceneGeometry/instanceTextLayoutProjection';
