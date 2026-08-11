import { useRef, useCallback } from 'react';
import type { HSVA } from '@repo/paint';
import { usePointerOwnership } from './usePointerOwnership';

interface HueSliderProps {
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

export function HueSlider({
  hsva,
  onChange,
  onInteractionStart,
  onInteractionEnd,
  onInteractionCancel,
}: HueSliderProps) {
  const barRef = useRef<HTMLDivElement>(null);

  const handlePointer = useCallback(
    (e: React.PointerEvent) => {
      const bar = barRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      const h = Math.max(
        0,
        Math.min(360, ((e.clientX - rect.left) / rect.width) * 360),
      );
      onChange({ ...hsva, h });
    },
    [hsva, onChange],
  );

  const pointer = usePointerOwnership({
    onStart: onInteractionStart,
    onUpdate: handlePointer,
    onCommit: onInteractionEnd,
    onCancel: onInteractionCancel,
  });

  return (
    <div
      ref={barRef}
      role='slider'
      aria-label='Hue'
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(hsva.h)}
      className='relative h-3 w-full cursor-pointer rounded-full ring-1 ring-inset ring-foreground/10'
      style={{
        background:
          'linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)',
        touchAction: 'none',
      }}
      {...pointer}
    >
      <div
        className='pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.3)]'
        style={{
          left: `clamp(7px, ${(hsva.h / 360) * 100}%, calc(100% - 7px))`,
        }}
      />
    </div>
  );
}
