export type {
  SourceImportIR,
  SourceImportFont,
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
