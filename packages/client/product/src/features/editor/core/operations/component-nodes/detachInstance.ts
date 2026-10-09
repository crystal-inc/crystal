import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type { OperationResult } from '@repo/workspace/operations';
import { hasComponent, type NodeId } from '@repo/engine/nodes';
import {
  detachInstanceInPlace,
  type DetachInstanceFailure,
} from '@repo/engine/operations';
import { AtomicError, type WorkspaceDoc } from '@repo/workspace';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import type { ComponentIndexReader, SceneGraphLike } from '@repo/engine/scene';

/**
 * What the user is told when a detach does not happen.
 *
 * Beside the operation rather than at each entry point: the shortcut and the
 * instance menu both fire the same op and both have to report the same failure,
 * and two authored copies of one sentence is two things to keep in step.
 */
export const DETACH_FAILED_MESSAGE = 'Detach failed';

/** The failure envelope an operation reports. */
type OperationFailure = NonNullable<OperationResult['error']>;

/**
 * Carries a failed step's error OUT of the transaction that has to roll back.
 *
 * A step reporting `ok: false` mid-batch would let the transaction commit the
 * instances detached before it — half a gesture, and no way back in one undo.
 * So the failure is THROWN, which reverts the whole action, and this class is
 * what survives the rollback so the caller still gets the original code.
 */
class DetachFailure extends Error {
  readonly failure: OperationFailure;

  constructor(failure: OperationFailure) {
    super(failure.message);
    this.name = 'DetachFailure';
    this.failure = failure;
  }
}

function noActiveDoc(): OperationResult {
  return {
    ok: false,
    error: { code: 'no-doc', message: 'No active workspace document' },
  };
}

/**
 * Detach ONE instance in place — the actual work, with no transaction of its
 * own so a batch can put many of them inside a single one.
 * Returns the failure, or `null` when the node was detached.
 */
function _detachInstance(
  graph: SceneGraphLike,
  components: ComponentIndexReader,
  pageId: string,
  instanceId: NodeId,
): OperationFailure | null {
  const failure: DetachInstanceFailure | null = detachInstanceInPlace({
    instanceGraph: graph,
    components,
    instancePageId: pageId,
    instanceId,
  });
  return failure;
}

/**
 * Run the given detaches as ONE undoable action.
 *
 * Every entry point lands here, so a gesture is a single entry on the undo
 * stack whether it detached one instance or ten — and a step that fails takes
 * the whole gesture back with it instead of leaving half a selection detached.
 * The rejection `runWorkspaceAction` raises on rollback is turned back into an
 * `OperationResult`: callers report a failure, they don't handle a throw.
 */
async function runDetach(
  doc: WorkspaceDoc,
  graph: SceneGraphLike,
  instanceIds: readonly NodeId[],
  label: string,
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  // Opening a transaction that writes nothing still leaves an entry the user
  // has to undo past.
  if (instanceIds.length === 0) return { ok: true };

  const page = findScenePage(doc, graph);
  if (!page) {
    return {
      ok: false,
      error: {
        code: 'detach-instance-failed',
        message:
          'Active scene graph does not belong to the current workspace document',
      },
    };
  }

  try {
    await runWorkspaceAction(
      doc,
      label,
      (mutation) => {
        const scene = mutation.scene(page.id);
        for (const id of instanceIds) {
          const failure = _detachInstance(
            scene,
            doc.componentIndex,
            page.id,
            id,
          );
          if (failure) throw new DetachFailure(failure);
        }
      },
      context?.captureSelection,
    );
    return { ok: true };
  } catch (error) {
    const cause = error instanceof AtomicError ? error.cause : error;
    if (cause instanceof DetachFailure)
      return { ok: false, error: cause.failure };
    return {
      ok: false,
      error: {
        code: 'detach-instance-failed',
        message: error instanceof Error ? error.message : String(error),
        cause: error,
      },
    };
  }
}

/**
 * Detach ONE instance, NAMED.
 *
 * No user gesture arrives here — the shortcut and the instance menu both act on
 * a selection and go through `detachInstances`. What is left is the programmatic
 * surface: the `Operation` dispatch, and the `actions` bag the workspace surface
 * hands to plugins and the AI layer.
 *
 * That is what justifies the strict policy. A caller naming one node has
 * asserted which node it is, so a node that turns out not to be an instance is a
 * caller error and is reported as `not-instance` rather than quietly skipped —
 * the opposite reading from `detachInstances`, which is handed a selection.
 */
export async function detachInstance(
  input: {
    instanceId: NodeId;
  },
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) return noActiveDoc();
  let graph: SceneGraphLike;
  try {
    graph = context?.graph ?? requireGraph();
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'detach-instance-failed',
        message: error instanceof Error ? error.message : String(error),
        cause: error,
      },
    };
  }
  return runDetach(doc, graph, [input.instanceId], 'Detach instance', context);
}

/**
 * Detach every instance a SELECTION holds, as one undoable action.
 *
 * A selection is whatever the user had selected, so nodes that are not
 * instances are not an error here — they are simply not the subject, the same
 * reading `resetInstance` takes. Selecting no instance at all writes nothing.
 */
export async function detachInstances(
  input: {
    instanceIds: readonly NodeId[];
  },
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) return noActiveDoc();

  // Inside the guard for the same reason `runDetach` catches: the declared
  // return type is what the callers are written to, and neither of them awaits
  // this in a position where a rejection could be reported. A page torn down
  // mid-gesture leaves no graph to read.
  let graph: SceneGraphLike;
  let targets: readonly NodeId[];
  try {
    graph = context?.graph ?? requireGraph();
    targets = input.instanceIds.filter((id) => {
      const node = graph.getNode(id);
      return node !== undefined && hasComponent(node, 'instance');
    });
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'detach-instance-failed',
        message: error instanceof Error ? error.message : String(error),
        cause: error,
      },
    };
  }

  return runDetach(
    doc,
    graph,
    targets,
    targets.length > 1 ? 'Detach instances' : 'Detach instance',
    context,
  );
}
