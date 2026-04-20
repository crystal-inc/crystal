import { useMemo, type ReactNode } from 'react';
import { rgbaToCss, isRGBA } from '@repo/paint';
import type { Variable } from '@repo/engine/variables';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import { useVariableVersion } from '../hooks/useVariables';
import { typedValueToText } from '../domain/format';
import { tryResolveToDisplay } from '../domain/resolve';
import { ValuePreview } from './ValuePreview';

interface VariableRowProps {
  path: string;
  variable: Variable;
  onClick: () => void;
  icon?: ReactNode;
  /** 'chip' = compact pill (for grid), 'row' = full-width row with value preview (for lists). Default: 'chip'. */
  variant?: 'chip' | 'row';
}

function useVariableTooltip(path: string, variable: Variable): string {
  const v = useVariableVersion();
  return useMemo(() => {
    const stored = typedValueToText(variable.value);
    const lines = [path];

    if (variable.value.kind !== 'raw' || stored !== path) {
      lines.push(`Value: ${stored}`);
    }

    if (variable.value.kind !== 'raw') {
      const context = useWorkspaceStore.getState().workspace?.variableStore.getFlatContext();
      if (context) {
        const resolved = tryResolveToDisplay(variable.value, context);
        if (resolved) {
          lines.push(resolved.error ? 'Resolved: unresolved' : `Resolved: ${resolved.text}`);
        }
      }
    }

    return lines.join('\n');
  }, [path, variable, v]);
}

function useIsUnresolved(variable: Variable): boolean {
  const v = useVariableVersion();
  return useMemo(() => {
    if (variable.value.kind === 'raw') return false;
    const context = useWorkspaceStore.getState().workspace?.variableStore.getFlatContext();
    if (!context) return false;
    const resolved = tryResolveToDisplay(variable.value, context);
    return resolved?.error ?? false;
  }, [variable, v]);
}

export function VariableRow({ path, variable, onClick, icon, variant = 'chip' }: VariableRowProps) {
  const leafName = path.split('.').pop() ?? path;
  const tooltip = useVariableTooltip(path, variable);
  const unresolved = useIsUnresolved(variable);

  if (variant === 'row') {
    return (
      <button
        type="button"
        title={tooltip}
        className="flex items-center justify-between w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] transition-colors"
        onClick={onClick}
      >
        <span className="flex items-center gap-1.5 text-[11px] text-[var(--foreground)] truncate mr-2">
          {icon}
          {leafName}
          {unresolved && <span className="w-1.5 h-1.5 rounded-full bg-red-400 shrink-0" />}
        </span>
        <ValuePreview variable={variable} />
      </button>
    );
  }

  // Color pills render as compact round swatches (no name visible) — mirrors
  // Tokens Studio's grid display mode for color tokens. Name is shown on hover
  // via the title attribute + in the tooltip.
  if (variable.type === 'color' && variable.value.kind === 'raw' && isRGBA(variable.value.value)) {
    return (
      <button
        type="button"
        title={`${leafName}\n${tooltip}`}
        className="relative w-6 h-6 rounded-full border border-[var(--panel-separator)] hover:ring-2 hover:ring-[var(--foreground-muted)] transition-all shrink-0"
        style={{ backgroundColor: rgbaToCss(variable.value.value) }}
        onClick={onClick}
      >
        {unresolved && (
          <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-red-400" />
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      title={tooltip}
      className="relative px-2.5 py-1 rounded-md text-[11px] font-medium text-[var(--foreground)] bg-[var(--panel-input-bg)] hover:bg-[var(--surface-hover)] transition-colors truncate max-w-[140px] flex items-center gap-1"
      onClick={onClick}
    >
      {icon}
      {leafName}
      {unresolved && (
        <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-red-400" />
      )}
    </button>
  );
}
