/**
 * `@repo/engine/export`: the shared, source-independent export fidelity contract.
 * The SVG (X1), raster (X2), and future PDF exporters all speak this one vocabulary
 * of typed per-element outcomes, resource-aware plans, and the feature-support
 * matrix. This module imports NONE of them. It is the shape they adopt.
 */

export {
  EXPORT_DEGRADATION_CODES,
  approximatedOutcome,
  createExportReportBuilder,
  degradation,
  exportError,
  exportOk,
  omittedOutcome,
  rasterizedOutcome,
  vectorOutcome,
  type ExportDegradation,
  type ExportDegradationCode,
  type ExportElementOutcome,
  type ExportError,
  type ExportReport,
  type ExportReportBuilder,
  type ExportResult,
  type RasterExportGeometry,
  type ResourceLimitKind,
} from './ExportResult';

export {
  rasterSizeError,
  withinByteBudget,
  withinFormatSides,
  withinPixelBudget,
  type ExportPlan,
  type ExportResourceLimits,
  type ExportTargetFormat,
} from './ExportPlan';

export {
  EXPORT_FEATURES,
  EXPORT_FEATURE_MATRIX,
  exportMatrixCell,
  type ExportFeature,
  type ExportMatrix,
  type ExportMatrixOutcome,
} from './exportMatrix';

export {
  resolveExportChannelTarget,
  resolveExportTarget,
  type ResolvedExportChannelTarget,
  type NodeSubtreeExportTarget,
  type ResolvedExportTarget,
  type SliceRegionExportTarget,
} from './resolveExportTarget';
