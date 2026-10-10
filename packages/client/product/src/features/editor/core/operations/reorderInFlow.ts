import type { OperationResult } from '@repo/workspace/operations';
import {
  componentFieldTarget,
  resolveEditDecision,
  type BaseNode,
  type NodeId,
} from '@repo/engine/nodes';
import {
  getNodeAutoLayout,
  isCurrentFlexFlowChild,
  type FlexDirection,
} from '@repo/engine/layout';
import { nodeSceneTarget, type SceneGraphLike } from '@repo/engine/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { requireGraph } from '@/features/editor/core/stores/scene';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { _moveSelection } from './moveSelection';
import type { NudgeDirection } from './nudgeTargets';

const MOVE_PROPERTY = componentFieldTarget('transform', ['x']);

/** Which way one arrow press walks a flow, or `null` when it is off-axis. */
export type FlowStep = 'earlier' | 'later';

/**
 * The flow step an arrow means in a flow running `direction`: along the main
 * axis the arrow walks the order (left/up earlier, right/down later); across it
 * there is nothing to walk, because the child's position is computed.
 *
 * A wrapping flow is the same single order folded onto rows, so it reads the
 * same way.
 */
export function flowStepFor(
  direction: FlexDirection,
  arrow: NudgeDirection,
): FlowStep | null {
  if (direction === 'horizontal') {
    if (arrow === 'left') return 'earlier';
    if (arrow === 'right') return 'later';
    return null;
  }
  if (arrow === 'up') return 'earlier';
  if (arrow === 'down') return 'later';
  return null;
}

/**
 * The auto layout container that positions `node`, or `null` when the node is
 * not in a flow — a root, a child of a plain frame, or an absolute / hidden /
 * non-participating child of an auto layout frame.
 */
export function flowContainerOf(
  node: BaseNode,
  parent: BaseNode | null | undefined,
): BaseNode | null {
  if (!parent || getNodeAutoLayout(parent) === null) return null;
  return isCurrentFlexFlowChild(node) ? parent : null;
}

/** One parent's move, in `_moveSelection`'s vocabulary. */
interface FlowMove {
  readonly parentId: string;
  readonly nodeIds: readonly string[];
  /** Slot in the parent's PRE-move child list. */
  readonly dropIndex: number;
}

/**
 * Plan one press for the selected flow children of ONE container.
 *
 * The selection moves as one block: it lands, contiguous and in its current
 * order, one flow slot before its first member (earlier) or after its last
 * (later). At either end the block clamps — a block already there does not
 * move. Only FLOW siblings count as slots; an absolute or hidden sibling has no
 * place in the order and is stepped over.
 */
function planFlowMove(
  graph: SceneGraphLike,
  parentId: string,
  selected: ReadonlySet<string>,
  step: FlowStep,
): FlowMove | null {
  const children = graph.getChildIds(parentId);
  const flow = children.filter((id) => {
    const node = graph.getNode(id);
    return node !== undefined && isCurrentFlexFlowChild(node);
  });
  const positions = flow.flatMap((id, index) =>
    selected.has(id) ? [index] : [],
  );
  if (positions.length === 0) return null;
  const rest = flow.filter((id) => !selected.has(id));
  if (rest.length === 0) return null;

  const first = positions[0]!;
  const last = positions[positions.length - 1]!;
  // Position of the block within `rest`: how many unselected flow siblings
  // precede it once it has moved.
  const slot =
    step === 'earlier'
      ? Math.max(0, first - 1)
      : Math.min(rest.length, last - (positions.length - 1) + 1);

  const next = [...rest];
  next.splice(slot, 0, ...positions.map((index) => flow[index]!));
  if (next.every((id, index) => id === flow[index])) return null;

  const dropIndex =
    slot < rest.length
      ? children.indexOf(rest[slot]!)
      : children.indexOf(rest[rest.length - 1]!) + 1;
  return {
    parentId,
    nodeIds: positions.map((index) => flow[index]!),
    dropIndex,
  };
}

export interface ReorderInFlowInput {
  readonly nodeIds: readonly string[];
  readonly direction: NudgeDirection;
}

/**
 * Move selected auto layout children one place along their flow — what an
 * arrow key does to a flow child, since its x/y are computed by the layout.
 *
 * Children are grouped by container and each group steps as a block (see
 * `planFlowMove`). The write goes through `_moveSelection`, the same mutation
 * the layers panel's reorder uses, so undo and collaboration see an ordinary
 * layer move; every container's step lands in ONE workspace action. Nodes that
 * are not flow children, or whose move decision is disabled (a lock), stay put;
 * an off-axis arrow moves nothing.
 */
export async function reorderInFlow(
  input: ReorderInFlowInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  const graph = context?.graph ?? requireGraph();

  const byParent = new Map<string, Set<string>>();
  const steps = new Map<string, FlowStep>();
  for (const id of input.nodeIds) {
    const node = graph.getNode(id);
    if (!node || node.parentId === null) continue;
    const container = flowContainerOf(node, graph.getNode(node.parentId));
    const layout = container ? getNodeAutoLayout(container) : null;
    if (!container || !layout) continue;
    const step = flowStepFor(layout.direction, input.direction);
    if (step === null) continue;
    if (
      !resolveEditDecision({
        property: MOVE_PROPERTY,
        targets: [{ target: nodeSceneTarget(id), node }],
      }).enabled
    )
      continue;
    const group = byParent.get(container.id) ?? new Set<string>();
    group.add(id);
    byParent.set(container.id, group);
    steps.set(container.id, step);
  }

  const moves = [...byParent].flatMap(([parentId, selected]) => {
    const move = planFlowMove(graph, parentId, selected, steps.get(parentId)!);
    return move ? [move] : [];
  });
  if (moves.length === 0) return { ok: true };

  const count = moves.reduce((sum, move) => sum + move.nodeIds.length, 0);
  const label = count > 1 ? 'Move layers' : 'Move layer';
  try {
    return await runWorkspaceAction(doc, label, async () => {
      for (const move of moves) {
        const result = await _moveSelection(
          {
            nodeIds: move.nodeIds as readonly NodeId[],
            anchorId: move.nodeIds[0]! as NodeId,
            targetParentId: move.parentId as NodeId,
            dropIndex: move.dropIndex,
          },
          graph,
          context?.geometryProjection,
        );
        if (!result.ok) throw new Error(result.error?.message ?? 'move failed');
      }
      return { ok: true };
    });
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'move-failed',
        message: e instanceof Error ? e.message : String(e),
        cause: e,
      },
    };
  }
}
