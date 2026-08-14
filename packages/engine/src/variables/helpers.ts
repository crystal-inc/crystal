import type { VariableType, CompositeVariableType, AnyVariableValue } from './types';
import { PersistedVariableDecodeError } from './persistedVariable';
import { COMPILED_TOKEN_REGISTRY } from '../tokens/registry';

// --- Defaults ---

/** Default AnyVariableValue for each variable type. */
export function getDefaultVariableValue(type: VariableType): AnyVariableValue {
  const value = COMPILED_TOKEN_REGISTRY.byType.get(type)?.defaultValue;
  if (!value) throw new PersistedVariableDecodeError(`unknown variable type: ${String(type)}`);
  return structuredClone(value);
}

// --- The runtime projection of the type unions ---

/**
 * Every `VariableType`, keyed by the union itself so the runtime set cannot
 * drift from the type in either direction. Consumers that must enumerate the
 * closed list — the native-scene snapshot codec's variable validator above all
 * — read this instead of re-listing the members, which is how a newly added
 * type used to become a variable the codec silently rejected.
 */
/** Every variable type, atomic and composite. */
export const VARIABLE_TYPES: ReadonlySet<VariableType> = new Set(
  COMPILED_TOKEN_REGISTRY.definitions.map(({ type }) => type as VariableType),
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
  ...COMPILED_TOKEN_REGISTRY.definitions
    .filter(({ value }) => value.kind === 'composite')
    .map(({ type }) => type as CompositeVariableType),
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
