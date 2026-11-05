/**
 * The Table's rows for one Set (spec §6): one section per non-empty registry
 * type, root Tokens first, then one heading per parent path, each ordered by
 * path segment with numbers compared as numbers. Effects use the shared
 * subtype order within each parent path, retaining path order for ties.
 */
import type {
  TokenResolutionContextInput,
  TokenType,
} from '@repo/engine/tokens';
import type { EffectiveTokenEntry } from '../../domain/effectiveTokens';
import {
  buildTokenSections,
  matchesTokenQuery,
  parentPath,
} from '../../domain/tokenSections';

export type TokenTableRow =
  | { readonly kind: 'heading'; readonly key: string; readonly prefix: string }
  | {
      readonly kind: 'token';
      readonly key: string;
      readonly entry: EffectiveTokenEntry;
    };

export interface TokenTableSection {
  readonly type: TokenType;
  readonly label: string;
  readonly count: number;
  readonly rows: readonly TokenTableRow[];
}

const collator = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});

/** Segment by segment, numbers as numbers: `space.2` < `space.10`, `a` < `a.b`. */
export function comparePathSegments(a: string, b: string): number {
  const left = a.split('.');
  const right = b.split('.');
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index += 1) {
    const segmentA = left[index]!;
    const segmentB = right[index]!;
    const order = collator.compare(segmentA, segmentB);
    if (order !== 0) return order;
    // Break collator ties (case / accent variants) by code unit so the order
    // is total: two paths compare 0 only when they are identical.
    if (segmentA !== segmentB) return segmentA < segmentB ? -1 : 1;
  }
  return left.length - right.length;
}

/** Root paths first, then by parent path, then by the path itself. */
export function compareTokenPaths(a: string, b: string): number {
  const parentA = parentPath(a);
  const parentB = parentPath(b);
  if (parentA !== parentB) {
    if (parentA === '') return -1;
    if (parentB === '') return 1;
    return comparePathSegments(parentA, parentB);
  }
  return comparePathSegments(a, b);
}

export function buildTokenTableSections(
  entries: readonly EffectiveTokenEntry[],
  query: string,
  context: TokenResolutionContextInput = new Map(),
): readonly TokenTableSection[] {
  const sorted = entries
    .filter((entry) => matchesTokenQuery(entry, query))
    .sort((a, b) => compareTokenPaths(a.token.path, b.token.path));
  return buildTokenSections(sorted, '', context).map((section) => ({
    type: section.type,
    label: section.label,
    count: section.count,
    rows: section.groups.flatMap((group) => {
      const rows: TokenTableRow[] = group.entries.map((entry) => ({
        kind: 'token',
        key: entry.token.id,
        entry,
      }));
      if (group.prefix !== '') {
        rows.unshift({
          kind: 'heading',
          key: `heading:${section.type}:${group.prefix}`,
          prefix: group.prefix,
        });
      }
      return rows;
    }),
  }));
}

/** Token row keys in display order — what Tab walks. */
export function tokenRowKeys(
  sections: readonly TokenTableSection[],
): readonly string[] {
  return sections.flatMap((section) =>
    section.rows.flatMap((row) => (row.kind === 'token' ? [row.key] : [])),
  );
}
