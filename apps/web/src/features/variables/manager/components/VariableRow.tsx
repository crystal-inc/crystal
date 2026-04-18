import type { Variable } from '@repo/engine/variables';
import { ValuePreview } from '../../shared/components/ValuePreview';

interface VariableRowProps {
  path: string;
  variable: Variable;
  depth?: number;
  onClick: () => void;
}

export function VariableRow({ path, variable, depth = 0, onClick }: VariableRowProps) {
  const leafName = path.split('.').pop() ?? path;

  return (
    <button
      className="flex items-center justify-between w-full px-3 py-1 text-left hover:bg-[var(--surface-hover)] transition-colors"
      style={{ paddingLeft: `${12 + depth * 16}px` }}
      onClick={onClick}
    >
      <span className="text-[11px] text-[var(--foreground)] truncate">{leafName}</span>
      <ValuePreview variable={variable} />
    </button>
  );
}
