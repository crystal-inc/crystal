import { rgbaToHex } from '@repo/paint';
import type { RGBA } from '@repo/paint';
import type { Variable } from '@repo/engine/variables';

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

function ValuePreview({ variable }: { variable: Variable }) {
  const { value, type } = variable;

  if (value.kind === 'reference') {
    return (
      <span className="text-[10px] text-[var(--foreground-muted)] truncate max-w-[140px]">
        → {value.path}
      </span>
    );
  }

  if (value.kind === 'expression') {
    return (
      <span className="text-[10px] font-mono text-[var(--foreground-muted)] truncate max-w-[140px]">
        {value.expr}
      </span>
    );
  }

  const raw = value.value;

  if (type === 'color' && isRGBA(raw)) {
    const hex = rgbaToHex(raw);
    return (
      <span className="flex items-center gap-1.5">
        <span
          className="w-3 h-3 rounded-sm border border-[var(--panel-separator)] shrink-0"
          style={{
            backgroundColor: `rgba(${Math.round(raw.r * 255)}, ${Math.round(raw.g * 255)}, ${Math.round(raw.b * 255)}, ${raw.a})`,
          }}
        />
        <span className="text-[10px] font-mono text-[var(--foreground-muted)]">{hex}</span>
      </span>
    );
  }

  if ((type === 'dimension' || type === 'number' || type === 'opacity') && typeof raw === 'number') {
    return (
      <span className="text-[10px] font-mono text-[var(--foreground-muted)]">{raw}</span>
    );
  }

  if (type === 'boolean' && typeof raw === 'boolean') {
    return (
      <span className="text-[10px] text-[var(--foreground-muted)]">{raw ? 'true' : 'false'}</span>
    );
  }

  return (
    <span className="text-[10px] text-[var(--foreground-muted)] truncate max-w-[140px]">
      {String(raw)}
    </span>
  );
}

function isRGBA(val: unknown): val is RGBA {
  return (
    typeof val === 'object' &&
    val !== null &&
    'r' in val &&
    'g' in val &&
    'b' in val &&
    'a' in val
  );
}
