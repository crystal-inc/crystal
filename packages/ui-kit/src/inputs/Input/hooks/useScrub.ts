import { useState, useRef, useEffect, useCallback, type PointerEvent } from 'react';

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

  useEffect(() => {
    if (!scrubbing) return;

    const handleMove = (e: MouseEvent) => {
      const multiplier = e.shiftKey ? 10 : 1;
      accumulatedDelta.current += e.movementX * step * multiplier;
      onChange(clamp(scrubStartValue.current + accumulatedDelta.current));
    };

    const handleUp = () => {
      setScrubbing(false);
      document.exitPointerLock();
    };

    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
    return () => {
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', handleUp);
      document.exitPointerLock();
    };
  }, [scrubbing, step, onChange, clamp]);

  return { scrubbing, startScrub };
}
