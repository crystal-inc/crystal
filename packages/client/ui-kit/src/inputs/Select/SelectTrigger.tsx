import type { ComponentProps, JSX, ReactNode } from 'react';
import { ChevronDown } from '../../icons';
import { cn } from '../../utils/cn';
import { OverflowFadeText } from '../../layout/OverflowFadeText';

export interface SelectTriggerProps extends Omit<
  ComponentProps<'button'>,
  'children' | 'className' | 'disabled'
> {
  /** Visual treatment, same names as `Select`'s `appearance`. */
  appearance: 'surface' | 'plain';
  /** Optional icon before the label. */
  leadingIcon?: ReactNode;
  /**
   * The closed trigger's text. Undefined or `''` renders no text node at all:
   * only the icon and the chevron.
   */
  label?: string;
  /** The disclosure chevron, in px. */
  chevronSize: number;
  /** Fade a clipped label instead of truncating it. */
  fadeText: boolean;
  /** Inert, not dimmed: the trigger stays in the tab order but cannot open. */
  disabled: boolean;
  /** Whether the menu this trigger opens is open (`aria-expanded`). */
  open: boolean;
  className?: string;
}

/**
 * The closed `Select` control: a combobox button with an optional leading icon,
 * a label and a disclosure chevron. `Select` renders it; any other picker that
 * must look and behave like a `Select` trigger (the rail picker) renders it
 * too, passing its own interaction props as `...referenceProps`.
 */
export function SelectTrigger({
  appearance,
  leadingIcon,
  label,
  chevronSize,
  fadeText,
  disabled,
  open,
  className,
  ...referenceProps
}: SelectTriggerProps): JSX.Element {
  const hasLabel = label !== undefined && label !== '';
  return (
    <button
      type='button'
      role='combobox'
      data-has-leading-icon={leadingIcon ? '' : undefined}
      aria-haspopup='listbox'
      aria-expanded={open}
      aria-disabled={disabled || undefined}
      {...referenceProps}
      className={cn(
        'relative flex h-control items-center text-left text-control transition-colors',
        appearance === 'plain'
          ? 'pl-0 pr-4 text-app-label-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground'
          : 'rounded-md pl-2 pr-6 text-foreground-secondary focus:outline-none focus:ring-1 focus:ring-foreground',
        disabled ? 'cursor-default' : 'cursor-pointer',
        className,
      )}
      style={{
        background:
          appearance === 'plain' ? 'transparent' : 'var(--panel-input-bg)',
      }}
    >
      {leadingIcon ? (
        <span className='mr-1 flex shrink-0 items-center'>{leadingIcon}</span>
      ) : null}
      {hasLabel ? (
        fadeText ? (
          <OverflowFadeText data-select-value=''>{label}</OverflowFadeText>
        ) : (
          <span data-select-value='' className='truncate'>
            {label}
          </span>
        )
      ) : null}
      <ChevronDown
        size={chevronSize}
        className={cn(
          'pointer-events-none absolute top-1/2 -translate-y-1/2',
          appearance === 'plain'
            ? 'right-0 text-app-label-muted'
            : 'right-2 text-foreground-muted',
        )}
      />
    </button>
  );
}
