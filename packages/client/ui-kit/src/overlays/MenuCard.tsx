import { type ComponentPropsWithoutRef, type JSX } from 'react';
import { FloatingContainer } from '../containers/FloatingContainer';
import { cn } from '../utils/cn';

/**
 * The card of everything that opens to be picked from: a menu, a `Select`'s
 * choices, a list of fonts, the suggestions under a field. Its rows
 * (`menuRowClassName`) stand 4px inside it, their corners concentric with its
 * own.
 *
 * It stands inside the element the overlay engine positions and caps to the
 * window, and scrolls itself: WebKit does not clip a scroll container that is
 * also moved by a transform to its corners, so the two are never one element.
 */
export function MenuCard({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof FloatingContainer>): JSX.Element {
  return (
    <FloatingContainer
      {...props}
      className={cn(
        'flex max-h-[inherit] flex-col gap-px overflow-y-auto p-1',
        className,
      )}
    />
  );
}
