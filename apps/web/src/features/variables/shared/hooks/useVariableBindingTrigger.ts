import { useCallback, useState, type MouseEvent } from 'react';
import type { BindingTarget } from '@repo/engine/variables';
import { applyVariableBinding, removeVariableBinding } from '@/features/editor/core/operations/variables';
import { getHistoryManager } from '@/shared/history/useHistory';
import { useNodeBindings, getBindingForTarget } from './useNodeBindings';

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
export function useVariableBindingTrigger(
  nodeId: string | undefined,
  target: BindingTarget | undefined,
) {
  const bindings = useNodeBindings(nodeId ?? '');
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  const binding = nodeId && target ? getBindingForTarget(bindings, target) : undefined;

  const openPicker = useCallback((e: MouseEvent) => {
    setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }, []);

  const closePicker = useCallback(() => setAnchorRect(null), []);

  const bind = useCallback(
    (variablePath: string) => {
      if (nodeId && target) {
        getHistoryManager().capture('Bind variable');
        applyVariableBinding(nodeId, target, variablePath);
      }
      setAnchorRect(null);
    },
    [nodeId, target],
  );

  const detach = useCallback(() => {
    if (nodeId && target) {
      getHistoryManager().capture('Unbind variable');
      removeVariableBinding(nodeId, target);
    }
    setAnchorRect(null);
  }, [nodeId, target]);

  return { binding, anchorRect, openPicker, closePicker, bind, detach };
}
