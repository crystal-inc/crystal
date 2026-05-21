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
export function MixedValuesPopover({ items }: { items: readonly MixedValueItem[] }) {
  return (
    <ul
      tabIndex={-1}
      className="pointer-events-none flex min-w-[160px] flex-col gap-1 p-2 text-[11px]"
    >
      {items.map((item) => (
        <li key={item.id} className="flex justify-between gap-3">
          <span className="truncate text-foreground-muted">{item.name}</span>
          <span className="tabular-nums text-foreground-secondary">{item.display}</span>
        </li>
      ))}
    </ul>
  );
}
