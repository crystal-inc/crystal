export * from './types';
export { resolveValue, resolveFromContext, resolveComposite, evaluateExpression, applyColorOperation } from './resolution';
export {
  VariableStore,
  rewriteRefsInTypedValue,
  rewriteExpression,
  type RemapGraph,
  type RemapOptions,
  type RemapReport,
} from './VariableStore';
export * from './binding';
export {
  flattenDTCG,
  unflattenToJSON,
  serializeTypedValue,
  parseTypedValue,
  serializeVariableStore,
  deserializeVariableStore,
} from './serialization';
export { promoteLegacyDimension } from './migration';
export { parseGradientCss, serializeGradientCss } from './gradient-css';
export {
  computeUsageIndex,
  collectReferencedPaths,
  type UsageInfo,
  type UsageLocation,
} from './usage';
export { validateValue, validateName, type ValidationResult } from './validation';
export { defaultTargetForVariable, compatibleTargetsForVariable } from './apply';
