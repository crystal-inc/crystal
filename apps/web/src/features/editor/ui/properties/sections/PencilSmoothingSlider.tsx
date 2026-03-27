import { useTool } from '@/features/editor/core/hooks/useTool'

/** Smoothing slider shown when pencil tool is active. */
export function PencilSmoothingSlider() {
  const { activeTool, activeSubTools, pencilSmoothing, setPencilSmoothing } = useTool()

  if (activeTool !== 'pen' || activeSubTools['pen'] !== 'pencil') return null

  return (
    <div className="flex items-center gap-2 px-3 py-1.5">
      <label className="text-xs text-foreground-secondary whitespace-nowrap">Smoothing</label>
      <input
        type="range"
        min={0}
        max={100}
        value={pencilSmoothing}
        onChange={(e) => setPencilSmoothing(Number(e.target.value))}
        className="w-20 h-1 accent-primary"
      />
      <span className="text-xs text-foreground-secondary w-8 text-right">{pencilSmoothing}%</span>
    </div>
  )
}
