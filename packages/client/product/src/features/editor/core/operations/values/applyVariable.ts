import type {
  ApplyTokenInput,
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
import { applyToken as opApplyToken } from './apply';

/**
 * Internal logic for applyToken — pure work, no atomic boundary.
 * Use `applyToken` (without underscore) from external callers.
 */
async function _applyToken(
  input: ApplyTokenInput,
  mutation: WorkspaceMutationContext,
): Promise<OperationResult> {
  try {
    const doc = getCurrentDoc();
    if (!doc) {
      return {
        ok: false,
        error: {
          code: 'apply-token-failed',
          message: 'No active workspace document',
        },
      };
    }
    const tokenStore = doc.tokenStore;
    const located = tokenStore.getTokenAtPath(
      input.tokenSetId,
      input.tokenPath,
    );
    if (located.kind === 'TokenNameConflict') {
      return {
        ok: false,
        error: {
          code: 'apply-token-failed',
          message: `TokenNameConflict: ${located.conflictingIds.join(', ')}`,
        },
      };
    }
    const token =
      located.kind === 'Found'
        ? tokenStore.getToken(located.tokenId)
        : undefined;
    if (!token) {
      return {
        ok: false,
        error: {
          code: 'apply-token-failed',
          message: `Token not found: ${input.tokenSetId}/${input.tokenPath}`,
        },
      };
    }

    const compositeTarget = compositePropertySourceTargetForToken(
      token.type,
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
            code: 'apply-token-failed',
            message: 'No compatible binding target on this node',
          },
        };
      }
      const result = setPropertySource(doc, mutation, {
        pageId,
        sceneTarget: { kind: 'node', nodeId: input.nodeId },
        bindingTarget: compositeTarget,
        authoredSource: `{${input.tokenPath}}`,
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
            code: 'apply-token-failed',
            message: `Cannot map target { kind: "${input.target.kind}", field: ${JSON.stringify(input.target.field)} } to a valid BindingTarget`,
          },
        };
      }
    }
    const applied = opApplyToken(
      input.nodeId,
      { name: input.tokenPath, type: token.type },
      { tokenStore },
      target ? { target } : undefined,
    );

    if (!applied)
      return {
        ok: false,
        error: {
          code: 'apply-token-failed',
          message: 'No compatible binding target on this node',
        },
      };
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: 'apply-token-failed',
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

/**
 * Canonical applyToken — typed surface input, OperationResult envelope.
 * Looks up the token from the active WorkspaceDoc, then delegates to the
 * internal apply primitive which handles atomic fan-out and composite bindings.
 */
export async function applyToken(
  input: ApplyTokenInput,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: {
        code: 'apply-token-failed',
        message: 'No active workspace document',
      },
    };
  }
  return runWorkspaceAction(doc, 'Bind token', (mutation) =>
    _applyToken(input, mutation),
  );
}
