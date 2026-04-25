import { useState, useRef, useCallback, type PointerEvent } from 'react';
import { useWindowEvent } from '../../../hooks/useWindowEvent';

interface UseScrubOptions {
  value: number;
  onChange: (v: number) => void;
  clamp: (v: number) => number;
  step: number;
}

export function useScrub({ value, onChange, clamp, step }: UseScrubOptions) {
  const [scrubbing, setScrubbing] = useState(false);
  const scrubStartValue = useRef(value);
  const accumulatedDelta = useRef(0);

  const startScrub = useCallback(
    (e: PointerEvent) => {
      e.preventDefault();
      scrubStartValue.current = value;
      accumulatedDelta.current = 0;
      setScrubbing(true);
      (e.currentTarget as HTMLElement).requestPointerLock();
    },
    [value],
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
