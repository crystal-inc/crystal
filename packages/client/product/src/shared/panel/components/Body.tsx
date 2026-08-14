import type { ComponentProps } from 'react';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { cn } from '@repo/ui-kit/utils/cn';

type PanelBodyProps = ComponentProps<typeof ScrollArea>;

/** Scrollable panel body area. */
export function PanelBody({ className, ...props }: PanelBodyProps) {
  return <ScrollArea className={cn('min-h-0 flex-1', className)} {...props} />;
}
