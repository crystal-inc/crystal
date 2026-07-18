import { useState, useRef, useEffect, useCallback, type PointerEvent } from 'react';
import { useMountEffect, useWindowEvent } from '@repo/shared/react';

interface UseScrubOptions {
  value: number;
  onChange: (v: number) => void;
  clamp: (v: number) => number;
  step: number;
  /** Fires once when a scrub gesture begins (pointer-down on the drag label). */
  onScrubStart?: () => void;
  /** Fires once when a scrub ends normally (pointer released). Pairs with
   *  `onScrubStart` to bracket the gesture — a batch-on-release write path
   *  commits its single undo entry here. */
  onScrubEnd?: () => void;
  /** Fires once when a scrub is abandoned (Escape). The gesture produced live
   *  previews but should leave NO committed change — the write path reverts to
   *  the pre-scrub state here. */
  onScrubCancel?: () => void;
}

export function useScrub({
  value,
  onChange,
  clamp,
  step,
  onScrubStart,
  onScrubEnd,
  onScrubCancel,
}: UseScrubOptions) {
  const [scrubbing, setScrubbing] = useState(false);
  const active = useRef(false);
  const cancelCallback = useRef(onScrubCancel);
  useEffect(() => {
    cancelCallback.current = onScrubCancel;
  });
  const scrubStartValue = useRef(value);
  const accumulatedDelta = useRef(0);

  const startScrub = useCallback(
    (e: PointerEvent) => {
      if (active.current) return;
      e.preventDefault();
      scrubStartValue.current = value;
      accumulatedDelta.current = 0;
      active.current = true;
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

  // Single teardown for both outcomes: exit pointer lock, drop the scrubbing
  // flag (which detaches the window listeners), and fire exactly one of
  // end/cancel. `scrubbing` gating the listeners means a release after an
  // Escape can't double-fire — the mouseup listener is already gone.
  const finish = useCallback(
    (cancelled: boolean) => {
      if (!active.current) return;
      active.current = false;
      setScrubbing(false);
      document.exitPointerLock();
      if (cancelled) onScrubCancel?.();
      else onScrubEnd?.();
    },
    [onScrubEnd, onScrubCancel],
  );

  const handleUp = useCallback(() => finish(false), [finish]);
  const handleBlur = useCallback(() => finish(true), [finish]);
  const handleKey = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish(true);
    },
    [finish],
  );

  useWindowEvent('mousemove', handleMove, scrubbing);
  useWindowEvent('mouseup', handleUp, scrubbing);
  useWindowEvent('keydown', handleKey, scrubbing);
  useWindowEvent('blur', handleBlur, scrubbing);
  useMountEffect(() => () => {
    if (!active.current) return;
    active.current = false;
    document.exitPointerLock();
    cancelCallback.current?.();
  });

  return { scrubbing, startScrub };
}
