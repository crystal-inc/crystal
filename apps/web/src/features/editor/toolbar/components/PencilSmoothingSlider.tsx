import { useToolStore } from '@/features/editor/shared/stores/tools';

export function PencilSmoothingSlider() {
  const activeTool = useToolStore((s) => s.activeTool);
  const activeSubTool = useToolStore((s) => s.activeSubTools.pen);
  const smoothing = useToolStore((s) => s.pencilSmoothing);
  const setSmoothing = useToolStore((s) => s.setPencilSmoothing);

  if (activeTool !== 'pen' || activeSubTool !== 'pencil') return null;

  return (
    <div className="flex items-center gap-2 px-3 py-1.5">
      <label className="text-xs text-foreground-secondary whitespace-nowrap">Smoothing</label>
      <input
        type="range"
        min={0}
        max={100}
        value={smoothing}
        onChange={(e) => setSmoothing(Number(e.target.value))}
        className="w-20 h-1 accent-primary"
      />
      <span className="text-xs text-foreground-secondary w-8 text-right">{smoothing}%</span>
    </div>
  );
}
