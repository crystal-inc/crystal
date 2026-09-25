import type { BaseNode } from '@repo/engine/nodes';
import type { ActionSpaceInput } from '../actionSpaceTypes';
import { rankContextReferences } from '../contextEvidence';
import type { ReferenceStanding, StandingLookup } from './outcomeOptions';

export const TOP_REFERENCES = 24;
const CONTAINER_SOURCES = 8;

export type VocabularyCache = Map<string, Set<string>>;

export interface RelevantReferences {
  readonly nodes: readonly BaseNode[];
  readonly insertionSources: readonly BaseNode[];
  readonly standing: StandingLookup;
}

/** The references worth offering for ONE target, closest first. The target's
 * parent is always kept: alignment to it must not depend on name similarity.
 * The target is also its own first insertion source, because a series
 * continues from a single item. */
export function relevantReferences(
  input: ActionSpaceInput,
  targetId: string,
  available: readonly BaseNode[],
  vocabulary?: VocabularyCache,
): RelevantReferences {
  const graph = input.page.sceneGraph;
  const byId = new Map(available.map((node) => [node.id, node]));
  const focus = input.entries.get(targetId);
  const target = graph.getNode(targetId);
  const ranked = focus
    ? rankContextReferences(input.entries, focus, vocabulary).flatMap((entry) => {
        const node = byId.get(entry.id);
        return node ? [node] : [];
      })
    : available.filter((node) => node.id !== targetId);
  const nodes = ranked.slice(0, TOP_REFERENCES);
  const parent = target?.parentId ? byId.get(target.parentId) : undefined;
  if (parent && !nodes.includes(parent)) {
    if (nodes.length === TOP_REFERENCES) nodes.pop();
    nodes.push(parent);
  }
  const standings = new Map<string, ReferenceStanding>(
    nodes.map((node, rank) => [
      node.id,
      { rank, sibling: !!target && node.parentId === target.parentId },
    ]),
  );
  const self = byId.get(targetId);
  if (self) standings.set(targetId, { rank: 0, sibling: false });
  const insertionSources = self ? [self, ...nodes] : [...nodes];
  const seen = new Set(nodes.map((node) => node.id));
  if (self) seen.add(targetId);
  let containers = 0;
  for (const node of nodes) {
    if (containers === CONTAINER_SOURCES) break;
    const childIds = graph.getChildIds(node.id);
    if (!childIds.length) continue;
    containers++;
    for (const childId of childIds) {
      const child = byId.get(childId);
      if (!child || seen.has(childId) || childId === targetId) continue;
      seen.add(childId);
      insertionSources.push(child);
      // A container child inherits the container's rank but never its
      // sibling status — a nephew of the target is not a sibling.
      standings.set(childId, { rank: standings.get(node.id)!.rank, sibling: false });
    }
  }
  return { nodes, insertionSources, standing: (id) => standings.get(id) };
}
