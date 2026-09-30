import { useState, useRef, useCallback, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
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

interface ScrubDraft {
  value: number;
  controlledAtStart: number;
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
  const [draft, setDraft] = useState<ScrubDraft | null>(null);
  const active = useRef(false);
  const cancelCallback = useRef(onScrubCancel);
  const scrubStartValue = useRef(value);
  const accumulatedDelta = useRef(0);
  const controlledCaughtUp =
    draft !== null && !scrubbing && !Object.is(value, draft.controlledAtStart);
  if (controlledCaughtUp) {
    // The owner accepted (or replaced) the preview. Retire this completed
    // gesture now so a later undo back to `controlledAtStart` cannot revive it.
    setDraft(null);
  }
  const displayValue =
    draft &&
    !controlledCaughtUp &&
    (scrubbing || Object.is(value, draft.controlledAtStart))
      ? draft.value
      : value;

  const startScrub = useCallback(
    (e: PointerEvent) => {
      if (active.current) return;
      e.preventDefault();
      scrubStartValue.current = displayValue;
      accumulatedDelta.current = 0;
      cancelCallback.current = onScrubCancel;
      active.current = true;
      setDraft({ value: displayValue, controlledAtStart: value });
      setScrubbing(true);
      onScrubStart?.();
      (e.currentTarget as HTMLElement).requestPointerLock();
    },
    [displayValue, value, onScrubStart, onScrubCancel],
  );

  const handleMove = useCallback(
    (e: MouseEvent) => {
      if (!active.current) return;
      const multiplier = e.shiftKey ? 10 : 1;
      accumulatedDelta.current += e.movementX * step * multiplier;
      const next = clamp(scrubStartValue.current + accumulatedDelta.current);
      // React batches continuous-event updates. Flush only this tiny input
      // subtree before the external preview path does renderer/IPC work, so the
      // user sees the value in the same movement frame.
      flushSync(() => {
        setDraft((current) => ({
          value: next,
          controlledAtStart: current?.controlledAtStart ?? value,
        }));
      });
      onChange(next);
    },
    [step, onChange, clamp, value],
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
      if (cancelled) {
        flushSync(() => {
          setDraft({
            value: scrubStartValue.current,
            controlledAtStart: value,
          });
        });
        onScrubCancel?.();
      } else {
        onScrubEnd?.();
      }
    },
    [value, onScrubEnd, onScrubCancel],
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

  return { scrubbing, displayValue, startScrub };
}
