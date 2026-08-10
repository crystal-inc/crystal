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
export type { GeometryStage } from "../systems/sceneGeometry/types";
