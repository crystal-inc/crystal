import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import type { ReactNode } from 'react';

export interface MixedValueItem {
  id: string;
  name: string;
  display: ReactNode;
}

/**
 * Read-only per-node value list shown inside the `mixedDetails` Popover of a
 * Mixed-mode Input. The host Popover already runs in `focusTransparent` mode
 * (pointer-events: none on the surface) so the focused input keeps focus and
 * receives keystrokes — mirroring `pointer-events-none` on the list interior
 * is defensive but consistent with that contract.
 */
export function MixedValuesPopover({
  getItems,
}: {
  getItems: () => readonly MixedValueItem[];
}) {
  // The host mounts details only while they are visible. Derive this list here
  // so closed fields never format every selected node during an unrelated drag.
  const items = getItems();
  return (
    <ul
      tabIndex={-1}
      className='pointer-events-none flex min-w-[160px] flex-col gap-1 p-2 text-label'
    >
      {items.map((item) => (
        <li key={item.id} className='flex justify-between gap-3'>
          <OverflowFadeText className='text-foreground-muted'>
            {item.name}
          </OverflowFadeText>
          <span className='tabular-nums text-foreground-secondary'>
            {item.display}
          </span>
        </li>
      ))}
    </ul>
  );
}
