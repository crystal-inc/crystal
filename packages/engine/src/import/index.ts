// The import domain: the off-document source-IR contract that every importer
// (svg / figma / web) normalizes into, plus its off-document validator.
export * from './source-ir';

// The shared asset-staging pass both bulk importers run to lower each image
// node's inline data-URL into a content-addressed asset store.
export {
  stageImageNodeAssets,
  type StageImageFailure,
  type StageImageResult,
} from './stageImageNodeAssets';

// The SVG round-trip fidelity matrix: the (feature × stage) evidence table the
// Phase-5 gate records.
export {
  FIDELITY_FEATURES,
  ROUND_TRIP_STAGES,
  ROUND_TRIP_FIDELITY_MATRIX,
  fidelityCell,
  summarizeFidelity,
  type FidelityCell,
  type FidelityFeature,
  type FidelityStatus,
  type RoundTripFidelityMatrix,
  type RoundTripStage,
} from './fidelityMatrix';
export { bindImageNodeAssets } from './bindImageNodeAssets';
export { importedPageNodes } from './importedPageNodes';

export { stagePaintImageAssets } from './stagePaintImageAssets';
