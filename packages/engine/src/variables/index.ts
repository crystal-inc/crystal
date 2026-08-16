export * from './types';
export * from './conflicts';
export {
  createTokenId,
  allocateTokenIds,
  parseTokenId,
  TokenIdentityAllocationError,
  TOKEN_ID_ALLOCATION_ATTEMPTS,
  type TokenIdentityAllocationFailure,
} from './identity';
export {
  resolveTokenValue,
  resolveFromContext,
  resolvePrimitiveSourceLiteral,
  resolvePrimitiveSourceLiteralResult,
  resolveCompositeTokenValue,
  evaluateExpression,
  applyColorModifier,
  applyColorModifierDirect,
  makeEvalContext,
  literalToResolvedValue,
  resolvedValueToParsedLiteral,
  isResolved,
  asTokenResolutionContext,
  type ResolutionResult,
  type TokenResolutionContext,
  type TokenResolutionContextInput,
  type TokenResolutionLookup,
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
  TokenStore,
  type TokenActiveModeChange,
  type TokenRecordChange,
  type TokenResolutionSnapshot,
  type TokenResolutionSnapshotOptions,
  type TokenStoreChange,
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
  TokenPreviewStore,
  type OwnedTokenPreviewStore,
  type TokenPreviewChange,
  type TokenPreviewOwner,
} from './preview/VariablePreviewStore';
export { TokenDependencyIndex } from './VariableDependencyIndex';
export {
  rewriteRefsInTokenValue,
  rewriteRefsInTokenValueBatch,
  type RemapReport,
  type TokenConsumerRenameFailure,
} from './rename';
export * from './binding';
export {
  tokensToDtcgJson,
  serializeTokenValue,
  parseTokenValue,
  internalToDtcgType,
  TokenPathProjectionConflictError,
  type TokenPathProjectionConflictKind,
} from './serialization';
export {
  decodePersistedTokenRecord,
  preparePersistedTokenRecord,
  PersistedTokenDecodeError,
  type PersistedTokenDecodeFailure,
  type PersistedTokenDecodeBudget,
  type PersistedTokenDecodeOptions,
  type PersistedTokenRecordReader,
  type PreparedPersistedTokenRecord,
} from './persistedVariable';
export {
  SET_TOKENS,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_VERSION,
  VAR_DESCRIPTION,
  VAR_PATH,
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
  TokenDataValidationError,
  type TokenDataValidationFailure,
  validateTokenValue,
  validateName,
  validateSetName,
  validateTokenPath,
  type ValidationResult,
} from './validation';
export type { AddSetOptions } from './ops/setOps';
export {
  isTokenSetStatus,
  prepareThemeGroup,
  prepareTheme,
} from './preparedEntities';
export {
  allocateDuplicateGroupPrefix,
  type DuplicateGroupPrefixAllocation,
} from './pathAllocation';
export {
  defaultTargetsForToken,
  compatibleTargetsForToken,
} from './apply';
export { hasSource, hasParts, isMultiShadow } from './predicates';
export { forEachSource, mapSources } from './walk';
