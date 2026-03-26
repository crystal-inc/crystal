import { useViewportStore } from '@/features/editor/shared/stores/viewport'

export function useViewport() {
  const x = useViewportStore((s) => s.x)
  const y = useViewportStore((s) => s.y)
  const scale = useViewportStore((s) => s.scale)
  const setViewport = useViewportStore((s) => s.setViewport)
  const resetViewport = useViewportStore((s) => s.resetViewport)
  return { x, y, scale, setViewport, resetViewport }
}
