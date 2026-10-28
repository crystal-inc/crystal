import { getSelectionConfig, type BaseNode } from '@repo/engine/nodes';
import {
  collectTopLevelSceneTargets,
  findClickTarget,
  isRootSelectionContainer,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';

const DEFAULT_SELECTION: ReadonlySet<string> = new Set();

/** Marquee always starts at default depth, independently of prior or preview selection. */
export function getMarqueeSelectionMode(
  graph: SceneGraphLike,
  node: BaseNode,
): 'overlap' | 'enclosure' | null {
  if (isRootSelectionContainer(graph, node))
    return graph.getChildIds(node.id).length > 0 ? 'enclosure' : 'overlap';
  return findClickTarget(graph, node.id, DEFAULT_SELECTION) === node.id
    ? 'overlap'
    : null;
}

/** Apply whole-container preference only after ordinary, order-independent marquee hits. */
export function preferWholeMarqueeContainers(
  graph: SceneGraphLike,
  selected: SceneTarget[],
  candidateIds: readonly string[],
  overlaps: (id: string) => boolean,
  selectionMode: (node: BaseNode) => ReturnType<typeof getMarqueeSelectionMode>,
): SceneTarget[] {
  let hasWholeContainer = false;
  const containers = new Set<string>();
  for (const target of selected) {
    const node =
      target.kind === 'node' ? graph.getNode(target.nodeId) : undefined;
    if (!node || !getSelectionConfig(node).prefersWholeMarqueeSelection)
      continue;
    containers.add(node.id);
    // Only default-depth workspaces drive whole-container preference. Child
    // frames and variants stay ordinary hits, even when every sibling is hit.
    hasWholeContainer ||= isRootSelectionContainer(graph, node);
  }
  if (!hasWholeContainer) return selected;

  const preferred = [...selected];
  for (const id of candidateIds) {
    if (containers.has(id)) continue;
    const node = graph.getNode(id);
    if (
      node &&
      getSelectionConfig(node).prefersWholeMarqueeSelection &&
      selectionMode(node) !== null &&
      overlaps(id)
    ) {
      containers.add(id);
      preferred.push({ kind: 'node', nodeId: id });
    }
  }
  return preferred.length === selected.length
    ? selected
    : collectTopLevelSceneTargets(graph, preferred, () => true);
}
