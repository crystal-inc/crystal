import { useEditingStore } from '@/features/editor/core/stores/editing';

/** Whether a text node is currently being edited. Does NOT re-render on cursor/blink changes. */
export function useIsEditing() {
  return useEditingStore((s) => s.nodeId !== null);
}

/** ID of the node being edited, or null. Re-renders when editing target changes. */
export function useEditingNodeId() {
  return useEditingStore((s) => s.nodeId);
}

/** Full editing state — re-renders on every cursor/selection/blink change. Use sparingly. */
export function useEditingState() {
  const nodeId = useEditingStore((s) => s.nodeId);
  const cursorPos = useEditingStore((s) => s.cursorPos);
  const selectionStart = useEditingStore((s) => s.selectionStart);
  const selectionEnd = useEditingStore((s) => s.selectionEnd);
  return { nodeId, cursorPos, selectionStart, selectionEnd };
}
