import { type RefObject } from 'react';
import { useMountEffect } from '@repo/shared/react';

/** What answered that an element is in view. */
export type SeenBy =
  'intersection-observer' | 'observer-unavailable' | 'missing-target';

/**
 * Runs `onSeen` once, when the element first comes into view; at once where
 * that cannot be observed.
 */
export function useSeen(
  targetRef: RefObject<Element | null>,
  onSeen: (by: SeenBy) => void,
): void {
  useMountEffect(() => {
    const target = targetRef.current;
    if (!target || !('IntersectionObserver' in globalThis)) {
      onSeen(target ? 'observer-unavailable' : 'missing-target');
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      onSeen('intersection-observer');
      observer.disconnect();
    });
    observer.observe(target);
    return () => observer.disconnect();
  });
}
