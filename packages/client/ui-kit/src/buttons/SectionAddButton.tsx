import { Plus } from '../icons';
import { Tooltip } from '../overlays/Tooltip';
import { cn } from '../utils/cn';

/**
 * The look of an action on a section header: a small square icon button, muted
 * until hovered, with a subtle hover background, and ALWAYS visible, never
 * hover-gated. It is as wide as the panel's gutter, so a header's actions and
 * the buttons beside the rows below them share one column.
 *
 * Exported because `+` is not the only such action. A section-header control
 * that is not an add button (the instance menu's three dots) has to read as the
 * sibling of one, and a second copy of the string is a second thing to retune.
 */
export const SECTION_HEADER_ACTION_CLASS =
  'flex shrink-0 items-center justify-center size-[var(--panel-gutter,20px)] rounded-md cursor-pointer text-app-label-muted hover:text-foreground hover:bg-surface-hover transition-colors';

interface SectionAddButtonProps {
  /** Click handler. The event is forwarded so callers that anchor a popover to
   *  the trigger (e.g. the variables create modal) can read `e.currentTarget`. */
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  /** Accessible name: also the tooltip. */
  label: string;
  className?: string;
  /** Shown but inert, e.g. a list already at its maximum. */
  disabled?: boolean;
}

/**
 * The `+` affordance on a section header: used across the left panel (Pages,
 * variable groups) AND the right properties panel (Fill / Stroke / Effects).
 * Wears `SECTION_HEADER_ACTION_CLASS`, shared so every section's add control
 * reads identically.
 */
export function SectionAddButton({
  onClick,
  label,
  className,
  disabled,
}: SectionAddButtonProps) {
  return (
    <Tooltip label={label}>
      <button
        type='button'
        onClick={onClick}
        disabled={disabled}
        className={cn(
          SECTION_HEADER_ACTION_CLASS,
          disabled && 'opacity-40 hover:bg-transparent',
          className,
        )}
      >
        <Plus size={14} />
      </button>
    </Tooltip>
  );
}
