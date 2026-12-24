import type { ReactNode, Ref } from 'react';
import { ArrowSeparateVertical } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { PANEL_CARD_HEADER_CLASS } from '@/shared/app-shell';

/**
 * The header of a card over the canvas. A card that opens and closes is toggled
 * by the whole row and says so with the arrows at its end.
 */
export function CardSectionHeading({
  id,
  elementRef,
  open,
  onToggle,
  children,
}: {
  id: string;
  elementRef?: Ref<HTMLDivElement>;
  children: ReactNode;
} & (
  { open: boolean; onToggle(): void } | { open?: never; onToggle?: never }
)) {
  if (!onToggle)
    return (
      <div ref={elementRef} className={PANEL_CARD_HEADER_CLASS}>
        <span
          id={id}
          role='heading'
          aria-level={2}
          className='min-w-0 flex-1 truncate'
        >
          {children}
        </span>
      </div>
    );

  return (
    <div
      ref={elementRef}
      id={id}
      role='heading'
      aria-level={2}
      // Above the card's own width handle, which runs the card's full height.
      className='relative z-[51] shrink-0'
    >
      <button
        type='button'
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          PANEL_CARD_HEADER_CLASS,
          'relative w-full cursor-pointer gap-1.5 text-left transition-colors after:absolute after:inset-0 hover:text-foreground focus-visible:outline-none focus-visible:after:rounded-[10px] focus-visible:after:ring-2 focus-visible:after:ring-foreground/30 focus-visible:after:ring-inset',
        )}
      >
        <span className='min-w-0 flex-1 truncate'>{children}</span>
        <ArrowSeparateVertical
          aria-hidden='true'
          size={14}
          // Centred over the column of actions, 24px from the card's edge.
          className='mx-px shrink-0 text-app-label-muted'
        />
      </button>
    </div>
  );
}
