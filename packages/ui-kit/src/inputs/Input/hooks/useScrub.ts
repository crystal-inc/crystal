import { useState, useRef, useCallback, type PointerEvent } from 'react';
import { useWindowEvent } from '@repo/shared/react';

interface UseScrubOptions {
  value: number;
  onChange: (v: number) => void;
  clamp: (v: number) => number;
  step: number;
  /** Fires once when a scrub gesture begins (pointer-down on the drag label). */
  onScrubStart?: () => void;
}

export function useScrub({ value, onChange, clamp, step, onScrubStart }: UseScrubOptions) {
  const [scrubbing, setScrubbing] = useState(false);
  const scrubStartValue = useRef(value);
  const accumulatedDelta = useRef(0);

  const startScrub = useCallback(
    (e: PointerEvent) => {
      e.preventDefault();
      scrubStartValue.current = value;
      accumulatedDelta.current = 0;
      setScrubbing(true);
      onScrubStart?.();
      (e.currentTarget as HTMLElement).requestPointerLock();
    },
    [value, onScrubStart],
  );

  const handleMove = useCallback(
    (e: MouseEvent) => {
      const multiplier = e.shiftKey ? 10 : 1;
      accumulatedDelta.current += e.movementX * step * multiplier;
      onChange(clamp(scrubStartValue.current + accumulatedDelta.current));
    },
    [step, onChange, clamp],
  );

  const handleUp = useCallback(() => {
    setScrubbing(false);
    document.exitPointerLock();
  }, []);

  useWindowEvent('mousemove', handleMove, scrubbing);
  useWindowEvent('mouseup', handleUp, scrubbing);

  return { scrubbing, startScrub };
}
