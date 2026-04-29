export * from './types';
export { resolveValue, resolveToken, resolveFromContext, resolveComposite, evaluateExpression, applyColorModifier, applyColorOperation, literalToResolvedValue, resolvedValueToParsedLiteral } from './resolution';
export { parseSource, type ParsedSource } from './source/parseSource';
export { type ParsedLiteral } from './source/literalParsers';
export { VariableStore } from './VariableStore';
export {
  rewriteRefsInToken,
  rewriteRefsInTypedValue,
  rewriteExpression,
  type RemapReport,
} from './rename';
export * from './binding';
export {
  flattenDTCG,
  unflattenToJSON,
  serializeToken,
  parseTokenValue,
  serializeTypedValue,
  parseTypedValue,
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
  collectReferencedPaths,
  type UsageInfo,
  type UsageLocation,
} from './usage';
export { validateValue, validateToken, validateName, type ValidationResult } from './validation';
export { defaultTargetForVariable, compatibleTargetsForVariable } from './apply';
