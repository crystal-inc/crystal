import type { KeyboardEvent } from 'react';

/** Marks the elements one arrow-key list moves between. */
export const NAV_ITEM_ATTRIBUTE = 'data-nav-item';

/**
 * Arrow keys, Home and End for a vertical list inside the element the handler is on: focus moves
 * to the previous or next marked item, wrapping at the ends. The items keep their own tab
 * stops, so Tab still leaves the list.
 */
export function moveFocusWithArrows(event: KeyboardEvent<HTMLElement>): void {
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      `[${NAV_ITEM_ATTRIBUTE}]`,
    ),
  );
  const current = items.findIndex((item) => item === document.activeElement);
  if (current === -1) return;
  const last = items.length - 1;
  const next =
    event.key === 'ArrowDown'
      ? current === last
        ? 0
        : current + 1
      : event.key === 'ArrowUp'
        ? current === 0
          ? last
          : current - 1
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? last
            : null;
  if (next === null) return;
  event.preventDefault();
  items[next]?.focus();
}
