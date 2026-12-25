import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { usePanelContext } from '@/shared/panel';

/** A panel that floats over the work surface, at its right, where its controller has it. */
export function AppShellRightOverlay({
  className,
  style,
  ...props
}: ComponentPropsWithoutRef<'aside'>) {
  const {
    state: { size: width, offset, topOffset },
  } = usePanelContext();
  return (
    <aside
      {...props}
      className={cn('absolute z-40 min-h-0 overflow-visible', className)}
      style={{
        ...style,
        top: topOffset,
        right: offset,
        bottom: offset,
        width,
      }}
    />
  );
}
