import type { ReactNode } from 'react';
import { Tooltip } from '../overlays/Tooltip';
import { cn } from '../utils/cn';

export interface SegmentedControlOption<T extends string> {
  value: T;
  /** Tooltip text shown on hover. */
  tooltip?: string;
  /** Supplemental tooltip text for a segment with its own accessible name. */
  tooltipDescription?: string;
  /** The segment's accessible name, when its content is an icon. */
  ariaLabel?: string;
  /** Content rendered inside the segment: label text, icon, or both. */
  content: ReactNode;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string> {
  value: T | null;
  onChange: (value: T) => void;
  options: readonly SegmentedControlOption<T>[];
  /** An action at the end of the track, separate from its selectable values. */
  trailingAction?: {
    content: ReactNode;
    onClick: () => void;
    ariaLabel?: string;
    disabled?: boolean;
  };
  className?: string;
  /** Names the track as a `group` of related choices. */
  ariaLabel?: string;
  /** Id of the element describing the track. */
  ariaDescribedBy?: string;
}

const SEGMENT_CLASS =
  'flex h-control min-w-0 flex-1 cursor-pointer items-center justify-center text-control font-medium transition-colors first:rounded-l-md last:rounded-r-md';
/** The chosen segment: a raised thumb on the track. */
const ACTIVE_CLASS =
  'rounded-md bg-[var(--panel-raised-bg)] text-foreground shadow-[var(--app-control-shadow)]';
const INACTIVE_CLASS =
  'text-foreground-muted hover:bg-[var(--panel-bg)] hover:text-foreground-secondary hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)]';

/**
 * Segmented control: a row of mutually exclusive options rendered as a
 * single pill with one active segment. Used for choosing layout direction,
 * panel tabs, theme toggles, etc.
 *
 * Style: rounded-md (NOT rounded-full); keep the corners modest so the
 * control reads as part of a structured panel, not a floating button.
 *
 * The active segment is a raised thumb with the track's own corner radius, and
 * the end segments carry that radius too, so a hovered one stays inside the
 * track. The separator is dropped next to the active segment: its edge already
 * draws that line, and two side by side render as one doubled-up rule.
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  trailingAction,
  className,
  ariaLabel,
  ariaDescribedBy,
}: SegmentedControlProps<T>) {
  return (
    <div
      role={
        ariaLabel === undefined && ariaDescribedBy === undefined
          ? undefined
          : 'group'
      }
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      className={cn(
        'flex rounded-md bg-[var(--panel-well-bg)] shadow-[var(--app-track-shadow)]',
        className,
      )}
    >
      {options.map((option, index) => {
        const active = option.value === value;
        const previous = index > 0 ? options[index - 1] : undefined;
        const showSeparator =
          previous !== undefined && !active && previous.value !== value;
        const button = (
          <button
            key={option.value}
            type='button'
            aria-label={option.ariaLabel}
            aria-pressed={active}
            // The segment's state as a readable value, beside `aria-pressed`.
            value={active ? 'selected' : 'not-selected'}
            onClick={() => !option.disabled && onChange(option.value)}
            disabled={option.disabled}
            className={cn(
              SEGMENT_CLASS,
              active ? ACTIVE_CLASS : INACTIVE_CLASS,
              showSeparator && 'border-l border-[var(--panel-separator)]',
              option.disabled && 'opacity-40',
            )}
          >
            {option.content}
          </button>
        );
        if (option.tooltipDescription) {
          return (
            <Tooltip key={option.value} description={option.tooltipDescription}>
              {button}
            </Tooltip>
          );
        }
        return option.tooltip ? (
          <Tooltip key={option.value} label={option.tooltip}>
            {button}
          </Tooltip>
        ) : (
          button
        );
      })}
      {trailingAction ? (
        <button
          type='button'
          aria-label={trailingAction.ariaLabel}
          onClick={trailingAction.onClick}
          disabled={trailingAction.disabled}
          className={cn(
            SEGMENT_CLASS,
            INACTIVE_CLASS,
            options.length > 0 &&
              options.at(-1)?.value !== value &&
              'border-l border-[var(--panel-separator)]',
            trailingAction.disabled && 'opacity-40',
          )}
        >
          {trailingAction.content}
        </button>
      ) : null}
    </div>
  );
}
