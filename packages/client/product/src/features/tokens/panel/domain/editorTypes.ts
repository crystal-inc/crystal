import type { TokenType } from '@repo/engine/tokens';
import {
  TOKEN_TYPE_CATALOG,
  type TokenTypeCatalogEntry,
} from '../../shared/domain/tokenTypeGroups';

/** Spec §4.5: the types a designer reaches for first, in this order. */
export const COMMON_TOKEN_TYPES: readonly TokenType[] = [
  'color',
  'spacing',
  'borderRadius',
  'fontSize',
  'typography',
];

export function splitTypeGrid(): {
  readonly common: readonly TokenTypeCatalogEntry[];
  readonly more: readonly TokenTypeCatalogEntry[];
} {
  const byType = new Map(
    TOKEN_TYPE_CATALOG.map((entry) => [entry.type, entry]),
  );
  return {
    common: COMMON_TOKEN_TYPES.flatMap((type) => {
      const entry = byType.get(type);
      return entry ? [entry] : [];
    }),
    more: TOKEN_TYPE_CATALOG.filter(
      (entry) => !COMMON_TOKEN_TYPES.includes(entry.type),
    ),
  };
}
