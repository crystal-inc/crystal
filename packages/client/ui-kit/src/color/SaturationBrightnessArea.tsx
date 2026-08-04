import { useRef, useCallback } from 'react';
import type { HSVA } from '@repo/paint';
import { usePointerOwnership } from './usePointerOwnership';

interface SaturationBrightnessAreaProps {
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

export function SaturationBrightnessArea({
  hsva,
  onChange,
  onInteractionStart,
  onInteractionEnd,
  onInteractionCancel,
}: SaturationBrightnessAreaProps) {
  const areaRef = useRef<HTMLDivElement>(null);

  const handlePointer = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const area = areaRef.current;
      if (!area) return;
      const rect = area.getBoundingClientRect();
      const s = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const v = Math.max(
        0,
        Math.min(1, 1 - (e.clientY - rect.top) / rect.height),
      );
      onChange({ ...hsva, s, v });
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
      ref={areaRef}
      className='relative h-[140px] w-[240px] cursor-crosshair overflow-hidden rounded-md ring-1 ring-inset ring-foreground/10'
      role='application'
      aria-label='Color saturation and brightness'
      style={{
        backgroundColor: `hsl(${hsva.h} 100% 50%)`,
        backgroundImage:
          'linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)',
        touchAction: 'none',
      }}
      {...pointer}
    >
      <div
        className='pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.35)]'
        style={{
          left: `clamp(7px, ${hsva.s * 100}%, calc(100% - 7px))`,
          top: `clamp(7px, ${(1 - hsva.v) * 100}%, calc(100% - 7px))`,
        }}
      />
    </div>
  );
}
