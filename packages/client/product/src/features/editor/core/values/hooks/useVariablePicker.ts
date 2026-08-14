import { useCallback, useState, type MouseEvent } from 'react';
import type { BindingTarget, VariableType } from '@repo/engine/variables';
import {
  applyVariable,
  clearBindingAt,
  setNumericPropertySource,
} from '@/features/editor/core/operations/values';
import { isNumericPropertySourceTarget } from '@repo/engine/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { useNodeValueSources } from './useNodeValueSources';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';

/**
 * State machine shared by every input that surfaces a `{variable}` pill +
 * picker popover — ColorInput, PropertyInput, VariableBindTrigger, etc. The
 * hook wraps:
 *
 *  - looking up the current binding for `(nodeId, target)`
 *  - tracking the anchor rect so callers can position a VariablePicker
 *  - bind / detach actions that also close the popover
 *
 * Returning `undefined` binding when either `nodeId` or `target` is absent
 * keeps the call sites' conditional rendering tidy.
 */
export function useVariablePicker(
  nodeId: string | undefined,
  target: BindingTarget | undefined,
) {
  const bindings = useNodeValueSources(nodeId ?? '');
  const doc = useWorkspaceDoc();
  const activePageId = useActivePageStore((state) => state.activePageId);
  const pageId = activePageId ?? findScenePage(doc, requireGraph())?.id;
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  const binding =
    nodeId && target ? getBindingForTarget(bindings, target) : undefined;

  const openPicker = useCallback((e: MouseEvent) => {
    setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }, []);

  const closePicker = useCallback(() => setAnchorRect(null), []);

  const bind = useCallback(
    (variable: { name: string; type: VariableType }) => {
      if (nodeId && target) {
        if (isNumericPropertySourceTarget(target)) {
          if (!pageId) return;
          setNumericPropertySource({
            doc,
            pageId,
            sceneTarget: { kind: 'node', nodeId },
            target,
            text: `{${variable.name}}`,
          }).catch((e) => console.error('Bind variable failed:', e));
          setAnchorRect(null);
          return;
        }
        runWorkspaceAction(doc, 'Bind variable', () => {
          applyVariable(
            nodeId,
            variable,
            { variableStore: doc.variableStore },
            { target },
          );
        }).catch((e) => console.error('Bind variable failed:', e));
      }
      setAnchorRect(null);
    },
    [nodeId, target, doc, pageId],
  );

  const detach = useCallback(() => {
    if (nodeId && target) {
      if (isNumericPropertySourceTarget(target)) {
        if (!pageId) return;
        setNumericPropertySource({
          doc,
          pageId,
          sceneTarget: { kind: 'node', nodeId },
          target,
          text: null,
        }).catch((e) => console.error('Unbind variable failed:', e));
        setAnchorRect(null);
        return;
      }
      runWorkspaceAction(doc, 'Unbind variable', () => {
        clearBindingAt(nodeId, target);
      }).catch((e) => console.error('Unbind variable failed:', e));
    }
    setAnchorRect(null);
  }, [nodeId, target, doc, pageId]);

  return { binding, anchorRect, openPicker, closePicker, bind, detach };
}
