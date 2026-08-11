import { useState, useCallback, type PointerEvent, type ReactNode } from 'react';
import { InputContext, type InputContextValue } from '../context';
import { useScrub } from '../hooks/useScrub';

interface ProviderProps {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  readOnly?: boolean;
  /**
   * Selection has divergent values — the input renders empty with a "Mixed"
   * placeholder. Optional `mixedDetails` is rendered in a focus-transparent
   * popover when the field is focused so the user can still see what the
   * individual selected values are.
   */
  mixed?: boolean;
  mixedDetails?: ReactNode;
  /** Fires once when a scrub (drag-label) gesture begins — lets a composing
   *  parent react to scrub start without reading the context from inside. */
  onScrubStart?: () => void;
  /** Fires once when a scrub ends normally (pointer released) — the composing
   *  parent commits the gesture's single undo entry here. */
  onScrubEnd?: () => void;
  /** Fires once when a scrub is abandoned (Escape) — the parent reverts the
   *  live previews, leaving no committed change. */
  onScrubCancel?: () => void;
  children: ReactNode;
}

export function Provider({
  value,
  onChange,
  min,
  max,
  step = 1,
  precision = 0,
  readOnly = false,
  mixed = false,
  mixedDetails,
  onScrubStart,
  onScrubEnd,
  onScrubCancel,
  children,
}: ProviderProps) {
  const [editing, setEditing] = useState(false);

  const clamp = useCallback(
    (v: number) => {
      let result = v;
      if (min !== undefined) result = Math.max(min, result);
      if (max !== undefined) result = Math.min(max, result);
      return Number(result.toFixed(precision));
    },
    [min, max, precision],
  );

  const displayValue = precision > 0 ? value.toFixed(precision) : String(Math.round(value));

  const { scrubbing, startScrub: beginScrub } = useScrub({
    value,
    onChange,
    clamp,
    step,
    onScrubStart,
    onScrubEnd,
    onScrubCancel,
  });

  /**
   * A MIXED field cannot be scrubbed, because there is nothing to scrub FROM.
   *
   * `useScrub` captures `value` at pointer-down and writes
   * `captured + accumulatedDelta` on every move. A mixed field displays no
   * value, so its consumer has no single number to pass and hands over a
   * fallback — the properties panel passes 0. The first pointer move would
   * therefore write `0 + delta` onto every selected element, teleporting the
   * selection to the origin before sliding it. Refusing the gesture is the fix:
   * commit a value, which un-mixes the field, and scrubbing works normally.
   *
   * The guard lives here rather than on `DragLabel` (which gates only on
   * `readOnly`) so that every entry point to `actions.startScrub` inherits it.
   */
  const startScrub = useCallback(
    (e: PointerEvent) => {
      if (mixed) return;
      beginScrub(e);
    },
    [mixed, beginScrub],
  );

  const commitEdit = useCallback(
    (raw: string) => {
      setEditing(false);
      const parsed = parseFloat(raw);
      if (!isNaN(parsed)) onChange(clamp(parsed));
    },
    [onChange, clamp],
  );

  const cancelEdit = useCallback(() => setEditing(false), []);

  const ctx: InputContextValue = {
    state: { value, displayValue, editing, scrubbing, readOnly, mixed },
    actions: { onChange, setEditing, startScrub, commitEdit, cancelEdit },
    meta: { mixedDetails: mixedDetails ?? null },
  };

  return <InputContext value={ctx}>{children}</InputContext>;
}
