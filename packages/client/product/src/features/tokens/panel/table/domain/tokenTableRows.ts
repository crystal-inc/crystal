/**
 * The Table's rows for one Set (spec §6): one section per non-empty registry
 * type, root Tokens first, then one heading per parent path, each ordered by
 * path segment with numbers compared as numbers.
 */
import type { TokenType } from '@repo/engine/tokens';
import { groupTokensByRegistryType } from '../../../shared/domain/tokenTypeGroups';
import type { EffectiveTokenEntry } from '../../domain/effectiveTokens';
import { matchesTokenQuery, parentPath } from '../../domain/tokenSections';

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
): readonly TokenTableSection[] {
  const matching = entries
    .filter((entry) => matchesTokenQuery(entry, query))
    .map((entry) => ({ type: entry.token.type, entry }));

  const sections: TokenTableSection[] = [];
  for (const group of groupTokensByRegistryType(matching)) {
    if (group.tokens.length === 0) continue;
    const sorted = [...group.tokens].sort((a, b) =>
      compareTokenPaths(a.entry.token.path, b.entry.token.path),
    );
    const rows: TokenTableRow[] = [];
    // Starts at the root: compareTokenPaths puts root Tokens first, so the
    // first non-root Token always opens a heading.
    let current = '';
    for (const { entry } of sorted) {
      const prefix = parentPath(entry.token.path);
      if (prefix !== '' && prefix !== current) {
        rows.push({
          kind: 'heading',
          key: `heading:${group.type}:${prefix}`,
          prefix,
        });
      }
      current = prefix;
      rows.push({ kind: 'token', key: entry.token.id, entry });
    }
    sections.push({
      type: group.type,
      label: group.label,
      count: sorted.length,
      rows,
    });
  }
  return sections;
}

/** Token row keys in display order — what Tab walks. */
export function tokenRowKeys(
  sections: readonly TokenTableSection[],
): readonly string[] {
  return sections.flatMap((section) =>
    section.rows.flatMap((row) => (row.kind === 'token' ? [row.key] : [])),
  );
}
