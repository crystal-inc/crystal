import type { ReactNode, Ref } from 'react';
import { ChevronDown } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { CONTROL_HEIGHT } from '@/shared/app-shell/metrics';

/**
 * The card's sections speak the inspector's section language — the medium
 * secondary label, hairlines between sections — so the two cards either side
 * of the canvas read as one system. The header hugs its label (a 16px line,
 * 4px above, 6px to the first row) rather than taking the inspector's 36px
 * row: the card closes 4px under its last row, and a 36px header left the top
 * of the card visibly emptier than its bottom. The header's 12px plus the card's 4px puts
 * its text on the 16px column the rows' content starts on, as the inspector's
 * headers share their fields' column.
 */
const SECTION_HEADING_CLASS =
  'flex shrink-0 items-center text-section-label leading-4 font-medium text-foreground-secondary';
/**
 * A section's header in the card. Collapsible sections supply a toggle.
 */
export function CardSectionHeading({
  id,
  elementRef,
  open,
  fullWidth = false,
  compact = false,
  onToggle,
  children,
}: {
  id: string;
  elementRef?: Ref<HTMLDivElement>;
  fullWidth?: boolean;
  compact?: boolean;
  children: ReactNode;
} & (
  | { open: boolean; onToggle(): void }
  | { open?: never; onToggle?: never }
)) {
  return (
    <div
      ref={elementRef}
      id={id}
      role='heading'
      aria-level={2}
      className={cn(
        SECTION_HEADING_CLASS,
        fullWidth ? 'relative z-[51]' : 'px-3 pt-1 pb-1.5',
      )}
    >
      {onToggle ? (
        <button
          type='button'
          aria-expanded={open}
          onClick={onToggle}
          style={compact ? { height: CONTROL_HEIGHT } : undefined}
          className={cn(
            'flex min-w-0 cursor-pointer items-center gap-1 text-left',
            fullWidth && 'w-full px-4',
            fullWidth && !compact && 'pt-2 pb-2.5',
          )}
        >
          <span className='truncate'>{children}</span>
          <ChevronDown
            aria-hidden='true'
            size={10}
            className={`shrink-0 text-app-label-muted transition-transform duration-150 ease-[var(--motion-ease-out)] motion-reduce:transition-none ${open ? '' : '-rotate-90'}`}
          />
        </button>
      ) : (
        <span className='truncate'>{children}</span>
      )}
    </div>
  );
}
