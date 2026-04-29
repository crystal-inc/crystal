import { isRGBA, rgbaToHex } from '@repo/paint';
import { parseBindingTargetKey, type AnyToken, type ResolvedValue } from '@repo/engine/variables';

/** Convert an AnyToken to its source text representation for editing. */
export function tokenToSourceText(token: AnyToken): string {
  // Primitive token: always has source
  if ('source' in token && token.source !== undefined) return token.source;
  // Composite token with whole-composite reference
  if ('parts' in token && token.parts !== undefined) {
    const parts = token.parts;
    if (Array.isArray(parts)) {
      return `${parts.length} shadow${parts.length === 1 ? '' : 's'}`;
    }
    return Object.entries(parts as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ');
  }
  return '';
}

/** @deprecated Use tokenToSourceText instead. */
export function typedValueToText(token: AnyToken): string {
  return tokenToSourceText(token);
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
