import { useCallback } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import {
  asPureReference,
  defaultTargetsForVariable,
  type BindingTarget,
  type VariableType,
} from '@repo/engine/variables';
import {
  compositePropertySourceTargetForToken,
  isPropertySourceTarget,
  nodeAcceptsCompositePropertySource,
  type PropertySourceTarget,
} from '@repo/engine/tokens';
import { setPropertySource } from '@repo/workspace';
import type { BaseNode } from '@repo/engine/nodes';
import {
  applyVariable,
  removeVariable,
  isVariableApplied,
  canApplyVariable,
} from '@/features/editor/core/operations/values';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useScenePageId, useSelectedIds } from '@/features/editor/core/hooks';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

export interface ApplyResult {
  applied: number;
  skipped: number;
  total: number;
  toggledOff: boolean;
}

export interface ApplyOptions {
  /**
   * Override the default binding target for atomic variable types. Ignored
   * for composite types (typography, border, boxShadow), which fan out to
   * fixed sub-field targets. Use to surface an "Apply as..." submenu where
   * the user picks a specific fill/stroke/etc. on a node with several.
   */
  target?: (node: BaseNode) => BindingTarget | undefined;
  /** Apply several explicit compatible targets in one labeled transaction. */
  targets?: readonly BindingTarget[];
}

function hasCompositeSource(node: BaseNode, variablePath: string): boolean {
  return Object.values(node.components.valueSources?.sources ?? {}).some(
    (entry) =>
      entry.subField !== undefined &&
      asPureReference(entry.source) === variablePath,
  );
}

/**
 * Apply a variable to every selected node whose shape accepts it.
 *
 * Routes through the unified `applyVariable` entry point — atomic vs
 * composite dispatch is internal. Toggle semantics:
 *  - If every applicable node is already bound to this variable → unbind
 *    all (composite: removes every sub-binding).
 *  - Otherwise → bind every applicable node that isn't yet bound.
 *
 * Returns counts for toast display. Returns `{ applied: 0, ... }` when no
 * selection or no compatible nodes exist (caller can show a hint).
 */
export function useApplyVariable() {
  const selectedIds = useSelectedIds();
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  return useCallback(
    async (
      variable: { name: string; type: VariableType },
      opts?: ApplyOptions,
    ): Promise<ApplyResult> => {
      const ids = Array.from(selectedIds);
      if (ids.length === 0)
        return { applied: 0, skipped: 0, total: 0, toggledOff: false };

      const graph = requireGraph();

      // Filter the selection to nodes that can carry this variable.
      // For atomic types: a default target (or override) must exist.
      // For composite types: the per-type plan must be non-empty (e.g.
      // typography needs a text node, border needs at least one stroke).
      const explicitTarget = opts?.target;
      const applicable: Array<{
        nodeId: string;
        targetOverride:
          | ReturnType<NonNullable<typeof explicitTarget>>
          | undefined;
        targets: readonly BindingTarget[] | undefined;
        propertyTargets: readonly PropertySourceTarget[] | undefined;
      }> = [];
      for (const nodeId of ids) {
        const node = graph.getNode(nodeId);
        if (!node) continue;
        const compositeTarget = compositePropertySourceTargetForToken(
          variable.type,
        );
        if (compositeTarget !== null) {
          if (
            nodeAcceptsCompositePropertySource(node, compositeTarget) ||
            hasCompositeSource(node, variable.name)
          ) {
            applicable.push({
              nodeId,
              targetOverride: undefined,
              targets: undefined,
              propertyTargets: [compositeTarget],
            });
          }
          continue;
        }
        if (opts?.targets) {
          const targets = opts.targets.filter((target) =>
            canApplyVariable(nodeId, variable, { target }),
          );
          if (targets.length > 0) {
            applicable.push({
              nodeId,
              targetOverride: undefined,
              targets,
              propertyTargets: undefined,
            });
          }
          continue;
        }
        const targetOverride = explicitTarget?.(node);
        if (canApplyVariable(nodeId, variable, { target: targetOverride })) {
          applicable.push({
            nodeId,
            targetOverride,
            targets: undefined,
            propertyTargets: undefined,
          });
        }
      }

      if (applicable.length === 0) {
        // The product-wide toast host surfaces variable-application feedback.
        notify(`No selected layer accepts “${variable.name}”`);
        return {
          applied: 0,
          skipped: ids.length,
          total: ids.length,
          toggledOff: false,
        };
      }

      const allBound =
        opts?.targets === undefined &&
        applicable.every(({ nodeId, targetOverride, propertyTargets }) => {
          const node = graph.getNode(nodeId);
          return propertyTargets?.some((target) => target.kind === 'composite')
            ? node !== undefined && hasCompositeSource(node, variable.name)
            : isVariableApplied(nodeId, variable, { target: targetOverride });
        });

      const label = allBound
        ? `Unbind ${variable.name}`
        : `Apply ${variable.name}`;
      let outcome: { succeeded: Set<string>; errors: string[] };
      try {
        outcome = await runWorkspaceAction(doc, label, (mutation) => {
          const succeeded = new Set<string>();
          const errors: string[] = [];
          for (const {
            nodeId,
            targetOverride,
            targets: explicitTargets,
            propertyTargets: preparedPropertyTargets,
          } of applicable) {
            const node = graph.getNode(nodeId);
            const targets =
              explicitTargets ??
              (targetOverride
                ? [targetOverride]
                : node
                  ? defaultTargetsForVariable(node, variable.type)
                  : []);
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
                const result = setPropertySource(doc, mutation, {
                  pageId,
                  sceneTarget: { kind: 'node', nodeId },
                  bindingTarget: target,
                  authoredSource: allBound ? null : `{${variable.name}}`,
                });
                if (result.ok) {
                  succeeded.add(nodeId);
                } else {
                  errors.push(result.error.message);
                }
              }
              continue;
            }
            const changed = allBound
              ? removeVariable(nodeId, variable, { target: targetOverride })
              : applyVariable(
                  nodeId,
                  variable,
                  { variableStore: doc.variableStore },
                  { target: targetOverride },
                );
            if (changed) succeeded.add(nodeId);
          }
          return { succeeded, errors };
        });
      } catch (error) {
        notify(error instanceof Error ? error.message : `${label} failed`, {
          error: true,
        });
        return {
          applied: 0,
          skipped: ids.length,
          total: ids.length,
          toggledOff: allBound,
        };
      }

      const n = outcome.succeeded.size;
      if (n === 0) {
        notify(outcome.errors[0] ?? `${label} failed`, { error: true });
        return {
          applied: 0,
          skipped: ids.length,
          total: ids.length,
          toggledOff: allBound,
        };
      }
      if (outcome.errors.length > 0) {
        notify(outcome.errors[0]!, { error: true });
      }
      const layers = `${n} layer${n === 1 ? '' : 's'}`;
      notify(
        allBound
          ? `Removed “${variable.name}” from ${layers}`
          : `Applied “${variable.name}” to ${layers}`,
      );

      return {
        applied: n,
        skipped: ids.length - n,
        total: ids.length,
        toggledOff: allBound,
      };
    },
    [selectedIds, doc, pageId],
  );
}
