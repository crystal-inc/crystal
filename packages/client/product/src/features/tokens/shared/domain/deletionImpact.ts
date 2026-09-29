import type { MaterializedTokenSet, UsageInfo } from '@repo/engine/tokens';

/**
 * Layers whose binding breaks when a Set is deleted: those bound to a path
 * this Set currently WINS. A shadowed path keeps resolving elsewhere.
 *
 * Counted per LAYER, not per binding — a layer bound to two of the Set's
 * Tokens (its fill and its stroke, say) is one layer. A layer is identified by
 * page and node id, since ids are only unique within a page.
 */
export function boundLayerCountForSet(
  setId: string,
  participating: ReadonlyMap<string, MaterializedTokenSet>,
  usage: ReadonlyMap<string, UsageInfo>,
): number {
  const winners = participating.get(setId);
  if (winners === undefined) return 0;
  const layers = new Set<string>();
  for (const token of winners.tokens.values()) {
    for (const location of usage.get(token.path)?.nodes ?? []) {
      if (location.node === undefined) continue;
      layers.add(`${location.node.pageId}\u0000${location.node.nodeId}`);
    }
  }
  return layers.size;
}
