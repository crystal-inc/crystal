import {
  useState,
  useCallback,
  type PointerEvent,
  type ReactNode,
} from 'react';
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
  /** Optional text shown while idle; editing and scrubbing still use `value`. */
  displayValueOverride?: string;
  /** Domain text command (e.g. `Auto`), tried before numeric parsing; return
   *  `true` when handled so the text is not parsed as a number. */
  onSpecialTextCommit?: (text: string) => boolean;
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
  displayValueOverride,
  onSpecialTextCommit,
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

  const {
    scrubbing,
    displayValue: scrubDisplayValue,
    startScrub: beginScrub,
    armScrub: armPress,
    resolvePress,
  } = useScrub({
    value,
    onChange,
    clamp,
    step,
    onScrubStart,
    onScrubEnd,
    onScrubCancel,
  });
  const editValue =
    precision > 0
      ? scrubDisplayValue.toFixed(precision)
      : String(Math.round(scrubDisplayValue));
  const displayValue = scrubbing
    ? editValue
    : (displayValueOverride ?? editValue);

  const startScrub = useCallback(
    (event: PointerEvent) => {
      if (mixed) return;
      beginScrub(event);
    },
    [mixed, beginScrub],
  );

  // A mixed field has no value to scrub from, and a read-only one refuses
  // writes; both may still be CLICKED, so they arm without ever scrubbing.
  const armScrub = useCallback(
    (event: PointerEvent) => armPress(event, !mixed && !readOnly),
    [armPress, mixed, readOnly],
  );

  const commitEdit = useCallback(
    (raw: string) => {
      setEditing(false);
      if (onSpecialTextCommit?.(raw.trim())) return;
      const parsed = parseFloat(raw);
      if (!isNaN(parsed)) onChange(clamp(parsed));
    },
    [onChange, clamp, onSpecialTextCommit],
  );

  const cancelEdit = useCallback(() => setEditing(false), []);

  const ctx: InputContextValue = {
    state: {
      value,
      displayValue,
      editValue,
      hasDisplayOverride: displayValueOverride !== undefined,
      editing,
      scrubbing,
      readOnly,
      mixed,
    },
    actions: {
      onChange,
      setEditing,
      startScrub,
      armScrub,
      resolvePress,
      commitEdit,
      cancelEdit,
    },
    meta: { mixedDetails: mixedDetails ?? null },
  };

  return <InputContext value={ctx}>{children}</InputContext>;
}
