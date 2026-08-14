import { cn } from '@repo/ui-kit/utils/cn';

export type MenuCollectionInset = 'none' | 'standard' | 'compact';

export function menuCollectionClassName(
  inset: MenuCollectionInset,
  className?: string,
) {
  return cn(
    'flex flex-col gap-0.5',
    inset === 'standard' && 'px-2',
    inset === 'compact' && 'px-1',
    className,
  );
}
