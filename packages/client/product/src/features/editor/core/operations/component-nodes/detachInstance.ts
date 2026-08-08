import type { OperationResult } from '@repo/workspace/operations';
import { hasComponent, type NodeId } from '@repo/engine/nodes';
import { AtomicError, type WorkspaceDoc } from '@repo/workspace';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  COLLECTION_KEYS,
  deepCloneSubtree,
  materializeInstanceCollectionOverride,
  resolveInstanceCollectionItems,
} from '@repo/engine/scene';

/**
 * What the user is told when a detach does not happen.
 *
 * Beside the operation rather than at each entry point: the shortcut and the
 * instance menu both fire the same op and both have to report the same failure,
 * and two authored copies of one sentence is two things to keep in step.
 */
export const DETACH_FAILED_MESSAGE = 'Detach failed';

/** Shape-level appearance that lives only on the variant root. */
const VARIANT_ROOT_APPEARANCE = ['cornerRadius', 'cornerSmoothing'] as const;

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
  return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
}

/**
 * Detach ONE instance in place — the actual work, with no transaction of its
 * own so a batch can put many of them inside a single one.
 * Returns the failure, or `null` when the node was detached.
 */
function _detachInstance(instanceId: NodeId): OperationFailure | null {
  try {
    const scene = useSceneStore.getState();
    const graph = requireGraph();
    const instance = graph.getNode(instanceId);
    if (!instance || !hasComponent(instance, 'instance')) {
      return { code: 'not-instance', message: 'node is not an instance' };
    }

    const variantId = instance.components.instance.activeVariantId;
    const variant = graph.getNode(variantId);
    if (!variant || !hasComponent(variant, 'children')) {
      return { code: 'no-variant', message: 'active variant not found' };
    }

    const variantChildrenIds = [...graph.getChildIds(variantId)];

    // Take over the appearance the node was DISPLAYING but does not own. An
    // inheriting instance carries no fills, strokes or effects of its own — it
    // shows the variant's — so dropping the link without copying them first
    // turns a component into an empty frame in front of the user. Must run
    // BEFORE the flag comes off: materializing is defined for an instance.
    // Every array-backed collection inherits, so this walks the engine's list
    // rather than one spelled out here — a fourth one is covered on arrival.
    for (const key of COLLECTION_KEYS) {
      const items = resolveInstanceCollectionItems(graph, instance, key);
      if (items !== undefined) {
        materializeInstanceCollectionOverride(graph, instanceId, key, items);
      }
    }
    // The same for the shape-level appearance, which has no override mechanism
    // and therefore lives only on the variant root. An instance's own copy is a
    // factory default nobody chose and nobody ever saw — the renderer paints the
    // variant root — so the variant's value wins outright, and its ABSENCE wins
    // too. The node has to look the same the instant after detaching as the
    // instant before.
    for (const key of VARIANT_ROOT_APPEARANCE) {
      const inherited = variant.components[key];
      if (inherited !== undefined) {
        scene.updateComponent(instanceId, key, { ...inherited });
      } else if (hasComponent(instance, key)) {
        scene.removeComponent(instanceId, key);
      }
    }

    // Give the node a children bag so it can act as a regular frame, clipping as
    // the VARIANT did. The renderer draws an instance by painting the variant
    // root, so the variant's value is what the user was seeing — an instance's
    // own bag carries a default nobody chose. A component that let its content
    // overflow must keep letting it.
    scene.updateComponent(instanceId, 'children', {
      clipContent: variant.components.children.clipContent,
    });

    // Drop the `instance` flag — the node is now a plain frame and can
    // accept children through the normal hierarchy rules.
    scene.removeComponent(instanceId, 'instance');

    // Clone the variant's children into the frame.
    for (const childId of variantChildrenIds) {
      const clones = deepCloneSubtree(graph, childId);
      if (clones.length === 0) continue;

      clones[0]!.parentId = null;
      scene.addNode(clones[0]!, instanceId);
      for (let i = 1; i < clones.length; i++) {
        scene.addNode(clones[i]!, clones[i]!.parentId);
      }
    }

    return null;
  } catch (e) {
    return {
      code: 'detach-instance-failed',
      message: e instanceof Error ? e.message : String(e),
      cause: e,
    };
  }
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
  instanceIds: readonly NodeId[],
  label: string,
): Promise<OperationResult> {
  // Opening a transaction that writes nothing still leaves an entry the user
  // has to undo past.
  if (instanceIds.length === 0) return { ok: true };

  try {
    await runWorkspaceAction(doc, label, () => {
      for (const id of instanceIds) {
        const failure = _detachInstance(id);
        if (failure) throw new DetachFailure(failure);
      }
    });
    return { ok: true };
  } catch (error) {
    const cause = error instanceof AtomicError ? error.cause : error;
    if (cause instanceof DetachFailure) return { ok: false, error: cause.failure };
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
  input: { instanceId: NodeId },
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) return noActiveDoc();
  return runDetach(doc, [input.instanceId], 'Detach instance');
}

/**
 * Detach every instance a SELECTION holds, as one undoable action.
 *
 * A selection is whatever the user had selected, so nodes that are not
 * instances are not an error here — they are simply not the subject, the same
 * reading `resetInstance` takes. Selecting no instance at all writes nothing.
 */
export async function detachInstances(
  input: { instanceIds: readonly NodeId[] },
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) return noActiveDoc();

  // Inside the guard for the same reason `runDetach` catches: the declared
  // return type is what the callers are written to, and neither of them awaits
  // this in a position where a rejection could be reported. A page torn down
  // mid-gesture leaves no graph to read.
  let targets: readonly NodeId[];
  try {
    const graph = requireGraph();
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

  return runDetach(doc, targets, targets.length > 1 ? 'Detach instances' : 'Detach instance');
}
