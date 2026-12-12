import {
  getSelectionConfig,
  isInertContainer,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  collectTopLevelSceneTargets,
  findClickTarget,
  isRootSelectionContainer,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';

const DEFAULT_SELECTION: ReadonlySet<string> = new Set();

/**
 * A lock on a layer, or on any layer around it, keeps the canvas from picking
 * it: neither a click (`hitTest`'s `'pass-through'`) nor a marquee takes it.
 * It stays selectable from the Layers panel.
 */
export function isLockedOnCanvas(
  graph: SceneGraphLike,
  node: BaseNode,
): boolean {
  for (
    let current: BaseNode | undefined = node;
    current;
    current = current.parentId ? graph.getNode(current.parentId) : undefined
  )
    if (current.components.appearance.locked) return true;
  return false;
}

/**
 * An ordinary marquee starts at default depth, independently of prior or
 * preview selection; a deep (Cmd/Ctrl) marquee uses `collectDeepestMarqueeHits`.
 * `null` for a layer the marquee never takes, including a locked one.
 */
export function getMarqueeSelectionMode(
  graph: SceneGraphLike,
  node: BaseNode,
): 'overlap' | 'enclosure' | null {
  if (isLockedOnCanvas(graph, node)) return null;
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

/** Visible and unlocked all the way up: what a deep marquee may pick. */
function isDeepMarqueeSelectable(
  graph: SceneGraphLike,
  node: BaseNode,
): boolean {
  if (isInertContainer(node) || isLockedOnCanvas(graph, node)) return false;
  for (
    let current: BaseNode | undefined = node;
    current;
    current = current.parentId ? graph.getNode(current.parentId) : undefined
  )
    if (!current.components.appearance.visible) return false;
  return true;
}

/**
 * Deep (Cmd/Ctrl) marquee, as in Figma: the deepest selectable layers the
 * rectangle hits, at any depth. A container is taken only when none of its
 * descendants is hit, so touching just its background still selects it. A
 * root workspace with children keeps its enclosure rule (`encloses`); every
 * other layer is hit by `overlaps`.
 */
export function collectDeepestMarqueeHits(
  graph: SceneGraphLike,
  candidateIds: readonly string[],
  hits: (node: BaseNode, mode: 'overlap' | 'enclosure') => boolean,
): SceneTarget[] {
  const hit: BaseNode[] = [];
  const seen = new Set<string>();
  for (const id of candidateIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const node = graph.getNode(id);
    if (!node || !isDeepMarqueeSelectable(graph, node)) continue;
    const mode =
      isRootSelectionContainer(graph, node) &&
      graph.getChildIds(node.id).length > 0
        ? 'enclosure'
        : 'overlap';
    if (hits(node, mode)) hit.push(node);
  }
  const covered = new Set<string>();
  for (const node of hit) {
    for (
      let parentId = node.parentId;
      parentId !== null && !covered.has(parentId);
      parentId = graph.getNode(parentId)?.parentId ?? null
    )
      covered.add(parentId);
  }
  return hit
    .filter((node) => !covered.has(node.id))
    .map((node) => ({ kind: 'node', nodeId: node.id }));
}
