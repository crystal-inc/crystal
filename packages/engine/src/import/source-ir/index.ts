export type {
  SourceImportIR,
  SourceImportFont,
  SourceImportTokenBinding,
  SourceImportTokens,
  SourceImportPage,
  SourceImportPageMeta,
  ImportWarning,
} from './types';
export {
  SOURCE_IMPORT_LIMITS,
  validateSourceIR,
  validateSourceIRSteps,
  type SourceIRProblem,
  type SourceIRValidationResult,
  type DuplicateNodeIdProblem,
  type UnknownParentProblem,
  type ParentsOutOfOrderProblem,
  type DanglingRootProblem,
  type RootNotRootProblem,
  type MissingAssetProblem,
  type IllegalParentingProblem,
} from './validate';
export { describeSourceIRProblem } from './describeProblem';
export {
  encodeSourceIRTransfer,
  reviveSourceIR,
  reviveSourceIRSteps,
  type SourceImportIRTransfer,
  type SourceImportNodeTransfer,
  type SourceImportPageTransfer,
} from './transfer';
