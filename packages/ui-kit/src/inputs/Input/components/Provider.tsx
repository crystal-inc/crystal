import { useState, useCallback, type ReactNode } from 'react';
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

  const { scrubbing, startScrub } = useScrub({ value, onChange, clamp, step, onScrubStart });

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
