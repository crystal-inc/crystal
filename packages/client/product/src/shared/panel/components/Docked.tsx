import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { PanelRegion } from './Region';

interface PanelDockedProps extends Omit<
  ComponentPropsWithoutRef<'aside'>,
  'children'
> {
  children: React.ReactNode;
  as?: 'aside' | 'div';
}

/**
 * A docked panel surface: `Panel.Region`'s geometry plus the chrome a panel
 * docked against the shell carries — its own background, stacking order, and
 * clipping.
 */
export function PanelDocked({
  children,
  as: Element = 'aside',
  className,
  ...props
}: PanelDockedProps) {
  return (
    <PanelRegion
      {...props}
      as={Element}
      className={cn(
        'z-40 overflow-hidden bg-app-shell pointer-events-auto',
        className,
      )}
    >
      {children}
    </PanelRegion>
  );
}
