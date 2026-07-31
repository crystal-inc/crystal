import { cn } from '@repo/ui-kit/utils/cn';

export type MenuCollectionInset = 'standard' | 'compact';

export function menuCollectionClassName(
  inset: MenuCollectionInset,
  className?: string,
) {
  return cn(
    'flex flex-col gap-0.5',
    inset === 'standard' ? 'px-2' : 'px-1',
    className,
  );
}
