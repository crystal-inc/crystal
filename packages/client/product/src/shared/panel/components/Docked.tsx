import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { usePanelContext } from '../context/PanelContext';

interface PanelDockedProps
  extends Omit<ComponentPropsWithoutRef<'aside'>, 'children'> {
  children: React.ReactNode;
  as?: 'aside' | 'div';
}

export function PanelDocked({
  children,
  as: Element = 'aside',
  className,
  style,
  ...props
}: PanelDockedProps) {
  const {
    state: { collapsed, width },
  } = usePanelContext();

  if (collapsed) return null;

  return (
    <Element
      {...props}
      className={cn(
        'relative z-40 flex h-full shrink-0 flex-col overflow-hidden bg-app-shell pointer-events-auto',
        className,
      )}
      style={{ width, ...style }}
    >
      {children}
    </Element>
  );
}
