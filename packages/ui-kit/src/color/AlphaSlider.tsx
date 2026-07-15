import { useRef, useCallback } from 'react';
import { hsvaToRgba, rgbaToCss, type HSVA } from '@repo/paint';
import { CHECKERBOARD_STYLE } from './checkerboard';
import { usePointerOwnership } from './usePointerOwnership';

interface AlphaSliderProps {
  hsva: HSVA;
  onChange: (hsva: HSVA) => void;
  /** Fired when a drag/click begins (before the first `onChange`) — lets a
   *  consumer open a batch-on-release write session so the whole gesture is one
   *  undo entry. Purely a callback out; this component holds no session state. */
  onInteractionStart?: () => void;
  /** Fired when the drag/click ends (pointer up / cancel). */
  onInteractionEnd?: () => void;
  onInteractionCancel?: () => void;
}

export function AlphaSlider({ hsva, onChange, onInteractionStart, onInteractionEnd, onInteractionCancel }: AlphaSliderProps) {
  const barRef = useRef<HTMLDivElement>(null);

  const handlePointer = useCallback(
    (e: React.PointerEvent) => {
      const bar = barRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      const a = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      onChange({ ...hsva, a });
    },
    [hsva, onChange],
  );

  const opaqueColor = rgbaToCss(hsvaToRgba({ ...hsva, a: 1 }));
  const pointer = usePointerOwnership({
    onStart: onInteractionStart,
    onUpdate: handlePointer,
    onCommit: onInteractionEnd,
    onCancel: onInteractionCancel,
  });

  return (
    <div className="relative h-3 w-full rounded-sm cursor-pointer overflow-hidden">
      <div className="absolute inset-0" style={CHECKERBOARD_STYLE} />
      <div
        ref={barRef}
        role="slider"
        aria-label="Alpha"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsva.a * 100)}
        className="absolute inset-0"
        style={{ background: `linear-gradient(to right, transparent, ${opaqueColor})`, touchAction: 'none' }}
        {...pointer}
      >
        <div
          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 border-2 border-foreground rounded-full shadow-sm pointer-events-none"
          style={{ left: `${hsva.a * 100}%` }}
        />
      </div>
    </div>
  );
}
