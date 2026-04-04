import { useState, useRef, useCallback, useEffect, type JSX, type ReactNode } from 'react';
import { cn } from '../utils/cn';

interface ScrubInputProps {
  value: number;
  onChange: (value: number) => void;
  label?: ReactNode;
  suffix?: string;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  readOnly?: boolean;
  transparent?: boolean;
  className?: string;
}

export function ScrubInput({
  value,
  onChange,
  label,
  suffix,
  min,
  max,
  step = 1,
  precision = 0,
  readOnly = false,
  transparent = false,
  className,
}: ScrubInputProps): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState('');
  const [scrubbing, setScrubbing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrubStartValue = useRef(value);
  const accumulatedDelta = useRef(0);

  const clamp = useCallback(
    (v: number) => {
      let result = v;
      if (min !== undefined) result = Math.max(min, result);
      if (max !== undefined) result = Math.min(max, result);
      return Number(result.toFixed(precision));
    },
    [min, max, precision],
  );

  const displayValue =
    precision > 0 ? value.toFixed(precision) : String(Math.round(value));

  // --- Editing mode ---
  const startEditing = () => {
    if (readOnly) return;
    setEditValue(displayValue);
    setEditing(true);
    requestAnimationFrame(() => inputRef.current?.select());
  };

  const editValueRef = useRef(editValue);
  editValueRef.current = editValue;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const clampRef = useRef(clamp);
  clampRef.current = clamp;

  const commitEdit = () => {
    setEditing(false);
    const parsed = parseFloat(editValue);
    if (!isNaN(parsed)) {
      onChange(clamp(parsed));
    }
  };

  const cancelEdit = () => {
    setEditing(false);
  };

  // Commit on unmount if still editing (e.g. selection cleared while typing)
  useEffect(() => {
    if (!editing) return;
    return () => {
      const parsed = parseFloat(editValueRef.current);
      if (!isNaN(parsed)) {
        onChangeRef.current(clampRef.current(parsed));
      }
    };
  }, [editing]);

  // --- Scrubbing ---
  const handleLabelPointerDown = (e: React.PointerEvent) => {
    if (readOnly) return;
    e.preventDefault();
    scrubStartValue.current = value;
    accumulatedDelta.current = 0;
    setScrubbing(true);

    const target = e.currentTarget as HTMLElement;
    target.requestPointerLock();
  };

  useEffect(() => {
    if (!scrubbing) return;

    const handleMove = (e: MouseEvent) => {
      const multiplier = e.shiftKey ? 10 : 1;
      accumulatedDelta.current += e.movementX * step * multiplier;
      const newValue = scrubStartValue.current + accumulatedDelta.current;
      onChange(clamp(newValue));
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
    };
  }, [scrubbing, step, onChange, clamp]);

  return (
    <div
      className={cn(
        'flex items-center h-7 rounded-md px-2 gap-1 text-[11px]',
        'transition-colors',
        scrubbing ? 'ring-1 ring-primary' : '',
        className,
      )}
      style={transparent ? undefined : { background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }}
    >
      {label && (
        typeof label === 'string' ? (
          <span
            onPointerDown={handleLabelPointerDown}
            className={cn(
              'text-foreground-muted select-none shrink-0',
              !readOnly && 'cursor-ew-resize',
            )}
          >
            {label}
          </span>
        ) : (
          <span
            onPointerDown={handleLabelPointerDown}
            className={cn(
              'text-foreground-muted shrink-0 flex items-center select-none',
              !readOnly && 'cursor-ew-resize',
            )}
          >
            {label}
          </span>
        )
      )}

      {editing ? (
        <input
          ref={inputRef}
          type="text"
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onBlur={commitEdit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitEdit();
            if (e.key === 'Escape') cancelEdit();
          }}
          className="flex-1 min-w-0 bg-transparent border-none focus:outline-none text-foreground-secondary text-right text-[11px]"
        />
      ) : (
        <button
          type="button"
          onClick={startEditing}
          className="flex-1 min-w-0 text-right text-foreground-secondary cursor-text truncate bg-transparent border-none"
        >
          {displayValue}
        </button>
      )}

      {suffix && (
        <span className="text-foreground-muted shrink-0">{suffix}</span>
      )}
    </div>
  );
}
