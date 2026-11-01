import {
  useState,
  useRef,
  useCallback,
  useEffectEvent,
  type PointerEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { useMountEffect, useWindowEvent } from '@repo/shared/react';
import { performHaptic } from '../../../feedback/haptics';
import {
  scrubHaptic,
  SCRUB_TICK_INTERVAL_MS,
  type ScrubHaptics,
} from './scrubHaptics';

interface UseScrubOptions {
  value: number;
  onChange: (v: number) => void;
  clamp: (v: number) => number;
  step: number;
  precision?: number;
  /** Absolute result grid while Shift is held; defaults to ten ordinary steps. */
  shiftSnapStep?: number;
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
  /** What the gesture feels like beyond its steps and range limits. */
  haptics?: ScrubHaptics;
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
  precision,
  shiftSnapStep = step * 10,
  onScrubStart,
  onScrubEnd,
  onScrubCancel,
  haptics,
}: UseScrubOptions) {
  const [scrubbing, setScrubbing] = useState(false);
  const [draft, setDraft] = useState<ScrubDraft | null>(null);
  const active = useRef(false);
  const cancelCallback = useRef(onScrubCancel);
  const scrubStartValue = useRef(value);
  const scrubValue = useRef(value);
  const lastScrubValue = useRef(value);
  const scrubShiftKey = useRef(false);
  const scrubElement = useRef<HTMLElement | null>(null);
  const scrubPointerId = useRef<number | null>(null);
  const lastClientX = useRef(0);
  const lockGranted = useRef(false);
  const hapticShown = useRef(value);
  const hapticLimited = useRef(false);
  const lastTickAt = useRef(-Infinity);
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
      if (active.current || e.button > 0) return;
      e.preventDefault();
      scrubStartValue.current = displayValue;
      scrubValue.current = displayValue;
      lastScrubValue.current = displayValue;
      scrubShiftKey.current = e.shiftKey;
      const element = e.currentTarget as HTMLElement;
      scrubElement.current = element;
      scrubPointerId.current = e.pointerId;
      lastClientX.current = e.clientX;
      lockGranted.current = false;
      hapticShown.current = displayValue;
      hapticLimited.current = false;
      lastTickAt.current = -Infinity;
      cancelCallback.current = onScrubCancel;
      active.current = true;
      element.setPointerCapture?.(e.pointerId);
      setDraft({ value: displayValue, controlledAtStart: value });
      setScrubbing(true);
      onScrubStart?.();
      // Lock can be asynchronous, rejected, or absent in a native WebView.
      // Until it is actually granted, keep tracking ordinary cursor positions.
      try {
        element.requestPointerLock?.()?.then(
          () => {
            if (!active.current && document.pointerLockElement === element) {
              document.exitPointerLock();
            }
          },
          () => {
            /* Ordinary cursor tracking remains active. */
          },
        );
      } catch {
        // Older WebViews can throw synchronously instead of rejecting.
      }
    },
    [displayValue, value, onScrubStart, onScrubCancel],
  );

  const startShiftSegment = useCallback((shiftKey: boolean) => {
    if (!active.current || scrubShiftKey.current === shiftKey) return;
    scrubValue.current = lastScrubValue.current;
    scrubShiftKey.current = shiftKey;
  }, []);

  /** Ask for the feedback this movement earns; ticks are paced, stops are not. */
  const feel = useCallback(
    (shown: number, limited: boolean) => {
      const feedback = scrubHaptic({
        previous: hapticShown.current,
        next: shown,
        limited,
        wasLimited: hapticLimited.current,
        detentEvery: haptics?.detentEvery,
      });
      hapticShown.current = shown;
      hapticLimited.current = limited;
      if (feedback === null) return;
      if (feedback === 'tick') {
        const now = performance.now();
        if (now - lastTickAt.current < SCRUB_TICK_INTERVAL_MS) return;
        lastTickAt.current = now;
      }
      performHaptic(feedback);
    },
    [haptics?.detentEvery],
  );

  const updateFromDistance = useCallback(
    (distance: number, shiftKey: boolean) => {
      if (!active.current) return;
      if (distance === 0) return;
      // Modifier changes start a new segment at the displayed result. Earlier
      // movement is never reinterpreted, and releasing Shift keeps the snap.
      startShiftSegment(shiftKey);
      // Keep unsnapped motion within this segment; rounding every event would
      // otherwise discard small movements. Shift never changes sensitivity.
      const unconstrained = scrubValue.current + distance * step;
      scrubValue.current = clamp(unconstrained);
      const projected = shiftKey
        ? Math.round(scrubValue.current / shiftSnapStep) * shiftSnapStep
        : scrubValue.current;
      const rounded =
        precision === undefined
          ? projected
          : Number(projected.toFixed(precision));
      const next = clamp(rounded);
      lastScrubValue.current = next;
      feel(next, scrubValue.current !== unconstrained || next !== rounded);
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
    [
      step,
      shiftSnapStep,
      precision,
      onChange,
      clamp,
      value,
      startShiftSegment,
      feel,
    ],
  );

  const handleLockedMove = useCallback(
    (e: MouseEvent) => {
      if (
        !active.current ||
        document.pointerLockElement !== scrubElement.current
      )
        return;
      lockGranted.current = true;
      updateFromDistance(e.movementX, e.shiftKey);
    },
    [updateFromDistance],
  );
  const releaseCapture = useCallback(() => {
    const element = scrubElement.current;
    const pointerId = scrubPointerId.current;
    scrubPointerId.current = null;
    if (pointerId !== null && element?.hasPointerCapture?.(pointerId)) {
      element.releasePointerCapture(pointerId);
    }
  }, []);

  // All completion paths clear ownership synchronously. A second release or
  // subsequent hover cannot update the draft or commit the gesture again.
  const finish = useCallback(
    (cancelled: boolean) => {
      if (!active.current) return;
      active.current = false;
      releaseCapture();
      setScrubbing(false);
      document.exitPointerLock?.();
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
    [value, onScrubEnd, onScrubCancel, releaseCapture],
  );

  const handlePointerMove = useCallback(
    (e: globalThis.PointerEvent) => {
      if (!active.current || e.pointerId !== scrubPointerId.current) return;
      // With chorded mouse buttons, releasing left while right is held emits
      // pointermove, not pointerup. End before accepting any further distance.
      if ((e.buttons & 1) === 0) {
        finish(false);
        return;
      }
      // Locked motion is handled only by mousemove. Some engines emit both
      // streams, so consuming pointermove too would count the distance twice.
      if (document.pointerLockElement === scrubElement.current) return;
      const distance = e.clientX - lastClientX.current;
      lastClientX.current = e.clientX;
      updateFromDistance(distance, e.shiftKey);
    },
    [updateFromDistance, finish],
  );

  const handlePointerUp = useCallback(
    (e: globalThis.PointerEvent) => {
      if (e.pointerId === scrubPointerId.current) finish(false);
    },
    [finish],
  );
  const handlePointerCancel = useCallback(
    (e: globalThis.PointerEvent) => {
      if (e.pointerId === scrubPointerId.current) finish(true);
    },
    [finish],
  );
  const handleLockedUp = useCallback(
    (e: MouseEvent) => {
      if (
        e.button === 0 &&
        document.pointerLockElement === scrubElement.current
      )
        finish(false);
    },
    [finish],
  );
  const handleBlur = useCallback(() => finish(true), [finish]);
  const handleKey = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === 'Shift') startShiftSegment(e.shiftKey);
      if (e.key === 'Escape') finish(true);
    },
    [finish, startShiftSegment],
  );
  const handlePointerLockChange = useEffectEvent(() => {
    if (
      scrubElement.current &&
      document.pointerLockElement === scrubElement.current
    ) {
      if (active.current) lockGranted.current = true;
      else document.exitPointerLock?.();
    } else if (active.current && lockGranted.current) {
      // Escape can be consumed by the browser's pointer-lock UI instead of
      // reaching keydown. Never continue the gesture with a relocated cursor.
      finish(true);
    }
  });

  // Keep subscriptions mounted so even down/up within one React batch is
  // observed. The active ref, rather than a delayed render, owns the gesture.
  // Cancelling pointerdown suppresses compatibility mousemove/mouseup while
  // pressed, so unlocked dragging must use the same pointer event stream.
  useWindowEvent('pointermove', handlePointerMove);
  useWindowEvent('pointerup', handlePointerUp);
  useWindowEvent('pointercancel', handlePointerCancel);
  useWindowEvent('mousemove', handleLockedMove);
  useWindowEvent('mouseup', handleLockedUp);
  useWindowEvent('keydown', handleKey);
  useWindowEvent('keyup', handleKey);
  useWindowEvent('blur', handleBlur);
  useMountEffect(() => {
    const onPointerLockChange = () => {
      // eslint-disable-next-line react-hooks/rules-of-hooks -- useMountEffect owns this effect subscription.
      handlePointerLockChange();
    };
    document.addEventListener('pointerlockchange', onPointerLockChange);
    return () => {
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      if (!active.current) return;
      active.current = false;
      releaseCapture();
      document.exitPointerLock?.();
      cancelCallback.current?.();
    };
  });

  return { scrubbing, displayValue, startScrub };
}
