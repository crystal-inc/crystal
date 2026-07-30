import type { VariableType, CompositeVariableType, AnyVariableValue } from './types';
import { PersistedVariableDecodeError } from './persistedVariable';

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
      throw new PersistedVariableDecodeError(`unknown variable type: ${String(type)}`);
  }
}

// --- The runtime projection of the type unions ---

/**
 * Every `VariableType`, keyed by the union itself so the runtime set cannot
 * drift from the type in either direction. Consumers that must enumerate the
 * closed list — the native-scene snapshot codec's variable validator above all
 * — read this instead of re-listing the members, which is how a newly added
 * type used to become a variable the codec silently rejected.
 */
const VARIABLE_TYPE_MEMBERS: Record<VariableType, true> = {
  color: true,
  number: true,
  boolean: true,
  string: true,
  dimension: true,
  opacity: true,
  sizing: true,
  spacing: true,
  borderRadius: true,
  borderWidth: true,
  fontSize: true,
  lineHeight: true,
  letterSpacing: true,
  paragraphSpacing: true,
  paragraphIndent: true,
  fontFamily: true,
  fontWeight: true,
  textCase: true,
  textDecoration: true,
  asset: true,
  other: true,
  typography: true,
  boxShadow: true,
  border: true,
};

/** Every variable type, atomic and composite. */
export const VARIABLE_TYPES: ReadonlySet<VariableType> = new Set(
  Object.keys(VARIABLE_TYPE_MEMBERS) as VariableType[],
);

/**
 * Narrow an untrusted value to a `VariableType`. The entry point for decoders
 * reading a type off the wire — they get the narrowing instead of casting.
 */
export function isVariableType(value: unknown): value is VariableType {
  return typeof value === 'string' && VARIABLE_TYPES.has(value as VariableType);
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
