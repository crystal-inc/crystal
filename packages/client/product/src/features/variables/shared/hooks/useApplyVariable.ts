import { useCallback } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import {
  defaultTargetsForVariable,
  type BindingTarget,
  type VariableType,
} from '@repo/engine/variables';
import { isNumericPropertySourceTarget } from '@repo/engine/tokens';
import { setPropertySource } from '@repo/workspace';
import type { BaseNode } from '@repo/engine/nodes';
import {
  applyVariable,
  removeVariable,
  isVariableApplied,
  canApplyVariable,
} from '@/features/editor/core/operations/values';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectedIds } from '@/features/editor/core/hooks';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { findScenePage } from '@/features/editor/core/engine/scenePage';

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
  const activePageId = useActivePageStore((state) => state.activePageId);
  return useCallback(
    (
      variable: { name: string; type: VariableType },
      opts?: ApplyOptions,
    ): ApplyResult => {
      const ids = Array.from(selectedIds);
      if (ids.length === 0)
        return { applied: 0, skipped: 0, total: 0, toggledOff: false };

      const graph = requireGraph();
      const pageId = activePageId ?? findScenePage(doc, graph)?.id;
      if (!graph)
        return { applied: 0, skipped: 0, total: 0, toggledOff: false };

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
      }> = [];
      for (const nodeId of ids) {
        const node = graph.getNode(nodeId);
        if (!node) continue;
        const targetOverride = explicitTarget?.(node);
        if (canApplyVariable(nodeId, variable, { target: targetOverride })) {
          applicable.push({ nodeId, targetOverride });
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

      const allBound = applicable.every(({ nodeId, targetOverride }) =>
        isVariableApplied(nodeId, variable, { target: targetOverride }),
      );

      const label = allBound
        ? `Unbind ${variable.name}`
        : `Apply ${variable.name}`;
      runWorkspaceAction(doc, label, (mutation) => {
        for (const { nodeId, targetOverride } of applicable) {
          const node = graph.getNode(nodeId);
          const targets = targetOverride
            ? [targetOverride]
            : node
              ? defaultTargetsForVariable(node, variable.type)
              : [];
          const numericTargets = targets.filter(isNumericPropertySourceTarget);
          if (numericTargets.length > 0 && pageId) {
            for (const target of numericTargets) {
              setPropertySource(doc, mutation, {
                pageId,
                sceneTarget: { kind: 'node', nodeId },
                bindingTarget: target,
                authoredSource: allBound ? null : `{${variable.name}}`,
              });
            }
          } else if (allBound) {
            removeVariable(nodeId, variable, { target: targetOverride });
          } else {
            applyVariable(
              nodeId,
              variable,
              { variableStore: doc.variableStore },
              { target: targetOverride },
            );
          }
        }
      }).catch((e) => console.error(`${label} failed:`, e));

      const n = applicable.length;
      const layers = `${n} layer${n === 1 ? '' : 's'}`;
      notify(
        allBound
          ? `Removed “${variable.name}” from ${layers}`
          : `Applied “${variable.name}” to ${layers}`,
      );

      return {
        applied: applicable.length,
        skipped: ids.length - applicable.length,
        total: ids.length,
        toggledOff: allBound,
      };
    },
    [selectedIds, doc, activePageId],
  );
}
