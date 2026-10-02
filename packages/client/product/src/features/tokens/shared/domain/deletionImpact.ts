import type {
  MaterializedTokenSet,
  TokenSetStatus,
  UsageInfo,
} from '@repo/engine/tokens';

/** The document a Set is being deleted from, as the cascade currently sees it. */
export interface SetDeletionContext {
  /** Every Set, by id — including disabled and shadowed ones. */
  readonly sets: ReadonlyMap<string, MaterializedTokenSet>;
  /** Each Set's effective status. */
  readonly statuses: ReadonlyMap<string, TokenSetStatus>;
  /** Each participating Set's WINNING Tokens (see `useParticipatingTokenSets`). */
  readonly participating: ReadonlyMap<string, MaterializedTokenSet>;
  /** Token path → where it is used. */
  readonly usage: ReadonlyMap<string, UsageInfo>;
}

/**
 * Layers whose binding BREAKS when a Set is deleted: those bound to a path
 * this Set currently wins and no other non-disabled Set defines. A shadowed
 * path keeps resolving elsewhere, and so does an overridden one — deleting the
 * override hands its layers back to the Set it overrode.
 *
 * Counted per LAYER, not per binding — a layer bound to two of the Set's
 * Tokens (its fill and its stroke, say) is one layer. A layer is identified by
 * page and node id, since ids are only unique within a page.
 */
export function boundLayerCountForSet(
  setId: string,
  { sets, statuses, participating, usage }: SetDeletionContext,
): number {
  const winners = participating.get(setId);
  if (winners === undefined) return 0;

  const definedElsewhere = new Set<string>();
  for (const [otherId, other] of sets) {
    if (otherId === setId || statuses.get(otherId) === 'disabled') continue;
    for (const token of other.tokens.values()) definedElsewhere.add(token.path);
  }

  const layers = new Set<string>();
  for (const token of winners.tokens.values()) {
    if (definedElsewhere.has(token.path)) continue;
    for (const location of usage.get(token.path)?.nodes ?? []) {
      if (location.node === undefined) continue;
      layers.add(`${location.node.pageId}\u0000${location.node.nodeId}`);
    }
  }
  return layers.size;
}
