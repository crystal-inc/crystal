import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

interface MenuSectionLabelProps extends ComponentProps<'div'> {
  /** Trailing affordance for the section — typically a `SectionAddButton`.
   *  Rendered as the label's SIBLING, not inside it, so a heading role on the
   *  label never ends up announcing the button's text as part of its own. */
  action?: ReactNode;
  /** Set when nothing renders under the label. The bottom padding is there to
   *  separate the label from ITS OWN rows; with no rows it just stacks onto
   *  the next section's leading space and reads as a hole in the list. */
  empty?: boolean;
}

export function MenuSectionLabel({
  className,
  action,
  empty = false,
  ...props
}: MenuSectionLabelProps) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-1 px-2 pt-4',
        !empty && 'pb-2',
      )}
    >
      <div
        {...props}
        className={cn(
          'min-w-0 truncate text-section-label font-normal leading-[1.3] text-app-label-muted',
          className,
        )}
      />
      {action}
    </div>
  );
}
