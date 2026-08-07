import type { OperationResult } from '@repo/workspace/operations';
import {
  clearInstanceOverride,
  instanceOverrides,
  type InstanceOverride,
} from '@repo/engine/scene';
import { hasComponent } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

/**
 * Put back the changes made to instances, and report whether anything moved.
 *
 * `pick` chooses what a reset means: everything this instance says differently,
 * or the subset a menu row stands for. Both run through the same loop, so
 * "reset everything" can never drift from "reset one thing" — they ARE the
 * same code reading the same enumeration.
 */
function _reset(
  instanceIds: readonly string[],
  pick: (available: readonly InstanceOverride[]) => readonly InstanceOverride[],
): boolean {
  const scene = useSceneStore.getState();
  const graph = requireGraph();
  let changed = false;

  for (const id of instanceIds) {
    const node = graph.getNode(id);
    // A selection is whatever the user had selected. Nodes that are not
    // instances are not an error, they are simply not the subject.
    if (!node || !hasComponent(node, 'instance')) continue;
    for (const override of pick(instanceOverrides(graph, node))) {
      if (clearInstanceOverride(scene, id, override)) changed = true;
    }
  }
  return changed;
}

/** Every change on every given instance, as one undoable action. */
export async function resetInstance(
  input: { instanceIds: readonly string[] },
): Promise<OperationResult> {
  return runReset(input.instanceIds, 'Reset instance', (available) => available);
}

/**
 * The changes a single menu row stands for. `overrides` is a LIST because one
 * row can resolve to several descriptors — two components can each define a
 * property named "Label".
 */
export async function resetInstanceOverride(
  input: { instanceIds: readonly string[]; overrides: readonly InstanceOverride[] },
): Promise<OperationResult> {
  const label = input.overrides[0]?.label;
  return runReset(
    input.instanceIds,
    label === undefined ? 'Reset instance' : `Reset ${label.toLowerCase()}`,
    (available) =>
      available.filter((candidate) =>
        input.overrides.some((wanted) => sameOverride(wanted, candidate)),
      ),
  );
}

/**
 * Whether two descriptors address the SAME thing.
 *
 * Exhaustive on purpose, mirroring `clearInstanceOverride` — the enumeration is
 * documented as growing a per-child `kind`, and a permissive fallthrough would
 * make every descriptor of that new kind match every other one, so resetting a
 * single child's override would silently reset all of them. Adding a `kind`
 * has to fail to compile here, not pass a test it was never in.
 */
function sameOverride(a: InstanceOverride, b: InstanceOverride): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    // The `b.kind` re-check is what narrows `b`; `a.kind !== b.kind` above
    // already made it true, but the compiler cannot carry that across.
    case 'collection':
      return b.kind === 'collection' && a.key === b.key;
    case 'property':
      return b.kind === 'property' && a.defId === b.defId;
    // An instance has exactly one name and one size, so kind IS identity.
    case 'name':
    case 'size':
      return true;
  }
}

/**
 * Run one reset as a single undoable action, and REPORT what happened.
 *
 * Everything that can throw is inside the try, because the declared
 * `OperationResult` is the whole contract the callers are written to: the menu
 * fires these without awaiting them, so a rejection would surface as an
 * unhandled promise and the user would be told nothing. The two throwing paths
 * are a graph read that runs before any guard (a page torn down mid-gesture)
 * and the rollback `runWorkspaceAction` raises when a write inside the
 * transaction fails. Mirrors `detachInstance`'s `runDetach`.
 */
async function runReset(
  instanceIds: readonly string[],
  label: string,
  pick: (available: readonly InstanceOverride[]) => readonly InstanceOverride[],
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }

  try {
    // Ask BEFORE opening a transaction: an atomic that writes nothing still
    // leaves an entry the user has to undo past.
    const graph = requireGraph();
    const willChange = instanceIds.some((id) => {
      const node = graph.getNode(id);
      return node !== undefined && hasComponent(node, 'instance')
        ? pick(instanceOverrides(graph, node)).length > 0
        : false;
    });
    if (!willChange) return { ok: true };

    await runWorkspaceAction(doc, label, () => {
      _reset(instanceIds, pick);
    });
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'reset-instance-failed',
        message: error instanceof Error ? error.message : String(error),
        cause: error,
      },
    };
  }
}
