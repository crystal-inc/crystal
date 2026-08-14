import { cn } from '@repo/ui-kit/utils/cn';

const INSERTION_INDICATOR_SIDE_CLASS_NAME = {
  before: '-left-1',
  after: '-right-1',
} as const;

interface PageStripInsertionIndicatorProps {
  side: keyof typeof INSERTION_INDICATOR_SIDE_CLASS_NAME;
}

export function PageStripInsertionIndicator({
  side,
}: PageStripInsertionIndicatorProps) {
  return (
    <span
      aria-hidden='true'
      className={cn(
        'absolute top-1 z-30 h-[20px] w-0.5 rounded-full bg-[var(--page-strip-feedback)]',
        INSERTION_INDICATOR_SIDE_CLASS_NAME[side],
      )}
    />
  );
}
