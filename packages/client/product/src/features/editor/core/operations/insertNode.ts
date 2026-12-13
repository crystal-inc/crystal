import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';
import type {
  InsertNodeInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { NodeId } from '@repo/engine/nodes';
import {
  canAcceptChildInGraph,
  createNode,
  nodeNameProblem,
  parseNodeTransformGeometry,
} from '@repo/engine/nodes';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  assignNumberedNodeNames,
  maybeAbsorbAfterPlace,
} from '@repo/engine/operations';
import { materializeSceneGeometry } from '@repo/renderer';

/**
 * Internal logic for insertNode: pure work, no atomic boundary.
 * Use `insertNode` (without underscore) from external callers.
 */
export async function _insertNode(
  input: InsertNodeInput,
): Promise<OperationResult<{ nodeId: NodeId }>> {
  const geometry = parseNodeTransformGeometry(input, 'complete');
  if (!geometry.ok) return { ok: false, error: geometry.error };

  const scene = useSceneStore.getState();
  const { node: inputNode, componentOverrides, transform } = geometry.value;
  const nameProblem =
    inputNode.name === undefined ? null : nodeNameProblem(inputNode.name);
  if (nameProblem)
    return {
      ok: false,
      error: { code: 'insert-failed', message: nameProblem },
    };
  const node = createNode(inputNode.type, {
    ...componentOverrides,
    transform,
  });
  if (inputNode.name !== undefined) node.name = inputNode.name;
  if (inputNode.id) node.id = inputNode.id;
  // `parentId` arrives from the caller and `SceneGraph.addNode` writes it unchecked.
  // This operation is on the plugin surface, so without this the sandbox could
  // create a node inside a read-only instance or park a section under a plain
  // frame, and nothing downstream would report it.
  if (input.parentId != null) {
    const graph = requireGraph();
    const parent = graph.getNode(input.parentId);
    if (!parent) {
      return {
        ok: false,
        error: {
          code: 'insert-failed',
          message: `Parent ${input.parentId} not found`,
        },
      };
    }
    if (!canAcceptChildInGraph(graph, parent, node)) {
      return {
        ok: false,
        error: {
          code: 'insert-failed',
          message: `${parent.type} ${input.parentId} cannot accept ${node.type}`,
        },
      };
    }
  }
  if (inputNode.name === undefined)
    assignNumberedNodeNames(requireGraph(), [node]);
  scene.addNode(node, input.parentId ?? undefined, input.index);
  const graph = requireGraph();
  maybeAbsorbAfterPlace(graph, node.id);
  materializeSceneGeometry(graph, [node.id]);
  return { ok: true, data: { nodeId: node.id as NodeId } };
}

/**
 * Canonical insertNode: explicit typed input, OperationResult envelope.
 * Reads no app state (no coord-based parent finding). For drag/click flows
 * that need coord-based parent finding, use
 * `core/operations/insertNodeAtPoint`.
 */
export async function insertNode(
  input: InsertNodeInput,
  context?: WorkspaceOperationContext,
): Promise<OperationResult<{ nodeId: NodeId }>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  try {
    return await executeOperationAction(
      doc,
      'Insert node',
      () => _insertNode(input),
      context,
    );
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'insert-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}
