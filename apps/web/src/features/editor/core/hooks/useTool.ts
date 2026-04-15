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
