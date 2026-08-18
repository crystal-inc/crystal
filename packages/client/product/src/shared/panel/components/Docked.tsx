import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { usePanelContext } from '../context/PanelContext';
import { panelAxis } from '../geometry';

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
    state: { collapsed, size, side },
  } = usePanelContext();

  if (collapsed) return null;

  // The panel is sized on its own axis and fills the other one.
  const horizontal = panelAxis(side) === 'x';

  return (
    <Element
      {...props}
      className={cn(
        'relative z-40 flex shrink-0 flex-col overflow-hidden bg-app-shell pointer-events-auto',
        horizontal ? 'h-full' : 'w-full',
        className,
      )}
      style={horizontal ? { width: size, ...style } : { height: size, ...style }}
    >
      {children}
    </Element>
  );
}
