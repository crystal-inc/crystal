import type { ComponentProps, JSX, ReactNode } from 'react';
import { ChevronDown } from '../../icons';
import { cn } from '../../utils/cn';
import { FIELD_SURFACE_CLASS } from '../fieldSurface';
import { OverflowFadeText } from '../../layout/OverflowFadeText';

export interface SelectTriggerProps extends Omit<
  ComponentProps<'button'>,
  'children' | 'className' | 'disabled'
> {
  /** Visual treatment, same names as `Select`'s `appearance`. */
  appearance: 'surface' | 'plain';
  /** Optional icon before the label. */
  leadingIcon?: ReactNode;
  /** Show only the icon in a square trigger. */
  iconOnly?: boolean;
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
  /** Which side of the field its open menu is joined to, if it is. */
  menuSide?: 'top' | 'bottom';
  className?: string;
}

/**
 * The closed `Select` control: a combobox button with an optional leading icon,
 * a label and a disclosure chevron. `Select` renders it; any other picker that
 * must look and behave like a `Select` trigger renders it too, passing its own
 * interaction props as `...referenceProps`.
 */
export function SelectTrigger({
  appearance,
  leadingIcon,
  iconOnly = false,
  label,
  chevronSize,
  fadeText,
  disabled,
  open,
  menuSide,
  className,
  style,
  ...referenceProps
}: SelectTriggerProps): JSX.Element {
  const hasLabel = !iconOnly && label !== undefined && label !== '';
  return (
    <button
      type='button'
      role='combobox'
      data-has-leading-icon={leadingIcon ? '' : undefined}
      data-menu-side={open ? menuSide : undefined}
      aria-haspopup='listbox'
      aria-expanded={open}
      aria-disabled={disabled || undefined}
      {...referenceProps}
      className={cn(
        'relative flex h-control items-center text-left text-control transition-colors',
        appearance === 'plain'
          ? 'pl-0 pr-4 text-app-label-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground'
          : cn(
              FIELD_SURFACE_CLASS,
              'rounded-md pl-2 pr-6 text-foreground-secondary outline-none focus-visible:ring-1 focus-visible:ring-foreground',
            ),
        disabled ? 'cursor-default' : 'cursor-pointer',
        iconOnly && 'size-control shrink-0 justify-center p-0',
        className,
      )}
      style={iconOnly ? style : undefined}
    >
      {leadingIcon ? (
        <span
          className={
            iconOnly
              ? 'flex size-3.5 shrink-0 items-center justify-center'
              : 'mr-1.5 flex min-w-3 shrink-0 items-center text-app-label-muted'
          }
          aria-hidden={iconOnly || undefined}
        >
          {leadingIcon}
        </span>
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
      {!iconOnly && (
        <ChevronDown
          size={chevronSize}
          className={cn(
            'pointer-events-none absolute top-1/2 -translate-y-1/2',
            'text-app-label-muted',
            appearance === 'plain' ? 'right-0' : 'right-2',
          )}
        />
      )}
    </button>
  );
}
