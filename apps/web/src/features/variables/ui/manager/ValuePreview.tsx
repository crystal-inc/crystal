import { rgbaToHex, rgbaToCss, isRGBA } from '@repo/paint';
import type { Variable } from '@repo/engine/variables';

interface ValuePreviewProps {
  variable: Variable;
}

/** Compact value preview for a variable — color swatch, number, ref arrow, etc. */
export function ValuePreview({ variable }: ValuePreviewProps) {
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
    return (
      <span className="flex items-center gap-1.5">
        <span
          className="w-3 h-3 rounded-sm border border-[var(--panel-separator)] shrink-0"
          style={{ backgroundColor: rgbaToCss(raw) }}
        />
        <span className="text-[10px] font-mono text-[var(--foreground-muted)]">{rgbaToHex(raw)}</span>
      </span>
    );
  }

  if ((type === 'dimension' || type === 'number' || type === 'opacity') && typeof raw === 'number') {
    return <span className="text-[10px] font-mono text-[var(--foreground-muted)]">{raw}</span>;
  }

  if (type === 'boolean' && typeof raw === 'boolean') {
    return <span className="text-[10px] text-[var(--foreground-muted)]">{raw ? 'true' : 'false'}</span>;
  }

  return (
    <span className="text-[10px] text-[var(--foreground-muted)] truncate max-w-[140px]">
      {String(raw)}
    </span>
  );
}
