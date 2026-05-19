import type { ReactNode } from 'react';
import { cn } from '../utils/cn';

export interface SegmentedControlOption<T extends string> {
  value: T;
  /** Tooltip text shown on hover. */
  title?: string;
  /** Content rendered inside the segment — label text, icon, or both. */
  content: ReactNode;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: readonly SegmentedControlOption<T>[];
  className?: string;
}

/**
 * Segmented control — a row of mutually exclusive options rendered as a
 * single pill with one active segment. Used for choosing layout direction,
 * panel tabs, theme toggles, etc.
 *
 * Style: rounded-md (NOT rounded-full) — keep the corners modest so the
 * control reads as part of a structured panel, not a floating button.
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      className={cn('flex rounded-md p-0.5 gap-0.5', className)}
      style={{
        background: 'var(--panel-input-bg)',
        border: '0.5px solid rgba(0,0,0,0.03)',
      }}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => !option.disabled && onChange(option.value)}
            disabled={option.disabled}
            title={option.title}
            className={cn(
              'flex flex-1 items-center justify-center py-1 rounded text-[11px] font-medium transition-all duration-200 cursor-pointer',
              active
                ? 'bg-surface-hover text-foreground shadow-sm'
                : 'text-foreground-muted hover:text-foreground-secondary',
              option.disabled && 'opacity-40 cursor-not-allowed',
            )}
          >
            {option.content}
          </button>
        );
      })}
    </div>
  );
}
