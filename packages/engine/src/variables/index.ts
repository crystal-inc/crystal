export * from './types';
export {
  createVariableId,
  parseVariableId,
  deriveLegacyVariableId,
  encodeLegacyVariableIdentityInput,
} from './identity';
export { resolveVariableValue, resolveFromContext, resolveCompositeVariableValue, evaluateExpression, applyColorModifier, applyColorModifierDirect, makeEvalContext, literalToResolvedValue, resolvedValueToParsedLiteral } from './resolution';
export { parseSource, type ParsedSource } from './source/parseSource';
export { type ParsedLiteral } from './source/literalParsers';
export {
  findReferences,
  containsReference,
  asPureReference,
  replaceReference,
  substituteReferences,
} from './source/references';
export { VariableStore } from './VariableStore';
export {
  rewriteRefsInVariableValue,
  type RemapReport,
} from './rename';
export * from './binding';
export {
  flattenDTCG,
  unflattenToJSON,
  serializeVariableValue,
  parseVariableValue,
  serializeVariableStore,
  deserializeIntoVariableStore,
  dtcgToInternalType,
  internalToDtcgType,
  type FlattenResult,
  VariableExportConflictError,
  type VariableExportConflictKind,
} from './serialization';
export { specializeDTCGDimension } from './dtcg-import';
export {
  decodePersistedVariableRecord,
  PersistedVariableDecodeError,
  type PersistedVariableDecodeBudget,
  type PersistedVariableDecodeOptions,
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
export {
  computeUsageIndex,
  type UsageInfo,
  type UsageLocation,
} from './usage';
export { validateVariableValue, validateName, type ValidationResult } from './validation';
export { defaultTargetsForVariable, compatibleTargetsForVariable } from './apply';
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
