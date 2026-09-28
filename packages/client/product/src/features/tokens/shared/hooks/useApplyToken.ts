import { useCallback } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import {
  asPureReference,
  defaultTargetsForToken,
  type BindingTarget,
  type TokenType,
  compositePropertySourceTargetForToken,
  isPropertySourceTarget,
  nodeAcceptsCompositePropertySource,
  type PropertySourceTarget,
} from '@repo/engine/tokens';
import {
  sceneTargetKey,
  type ResolvedSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  setPropertySource,
  type ConsumerAddress,
  type WorkspaceDoc,
} from '@repo/workspace';
import type { BaseNode } from '@repo/engine/nodes';
import { applyToken, isTokenApplied } from '@/features/editor/core/operations/values';
import { useScenePageId, useSelectedScene } from '@/features/editor/core/hooks';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  materializeTokenDrivenGeometry,
  TOKEN_GEOMETRY_PROPAGATION,
} from '@/features/editor/core/tokens/tokenGeometryPropagation';
import { countNoun } from '../domain/countNoun';

export interface ApplyResult {
  applied: number;
  skipped: number;
  total: number;
  /** Every default target already carried this Token; nothing was written. */
  alreadyApplied: boolean;
}

export interface ApplyOptions {
  /**
   * Override the default binding target for atomic token types. Ignored
   * for composite types (typography, border, boxShadow), which fan out to
   * fixed sub-field targets. Use to surface an "Apply as..." submenu where
   * the user picks a specific fill/stroke/etc. on a node with several.
   */
  target?: (node: BaseNode) => BindingTarget | undefined;
  /** Apply several explicit compatible targets in one labeled transaction. */
  targets?: readonly BindingTarget[];
}

export function hasPropertySource(
  doc: WorkspaceDoc,
  pageId: string,
  sceneTarget: SceneTarget,
  target: PropertySourceTarget,
  tokenPath: string,
): boolean {
  if (target.kind !== 'composite') {
    const source = doc.valueSourceIndex.getSource({
      pageId,
      sceneTarget,
      bindingTarget: target,
    });
    return asPureReference(source?.source ?? '') === tokenPath;
  }
  return doc.valueSourceIndex
    .getConsumersForSceneTarget(pageId, sceneTarget)
    .some((address) => {
      const source = doc.valueSourceIndex.getSource(address);
      return (
        source?.subField !== undefined &&
        asPureReference(source.source) === tokenPath
      );
    });
}

/**
 * Apply a Token to every selected node whose shape accepts it. Never
 * unbinds: when every applicable default target is already bound to this
 * Token the call writes nothing and reports `alreadyApplied`; otherwise it
 * binds what is missing. Unbinding is `useUnbindToken`.
 *
 * Routes through the unified `applyToken` entry point — atomic vs
 * composite dispatch is internal.
 *
 * Returns counts for toast display. Returns `{ applied: 0, ... }` when no
 * selection or no compatible nodes exist (caller can show a hint).
 */
export function useApplyToken() {
  const { targets: selectedTargets } = useSelectedScene();
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  return useCallback(
    async (
      token: { name: string; type: TokenType },
      opts?: ApplyOptions,
    ): Promise<ApplyResult> => {
      if (selectedTargets.length === 0)
        return { applied: 0, skipped: 0, total: 0, alreadyApplied: false };

      // Filter the selection to nodes that can carry this token.
      // For atomic types: a default target (or override) must exist.
      // For composite types: the per-type plan must be non-empty (e.g.
      // typography needs a text node, border needs at least one stroke).
      const explicitTarget = opts?.target;
      const applicable: Array<{
        resolved: ResolvedSceneTarget;
        targetOverride:
          | ReturnType<NonNullable<typeof explicitTarget>>
          | undefined;
        targets: readonly BindingTarget[] | undefined;
        propertyTargets: readonly PropertySourceTarget[] | undefined;
      }> = [];
      for (const resolved of selectedTargets) {
        const { node, target: sceneTarget } = resolved;
        const compositeTarget = compositePropertySourceTargetForToken(
          token.type,
        );
        if (compositeTarget !== null) {
          if (
            nodeAcceptsCompositePropertySource(node, compositeTarget) ||
            (pageId !== undefined &&
              hasPropertySource(
                doc,
                pageId,
                sceneTarget,
                compositeTarget,
                token.name,
              ))
          ) {
            applicable.push({
              resolved,
              targetOverride: undefined,
              targets: undefined,
              propertyTargets: [compositeTarget],
            });
          }
          continue;
        }
        if (opts?.targets) {
          const targets = opts.targets;
          if (targets.length > 0) {
            applicable.push({
              resolved,
              targetOverride: undefined,
              targets,
              propertyTargets: targets.filter(isPropertySourceTarget),
            });
          }
          continue;
        }
        const targetOverride = explicitTarget?.(node);
        const targets = targetOverride
          ? [targetOverride]
          : defaultTargetsForToken(node, token.type);
        if (targets.length > 0) {
          applicable.push({
            resolved,
            targetOverride,
            targets,
            propertyTargets: targets.filter(isPropertySourceTarget),
          });
        }
      }

      if (applicable.length === 0) {
        // The product-wide toast host surfaces token-application feedback.
        notify(`No selected layer accepts “${token.name}”`);
        return {
          applied: 0,
          skipped: selectedTargets.length,
          total: selectedTargets.length,
          alreadyApplied: false,
        };
      }

      const allBound =
        opts?.targets === undefined &&
        applicable.every(({ resolved, targetOverride, propertyTargets }) => {
          if (pageId !== undefined && propertyTargets?.length) {
            return propertyTargets.every((target) =>
              hasPropertySource(
                doc,
                pageId,
                resolved.target,
                target,
                token.name,
              ),
            );
          }
          return resolved.target.kind === 'node'
            ? isTokenApplied(resolved.target.nodeId, token, {
                target: targetOverride,
              })
            : false;
        });

      if (allBound) {
        return {
          applied: 0,
          skipped: 0,
          total: selectedTargets.length,
          alreadyApplied: true,
        };
      }

      const label = `Apply ${token.name}`;
      let outcome: { succeeded: Set<string>; errors: string[] };
      try {
        outcome = await runWorkspaceAction(doc, label, (mutation) => {
          const succeeded = new Set<string>();
          const resolvedConsumers: ConsumerAddress[] = [];
          const errors: string[] = [];
          for (const {
            resolved,
            targetOverride,
            targets: explicitTargets,
            propertyTargets: preparedPropertyTargets,
          } of applicable) {
            const { node, target: sceneTarget } = resolved;
            const targets =
              explicitTargets ??
              (targetOverride
                ? [targetOverride]
                : defaultTargetsForToken(node, token.type));
            const propertyTargets =
              preparedPropertyTargets ?? targets.filter(isPropertySourceTarget);
            if (propertyTargets.length > 0) {
              if (!pageId) {
                errors.push(
                  'Property source target is not in the active workspace',
                );
                continue;
              }
              for (const target of propertyTargets) {
                const result = setPropertySource(
                  doc,
                  mutation,
                  {
                    pageId,
                    sceneTarget,
                    bindingTarget: target,
                    authoredSource: `{${token.name}}`,
                  },
                  TOKEN_GEOMETRY_PROPAGATION,
                );
                if (result.ok) {
                  succeeded.add(sceneTargetKey(sceneTarget));
                } else {
                  errors.push(result.error.message);
                }
              }
              continue;
            }
            if (sceneTarget.kind !== 'node') {
              errors.push('Instance Property is not supported by this target');
              continue;
            }
            const nodeId = sceneTarget.nodeId;
            const changed = applyToken(
              nodeId,
              token,
              { tokenStore: doc.tokenStore },
              { target: targetOverride },
            );
            if (changed) {
              succeeded.add(nodeId);
              if (pageId) {
                resolvedConsumers.push(
                  ...targets.map((bindingTarget) => ({
                    pageId,
                    sceneTarget,
                    bindingTarget,
                  })),
                );
              }
            }
          }
          if (pageId) {
            materializeTokenDrivenGeometry(
              mutation.scene(pageId),
              resolvedConsumers,
            );
          }
          return { succeeded, errors };
        });
      } catch (error) {
        notify(error instanceof Error ? error.message : `${label} failed`, {
          error: true,
        });
        return {
          applied: 0,
          skipped: selectedTargets.length,
          total: selectedTargets.length,
          alreadyApplied: false,
        };
      }

      const n = outcome.succeeded.size;
      if (n === 0) {
        notify(outcome.errors[0] ?? `${label} failed`, { error: true });
        return {
          applied: 0,
          skipped: selectedTargets.length,
          total: selectedTargets.length,
          alreadyApplied: false,
        };
      }
      if (outcome.errors.length > 0) {
        notify(outcome.errors[0]!, { error: true });
      }
      notify(`Applied “${token.name}” to ${countNoun(n, 'layer')}`);

      return {
        applied: n,
        skipped: selectedTargets.length - n,
        total: selectedTargets.length,
        alreadyApplied: false,
      };
    },
    [selectedTargets, doc, pageId],
  );
}
