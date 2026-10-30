import {
  componentIndexChangeInstances,
  isComponentIndexChangeSource,
} from '@repo/engine/scene';
import { geometryRootOf } from './dependencyGraph';
import { geometryValueEqual, graphGeometryRead } from './readPlan';
import type { NodeComponents } from '@repo/engine/nodes';
import type {
  LocalSceneComponentPatch,
  SceneChangeFact,
  SceneGraphLike,
  ComponentIndexReader,
  SceneGraphCausalSubscription,
} from '@repo/engine/scene';
import {
  canonicalTransformWriteFacts,
  geometryFactInputs,
} from './causalGeometry';

/** Use the committed geometry-input vocabulary for sparse authored previews too. */
export function editGeometryInputIds(
  graph: SceneGraphLike,
  patches: ReadonlyMap<string, LocalSceneComponentPatch>,
): string[] {
  const invalidated: string[] = [];
  for (const [nodeId, patch] of patches) {
    const node = graph.getNode(nodeId);
    if (!node) continue;
    const facts: SceneChangeFact[] = [];
    if (patch.transform) {
      facts.push(
        ...canonicalTransformWriteFacts(node, {
          id: nodeId,
          components: {
            transform: { ...node.components.transform, ...patch.transform },
          },
        }),
      );
    }
    for (const component of Object.keys(patch) as (keyof NodeComponents)[]) {
      if (component === 'transform') continue;
      const value = patch[component];
      const previous = node.components[component];
      if (
        Object.is(value, previous) ||
        (component !== 'text' && geometryValueEqual(value, previous))
      )
        continue;
      // An instance source/property switch can change geometry without a
      // concrete transform patch. Resolve it through the same occurrence read.
      if (component === 'instance' || component === 'instanceOverrides') {
        facts.push({ kind: 'node', nodeId, change: 'replaced' });
      } else if (component === 'strokes') {
        facts.push({
          kind: 'collection',
          nodeId,
          collection: 'strokes',
          replaced: true,
        });
      } else {
        facts.push({
          kind: 'field',
          nodeId,
          component,
          field: null,
          replaced: true,
        });
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          for (const [field, fieldValue] of Object.entries(value)) {
            if (
              Object.is(
                fieldValue,
                (previous as Record<string, unknown> | undefined)?.[field],
              )
            )
              continue;
            facts.push(
              component === 'text' && field === 'doc'
                ? {
                    kind: 'textBody',
                    nodeId,
                    replaced: true,
                    content: true,
                    formats: [],
                  }
                : { kind: 'field', nodeId, component, field, replaced: true },
            );
          }
        }
      }
    }
    const labels = facts.flatMap((fact) => geometryFactInputs(fact).labels);
    // A root's pose changes world placement, not its descendants' local layout.
    // As with canvas rotation, only size/layout edits need a subtree projection.
    if (
      node.parentId === null &&
      labels.every(
        (label) =>
          label === 'transform.x' ||
          label === 'transform.y' ||
          label === 'transform.basis',
      )
    )
      continue;
    if (labels.length > 0) invalidated.push(nodeId);
  }
  return invalidated;
}

/** Canonical changes only revisit the active edit's source/derived layout trees. */
export function editGeometryChangesAffect(
  graph: SceneGraphLike,
  affectedIds: Iterable<string>,
  dirtyIds: ReadonlySet<string>,
): boolean {
  const ids = new Set(affectedIds);
  for (const id of dirtyIds) if (ids.has(id)) return true;
  const read = graphGeometryRead(graph);
  const roots = new Set<string>();
  for (const id of ids) {
    const root = geometryRootOf(read, id);
    if (root !== undefined) roots.add(root);
  }
  for (const id of dirtyIds) {
    const root = geometryRootOf(read, id);
    if (root !== undefined && roots.has(root)) return true;
  }
  return false;
}

/** One owner-scoped source feed for preview geometry, including foreign sources. */
export function observeEditGeometryChanges(
  read: {
    readonly pageId: string;
    readonly graph: SceneGraphLike;
    readonly components: ComponentIndexReader;
  },
  getAffectedIds: () => Iterable<string>,
  onChange: () => void,
  hasUnindexedInstances: () => boolean = () => false,
): () => void {
  const { pageId, graph, components } = read;
  let active = true;
  const changed = (dirtyIds: ReadonlySet<string>) => {
    if (active && editGeometryChangesAffect(graph, getAffectedIds(), dirtyIds))
      onChange();
  };
  const causal = graph as SceneGraphLike &
    Partial<SceneGraphCausalSubscription>;
  const stopGraph = causal.subscribeAll?.(changed, { causal: true });
  const stopComponents = isComponentIndexChangeSource(components)
    ? components.subscribeComponentIndex((change) => {
        if (!active) return;
        // Temporary occurrences have no canonical reverse-index membership.
        if (hasUnindexedInstances()) {
          onChange();
          return;
        }
        const dirtyIds = new Set(
          componentIndexChangeInstances(components, change)
            .filter((instance) => instance.pageId === pageId)
            .map((instance) => instance.nodeId),
        );
        if (dirtyIds.size > 0) changed(dirtyIds);
      })
    : undefined;
  return () => {
    active = false;
    stopGraph?.();
    stopComponents?.();
  };
}
