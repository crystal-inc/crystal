import type { VariableType, TypedValue } from '@repo/engine/variables';

/** Default TypedValue for each variable type (used when creating new variables). */
export function getDefaultValue(type: VariableType): TypedValue<VariableType> {
  switch (type) {
    case 'color':
      return { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 1 } };
    case 'dimension':
    case 'number':
    case 'opacity':
    case 'duration':
      return { kind: 'raw', value: 0 };
    case 'boolean':
      return { kind: 'raw', value: false };
    case 'string':
    case 'fontFamily':
      return { kind: 'raw', value: '' };
    case 'fontWeight':
      return { kind: 'raw', value: 400 };
    case 'textCase':
      return { kind: 'raw', value: 'none' };
    case 'textDecoration':
      return { kind: 'raw', value: 'none' };
    case 'cubicBezier':
      return { kind: 'raw', value: [0, 0, 1, 1] };
    default:
      return { kind: 'raw', value: {} };
  }
}
