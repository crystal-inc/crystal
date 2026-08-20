export {
  resolveTokenValue,
  resolveFromContext,
  resolvePrimitiveSourceLiteral,
  resolvePrimitiveSourceLiteralResult,
  literalToResolvedValue,
  resolvedValueToParsedLiteral,
} from './references';
export type {
  TokenResolutionMemo,
  TokenResolutionMemoEntry,
} from './references';
export { resolveCompositeTokenValue } from './composite';
export { evaluateExpression } from './expression';
export { applyColorModifier, applyColorModifierDirect } from './modifier';
export { makeEvalContext } from './context';
export { asTokenResolutionContext, resolutionBaseFontSize } from './context';
export { isResolved } from './types';
export type {
  ResolutionResult,
  TokenResolutionContext,
  TokenResolutionContextInput,
  TokenResolutionLookup,
} from './types';
