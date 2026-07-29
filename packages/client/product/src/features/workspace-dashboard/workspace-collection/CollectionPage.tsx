import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { WorkspacePageHeader } from '../shell/WorkspacePageHeader';

function Frame({
  className = '',
  ...props
}: ComponentPropsWithoutRef<'section'>) {
  return (
    <section
      className={`flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden px-6 pb-6 ${className}`}
      {...props}
    />
  );
}

function Header({
  className,
  ...props
}: ComponentPropsWithoutRef<'header'>) {
  return (
    <WorkspacePageHeader className={cn('-mx-6', className)} {...props} />
  );
}

function Toolbar({
  className = '',
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      role='toolbar'
      className={`mt-4 flex min-h-7 shrink-0 flex-wrap items-center gap-2 ${className}`}
      {...props}
    />
  );
}

function Content({
  className = '',
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      className={`mt-6 min-h-0 flex-1 overflow-y-auto ${className}`}
      {...props}
    />
  );
}

function Empty({ className = '', ...props }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      className={`flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center ${className}`}
      {...props}
    />
  );
}

export const CollectionPage = {
  Frame,
  Header,
  Toolbar,
  Content,
  Empty,
};
