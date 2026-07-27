import type { ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function PanelCard({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={cn('m-1 overflow-hidden', className)}>{children}</div>;
}
