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
  value: T | null;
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
 *
 * The end segments carry the track's own corner radius: their outline is
 * drawn by the segment itself, so a square outline inside the rounded,
 * clipped track would get its corners chopped off. The separator is dropped
 * next to the active segment — its outline already draws that edge, and two
 * lines side by side render as one doubled-up rule.
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      className={cn('flex overflow-hidden rounded-md', className)}
      style={{ background: 'var(--panel-input-bg)' }}
    >
      {options.map((option, index) => {
        const active = option.value === value;
        const previous = index > 0 ? options[index - 1] : undefined;
        const showSeparator =
          previous !== undefined && !active && previous.value !== value;
        return (
          <button
            key={option.value}
            type='button'
            aria-pressed={active}
            onClick={() => !option.disabled && onChange(option.value)}
            disabled={option.disabled}
            title={option.title}
            className={cn(
              'flex h-7 flex-1 cursor-pointer items-center justify-center text-label font-medium transition-colors first:rounded-l-md last:rounded-r-md',
              active
                ? 'bg-[var(--panel-bg)] text-foreground ring-1 ring-inset ring-[var(--panel-border)]'
                : 'text-foreground-muted hover:bg-[var(--panel-bg)] hover:text-foreground-secondary hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)]',
              showSeparator && 'border-l border-[var(--panel-separator)]',
              option.disabled && 'cursor-not-allowed opacity-40',
            )}
          >
            {option.content}
          </button>
        );
      })}
    </div>
  );
}
