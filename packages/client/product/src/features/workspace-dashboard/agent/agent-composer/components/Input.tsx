import type { TextareaHTMLAttributes } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

export function Input({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'block w-full resize-none bg-transparent px-4 pb-2 pt-3 text-title leading-relaxed text-foreground outline-none placeholder:text-app-label-muted',
        className,
      )}
      {...props}
    />
  );
}
