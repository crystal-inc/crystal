import type { OperationResult } from '@repo/workspace/operations';
import type { BehaviorEntry, BaseNode } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  EditIntentRejectedError,
} from '@repo/engine/operations';
import { nodeSceneTarget, type SceneGraphLike } from '@repo/engine/scene';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';

/** Label of every behavior edit, so each lands as one recognisable undo step. */
export const EDIT_BEHAVIOR_LABEL = 'Edit behavior';

export type BehaviorEditFailureCode =
  | 'missing-node'
  | 'missing-entry'
  | 'changed-warning'
  | 'behavior-limit'
  | 'invalid-behavior-entry'
  | 'not-editable'
  | 'edit-failed';

export interface BehaviorEditFailure {
  readonly ok: false;
  readonly error: {
    code: BehaviorEditFailureCode;
    message: string;
    cause?: unknown;
  };
}

export function behaviorEditFailure(
  code: BehaviorEditFailureCode,
  message: string,
  cause?: unknown,
): BehaviorEditFailure {
  return {
    ok: false,
    error: { code, message, ...(cause === undefined ? {} : { cause }) },
  };
}

/** The next list for one node, plus the value the operation reports back. */
export type BehaviorEditPlan<T> =
  | {
      readonly ok: true;
      readonly entries: readonly BehaviorEntry[];
      readonly data: T;
    }
  | BehaviorEditFailure;

/**
 * Read the node an edit addresses, compute its next list with `next`, and
 * commit the WHOLE list as one `Edit behavior` workspace action. The engine's
 * property decision is the only editability rule: a slice, an instance layer or
 * a locked node is refused there and nothing is written.
 */
export async function commitBehaviorEntries<T>(
  nodeId: string,
  context: WorkspaceSceneContext | undefined,
  next: (
    entries: readonly BehaviorEntry[],
    node: BaseNode,
    graph: SceneGraphLike,
  ) => BehaviorEditPlan<T>,
): Promise<OperationResult<T>> {
  try {
    const graph: SceneGraphLike = context?.graph ?? requireGraph();
    const node = graph.getNode(nodeId);
    if (!node) {
      return behaviorEditFailure(
        'missing-node',
        'Not saved: the layer no longer exists.',
      );
    }
    const planned = next(node.components.behavior?.entries ?? [], node, graph);
    if (!planned.ok) return planned;
    await commitEditIntents(
      EDIT_BEHAVIOR_LABEL,
      [
        createSetPropertyIntent(
          nodeSceneTarget(nodeId),
          PROPERTY_TARGET.behavior,
          [...planned.entries],
        ),
      ],
      graph,
      context?.doc,
      context?.captureSelection,
      true,
      context,
    );
    return { ok: true, data: planned.data };
  } catch (error) {
    if (error instanceof EditIntentRejectedError) {
      return behaviorEditFailure(
        'not-editable',
        `Not saved: this layer's behavior can't be edited (${error.decision.reason}).`,
        error,
      );
    }
    return behaviorEditFailure(
      'edit-failed',
      `Not saved: ${error instanceof Error ? error.message : String(error)}`,
      error,
    );
  }
}
