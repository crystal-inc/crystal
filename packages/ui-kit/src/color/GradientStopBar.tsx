import { useRef, useCallback } from 'react';
import { rgbaToCss, type ColorStop, type RGBA } from '@repo/paint';

interface GradientStopBarProps {
  stops: ColorStop[];
  selectedIndex: number;
  onChange: (stops: ColorStop[]) => void;
  onSelectStop: (index: number) => void;
  /** Fired when a stop drag begins (before the first `onChange`) — lets a
   *  consumer open a batch-on-release write session so the whole drag is one
   *  undo entry. Purely a callback out; this component holds no session state. */
  onInteractionStart?: () => void;
  /** Fired when the stop drag ends (pointer up / cancel). */
  onInteractionEnd?: () => void;
}

export function GradientStopBar({
  stops,
  selectedIndex,
  onChange,
  onSelectStop,
  onInteractionStart,
  onInteractionEnd,
}: GradientStopBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const dragging = useRef<number | null>(null);

  const gradientCss = stops
    .map((s) => `${rgbaToCss(s.color)} ${s.position * 100}%`)
    .join(', ');

  const handlePointerDown = useCallback(
    (index: number, e: React.PointerEvent) => {
      e.stopPropagation();
      onInteractionStart?.();
      dragging.current = index;
      onSelectStop(index);
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    },
    [onSelectStop, onInteractionStart],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (dragging.current === null) return;
      const bar = barRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      const pos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));

      const newStops = [...stops];
      const updatedStop = { ...newStops[dragging.current]!, position: pos };
      newStops[dragging.current!] = updatedStop;
      newStops.sort((a, b) => a.position - b.position);
      const newIndex = newStops.indexOf(updatedStop);
      dragging.current = newIndex;
      onChange(newStops);
      onSelectStop(newIndex);
    },
    [stops, onChange, onSelectStop],
  );

  const handlePointerUp = useCallback(() => {
    if (dragging.current === null) return;
    dragging.current = null;
    onInteractionEnd?.();
  }, [onInteractionEnd]);

  const handleBarClick = useCallback(
    (e: React.MouseEvent) => {
      if (dragging.current !== null) return;
      const bar = barRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      const pos = (e.clientX - rect.left) / rect.width;
      const newColor: RGBA = { r: 0.5, g: 0.5, b: 0.5, a: 1 };
      const newStops = [...stops, { position: pos, color: newColor }];
      newStops.sort((a, b) => a.position - b.position);
      onChange(newStops);
      const newIndex = newStops.findIndex((s) => s.position === pos && s.color === newColor);
      onSelectStop(newIndex >= 0 ? newIndex : 0);
    },
    [stops, onChange, onSelectStop],
  );

  return (
    <div
      ref={barRef}
      className="relative h-6 w-full rounded-sm cursor-pointer"
      style={{ background: `linear-gradient(to right, ${gradientCss})` }}
      onClick={handleBarClick}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {stops.map((stop, i) => (
        <div
          key={`${stop.position.toFixed(4)}-${stop.color.r.toFixed(3)}-${stop.color.g.toFixed(3)}-${stop.color.b.toFixed(3)}`}
          className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-5 rounded-sm border-2 cursor-grab ${
            i === selectedIndex ? 'border-white' : 'border-foreground-muted'
          }`}
          style={{ left: `${stop.position * 100}%`, backgroundColor: rgbaToCss(stop.color) }}
          onPointerDown={(e) => handlePointerDown(i, e)}
          onDoubleClick={() => { if (stops.length > 2) { onChange(stops.filter((_, idx) => idx !== i)); onSelectStop(Math.min(i, stops.length - 2)); } }}
        />
      ))}
    </div>
  );
}
