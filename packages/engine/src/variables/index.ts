export * from './types';
export * from './conflicts';
export {
  createVariableId,
  allocateVariableIds,
  parseVariableId,
  VariableIdentityAllocationError,
  VARIABLE_ID_ALLOCATION_ATTEMPTS,
  type VariableIdentityAllocationFailure,
} from './identity';
export {
  resolveVariableValue,
  resolveFromContext,
  resolvePrimitiveSourceLiteral,
  resolvePrimitiveSourceLiteralResult,
  resolveCompositeVariableValue,
  evaluateExpression,
  applyColorModifier,
  applyColorModifierDirect,
  makeEvalContext,
  literalToResolvedValue,
  resolvedValueToParsedLiteral,
  isResolved,
  asVariableResolutionContext,
  type ResolutionResult,
  type VariableResolutionContext,
  type VariableResolutionContextInput,
  type VariableResolutionLookup,
} from './resolution';
export { parseSource, type ParsedSource } from './source/parseSource';
export {
  formatNumberLiteral,
  type ParsedLiteral,
} from './source/literalParsers';
export {
  findReferences,
  containsReference,
  asPureReference,
  replaceReference,
  replaceReferences,
  substituteReferences,
} from './source/references';
export {
  VariableStore,
  type VariableActiveModeChange,
  type VariableRecordChange,
  type VariableResolutionSnapshot,
  type VariableResolutionSnapshotOptions,
  type VariableStoreChange,
} from './VariableStore';
export {
  ThemeStore,
  type Theme,
  type ThemeGroup,
  type ThemeGroupCreateResult,
  type ThemeGroupId,
  type ThemeId,
  type ThemeMutationResult,
  type ThemeSetConfig,
  type ThemeStoreFailure,
  type ThemeStoreFailureReason,
  type ThemeCreateResult,
} from './ThemeStore';
export {
  VariablePreviewStore,
  type OwnedVariablePreviewStore,
  type VariablePreviewChange,
  type VariablePreviewOwner,
} from './preview/VariablePreviewStore';
export { VariableDependencyIndex } from './VariableDependencyIndex';
export {
  rewriteRefsInVariableValue,
  rewriteRefsInVariableValueBatch,
  type RemapReport,
  type VariableConsumerRenameFailure,
} from './rename';
export * from './binding';
export {
  flattenDTCG,
  unflattenToJSON,
  serializeVariableValue,
  parseVariableValue,
  serializeVariableStore,
  serializeVariableStoreToDtcg,
  deserializeIntoVariableStore,
  deserializeDtcgIntoVariableStore,
  replaceVariableStoreFromSerialized,
  replaceVariableStoreFromDtcg,
  dtcgToInternalType,
  internalToDtcgType,
  type FlattenResult,
  type FlattenDTCGOptions,
  VariableImportConflictError,
  type VariableImportConflictKind,
  VariableImportReferenceError,
  VariableImportValidationError,
  type VariableImportValidationFailure,
  type VariableImportReferenceFailure,
  type VariableImportReferenceKind,
  type VariableImportReferenceRelation,
  VariableExportConflictError,
  type VariableExportConflictKind,
} from './serialization';
export { specializeDTCGDimension } from './dtcg-import';
export {
  decodePersistedVariableRecord,
  preparePersistedVariableRecord,
  PersistedVariableDecodeError,
  type PersistedVariableDecodeFailure,
  type PersistedVariableDecodeBudget,
  type PersistedVariableDecodeOptions,
  type PersistedVariableRecordReader,
  type PreparedPersistedVariableRecord,
} from './persistedVariable';
export {
  SET_VARIABLES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_VERSION,
  VAR_DESCRIPTION,
  VAR_PATH,
  VAR_SCOPES,
  VAR_TYPE,
  VAR_VALUE,
} from './keys';
export { computeUsageIndex, type UsageInfo, type UsageLocation } from './usage';
export {
  assertWellFormedUtf16,
  assertValidIdentityString,
  assertValidDataString,
  assertValidEntityName,
  assertValidSetName,
  assertMatchingIdentityString,
  assertOptionalMatchingIdentityString,
  isWellFormedUtf16,
  VariableDataValidationError,
  type VariableDataValidationFailure,
  validateVariableValue,
  validateName,
  validateSetName,
  validateVariablePath,
  type ValidationResult,
} from './validation';
export {
  VARIABLE_SCOPES_BY_TYPE,
  VARIABLE_SCOPE_VALUES,
  isScopeApplicableToType,
  isVariableScope,
  isCanonicalVariableScopeSelection,
  toggleVariableScopeSelection,
  variableScopesForExport,
} from './scopes';
export {
  isSetStatus,
  prepareVariableCollection,
  prepareVariableMode,
} from './preparedEntities';
export {
  allocateDuplicateGroupPrefix,
  type DuplicateGroupPrefixAllocation,
} from './pathAllocation';
export {
  defaultTargetsForVariable,
  compatibleTargetsForVariable,
} from './apply';
export { hasSource, hasParts, isMultiShadow } from './predicates';
export { forEachSource, mapSources } from './walk';
export {
  GENERAL_TYPE_CHILDREN,
  GENERAL_TYPE_OPTIONS,
  isGeneralAncestorOf,
  type GeneralTypeKind,
  type GeneralTypeChild,
  type GeneralTypeOption,
} from './typeHierarchy';
