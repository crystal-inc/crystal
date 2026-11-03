import type {
  ApplyTokenInput,
  OperationResult,
} from '@repo/workspace/operations';
import {
  setPropertySource,
  setPropertySources,
  type WorkspaceMutationContext,
} from '@repo/workspace';
import {
  compositePropertySourceTargetForToken,
  defaultTargetsForToken,
  isPropertySourceTarget,
  nodeAcceptsCompositePropertySource,
  narrowBindingTarget,
  resolvePropertySourceNode,
} from '@repo/engine/tokens';
import { readTextRangeFills } from '@repo/engine/nodes';
import {
  resolveSceneTarget,
  textRangeReferenceForTarget,
} from '@repo/engine/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  executeOperationAction,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { resolveScenePageId } from '@/features/editor/core/engine/scenePage';
import { applyToken as opApplyToken } from './apply';
import {
  materializeTokenDrivenGeometry,
  TOKEN_GEOMETRY_PROPAGATION,
} from '@/features/editor/core/tokens/tokenGeometryPropagation';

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

    const compositeTarget = compositePropertySourceTargetForToken(token.type);
    if (compositeTarget !== null) {
      const graph = requireGraph();
      const node = graph.getNode(input.nodeId);
      const pageId = resolveScenePageId(
        doc,
        graph,
        useActivePageStore.getState().activePageId,
      );
      const resolvedTarget =
        node && pageId
          ? resolveSceneTarget({
              pageId,
              graph,
              components: doc.componentIndex,
              target: { kind: 'node', nodeId: input.nodeId },
            })
          : undefined;
      const effectiveNode =
        resolvedTarget && pageId
          ? resolvePropertySourceNode(
              { pageId, graph, components: doc.componentIndex },
              resolvedTarget,
            )
          : node;
      if (
        !effectiveNode ||
        !pageId ||
        !nodeAcceptsCompositePropertySource(effectiveNode, compositeTarget)
      ) {
        return {
          ok: false,
          error: {
            code: 'apply-token-failed',
            message: 'No compatible binding target on this node',
          },
        };
      }
      const result = setPropertySource(
        doc,
        mutation,
        {
          pageId,
          sceneTarget: { kind: 'node', nodeId: input.nodeId },
          bindingTarget: compositeTarget,
          authoredSource: `{${input.tokenPath}}`,
        },
        TOKEN_GEOMETRY_PROPAGATION,
      );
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
    const graph = requireGraph();
    const node = graph.getNode(input.nodeId);
    if (!node) {
      return {
        ok: false,
        error: {
          code: 'apply-token-failed',
          message: 'No compatible binding target on this node',
        },
      };
    }
    const pageId = resolveScenePageId(
      doc,
      graph,
      useActivePageStore.getState().activePageId,
    );
    const resolved = pageId
      ? resolveSceneTarget({
          pageId,
          graph,
          components: doc.componentIndex,
          target: { kind: 'node', nodeId: input.nodeId },
        })
      : undefined;
    const effective =
      pageId && resolved
        ? resolvePropertySourceNode(
            { pageId, graph, components: doc.componentIndex },
            resolved,
          )
        : node;
    let targetNode = effective;
    if (
      effective.components.text !== undefined &&
      (token.type === 'color' || target?.kind === 'fill')
    ) {
      const fills = readTextRangeFills(
        effective.components.text.doc,
        effective.components.fills?.fills ?? [],
        target?.kind === 'fill' ? target.range : undefined,
        resolved && textRangeReferenceForTarget(resolved),
      );
      if (fills === undefined)
        return {
          ok: false,
          error: {
            code: 'incompatible-target-shape',
            message: 'Text scope has mixed Fill lists',
          },
        };
      targetNode = {
        ...effective,
        components: { ...effective.components, fills: { fills: [...fills] } },
      };
    }
    const targets = target
      ? [target]
      : defaultTargetsForToken(targetNode, token.type);
    const sceneTarget = { kind: 'node', nodeId: input.nodeId } as const;
    if (pageId && targets.length > 0 && targets.every(isPropertySourceTarget)) {
      const singleTarget = targets.length === 1 ? targets[0] : undefined;
      const result =
        effective.components.text !== undefined && singleTarget?.kind === 'fill'
          ? setPropertySource(
              doc,
              mutation,
              {
                pageId,
                sceneTarget,
                bindingTarget: singleTarget,
                authoredSource: `{${input.tokenPath}}`,
                textFillScope: true,
              },
              TOKEN_GEOMETRY_PROPAGATION,
            )
          : setPropertySources(
              doc,
              mutation,
              {
                pageId,
                sceneTarget,
                bindingTargets: targets,
                authoredSource: `{${input.tokenPath}}`,
              },
              TOKEN_GEOMETRY_PROPAGATION,
            );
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
    if (pageId) {
      materializeTokenDrivenGeometry(
        mutation.scene(pageId),
        targets.map((bindingTarget) => ({
          pageId,
          sceneTarget: { kind: 'node', nodeId: input.nodeId },
          bindingTarget,
        })),
      );
    }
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
  context?: WorkspaceOperationContext,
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
  return executeOperationAction(
    doc,
    'Bind token',
    (mutation) => _applyToken(input, mutation),
    context,
  );
}
