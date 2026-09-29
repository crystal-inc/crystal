import { useState, useRef, useCallback, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { useMountEffect, useWindowEvent } from '@repo/shared/react';

/**
 * How far (px, both axes summed) a press on an ACTIVATING label travels before
 * it is a scrub rather than a click. The same distance the list drag system
 * uses before a drag starts (`DragManager`'s default `activationDistance`).
 */
export const SCRUB_ACTIVATION_DISTANCE = 4;

/**
 * What a finished press on an activating label turned out to be. Only a
 * `click` activates: `scrubbed` is the tail of a drag, `cancelled` a press the
 * user abandoned with Escape before releasing.
 */
export type LabelPress = 'click' | 'scrubbed' | 'cancelled';

interface UseScrubOptions {
  value: number;
  onChange: (v: number) => void;
  clamp: (v: number) => number;
  step: number;
  /** Fires once when a scrub gesture begins. */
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

/** A press on an activating label that has not yet become a scrub. */
interface PendingPress {
  readonly element: HTMLElement;
  readonly canScrub: boolean;
  travel: number;
  delta: number;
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
  const [armed, setArmed] = useState(false);
  const [draft, setDraft] = useState<ScrubDraft | null>(null);
  const active = useRef(false);
  const pending = useRef<PendingPress | null>(null);
  const scrubbedThisPress = useRef(false);
  const cancelledThisPress = useRef(false);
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

  const begin = useCallback(
    (element: HTMLElement) => {
      scrubStartValue.current = displayValue;
      accumulatedDelta.current = 0;
      cancelCallback.current = onScrubCancel;
      active.current = true;
      setDraft({ value: displayValue, controlledAtStart: value });
      setScrubbing(true);
      onScrubStart?.();
      element.requestPointerLock();
    },
    [displayValue, value, onScrubStart, onScrubCancel],
  );

  const startScrub = useCallback(
    (e: PointerEvent) => {
      if (active.current) return;
      e.preventDefault();
      begin(e.currentTarget as HTMLElement);
    },
    [begin],
  );

  /**
   * Record a press that becomes a scrub only once it has travelled
   * `SCRUB_ACTIVATION_DISTANCE`. `canScrub: false` (a mixed or read-only field)
   * keeps it a press forever, so it can still be clicked.
   */
  const armScrub = useCallback((e: PointerEvent, canScrub: boolean) => {
    if (active.current || pending.current) return;
    e.preventDefault();
    scrubbedThisPress.current = false;
    cancelledThisPress.current = false;
    pending.current = {
      element: e.currentTarget as HTMLElement,
      canScrub,
      travel: 0,
      delta: 0,
    };
    setArmed(true);
  }, []);

  const disarm = useCallback(() => {
    pending.current = null;
    setArmed(false);
  }, []);

  const applyDelta = useCallback(
    (delta: number) => {
      accumulatedDelta.current += delta;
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
    [clamp, onChange, value],
  );

  const handleMove = useCallback(
    (e: MouseEvent) => {
      const delta = e.movementX * step * (e.shiftKey ? 10 : 1);
      const press = pending.current;
      if (press !== null) {
        press.travel += Math.abs(e.movementX) + Math.abs(e.movementY);
        press.delta += delta;
        if (!press.canScrub || press.travel < SCRUB_ACTIVATION_DISTANCE) return;
        // The press became a drag: start the scrub and spend every pixel it
        // travelled on the way, so crossing the threshold loses no distance.
        disarm();
        scrubbedThisPress.current = true;
        begin(press.element);
        applyDelta(press.delta);
        return;
      }
      if (!active.current) return;
      applyDelta(delta);
    },
    [step, disarm, begin, applyDelta],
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

  const handleUp = useCallback(() => {
    if (pending.current) disarm();
    else finish(false);
  }, [disarm, finish]);
  const handleBlur = useCallback(() => {
    if (pending.current) disarm();
    else finish(true);
  }, [disarm, finish]);
  const handleKey = useCallback(
    (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pending.current) {
        // The release still fires `click`; remember the abandonment so that
        // click settles as `cancelled` rather than activating.
        cancelledThisPress.current = true;
        disarm();
      } else finish(true);
    },
    [disarm, finish],
  );

  /**
   * Called from the label's `click`: settles the press and says whether it was
   * a click (activate) or the tail of a scrub (ignore).
   */
  const resolvePress = useCallback((): LabelPress => {
    disarm();
    const scrubbed = scrubbedThisPress.current;
    const cancelled = cancelledThisPress.current;
    scrubbedThisPress.current = false;
    cancelledThisPress.current = false;
    if (scrubbed) return 'scrubbed';
    return cancelled ? 'cancelled' : 'click';
  }, [disarm]);

  const listening = scrubbing || armed;
  useWindowEvent('mousemove', handleMove, listening);
  useWindowEvent('mouseup', handleUp, listening);
  useWindowEvent('keydown', handleKey, listening);
  useWindowEvent('blur', handleBlur, listening);
  useMountEffect(() => () => {
    if (!active.current) return;
    active.current = false;
    document.exitPointerLock();
    cancelCallback.current?.();
  });

  return { scrubbing, displayValue, startScrub, armScrub, resolvePress };
}
