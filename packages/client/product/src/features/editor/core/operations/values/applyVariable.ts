import type {
  ApplyVariableInput,
  OperationResult,
} from '@repo/workspace/operations';
import {
  setPropertySource,
  type WorkspaceMutationContext,
} from '@repo/workspace';
import {
  compositePropertySourceTargetForToken,
  nodeAcceptsCompositePropertySource,
} from '@repo/engine/tokens';
import { narrowBindingTarget } from '@repo/engine/variables';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { resolveScenePageId } from '@/features/editor/core/engine/scenePage';
import { applyVariable as opApplyVariable } from './apply';

/**
 * Internal logic for applyVariable — pure work, no atomic boundary.
 * Use `applyVariable` (without underscore) from external callers.
 */
async function _applyVariable(
  input: ApplyVariableInput,
  mutation: WorkspaceMutationContext,
): Promise<OperationResult> {
  try {
    const doc = getCurrentDoc();
    if (!doc) {
      return {
        ok: false,
        error: {
          code: 'apply-variable-failed',
          message: 'No active workspace document',
        },
      };
    }
    const variableStore = doc.variableStore;
    const located = variableStore.getVariableAtPath(
      input.variableSetId,
      input.variablePath,
    );
    if (located.kind === 'VariableNameConflict') {
      return {
        ok: false,
        error: {
          code: 'apply-variable-failed',
          message: `VariableNameConflict: ${located.conflictingIds.join(', ')}`,
        },
      };
    }
    const variable =
      located.kind === 'Found'
        ? variableStore.getVariable(located.variableId)
        : undefined;
    if (!variable) {
      return {
        ok: false,
        error: {
          code: 'apply-variable-failed',
          message: `Variable not found: ${input.variableSetId}/${input.variablePath}`,
        },
      };
    }

    const compositeTarget = compositePropertySourceTargetForToken(
      variable.type,
    );
    if (compositeTarget !== null) {
      const graph = requireGraph();
      const node = graph.getNode(input.nodeId);
      const pageId = resolveScenePageId(
        doc,
        graph,
        useActivePageStore.getState().activePageId,
      );
      if (
        !node ||
        !pageId ||
        !nodeAcceptsCompositePropertySource(node, compositeTarget)
      ) {
        return {
          ok: false,
          error: {
            code: 'apply-variable-failed',
            message: 'No compatible binding target on this node',
          },
        };
      }
      const result = setPropertySource(doc, mutation, {
        pageId,
        sceneTarget: { kind: 'node', nodeId: input.nodeId },
        bindingTarget: compositeTarget,
        authoredSource: `{${input.variablePath}}`,
      });
      return result.ok
        ? { ok: true }
        : {
            ok: false,
            error: {
              code: result.error.code,
              message: result.error.message,
            },
          };
    }

    // No `target` → default fan-out (apply to all compatible slots).
    // Explicit `target` that fails validation → reject. Otherwise pass the
    // narrowed BindingTarget downstream.
    let target = undefined;
    if (input.target) {
      target = narrowBindingTarget(input.target);
      if (!target) {
        return {
          ok: false,
          error: {
            code: 'apply-variable-failed',
            message: `Cannot map target { kind: "${input.target.kind}", field: ${JSON.stringify(input.target.field)} } to a valid BindingTarget`,
          },
        };
      }
    }
    const applied = opApplyVariable(
      input.nodeId,
      { name: input.variablePath, type: variable.type },
      { variableStore },
      target ? { target } : undefined,
    );

    if (!applied)
      return {
        ok: false,
        error: {
          code: 'apply-variable-failed',
          message: 'No compatible binding target on this node',
        },
      };
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'apply-variable-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical applyVariable — typed surface input, OperationResult envelope.
 * Looks up the variable from the active WorkspaceDoc, then delegates to the
 * internal apply primitive which handles atomic fan-out and composite bindings.
 */
export async function applyVariable(
  input: ApplyVariableInput,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: {
        code: 'apply-variable-failed',
        message: 'No active workspace document',
      },
    };
  }
  return runWorkspaceAction(doc, 'Bind variable', (mutation) =>
    _applyVariable(input, mutation),
  );
}
