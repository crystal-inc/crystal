import {
  resolveValue,
  parseTypedValue,
  type TypedValue,
  type VariableType,
  type Variable,
} from '@repo/engine/variables';
import { formatResolved, hasRefOrExpression } from './format';

export interface ResolveResult {
  text: string;
  error: boolean;
}

/** Try resolving a TypedValue. Returns formatted text + error flag. */
export function tryResolveToDisplay(
  value: TypedValue<VariableType>,
  context: ReadonlyMap<string, Variable>,
): ResolveResult | null {
  if (value.kind === 'raw') return null;
  const result = resolveValue(value, context);
  if (result === undefined) return { text: 'unresolved', error: true };
  return { text: formatResolved(result), error: false };
}

/** Try resolving raw text (with potential {refs}) for preview hints. */
export function tryResolveText(
  text: string,
  variableType: VariableType,
  context: ReadonlyMap<string, Variable>,
): ResolveResult | null {
  if (!hasRefOrExpression(text)) return null;

  const parsed = parseTypedValue(text, variableType);
  if (parsed.kind === 'raw') return null;

  const result = resolveValue(parsed, context);
  if (result === undefined) return { text: 'unresolved', error: true };

  return { text: formatResolved(result), error: false };
}
