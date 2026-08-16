import type { TokenType, CompositeTokenType, TokenValue } from './types';
import { PersistedTokenDecodeError } from './persistedVariable';
import { COMPILED_TOKEN_REGISTRY } from '../tokens/registry';

// --- Defaults ---

/** Default TokenValue for each token type. */
export function getDefaultTokenValue(type: TokenType): TokenValue {
  const value = COMPILED_TOKEN_REGISTRY.byType.get(type)?.defaultValue;
  if (!value) throw new PersistedTokenDecodeError(`unknown token type: ${String(type)}`);
  return structuredClone(value);
}

// --- The runtime projection of the type unions ---

/**
 * Every `TokenType`, keyed by the union itself so the runtime set cannot
 * drift from the type in either direction. Consumers that must enumerate the
 * closed list — the native-scene snapshot codec's token validator above all
 * — read this instead of re-listing the members, which is how a newly added
 * type used to become a token the codec silently rejected.
 */
/** Every token type, atomic and composite. */
export const TOKEN_TYPES: ReadonlySet<TokenType> = new Set(
  COMPILED_TOKEN_REGISTRY.definitions.map(({ type }) => type as TokenType),
);

/**
 * Narrow an untrusted value to a `TokenType`. The entry point for decoders
 * reading a type off the wire — they get the narrowing instead of casting.
 */
export function isTokenType(value: unknown): value is TokenType {
  return typeof value === 'string' && TOKEN_TYPES.has(value as TokenType);
}

// --- Composite type detection ---

/** Set of composite token types. */
export const COMPOSITE_TOKEN_TYPES: ReadonlySet<TokenType> = new Set<CompositeTokenType>([
  ...COMPILED_TOKEN_REGISTRY.definitions
    .filter(({ value }) => value.kind === 'composite')
    .map(({ type }) => type as CompositeTokenType),
]);

/** Type guard for composite token types. */
export function isCompositeType(type: TokenType): type is CompositeTokenType {
  return COMPOSITE_TOKEN_TYPES.has(type);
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
