import type { ReactNode } from 'react';
import { SECTION_HEADER_ACTION_CLASS } from '@repo/ui-kit/buttons/SectionAddButton';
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
  title,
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
  title?: string;
}) {
  return (
    <button
      type='button'
      onClick={onClick}
      aria-label={label}
      title={title ?? label}
      aria-pressed={active}
      disabled={disabled}
      className={cn(
        SECTION_HEADER_ACTION_CLASS,
        active &&
          (tone === 'component'
            ? COMPONENT_TOGGLE_ACTIVE_CLASS
            : PANEL_TOGGLE_ACTIVE_CLASS),
        disabled && 'cursor-not-allowed opacity-50',
        className,
      )}
    >
      {icon}
    </button>
  );
}
