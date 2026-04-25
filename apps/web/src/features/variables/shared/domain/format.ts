import { isRGBA, rgbaToHex } from '@repo/paint';
import { parseBindingTargetKey, type TypedValue, type VariableType, type ResolvedValue } from '@repo/engine/variables';

/** Convert a TypedValue to its text representation for editing. */
export function typedValueToText(value: TypedValue<VariableType>): string {
  if (value.kind === 'reference') return `{${value.path}}`;
  if (value.kind === 'expression') return value.expr;
  if (value.kind === 'modifier') return `${value.operation.type}(${typedValueToText(value.base)})`;
  return String(value.value);
}

/** Format a resolved value for display (numbers, colors, booleans, strings). */
export function formatResolved(value: ResolvedValue): string {
  if (typeof value === 'number') return String(Math.round(value * 1000) / 1000);
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return value;
  if (isRGBA(value)) return rgbaToHex(value);
  return String(value);
}

/** Returns true if text contains a `{reference}` pattern. */
export function hasRefOrExpression(text: string): boolean {
  return /\{[^}]+\}/.test(text);
}

/** Convert a binding target key to a human-readable label. */
export function targetKeyToLabel(key: string): string {
  try {
    const target = parseBindingTargetKey(key);
    switch (target.kind) {
      case 'fill': return `Fill ${target.field}`;
      case 'stroke': return `Stroke ${target.field}`;
      case 'effect': return `Effect ${target.field}`;
      case 'transform': return target.field;
      case 'appearance': return 'Opacity';
      case 'appearance-visibility': return 'Visibility';
      case 'cornerRadius': return `Corner ${target.field}`;
      case 'text': return `Text ${target.field}`;
      default: return key;
    }
  } catch {
    return key;
  }
}
