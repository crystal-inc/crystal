export * from './types';
export { resolveValue, resolveFromContext, resolveComposite, evaluateExpression, applyColorOperation } from './resolution';
export { VariableStore } from './VariableStore';
export {
  rewriteRefsInTypedValue,
  rewriteExpression,
  type RemapReport,
} from './rename';
export * from './binding';
export {
  flattenDTCG,
  unflattenToJSON,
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
export { validateValue, validateName, type ValidationResult } from './validation';
export { defaultTargetForVariable, compatibleTargetsForVariable } from './apply';
