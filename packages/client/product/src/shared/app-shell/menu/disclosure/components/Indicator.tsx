import { ChevronDown, ChevronRight } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { useMenuDisclosure } from '../context/MenuDisclosureContext';

export function MenuDisclosureIndicator({ className }: { className?: string }) {
  const { state } = useMenuDisclosure();
  const Indicator = state.expanded ? ChevronDown : ChevronRight;

  return (
    <Indicator
      aria-hidden='true'
      size={14}
      className={cn('shrink-0 text-foreground-subtle', className)}
    />
  );
}
