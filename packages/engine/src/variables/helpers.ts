import type { VariableType, CompositeVariableType, AnyVariableValue } from './types';

// --- Defaults ---

/** Default AnyVariableValue for each variable type. */
export function getDefaultVariableValue(type: VariableType): AnyVariableValue {
  switch (type) {
    case 'color':
      return { type: 'color', source: '#000000ff' };
    case 'dimension':
    case 'sizing':
    case 'spacing':
    case 'borderRadius':
    case 'borderWidth':
    case 'fontSize':
    case 'lineHeight':
    case 'letterSpacing':
    case 'paragraphSpacing':
    case 'paragraphIndent':
    case 'opacity':
    case 'number':
      return { type, source: '0' };
    case 'boolean':
      return { type: 'boolean', source: 'false' };
    case 'string':
    case 'fontFamily':
    case 'asset':
    case 'other':
      return { type, source: '' };
    case 'fontWeight':
      return { type: 'fontWeight', source: '400' };
    case 'textCase':
      return { type: 'textCase', source: 'none' };
    case 'textDecoration':
      return { type: 'textDecoration', source: 'none' };
    case 'typography':
      return {
        type: 'typography',
        parts: { fontFamily: 'Inter', fontSize: '16', fontWeight: '400', lineHeight: '24', letterSpacing: '0' },
      };
    case 'boxShadow':
      return {
        type: 'boxShadow',
        parts: { type: 'dropShadow', color: '#00000040', x: '0', y: '4', blur: '8', spread: '0' },
      };
    case 'border':
      return {
        type: 'border',
        parts: { color: '#000000ff', width: '1', style: 'solid' },
      };
    default:
      // Defensive fallback — legacy workspaces may have stored variables
      // with a type field no longer carried. Return a benign empty string value.
      return { type: 'string', source: '' } as AnyVariableValue;
  }
}

// --- Composite type detection ---

/** Set of composite variable types. */
export const COMPOSITE_VARIABLE_TYPES: ReadonlySet<VariableType> = new Set<CompositeVariableType>([
  'typography', 'boxShadow', 'border',
]);

/** Type guard for composite variable types. */
export function isCompositeType(type: VariableType): type is CompositeVariableType {
  return COMPOSITE_VARIABLE_TYPES.has(type);
}

// --- Dimension subtypes ---

/** All dimension-family subtypes (and the legacy umbrella) treated uniformly by numeric resolvers. */
export const DIMENSION_SUBTYPES = [
  'dimension',
  'sizing', 'spacing',
  'borderRadius', 'borderWidth',
  'fontSize', 'lineHeight', 'letterSpacing',
  'paragraphSpacing', 'paragraphIndent',
] as const;

export type DimensionSubtype = typeof DIMENSION_SUBTYPES[number];

export function isDimensionSubtype(type: string): type is DimensionSubtype {
  return (DIMENSION_SUBTYPES as readonly string[]).includes(type);
}
