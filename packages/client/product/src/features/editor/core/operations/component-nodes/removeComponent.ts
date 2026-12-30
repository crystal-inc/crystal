import type { OperationResult } from '@repo/workspace/operations';
import type { WorkspaceDoc } from '@repo/workspace';
import { hasComponent, type BaseNode, type NodeId } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { unwrapContainer } from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';

/** The component set a node belongs to as the set itself or one of its
 *  variants, or null when the node is no component. */
function owningComponentSet(
  graph: Pick<SceneGraph, 'getNode' | 'getParent'>,
  node: BaseNode,
): BaseNode | null {
  if (hasComponent(node, 'componentSet')) return node;
  if (!hasComponent(node, 'componentVariant')) return null;
  const parent = graph.getParent(node.id);
  return parent && hasComponent(parent, 'componentSet') ? parent : null;
}

/**
 * How many instances render the component `nodeId` belongs to, on any page:
 * `null` when the node is no component. Removing a component is refused while
 * this is above zero: its instances would be left without a source.
 */
export function componentInstanceCount(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  nodeId: string,
): number | null {
  const node = graph.getNode(nodeId);
  const set = node ? owningComponentSet(graph, node) : null;
  if (!set) return null;
  const pageId = findScenePage(doc, graph)?.id;
  if (!pageId) return null;
  return doc.componentIndex.getInstances({ pageId, nodeId: set.id }).length;
}

/**
 * Undo `createComponent`: the set dissolves, each variant becomes an ordinary
 * frame where it stood (a lone variant under the set's name), and the markers
 * that only mean something inside a component go with it (variant, layer
 * identity, property definitions and references). Pure work, no atomic
 * boundary: `removeComponent` owns that.
 */
function _removeComponent(
  doc: WorkspaceDoc,
  nodeId: NodeId,
  graph: SceneGraph = requireGraph(),
): OperationResult<{ nodeIds: NodeId[] }> {
  const node = graph.getNode(nodeId);
  const set = node ? owningComponentSet(graph, node) : null;
  if (!set) {
    return {
      ok: false,
      error: { code: 'not-component', message: 'node is not a component' },
    };
  }
  const instances = componentInstanceCount(doc, graph, set.id) ?? 0;
  if (instances > 0) {
    return {
      ok: false,
      error: {
        code: 'has-instances',
        message: `component still has ${instances} instance(s)`,
      },
    };
  }

  const variantIds = [...graph.getChildIds(set.id)] as NodeId[];
  graph.batchUpdate(() => {
    for (const variantId of variantIds) {
      graph.removeComponent(variantId, 'componentVariant');
      for (const id of [
        variantId,
        ...graph.getDescendants(variantId).map((d) => d.id),
      ]) {
        const current = graph.getNode(id);
        if (!current) continue;
        if (hasComponent(current, 'componentLayer'))
          graph.removeComponent(id, 'componentLayer');
        if (hasComponent(current, 'componentPropertyRefs'))
          graph.removeComponent(id, 'componentPropertyRefs');
      }
    }
  });
  graph.removeComponent(set.id, 'componentSet');
  if (hasComponent(set, 'componentPropertyDefs'))
    graph.removeComponent(set.id, 'componentPropertyDefs');

  // `createComponent` moved the element's name onto the set and called the
  // variant 'Default'; a lone variant takes that name back. Several variants
  // keep their own names, which tell them apart.
  if (variantIds.length === 1)
    graph.updateNode(variantIds[0]!, { name: set.name });

  // The set is now a plain frame: promote its former variants in place.
  // A refusal here (the set's parent rejects a frame) must not leave half a
  // component behind, so it throws and the workspace action rolls back.
  const promoted = unwrapContainer(graph, set.id);
  if (promoted === null) {
    throw new Error('could not move the variants out of the component set');
  }
  return { ok: true, data: { nodeIds: promoted as NodeId[] } };
}

export async function removeComponent(
  input: {
    nodeId: NodeId;
  },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ nodeIds: NodeId[] }>> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  try {
    return await runWorkspaceAction(doc, 'Remove component', () =>
      _removeComponent(doc, input.nodeId, context?.graph),
    );
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'remove-component-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}
