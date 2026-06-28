import { Boxes } from 'lucide-react';

interface VariablesAssetEntryProps {
  /** Open the in-sidebar variables card. The host owns the open state. */
  onOpen: () => void;
}

/**
 * The Assets-tab "Variables" entry: a pure trigger row. Clicking it asks the
 * host to switch the left sidebar to the dedicated variables card view (the
 * `VariablesSidebarCard`). No popover, no anchor math — the row is just a
 * button that fires `onOpen`.
 */
export function VariablesAssetEntry({ onOpen }: VariablesAssetEntryProps) {
  return (
    <div className="px-2">
      <button
        type="button"
        onClick={onOpen}
        className="flex items-center gap-1.5 w-full text-left h-7 px-2 rounded-md cursor-pointer transition-colors text-[11px] text-foreground hover:bg-foreground/4"
      >
        <span className="shrink-0 text-foreground-muted">
          <Boxes size={12} />
        </span>
        <span className="truncate">Variables</span>
      </button>
    </div>
  );
}
