import { ChevronDown, ChevronRight, Plus } from 'lucide-react';

interface VariableGroupHeaderProps {
  label: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  onAdd: () => void;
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
    <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--panel-separator)]">
      <button
        type="button"
        className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--foreground)] hover:text-[var(--foreground)] transition-colors"
        onClick={onToggle}
      >
        <Chevron size={10} />
        <span>{label}</span>
        <span className="text-[var(--foreground-muted)]">{count}</span>
      </button>
      <button
        type="button"
        className="p-0.5 rounded hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
        onClick={onAdd}
      >
        <Plus size={12} />
      </button>
    </div>
  );
}
