import { useToolStore } from '@/features/editor/core/stores/tools'

/** Active tool + sub-tools only — no pendingImage subscription. */
export function useActiveTool() {
  const activeTool = useToolStore((s) => s.activeTool)
  const activeSubTools = useToolStore((s) => s.activeSubTools)
  const setTool = useToolStore((s) => s.setTool)
  const setSubTool = useToolStore((s) => s.setSubTool)
  return { activeTool, activeSubTools, setTool, setSubTool }
}

/** Pending image only — re-renders only when image changes. */
export function usePendingImage() {
  const pendingImage = useToolStore((s) => s.pendingImage)
  const setPendingImage = useToolStore((s) => s.setPendingImage)
  return { pendingImage, setPendingImage }
}

/**
 * @deprecated Use useActiveTool() + usePendingImage() instead.
 */
export function useTool() {
  const activeTool = useToolStore((s) => s.activeTool)
  const activeSubTools = useToolStore((s) => s.activeSubTools)
  const pendingImage = useToolStore((s) => s.pendingImage)
  const setTool = useToolStore((s) => s.setTool)
  const setSubTool = useToolStore((s) => s.setSubTool)
  const setPendingImage = useToolStore((s) => s.setPendingImage)
  return { activeTool, activeSubTools, pendingImage, setTool, setSubTool, setPendingImage }
}
