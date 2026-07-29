import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell';

export function WorkspacePageHeader({
  className,
  style,
  ...props
}: ComponentPropsWithoutRef<'header'>) {
  return (
    <header
      className={cn('flex min-w-0 shrink-0 items-center px-6', className)}
      style={{ ...style, height: APP_SHELL_BAR_HEIGHT }}
      {...props}
    />
  );
}
