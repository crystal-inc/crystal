import { ChevronDown, ChevronRight, Plus } from '@repo/ui-kit/icons';

interface VariableGroupHeaderProps {
  label: string;
  count: number;
  collapsed: boolean;
  onToggle: (e: React.MouseEvent) => void;
  /** Carries the click event so the caller can anchor the create modal at the
   *  `+` button's screen rect. */
  onAdd: (e: React.MouseEvent) => void;
}

export function VariableGroupHeader({
  label,
  count,
  collapsed,
  onToggle,
  onAdd,
}: VariableGroupHeaderProps) {
  const Chevron = collapsed ? ChevronRight : ChevronDown;

  return (
    <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--panel-separator)] hover:bg-[var(--surface-hover)] transition-colors group">
      <button
        type="button"
        className="flex items-center gap-2 text-title font-semibold text-[var(--foreground)] transition-opacity"
        style={{ opacity: collapsed ? 0.5 : 1 }}
        onClick={(e) => onToggle(e)}
        title="Alt+click to collapse/expand all"
      >
        <Chevron size={12} />
        <span>{label}</span>
        <span className="text-label font-normal text-[var(--foreground-muted)]">{count}</span>
      </button>
      <button
        type="button"
        className="p-1 rounded-md hover:bg-[var(--panel-input-bg)] text-[var(--foreground-muted)] opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
        onClick={(e) => onAdd(e)}
        aria-label={`Add ${label} variable`}
      >
        <Plus size={12} />
      </button>
    </div>
  );
}
