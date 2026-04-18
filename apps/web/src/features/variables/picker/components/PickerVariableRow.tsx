import type { Variable } from '@repo/engine/variables';
import { ValuePreview } from '../../shared/components/ValuePreview';

interface PickerVariableRowProps {
  path: string;
  variable: Variable;
  onClick: () => void;
}

export function PickerVariableRow({ path, variable, onClick }: PickerVariableRowProps) {
  return (
    <button
      className="flex items-center justify-between w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] transition-colors"
      onClick={onClick}
    >
      <span className="text-[11px] text-[var(--foreground)] truncate mr-2">{path}</span>
      <ValuePreview variable={variable} />
    </button>
  );
}
