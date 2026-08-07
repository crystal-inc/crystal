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

function sameOverride(a: InstanceOverride, b: InstanceOverride): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'collection' && b.kind === 'collection') return a.key === b.key;
  if (a.kind === 'property' && b.kind === 'property') return a.defId === b.defId;
  return true;
}

async function runReset(
  instanceIds: readonly string[],
  label: string,
  pick: (available: readonly InstanceOverride[]) => readonly InstanceOverride[],
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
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

  return runWorkspaceAction(doc, label, async () => {
    _reset(instanceIds, pick);
    return { ok: true } as OperationResult;
  });
}
