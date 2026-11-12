import type { ReactNode } from 'react';
import { SECTION_HEADER_ACTION_CLASS } from '@repo/ui-kit/buttons/SectionAddButton';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';

/** A panel toggle's on state: the inverted surface (black in the light theme),
 *  as a checked checkbox is. `!` because `cn` does not merge and it has to win
 *  over a muted or accent base. */
export const PANEL_TOGGLE_ACTIVE_CLASS =
  '!bg-app-inverted !text-app-inverted-foreground';

/** The on state of a toggle that says "this is a component": no surface, the
 *  icon itself in component purple, as the canvas and the variant list mark
 *  one. */
const COMPONENT_TOGGLE_ACTIVE_CLASS = '!text-component';

/**
 * A small icon toggle in a section header or a row's gutter: bare like the
 * header actions while off, on the inverted surface while on.
 */
export function PanelToggleButton({
  active,
  icon,
  label,
  onClick,
  className,
  tone = 'inverted',
  disabled = false,
  description,
  tooltipSize,
}: {
  active: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  className?: string;
  /** Which surface the on state takes. */
  tone?: 'inverted' | 'component';
  disabled?: boolean;
  /** Tooltip, when it should say more than the label (e.g. why it is disabled). */
  description?: string;
  tooltipSize?: 'default' | 'compact';
}) {
  const button = (
    <button
      type='button'
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      className={cn(
        SECTION_HEADER_ACTION_CLASS,
        active &&
          (tone === 'component'
            ? COMPONENT_TOGGLE_ACTIVE_CLASS
            : PANEL_TOGGLE_ACTIVE_CLASS),
        disabled && 'opacity-50',
        disabled && description && 'pointer-events-none',
        className,
      )}
    >
      {icon}
    </button>
  );

  if (description) {
    return (
      <Tooltip description={description} size={tooltipSize}>
        {disabled ? (
          <span
            role='group'
            aria-label={label}
            tabIndex={0}
            className='inline-flex shrink-0'
          >
            {button}
          </span>
        ) : (
          button
        )}
      </Tooltip>
    );
  }

  return (
    <Tooltip label={label} size={tooltipSize}>
      {button}
    </Tooltip>
  );
}
