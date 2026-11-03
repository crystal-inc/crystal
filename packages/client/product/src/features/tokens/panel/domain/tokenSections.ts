/**
 * The panel list's shape: one Section per NON-EMPTY Token type in registry
 * order, each split into blocks by parent dot path. Search narrows entries
 * before grouping, so a Section with no match disappears. Effects follow
 * their canonical subtype order within each parent-path block.
 */
import type {
  TokenResolutionContextInput,
  TokenType,
} from '@repo/engine/tokens';
import { tokenValueToSourceText } from '@/features/editor/core/values/resolve/format';
import { groupTokensByRegistryType } from '../../shared/domain/tokenTypeGroups';
import type { EffectiveTokenEntry } from './effectiveTokens';
import { orderTokensByEffectType } from './orderTokensByEffectType';

export interface TokenGroupBlock {
  /** Parent dot path; `''` for Tokens at the root of their path. */
  readonly prefix: string;
  readonly entries: readonly EffectiveTokenEntry[];
  /** Distinct Sets holding this block's entries, in first-appearance order. */
  readonly setIds: readonly string[];
}

export interface TokenSection {
  readonly type: TokenType;
  readonly label: string;
  readonly count: number;
  readonly groups: readonly TokenGroupBlock[];
}

export function parentPath(path: string): string {
  const cut = path.lastIndexOf('.');
  return cut === -1 ? '' : path.slice(0, cut);
}

/** Literal, case-insensitive substring over the path and the authored value. */
export function matchesTokenQuery(
  entry: EffectiveTokenEntry,
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  return (
    entry.token.path.toLowerCase().includes(needle) ||
    tokenValueToSourceText(entry.token.value).toLowerCase().includes(needle)
  );
}

export function buildTokenSections(
  entries: readonly EffectiveTokenEntry[],
  query: string,
  context: TokenResolutionContextInput = new Map(),
): readonly TokenSection[] {
  const matching = entries
    .filter((entry) => matchesTokenQuery(entry, query))
    .map((entry) => ({ type: entry.token.type, entry }));

  const sections: TokenSection[] = [];
  for (const group of groupTokensByRegistryType(matching)) {
    if (group.tokens.length === 0) continue;
    const blocks = new Map<
      string,
      { entries: EffectiveTokenEntry[]; setIds: string[] }
    >();
    for (const { entry } of group.tokens) {
      const prefix = parentPath(entry.token.path);
      let block = blocks.get(prefix);
      if (block === undefined) {
        block = { entries: [], setIds: [] };
        blocks.set(prefix, block);
      }
      block.entries.push(entry);
      if (!block.setIds.includes(entry.setId)) block.setIds.push(entry.setId);
    }
    // Stable sort: the root block first, every other block keeps its order.
    const ordered = [...blocks].sort(([a], [b]) =>
      a === '' ? -1 : b === '' ? 1 : 0,
    );
    sections.push({
      type: group.type,
      label: group.label,
      count: group.tokens.length,
      groups: ordered.map(([prefix, block]) => ({
        prefix,
        entries:
          group.type === 'effect'
            ? orderTokensByEffectType(block.entries, context)
            : block.entries,
        setIds: block.setIds,
      })),
    });
  }
  return sections;
}
