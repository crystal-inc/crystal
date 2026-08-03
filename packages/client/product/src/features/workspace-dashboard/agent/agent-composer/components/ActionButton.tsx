import type { ComponentProps } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { cn } from '@repo/ui-kit/utils/cn';

export function ActionButton({
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, 'variant'>) {
  return (
    <Button
      {...props}
      variant='menuGhost'
      className={cn('font-normal', className)}
    >
      {children}
    </Button>
  );
}
