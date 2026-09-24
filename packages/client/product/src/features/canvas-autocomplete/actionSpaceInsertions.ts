import { canAcceptChildInGraph, type BaseNode } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import type { CanvasInsertion } from './continuation';
import { hasDrivenContinuationProperty } from './properties';
import { styleValueKey } from './styleProperties';
import {
  actionNodeEditable,
  actionRevision,
  type ActionHead,
  type ActionOption,
  type ActionSpaceInput,
} from './actionSpaceTypes';

const MAX_SUBTREE_NODES = 128;
interface PlacementEvidence {
  readonly children: Map<string | null, BaseNode[]>;
  readonly subtrees: Map<string, Map<string | null, BaseNode[] | null>>;
  readonly content: WeakMap<readonly BaseNode[], string>;
}
type Placement =
  | { readonly kind: 'right' | 'below'; readonly gap: number | 'existing' }
  | { readonly kind: 'inside' | 'source-position' };
const placements: readonly Placement[] = [
  { kind: 'inside' },
  { kind: 'source-position' },
  { kind: 'right', gap: 'existing' },
  { kind: 'below', gap: 'existing' },
  ...[0, 8, 16, 24, 32].flatMap((gap) => [
    { kind: 'right' as const, gap },
    { kind: 'below' as const, gap },
  ]),
];
const axisAligned = (node: BaseNode) =>
  !node.components.transform.rotation &&
  !node.components.transform.skew &&
  !node.components.transform.flipHorizontal;
function children(
  input: ActionSpaceInput,
  parentId: string | null,
  evidence?: PlacementEvidence,
): BaseNode[] {
  const cached = evidence?.children.get(parentId);
  if (cached) return cached;
  const graph = input.page.sceneGraph;
  const result = graph.getChildIds(parentId).flatMap((id) => {
    const node = graph.getNode(id);
    return node ? [node] : [];
  });
  evidence?.children.set(parentId, result);
  return result;
}
function editable(input: ActionSpaceInput, node: BaseNode) {
  return (
    actionNodeEditable(node) &&
    input.page.sceneGraph.getAncestors(node.id).every(actionNodeEditable)
  );
}
function subtree(
  input: ActionSpaceInput,
  source: BaseNode,
  parentId: string | null,
  evidence?: PlacementEvidence,
): BaseNode[] | null {
  let destinations = evidence?.subtrees.get(source.id);
  if (destinations?.has(parentId)) return destinations.get(parentId)!;
  const nodes = collectSubtree(input, source, parentId);
  if (evidence) {
    if (!destinations)
      evidence.subtrees.set(source.id, (destinations = new Map()));
    destinations.set(parentId, nodes);
  }
  return nodes;
}
function collectSubtree(
  input: ActionSpaceInput,
  source: BaseNode,
  parentId: string | null,
): BaseNode[] | null {
  const nodes: BaseNode[] = [];
  const pending = [source];
  while (pending.length) {
    const node = pending.pop()!;
    if (
      nodes.length >= MAX_SUBTREE_NODES ||
      !actionNodeEditable(node) ||
      (parentId !== source.parentId &&
        Object.keys(node.components.valueSources?.sources ?? {}).length)
    )
      return null;
    const t = node.components.transform;
    if (
      ![t.x, t.y, t.width, t.height, t.rotation].every(Number.isFinite) ||
      t.width < 0 ||
      t.height < 0
    )
      return null;
    nodes.push(node);
    const children = input.page.sceneGraph.getChildIds(node.id);
    if (nodes.length + pending.length + children.length > MAX_SUBTREE_NODES)
      return null;
    for (let i = children.length - 1; i >= 0; i--) {
      const child = input.page.sceneGraph.getNode(children[i]!);
      if (child) pending.push(child);
    }
  }
  return nodes;
}

/** Compare the actual copied content, ignoring collection identities and the
 * root's original location. Overlap alone is legal (text over a background). */
function contentKey(
  nodes: readonly BaseNode[],
  evidence?: PlacementEvidence,
): string {
  const cached = evidence?.content.get(nodes);
  if (cached) return cached;
  const key = styleValueKey(
    nodes.map((node, index) => ({
      type: node.type,
      parent: index
        ? nodes.findIndex((parent) => parent.id === node.parentId)
        : null,
      components: {
        ...node.components,
        transform: index
          ? node.components.transform
          : { ...node.components.transform, x: 0, y: 0 },
      },
    })),
  );
  evidence?.content.set(nodes, key);
  return key;
}
function resolvePlacement(
  input: ActionSpaceInput,
  targetId: string,
  sourceId: string,
  placement: Placement,
  evidence?: PlacementEvidence,
) {
  const graph = input.page.sceneGraph;
  if (
    !input.selectedIds.includes(targetId) &&
    !graph
      .getAncestors(targetId)
      .some((node) => input.selectedIds.includes(node.id))
  )
    return null;
  const target = graph.getNode(targetId),
    source = graph.getNode(sourceId);
  if (
    !target ||
    !source ||
    !editable(input, target) ||
    !editable(input, source) ||
    !axisAligned(source) ||
    ![target, ...graph.getAncestors(targetId)].every(axisAligned) ||
    hasDrivenContinuationProperty(source, 'x') ||
    hasDrivenContinuationProperty(source, 'y')
  )
    return null;
  const inside =
    placement.kind === 'inside' || placement.kind === 'source-position';
  const parentId = inside ? targetId : target.parentId;
  const parent = parentId ? graph.getNode(parentId) : undefined;
  if (
    (parentId && !parent) ||
    parent?.components.children?.flexLayout ||
    (parent &&
      (!canAcceptChildInGraph(graph, parent, source) ||
        !editable(input, parent)))
  )
    return null;
  const t = target.components.transform,
    s = source.components.transform;
  let x = 0,
    y = 0;
  if (placement.kind === 'source-position') {
    const sourceParent = graph.getParent(sourceId);
    if (!sourceParent || !axisAligned(sourceParent)) return null;
    const p = sourceParent.components.transform;
    x = s.x > p.width / 2 ? s.x + t.width - p.width : s.x;
    y = s.y > p.height / 2 ? s.y + t.height - p.height : s.y;
  } else if (placement.kind === 'right' || placement.kind === 'below') {
    const axis = placement.kind === 'right' ? 'x' : 'y';
    const cross = axis === 'x' ? 'y' : 'x';
    const size = axis === 'x' ? 'width' : 'height';
    let gap = placement.gap;
    if (gap === 'existing') {
      const previous = children(input, target.parentId, evidence)
        .filter(
          (node) =>
            node.id !== targetId &&
            axisAligned(node) &&
            node.components.appearance.visible &&
            node.components.transform[axis] + node.components.transform[size] <=
              t[axis] &&
            Math.abs(node.components.transform[cross] - t[cross]) <= 1,
        )
        .sort(
          (a, b) => b.components.transform[axis] - a.components.transform[axis],
        )[0];
      if (!previous) return null;
      gap =
        t[axis] -
        previous.components.transform[axis] -
        previous.components.transform[size];
    }
    x = placement.kind === 'right' ? t.x + t.width + gap : t.x;
    y = placement.kind === 'below' ? t.y + t.height + gap : t.y;
  }
  if (
    ![x, y, s.width, s.height].every(
      (v) => Number.isFinite(v) && Math.abs(v) <= 1_000_000,
    ) ||
    s.width <= 0 ||
    s.height <= 0
  )
    return null;
  if (
    parent &&
    parent.type !== 'group' &&
    (x < 0 ||
      y < 0 ||
      x + s.width > parent.components.transform.width ||
      y + s.height > parent.components.transform.height)
  )
    return null;
  const originals = subtree(input, source, parentId, evidence);
  if (!originals) return null;
  const siblings = children(input, parentId, evidence);
  let sourceKey: string | undefined;
  const overlaps: BaseNode[] = [];
  for (const node of siblings) {
    if (!node.components.appearance.visible) continue;
    const r = node.components.transform;
    if (
      x < r.x + r.width &&
      x + s.width > r.x &&
      y < r.y + r.height &&
      y + s.height > r.y
    )
      overlaps.push(node);
    if (
      node.type !== source.type ||
      !axisAligned(node) ||
      Math.abs(x - r.x) > 0.001 ||
      Math.abs(y - r.y) > 0.001 ||
      Math.abs(s.width - r.width) > 0.001 ||
      Math.abs(s.height - r.height) > 0.001
    )
      continue;
    const existing = subtree(input, node, parentId, evidence);
    if (
      existing &&
      contentKey(existing, evidence) ===
        (sourceKey ??= contentKey(originals, evidence))
    )
      return null;
  }
  // Every copied parent/child edge still has to be an admissible insertion.
  if (
    originals.some((node) => {
      if (node.id === sourceId || !node.parentId) return false;
      const originalParent = graph.getNode(node.parentId);
      return (
        !originalParent || !canAcceptChildInGraph(graph, originalParent, node)
      );
    })
  )
    return null;
  const key = `${targetId}:insert:${sourceId}:${parentId}:${x}:${y}`;
  if (
    input.dismissed.has(key) ||
    input.protectedProperties.has(`${targetId}:insert`)
  )
    return null;
  return { source, parentId, x, y, originals, key, overlaps };
}
function compileInsertion(
  input: ActionSpaceInput,
  targetId: string,
  sourceId: string,
  placement: Placement,
  id: string,
): CanvasInsertion | null {
  const resolved = resolvePlacement(input, targetId, sourceId, placement);
  if (!resolved) return null;
  const nodes = deepCloneSubtree(
    {
      getNode: (nodeId) => input.page.sceneGraph.getNode(nodeId),
      getDescendants: () => resolved.originals.slice(1),
    },
    sourceId,
    'independent',
  );
  const root = nodes[0];
  if (!root) return null;
  root.parentId = resolved.parentId;
  Object.assign(root.components.transform, { x: resolved.x, y: resolved.y });
  const label = `Add “${resolved.source.name.slice(0, 80)}”`;
  const explanation = `${placement.kind} of “${input.page.sceneGraph.getNode(targetId)?.name.slice(0, 80)}”; preserve the template's ${nodes.length} nodes and content`;
  return {
    kind: 'insert',
    id,
    pageId: input.page.id,
    revision: actionRevision(input),
    targetIds: [targetId],
    evidenceIds: [sourceId],
    dismissKey: resolved.key,
    nodes,
    label,
    explanation,
    description: `${label}. ${explanation}.`,
    context: '',
    selectionMode: 'contextual',
  };
}

export function insertionActionHeads(
  input: ActionSpaceInput,
  targetId: string,
  references: readonly BaseNode[],
): ActionHead[] {
  const target = input.page.sceneGraph.getNode(targetId);
  if (!target) return [];
  const t = target.components.transform;
  const insideOptions: ActionOption[] = [];
  const besideOptions: ActionOption[] = [];
  // Reuse read-only evidence while enumerating this synchronous catalog only.
  // Compilation/rebase always resolves afresh against the current document.
  const evidence: PlacementEvidence = {
    children: new Map(),
    subtrees: new Map(),
    content: new WeakMap(),
  };
  // Enumerate placements across all sources before offering a second placement of one source.
  for (const [placementIndex, placement] of placements.entries())
    for (const [sourceIndex, source] of references.entries()) {
      const inside =
        placement.kind === 'inside' || placement.kind === 'source-position';
      // A series continues from a single item by copying it beside itself;
      // nesting an element in its own copy is never a completion.
      if (inside && source.id === targetId) continue;
      const resolved = resolvePlacement(
        input,
        targetId,
        source.id,
        placement,
        evidence,
      );
      if (!resolved) continue;
      const parent = resolved.parentId
        ? input.page.sceneGraph.getNode(resolved.parentId)
        : undefined;
      const destination = parent
        ? `parent “${parent.name.slice(0, 60)}” [${parent.id.slice(0, 80)}]`
        : 'the page root';
      const content = input.entries
        .get(source.id)
        ?.text.join(' / ')
        .slice(0, 100);
      // The wire text always names the RESOLVED gap, not the placement's own
      // request — an 'existing' gap is a real number once resolved, and
      // stating it lets an equal explicit-gap outcome merge into truthful text.
      let gapFragment = '';
      if (placement.kind === 'right' || placement.kind === 'below') {
        const resolvedGap =
          Math.round(
            (placement.kind === 'right'
              ? resolved.x - (t.x + t.width)
              : resolved.y - (t.y + t.height)) * 1000,
          ) / 1000;
        gapFragment = ` (${resolvedGap}px gap)${placement.gap === 'existing' ? ' matching existing spacing' : ''}`;
      }
      const options = inside ? insideOptions : besideOptions;
      options.push({
        id: `r${sourceIndex}_p${placementIndex}`,
        description:
          `${source.name.slice(0, 80)} · ${placement.kind}${gapFragment}; copy ${source.type} [${source.id.slice(0, 80)}], ${resolved.originals.length} nodes, as ${inside ? 'a nested child' : 'a sibling of the target'} in ${destination}; parent-local position ${resolved.x},${resolved.y}; added above existing siblings${
            resolved.overlaps.length
              ? `; overlaps ${resolved.overlaps.length} layers: ${resolved.overlaps
                  .slice(0, 3)
                  .map((node) => node.name.slice(0, 25))
                  .join(', ')}`
              : ''
          }${content ? `; example content: ${content}` : ''}`.slice(0, 600),
        outcomeKey: `${contentKey(resolved.originals, evidence)}:${resolved.parentId}:${resolved.x}:${resolved.y}`,
        evidenceIds: [source.id],
        compile: (id) =>
          compileInsertion(input, targetId, source.id, placement, id),
      });
    }
  const heads: ActionHead[] = [];
  if (insideOptions.length)
    heads.push({
      targetId,
      operation: 'insert:inside',
      options: insideOptions,
    });
  if (besideOptions.length)
    heads.push({
      targetId,
      operation: 'insert:beside',
      options: besideOptions,
    });
  return heads;
}
