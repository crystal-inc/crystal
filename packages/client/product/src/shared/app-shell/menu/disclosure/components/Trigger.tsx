import type { ComponentProps } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useMenuDisclosure } from '../context/MenuDisclosureContext';

export function MenuDisclosureTrigger({
  type = 'button',
  className,
  onClick,
  ...props
}: ComponentProps<'button'>) {
  const { state, actions, meta } = useMenuDisclosure();

  return (
    <button
      {...props}
      type={type}
      aria-expanded={state.expanded}
      aria-controls={meta.contentId}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) actions.toggle();
      }}
      className={cn(
        'group flex w-full items-center gap-1 text-left transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
        className,
      )}
    />
  );
}
