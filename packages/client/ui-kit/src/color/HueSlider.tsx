import { useRef, useCallback } from 'react';
import type { HSVA } from '@repo/paint';
import { cn } from '../utils/cn';
import { COLOR_PERCENT_SCALE, HUE_CYCLE_DEGREES } from './metrics';
import { sliderValueFromKey } from './sliderKeyboard';
import {
  COLOR_SLIDER_FOCUS_CLASS_NAME,
  COLOR_SLIDER_THUMB_CLASS_NAME,
} from './styles';
import { usePointerOwnership } from './usePointerOwnership';

const HUE_KEYBOARD_STEP = 1;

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
        Math.min(
          HUE_CYCLE_DEGREES,
          ((e.clientX - rect.left) / rect.width) * HUE_CYCLE_DEGREES,
        ),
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

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      const next = sliderValueFromKey(event.key, hsva.h, {
        min: 0,
        max: HUE_CYCLE_DEGREES,
        step: HUE_KEYBOARD_STEP,
      });
      if (next === null) return;

      event.preventDefault();
      if (next === hsva.h) return;
      onInteractionStart?.();
      onChange({ ...hsva, h: next });
      onInteractionEnd?.();
    },
    [hsva, onChange, onInteractionEnd, onInteractionStart],
  );

  return (
    <div
      ref={barRef}
      role='slider'
      tabIndex={0}
      aria-label='Hue'
      aria-orientation='horizontal'
      aria-valuemin={0}
      aria-valuemax={HUE_CYCLE_DEGREES}
      aria-valuenow={Math.round(hsva.h)}
      className={cn(
        'relative h-3 w-full cursor-pointer rounded-full ring-1 ring-inset ring-foreground/10',
        COLOR_SLIDER_FOCUS_CLASS_NAME,
      )}
      style={{
        background:
          'linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)',
        touchAction: 'none',
      }}
      onKeyDown={handleKeyDown}
      {...pointer}
    >
      <div
        className={COLOR_SLIDER_THUMB_CLASS_NAME}
        style={{
          left: `clamp(7px, ${(hsva.h / HUE_CYCLE_DEGREES) * COLOR_PERCENT_SCALE}%, calc(100% - 7px))`,
        }}
      />
    </div>
  );
}
