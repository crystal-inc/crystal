export {
  CANDIDATE_OPERATION_KINDS,
  parseCandidateOperations,
  type CandidateCollectionItem,
  type CandidateCollectionItemPatch,
  type CandidateComponentPatch,
  type CandidateListKind,
  type CandidateNodeInput,
  type CandidateOperation,
  type CandidateParagraphAttr,
  type CandidateTextDocument,
  type CandidateTextMark,
  type CandidateTextParagraph,
  type CandidateTextRange,
  type CandidateTextSettings,
  type CandidateVariableBinding,
  type CandidateVariableCollectionInput,
  type CandidateVariableInput,
  type CandidateVariableModeInput,
  type CandidateVariableSetInput,
} from "./candidateOperation";
export {
  applyCandidateOperations,
  createCandidateImmutableResourceContext,
  type ApplyCandidateOperationsInput,
  type CandidateApplyFailure,
  type CandidateApplyResult,
  type CandidateApplySuccess,
  type CandidateDiagnostic,
  type CandidateImmutableResourceContext,
  type CreateCandidateImmutableResourceContextInput,
} from "./applyCandidateOperations";
export { nodeForestToCandidateOperations } from "./nodeForestToCandidateOperations";
export {
  createCandidateInstance,
  type PreparedCandidateInstance,
} from "./createCandidateInstance";
export {
  assertAuthority,
  parseCandidateAuthority,
  CandidateAuthorityError,
  type CandidateAuthorityV1,
  type NativePatchPreconditionV1,
} from "./candidateAuthority";
export { assertPatchPreconditions } from "./patchPreconditions";
