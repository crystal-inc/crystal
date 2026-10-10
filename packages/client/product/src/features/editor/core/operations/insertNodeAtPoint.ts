import type {
  InsertNodeAtPointInput,
  OperationResult,
} from '@repo/workspace/operations';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import type { NodeId } from '@repo/engine/nodes';
import {
  createNode,
  parseFinitePoint,
  parseNodeTransformGeometry,
} from '@repo/engine/nodes';
import { insertAtWorldPoint } from '@repo/engine/operations';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  materializeSceneGeometry,
  type SceneGeometryProjection,
} from '@repo/renderer';

/**
 * Internal logic for insertNodeAtPoint — pure work, no atomic boundary.
 * Use `insertNodeAtPoint` (without underscore) from external callers.
 */
async function _insertNodeAtPoint(
  input: InsertNodeAtPointInput,
  context?: WorkspaceSceneContext,
  projection?: SceneGeometryProjection,
  namePolicy: 'authored' | 'automatic' = 'authored',
): Promise<OperationResult<{ nodeId: NodeId }>> {
  const point = parseFinitePoint(input, { x: 'worldX', y: 'worldY' });
  if (!point.ok) return { ok: false, error: point.error };

  const geometry = parseNodeTransformGeometry(input, 'insert-at-point');
  if (!geometry.ok) return { ok: false, error: geometry.error };

  const graph = context?.graph ?? requireGraph();
  // Realize the input spec into a fresh `BaseNode` (assigns an id, applies
  // type defaults). Carry the transient `_children` field if the caller
  // pre-built a parser-emitted subtree (SVG import).
  const { node: inputNode, componentOverrides, transform } = geometry.value;
  const realized = createNode(inputNode.type, {
    ...componentOverrides,
    transform: {
      x: point.value.x,
      y: point.value.y,
      ...transform,
    },
  });
  if (inputNode.name !== undefined) realized.name = inputNode.name;
  const transient = (inputNode as { _children?: unknown })._children;
  if (transient) (realized as { _children?: unknown })._children = transient;

  const nodeId = insertAtWorldPoint(
    graph,
    realized,
    point.value.x,
    point.value.y,
    { preserveName: namePolicy === 'authored' && inputNode.name !== undefined },
  );
  materializeSceneGeometry(
    graph,
    [nodeId],
    projection ?? context?.geometryProjection,
  );
  return { ok: true, data: { nodeId: nodeId as NodeId } };
}

/**
 * Coord-based insertion. Finds the frame under (worldX, worldY) and inserts
 * inside it (or at root if no frame found). Adjusts the node's position by
 * the parent frame's world offset so coordinates stay correct. Attaches any
 * transient `_children` subtree (e.g. from SVG parse) and runs the
 * post-place absorb step.
 *
 * Surface op — callable from UI flows (drag-and-drop, click-to-create,
 * paste-at-cursor) and from the AI bridge (e.g. AI-driven inserts at a
 * specific world point).
 */
export async function insertNodeAtPoint(
  input: InsertNodeAtPointInput,
  context?: WorkspaceSceneContext,
  projection?: SceneGeometryProjection,
  namePolicy: 'authored' | 'automatic' = 'authored',
): Promise<OperationResult<{ nodeId: NodeId }>> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  try {
    return await runWorkspaceAction(
      doc,
      'Insert node',
      () => _insertNodeAtPoint(input, context, projection, namePolicy),
      context?.captureSelection,
    );
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'insert-at-point-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}
