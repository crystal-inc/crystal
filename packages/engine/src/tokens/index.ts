export { resolvePropertySourceNode } from './resolvePropertySourceNode';
/**
 * `@repo/engine/tokens`, the whole Token domain: the type registry and the
 * Property contracts derived from it, plus the CRDT-backed `TokenStore` that
 * holds Tokens, Token Sets, Token Themes and Token Theme Groups, resolves
 * values, and serializes them.
 *
 * One module and one subpath, because it is one domain. The registry decides
 * what a Token type IS; the store holds the Tokens.
 */

// --- Type registry, Property contracts, and the canonical codecs ---
export { TOKEN_DOMAIN } from './TokenDomain';
export { UNGROUPED_TOKEN_THEME_GROUP_ID } from './ungroupedThemes';
export {
  CRYSTAL_TOKEN_EXTENSION_KEY,
  TokenStoreCodecError,
  prepareStandardTokenStoreImport,
  serializeTokenStoreToStandard,
  type CrystalTokenStandardMetadata,
  type SerializedStandardTokenStoreV1,
  type StandardTokenEntry,
  type StandardTokenSet,
  type StandardTokenTree,
} from './standardTokenStoreCodec';
export {
  applyPreparedTokenStoreImport,
  captureTokenStoreForSerialization,
  prepareTokenStoreImport,
  serializeCapturedTokenStore,
  serializeTokenStore,
  type PersistedTokenTheme,
  type PersistedTokenThemeGroup,
  type PersistedToken,
  type PersistedTokenSet,
  type ApplyPreparedTokenStoreImportResult,
  type PreparedTokenStoreImport,
  type PrepareTokenStoreImportResult,
  type SerializedTokenStoreV1,
  type TokenStoreDiagnostic,
  type TokenStoreDiagnosticCode,
  type TokenStoreImportMode,
} from './tokenStoreCodec';
export {
  compositePropertySourceTargetForBinding,
  compositePropertySourceTargetForToken,
  nodeAcceptsCompositePropertySource,
} from './compositePropertySourceTarget';
export {
  propertyContractForBindingTarget,
  propertyContractForSourceTarget,
  propertyTargetForBindingTarget,
  type ExecutableTokenPropertyContract,
  type AtomicPropertySourceDefinition,
  type CompositePropertySourceDefinition,
  type CompositePropertySourceTarget,
  type PropertySourceTarget,
  type NumericPropertySourceDefinition,
  type NumericPropertyUnit,
} from './propertyContracts';
export {
  isPropertySourceTarget,
  preparePropertySource,
  prepareNumericPropertyValue,
  type PrepareNumericPropertyValueInput,
  type PreparePropertySourceInput,
  type PreparedPropertySource,
  type PropertySourceEnvironment,
  type PropertySourceError,
  type PropertySourceResult,
  type PropertySourceTokenSnapshot,
  type MaterializedAtomicPropertyValue,
  type PropertySourceSceneTarget,
} from './preparePropertySource';
export type { MaterializedNumericPropertyValue } from './numericPropertyValue';
export type {
  AtomicTokenType,
  CompositeTokenType,
  PreparedToken,
  PropertyTokenContract,
  TokenAuthoringFunction,
  TokenAuthoringSchema,
  TokenAuthoringUnit,
  TokenCompositeField,
  TokenCompositeValueSchema,
  TokenDomain,
  TokenDraft,
  TokenError,
  TokenInput,
  TokenPropertyTarget,
  TokenPreparationContext,
  TokenResult,
  TokenSetStatus,
  TokenStandardMapping,
  TokenType,
  TokenTypeSummary,
  TokenValue,
  TokenValueFor,
  TokenValueSchema,
} from './registryTypes';

// --- TokenStore: records, resolution, binding, serialization ---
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
  resolutionBaseFontSize,
  type ResolutionResult,
  type TokenResolutionContext,
  type TokenResolutionContextInput,
  type TokenResolutionLookup,
} from './resolution';
export { DEFAULT_BASE_FONT_SIZE } from './narrowing';
export { parseSource, type ParsedSource } from './source/parseSource';
export { authoredSourceSchema } from './source/authoredSourceSchema';
export {
  formatNumberLiteral,
  type ParsedLiteral,
  type TokenSourceGrammar,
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
  diffTokenResolutionEnvironments,
  type TokenResolutionEnvironment,
  type TokenResolutionEnvironmentChange,
  type TokenThemePair,
} from './resolutionEnvironment';
export {
  TokenStore,
  type ActiveTokenThemeChange,
  type TokenRecordChange,
  type TokenResolutionSnapshot,
  type TokenResolutionSnapshotOptions,
  type TokenPreviewSelection,
  type TokenStoreChange,
} from './TokenStore';
export {
  TokenThemeStore,
  type TokenTheme,
  type TokenThemeGroup,
  type TokenThemeGroupCreateResult,
  type TokenThemeGroupId,
  type TokenThemeId,
  type TokenThemeDeleteResult,
  type TokenThemeMutationResult,
  type TokenThemeSetConfig,
  type TokenThemeStoreFailure,
  type TokenThemeStoreFailureReason,
  type TokenThemeCreateResult,
} from './TokenThemeStore';
export {
  TokenPreviewStore,
  type OwnedTokenPreviewStore,
  type TokenPreviewChange,
  type TokenPreviewOwner,
} from './preview/TokenPreviewStore';
export { TokenDependencyIndex } from './TokenDependencyIndex';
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
} from './persistedToken';
export {
  SET_TOKENS,
  TOKENS_ROOT,
  TOKEN_SET_ID,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_VERSION,
  TOKEN_DESCRIPTION,
  TOKEN_PATH,
  TOKEN_TYPE,
  TOKEN_VALUE,
} from './keys';
export {
  computeUsageIndex,
  collectReferencedPaths,
  type UsageInfo,
  type UsageLocation,
} from './usage';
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
  prepareTokenThemeGroup,
  prepareTokenTheme,
} from './preparedEntities';
export {
  allocateDuplicateGroupPrefix,
  type DuplicateGroupPrefixAllocation,
} from './pathAllocation';
export {
  defaultTargetsForToken,
  compatibleTargetsForToken,
  matchingTargetForToken,
} from './apply';
export { hasSource, hasParts } from './predicates';
export { forEachSource, mapSources } from './walk';

export {
  compositeFieldsForParts,
  compositeFieldContract,
} from './compositeFields';

export { effectTargetIndex } from './effectTargetIndex';
