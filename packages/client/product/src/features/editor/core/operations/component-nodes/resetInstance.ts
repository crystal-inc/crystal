import type { OperationResult } from '@repo/workspace/operations';
import {
  planResetInstanceTargets,
  resetInstanceTargets,
} from '@repo/workspace';
import type {
  InstanceOverrideGroup,
  SceneGraphLike,
  SceneTarget,
} from '@repo/engine/scene';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { findScenePage } from '@/features/editor/core/engine/scenePage';

export async function resetInstance(input: {
  readonly targets: readonly SceneTarget[];
  readonly label: string;
}): Promise<OperationResult> {
  return runReset(input.targets, input.label, 'subtree');
}

export async function resetInstanceOverrideGroup(input: {
  readonly targets: readonly SceneTarget[];
  readonly group: InstanceOverrideGroup;
  readonly label: string;
}): Promise<OperationResult> {
  return runReset(input.targets, input.label, input.group);
}

async function runReset(
  targets: readonly SceneTarget[],
  label: string,
  reset: 'subtree' | InstanceOverrideGroup,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: {
        code: 'no-doc',
        message: 'No active workspace document',
      },
    };
  }

  try {
    const graph: SceneGraphLike = requireGraph();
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

    const plan = planResetInstanceTargets(graph, {
      pageId: page.id,
      resets: targets.map((target) =>
        reset === 'subtree'
          ? { kind: 'subtree', target }
          : { kind: 'group', target, group: reset },
      ),
    });
    if (plan.updates.length === 0) return { ok: true };

    await runWorkspaceAction(doc, label, (mutation) =>
      resetInstanceTargets(mutation, plan),
    );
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
