import { useMemo } from 'react';
import { rgbaToHex, rgbaToCss, isRGBA } from '@repo/paint';
import { resolveValue, type Variable, type ResolvedValue } from '@repo/engine/variables';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import { useVariableVersion } from '../hooks/useVariables';

interface ValuePreviewProps {
  variable: Variable;
}

function formatResolved(value: ResolvedValue): string {
  if (typeof value === 'number') return String(Math.round(value * 1000) / 1000);
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return value;
  if (isRGBA(value)) return rgbaToHex(value);
  return String(value);
}

/** Compact value preview for a variable — color swatch, number, ref arrow, etc. */
export function ValuePreview({ variable }: ValuePreviewProps) {
  const { value, type } = variable;

  if (value.kind === 'reference') {
    return <ReferencePreview path={value.path} variable={variable} />;
  }

  if (value.kind === 'expression') {
    return <ExpressionPreview variable={variable} />;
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

function useResolved(variable: Variable): { text: string; error: boolean } | null {
  const v = useVariableVersion();
  return useMemo(() => {
    if (variable.value.kind === 'raw') return null;
    const context = useWorkspaceStore.getState().workspace?.variableStore.getFlatContext();
    if (!context) return null;
    const result = resolveValue(variable.value, context);
    if (result === undefined) return { text: 'unresolved', error: true };
    return { text: formatResolved(result), error: false };
  }, [variable, v]);
}

function ResolvedBadge({ resolved }: { resolved: { text: string; error: boolean } }) {
  return (
    <span className={`font-mono shrink-0 flex items-center gap-1 ${resolved.error ? 'text-red-400/70' : 'opacity-60'}`}>
      {resolved.error && <span className="w-1.5 h-1.5 rounded-full bg-red-400 shrink-0" />}
      = {resolved.text}
    </span>
  );
}

function ReferencePreview({ path, variable }: { path: string; variable: Variable }) {
  const resolved = useResolved(variable);
  return (
    <span className="flex items-center gap-1.5 text-[10px] text-[var(--foreground-muted)] truncate max-w-[180px]">
      <span className="truncate">→ {path}</span>
      {resolved && <ResolvedBadge resolved={resolved} />}
    </span>
  );
}

function ExpressionPreview({ variable }: { variable: Variable }) {
  const resolved = useResolved(variable);
  const expr = variable.value.kind === 'expression' ? variable.value.expr : '';
  return (
    <span className="flex items-center gap-1.5 text-[10px] text-[var(--foreground-muted)] truncate max-w-[180px]">
      <span className="font-mono truncate">{expr}</span>
      {resolved && <ResolvedBadge resolved={resolved} />}
    </span>
  );
}
