import type { ReactNode } from 'react';
import type { Variable } from '@repo/engine/variables';
import { ValuePreview } from './ValuePreview';

interface VariableRowProps {
  path: string;
  variable: Variable;
  onClick: () => void;
  /** Optional icon to show before the path name */
  icon?: ReactNode;
  depth?: number;
}

export function VariableRow({ path, variable, onClick, icon, depth = 0 }: VariableRowProps) {
  const leafName = path.split('.').pop() ?? path;

  return (
    <button
      type="button"
      className="flex items-center justify-between w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] transition-colors"
      style={depth > 0 ? { paddingLeft: `${12 + depth * 16}px` } : undefined}
      onClick={onClick}
    >
      <span className="flex items-center gap-1.5 text-[11px] text-[var(--foreground)] truncate mr-2">
        {icon}
        {leafName}
      </span>
      <ValuePreview variable={variable} />
    </button>
  );
}
