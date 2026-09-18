// The import domain: the shared atomic finalize that validates an off-document
// `SourceImportIR` (from `@repo/engine/import`) and commits it into a live
// `WorkspaceDoc` — asset staging + node insert as ONE undoable action.
export {
  finalizeSourceImport,
  SourceImportValidationError,
  type FinalizeSourceImportOptions,
  type FinalizeSourceImportResult,
} from './finalizeSourceImport';
export {
  withTransientSourceImportScene,
  type TransientSourceImportResources,
  type TransientSourceImportScene,
} from './withTransientSourceImportScene';
