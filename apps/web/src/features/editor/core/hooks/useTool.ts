import { useToolStore } from '@/features/editor/shared/stores/tools'

/** Wraps Zustand tool store. Returns activeTool, setTool, setSubTool, etc. */
export function useTool() {
  const activeTool = useToolStore((s) => s.activeTool)
  const activeSubTools = useToolStore((s) => s.activeSubTools)
  const pendingImage = useToolStore((s) => s.pendingImage)
  const setTool = useToolStore((s) => s.setTool)
  const setSubTool = useToolStore((s) => s.setSubTool)
  const pencilSmoothing = useToolStore((s) => s.pencilSmoothing)
  const setPendingImage = useToolStore((s) => s.setPendingImage)
  const setPencilSmoothing = useToolStore((s) => s.setPencilSmoothing)
  return { activeTool, activeSubTools, pendingImage, pencilSmoothing, setTool, setSubTool, setPendingImage, setPencilSmoothing }
}
