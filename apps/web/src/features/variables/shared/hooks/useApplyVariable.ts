import { useCallback } from 'react';
import {
  bindingTargetKey,
  defaultTargetForVariable,
  expectedTypeForTarget,
  type BindingTarget,
  type VariableType,
} from '@repo/engine/variables';
import type { BaseNode, VariableBinding } from '@repo/engine/nodes';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectedIds } from '@/features/editor/core/hooks';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import { getHistoryManager } from '@/shared/history/useHistory';

export interface ApplyResult {
  applied: number;
  skipped: number;
  total: number;
  toggledOff: boolean;
}

export interface ApplyOptions {
  /**
   * Resolve which binding target on `node` should receive the variable. When
   * omitted, falls back to `defaultTargetForVariable(node, variable.type)` —
   * the first-match heuristic. Pass an explicit builder to target a specific
   * fill/stroke/etc. (e.g. from an "Apply as..." submenu).
   */
  target?: (node: BaseNode) => BindingTarget | undefined;
}

/**
 * Apply a variable to every selected node whose type accepts it.
 *
 * Toggle semantics: if every applicable target already holds the same
 * binding → unbind them all. Otherwise → extend the binding to every
 * applicable target that doesn't already have it.
 *
 * Returns counts for toast display. Returns `{ applied: 0, ... }` when
 * no selection or no compatible nodes exist (caller can show a hint).
 */
export function useApplyVariable() {
  const selectedIds = useSelectedIds();
  return useCallback((
    variable: { name: string; type: VariableType },
    opts?: ApplyOptions,
  ): ApplyResult => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return { applied: 0, skipped: 0, total: 0, toggledOff: false };

    const ws = useWorkspaceStore.getState().workspace;
    if (!ws) return { applied: 0, skipped: 0, total: 0, toggledOff: false };
    const graph = useSceneStore.getState().graph;
    const resolveTarget = opts?.target ?? ((node: BaseNode) => defaultTargetForVariable(node, variable.type));

    const targets: Array<{ nodeId: string; target: BindingTarget }> = [];
    for (const nodeId of ids) {
      const node = graph.getNode(nodeId);
      if (!node) continue;
      const target = resolveTarget(node);
      if (target) targets.push({ nodeId, target });
    }

    if (targets.length === 0) {
      return { applied: 0, skipped: ids.length, total: ids.length, toggledOff: false };
    }

    const allBound = targets.every(({ nodeId, target }) => {
      const node = graph.getNode(nodeId);
      const existing = node?.components.variableBindings?.bindings?.[bindingTargetKey(target)];
      return existing?.variablePath === variable.name;
    });

    getHistoryManager().capture(allBound ? `Unbind ${variable.name}` : `Apply ${variable.name}`);
    for (const { nodeId, target } of targets) {
      const node = graph.getNode(nodeId);
      if (!node) continue;
      const prev = node.components.variableBindings?.bindings ?? {};
      const key = bindingTargetKey(target);
      const next: Record<string, VariableBinding> = { ...prev };
      if (allBound) {
        delete next[key];
      } else {
        next[key] = { variablePath: variable.name, expectedType: expectedTypeForTarget(target) };
      }
      graph.updateComponent(nodeId, 'variableBindings', { bindings: next });
    }
    useWorkspaceStore.setState((s) => ({ wsVersion: s.wsVersion + 1 }));

    return {
      applied: targets.length,
      skipped: ids.length - targets.length,
      total: ids.length,
      toggledOff: allBound,
    };
  }, [selectedIds]);
}
