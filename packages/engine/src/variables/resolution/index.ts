export {
  resolveVariableValue,
  resolveFromContext,
  resolvePrimitiveSourceLiteral,
  resolvePrimitiveSourceLiteralResult,
  literalToResolvedValue,
  resolvedValueToParsedLiteral,
} from './references';
export type {
  VariableResolutionMemo,
  VariableResolutionMemoEntry,
} from './references';
export { resolveCompositeVariableValue } from './composite';
export { evaluateExpression } from './expression';
export { applyColorModifier, applyColorModifierDirect } from './modifier';
export { makeEvalContext } from './context';
export { asVariableResolutionContext } from './context';
export { isResolved } from './types';
export type {
  ResolutionResult,
  VariableResolutionContext,
  VariableResolutionContextInput,
  VariableResolutionLookup,
} from './types';
