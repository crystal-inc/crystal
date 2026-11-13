import { Tooltip } from '@repo/ui-kit/overlays';
import type { ComponentProps } from 'react';
import { menuItemClassName } from './menuItemClassName';

type MenuDisabledProps = Pick<
  ComponentProps<'div'>,
  | 'children'
  | 'className'
  | 'id'
  | 'title'
  | 'aria-label'
  | 'aria-labelledby'
  | 'aria-describedby'
  | 'aria-description'
  | 'aria-details'
  | 'ref'
>;

export function MenuDisabled({
  children,
  className,
  id,
  title,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-description': ariaDescription,
  'aria-details': ariaDetails,
  ref,
}: MenuDisabledProps) {
  return (
    <Tooltip description={title ?? ''}>
      <div
        ref={ref}
        id={id}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-description={ariaDescription}
        aria-details={ariaDetails}
        aria-disabled='true'
        className={menuItemClassName('disabled', className)}
      >
        {children}
      </div>
    </Tooltip>
  );
}
