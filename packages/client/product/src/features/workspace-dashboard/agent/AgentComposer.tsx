import type {
  ComponentPropsWithoutRef,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

function Root({
  className,
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      className={cn(
        'relative mt-9 w-full rounded-2xl bg-app-surface [box-shadow:var(--app-surface-shadow)] focus-within:ring-2 focus-within:ring-primary/30',
        className,
      )}
      {...props}
    />
  );
}

function ContextBar({
  className,
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      className={cn(
        'absolute inset-x-2 bottom-full z-0 flex h-11 translate-y-3 items-start gap-2 rounded-t-xl bg-app-control px-3 pt-2 text-section-label text-foreground-secondary',
        className,
      )}
      {...props}
    />
  );
}

function ContextSelect({
  className,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'min-w-0 max-w-48 cursor-pointer appearance-none truncate bg-transparent pr-4 text-section-label font-medium text-foreground outline-none',
        className,
      )}
      {...props}
    />
  );
}

function Input({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'relative z-10 block w-full resize-none rounded-t-2xl bg-app-surface px-4 pb-2 pt-4 text-title leading-relaxed text-foreground outline-none placeholder:text-foreground-muted',
        className,
      )}
      {...props}
    />
  );
}

function Actions({
  className,
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      className={cn(
        'relative z-10 flex min-h-11 items-center justify-between gap-3 rounded-b-2xl bg-app-surface px-3 pb-3',
        className,
      )}
      {...props}
    />
  );
}

export const AgentComposer = {
  Root,
  ContextBar,
  ContextSelect,
  Input,
  Actions,
} as const;
