import type { OperationResult } from '@repo/workspace/operations';
import {
  clearInstanceOverride,
  listInstanceOverrides,
  type InstanceOverride,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { hasComponent } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { findScenePage } from '@/features/editor/core/engine/scenePage';

/** What a reset is about to undo, per instance. Instances with nothing to
 *  undo are absent, so an EMPTY plan means "this action writes nothing". */
type ResetPlan = readonly (readonly [string, readonly InstanceOverride[]])[];

/**
 * Work out what a reset would put back, without putting any of it back.
 *
 * `pick` chooses what a reset means: everything this instance says differently,
 * or the subset a menu row stands for. Both run through this one enumeration,
 * so "reset everything" can never drift from "reset one thing" — they ARE the
 * same code reading the same list.
 */
function planReset(
  graph: Pick<SceneGraphLike, 'getNode'>,
  instanceIds: readonly string[],
  pick: (available: readonly InstanceOverride[]) => readonly InstanceOverride[],
): ResetPlan {
  const plan: (readonly [string, readonly InstanceOverride[]])[] = [];
  for (const id of instanceIds) {
    const node = graph.getNode(id);
    // A selection is whatever the user had selected. Nodes that are not
    // instances are not an error, they are simply not the subject.
    if (!node || !hasComponent(node, 'instance')) continue;
    const chosen = pick(listInstanceOverrides(graph, node));
    if (chosen.length > 0) plan.push([id, chosen]);
  }
  return plan;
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
export async function resetInstanceOverrides(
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
 * The plan is worked out ONCE, before the transaction opens. That is what makes
 * "an action that writes nothing writes no undo entry" structural: the same
 * list decides whether to open a transaction at all and what to do inside it,
 * so the two can no longer disagree — which two hand-written enumerations,
 * filtered by the same `pick` and expected to match, eventually would.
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
    const graph = requireGraph();
    const page = findScenePage(doc, graph);
    if (!page) {
      return {
        ok: false,
        error: {
          code: 'reset-instance-failed',
          message:
            'Active scene graph does not belong to the current workspace document',
        },
      };
    }
    const plan = planReset(graph, instanceIds, pick);
    // An atomic that writes nothing still leaves an entry the user has to undo
    // past, so an empty plan opens no transaction.
    if (plan.length === 0) return { ok: true };

    await runWorkspaceAction(doc, label, (mutation) => {
      const scene = mutation.scene(page.id);
      for (const [id, overrides] of plan) {
        for (const override of overrides) clearInstanceOverride(scene, id, override);
      }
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
