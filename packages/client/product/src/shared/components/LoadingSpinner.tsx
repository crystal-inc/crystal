import { Loader2, type IconProps } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';

export function LoadingSpinner({ className, ...props }: IconProps) {
  return (
    <Loader2
      {...props}
      className={cn('animate-spin motion-reduce:animate-none', className)}
    />
  );
}

LoadingSpinner.displayName = 'LoadingSpinner';
