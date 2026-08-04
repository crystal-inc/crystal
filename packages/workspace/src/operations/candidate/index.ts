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
export {
  guardFromCandidatePlacementBinding,
  hashCandidateOperations,
  hashCandidatePlacementAuthorizationPayload,
  hashCandidatePlacementBinding,
  parseCandidateOperationsArtifact,
  parseCandidatePlacementAuthorization,
  parseCandidatePlacementBinding,
  parseCandidatePlacementGuard,
  parseDesignProgramSourceMap,
  CandidatePlacementContractError,
  MAX_CANDIDATE_PLACEMENT_COORDINATE,
  MAX_CANDIDATE_PLACEMENT_GAP,
  MAX_CANDIDATE_PLACEMENT_ROOTS,
  type CandidateOperationsArtifactV1,
  type CandidatePlacementAuthorizationV1,
  type CandidatePlacementBindingV1,
  type CandidatePlacementGuardV1,
  type CandidatePlacementRootBindingV1,
  type DesignProgramSourceMapV1,
  type GenerationScope,
  type PlaceCandidateRootOperation,
} from "./candidatePlacementContracts";
export {
  hashCandidatePlacementOperations,
  hashCandidateRootSubtree,
  hashPlacementPageRoots,
  hashPlacementParentRecord,
  hashPlacementSiblingOrder,
} from "./candidatePlacementFingerprints";
export {
  createCandidatePlacementAuthorization,
  type CandidatePlacementTargetRequestV1,
  type CreateCandidatePlacementAuthorizationInput,
} from "./createCandidatePlacementAuthorization";
export {
  assertCandidatePlacementTarget,
  deriveCandidatePlacementOperations,
  type CandidatePlacementFailureCode,
} from "./candidatePlacementExecution";
export {
  bindCandidatePlacement,
  type BindCandidatePlacementInput,
  type BindCandidatePlacementResult,
} from "./bindCandidatePlacement";
