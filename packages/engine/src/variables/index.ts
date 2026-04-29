export * from './types';
export { resolveVariableValue, resolveFromContext, resolveCompositeVariableValue, evaluateExpression, applyColorModifier, applyColorModifierDirect, literalToResolvedValue, resolvedValueToParsedLiteral } from './resolution';
export { parseSource, type ParsedSource } from './source/parseSource';
export { type ParsedLiteral } from './source/literalParsers';
export { PURE_REF_RE, HAS_BRACE_RE, REF_IN_SOURCE_RE } from './source/refPatterns';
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
} from './serialization';
export { specializeDTCGDimension } from './dtcg-import';
export { SET_VARIABLES } from './keys';
export {
  computeUsageIndex,
  type UsageInfo,
  type UsageLocation,
} from './usage';
export { validateVariableValue, validateName, type ValidationResult } from './validation';
export { defaultTargetForVariable, compatibleTargetsForVariable } from './apply';
