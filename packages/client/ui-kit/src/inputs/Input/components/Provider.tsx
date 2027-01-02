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
  /** Decimals a drag lands on, and by default a typed number too. */
  precision?: number;
  /** Decimals a typed number keeps and the field shows, where they are more than a drag's. */
  typedPrecision?: number;
  /** Absolute Shift-scrub grid; defaults to ten ordinary steps. */
  shiftSnapStep?: number;
  /** Steps per pixel of drag; the shared default unless a caller says otherwise. */
  scrubStepsPerPixel?: number;
  readOnly?: boolean;
  /**
   * Selection has divergent values: the input renders empty with a "Mixed"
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
  /** Fires once when a scrub (drag-label) gesture begins: lets a composing
   *  parent react to scrub start without reading the context from inside. */
  onScrubStart?: () => void;
  /** Fires once when a scrub ends normally (pointer released): the composing
   *  parent commits the gesture's single undo entry here. */
  onScrubEnd?: () => void;
  /** Fires once when a scrub is abandoned (Escape): the parent reverts the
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
  typedPrecision = precision,
  shiftSnapStep,
  scrubStepsPerPixel,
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

  const constrain = useCallback(
    (v: number) => {
      let result = v;
      if (min !== undefined) result = Math.max(min, result);
      if (max !== undefined) result = Math.min(max, result);
      return result;
    },
    [min, max],
  );
  const clamp = useCallback(
    (v: number) => Number(constrain(v).toFixed(typedPrecision)),
    [constrain, typedPrecision],
  );
  const handleScrubStart = useCallback(() => {
    setEditing(false);
    onScrubStart?.();
  }, [onScrubStart]);

  const {
    scrubbing,
    displayValue: scrubDisplayValue,
    startScrub: beginScrub,
  } = useScrub({
    value,
    onChange,
    clamp: constrain,
    step,
    precision,
    shiftSnapStep,
    stepsPerPixel: scrubStepsPerPixel,
    onScrubStart: handleScrubStart,
    onScrubEnd,
    onScrubCancel,
  });
  const editValue =
    typedPrecision > 0
      ? String(Number(scrubDisplayValue.toFixed(typedPrecision)))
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
    actions: { onChange, setEditing, startScrub, commitEdit, cancelEdit },
    meta: { mixedDetails: mixedDetails ?? null },
  };

  return <InputContext value={ctx}>{children}</InputContext>;
}
