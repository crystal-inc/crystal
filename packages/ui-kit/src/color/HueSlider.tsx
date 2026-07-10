import { useRef, useCallback } from 'react';
import type { HSVA } from '@repo/paint';

interface HueSliderProps {
  hsva: HSVA;
  onChange: (hsva: HSVA) => void;
  /** Fired when a drag/click begins (before the first `onChange`) — lets a
   *  consumer open a batch-on-release write session so the whole gesture is one
   *  undo entry. Purely a callback out; this component holds no session state. */
  onInteractionStart?: () => void;
  /** Fired when the drag/click ends (pointer up / cancel). */
  onInteractionEnd?: () => void;
}

export function HueSlider({ hsva, onChange, onInteractionStart, onInteractionEnd }: HueSliderProps) {
  const dragging = useRef(false);
  const barRef = useRef<HTMLDivElement>(null);

  const handlePointer = useCallback(
    (e: React.PointerEvent) => {
      const bar = barRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      const h = Math.max(0, Math.min(360, ((e.clientX - rect.left) / rect.width) * 360));
      onChange({ ...hsva, h });
    },
    [hsva, onChange],
  );

  return (
    <div
      ref={barRef}
      role="slider"
      aria-label="Hue"
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(hsva.h)}
      className="relative h-3 w-full rounded-sm cursor-pointer"
      style={{ background: 'linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)' }}
      onPointerDown={(e) => { onInteractionStart?.(); dragging.current = true; (e.target as HTMLElement).setPointerCapture(e.pointerId); handlePointer(e); }}
      onPointerMove={(e) => { if (dragging.current) handlePointer(e); }}
      onPointerUp={() => { if (!dragging.current) return; dragging.current = false; onInteractionEnd?.(); }}
      onPointerCancel={() => { if (!dragging.current) return; dragging.current = false; onInteractionEnd?.(); }}
    >
      <div
        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 border-2 border-foreground rounded-full shadow-sm pointer-events-none"
        style={{ left: `${(hsva.h / 360) * 100}%` }}
      />
    </div>
  );
}
