import { useToolStore } from '@/features/editor/shared/stores/tools'

export function useTool() {
  const activeTool = useToolStore((s) => s.activeTool)
  const activeSubTools = useToolStore((s) => s.activeSubTools)
  const pendingImage = useToolStore((s) => s.pendingImage)
  const setTool = useToolStore((s) => s.setTool)
  const setSubTool = useToolStore((s) => s.setSubTool)
  const setPendingImage = useToolStore((s) => s.setPendingImage)
  return { activeTool, activeSubTools, pendingImage, setTool, setSubTool, setPendingImage }
}
