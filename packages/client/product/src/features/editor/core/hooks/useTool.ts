import { useToolStore } from '@/features/editor/core/stores/tools';

/** Active tool + sub-tools only — no pendingDrop subscription. */
export function useActiveTool() {
  const activeTool = useToolStore((s) => s.activeTool);
  const activeSubTools = useToolStore((s) => s.activeSubTools);
  const setTool = useToolStore((s) => s.setTool);
  const setSubTool = useToolStore((s) => s.setSubTool);
  return { activeTool, activeSubTools, setTool, setSubTool };
}

/** Pending drop only — re-renders only when drop changes. */
export function usePendingDrop() {
  const pendingDrop = useToolStore((s) => s.pendingDrop);
  const setPendingDrop = useToolStore((s) => s.setPendingDrop);
  const finishImagePlacement = useToolStore((s) => s.finishImagePlacement);
  return { pendingDrop, setPendingDrop, finishImagePlacement };
}
