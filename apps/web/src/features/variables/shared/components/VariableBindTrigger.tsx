import { useState, type ReactNode } from 'react';
import { Braces } from 'lucide-react';
import type { BindingTarget } from '@repo/engine/variables';
import type { VariableBinding } from '@repo/engine/nodes';
import { applyVariableBinding, removeVariableBinding } from '@/features/editor/core/operations/variables';
import { VariablePicker } from '../../picker/components/VariablePicker';

interface VariableBindTriggerProps {
  nodeId: string;
  target: BindingTarget;
  binding: VariableBinding | undefined;
  /** Content to show when not bound (e.g. the raw value display). Replaced by pill when bound. */
  fallback?: ReactNode;
}

/**
 * Inline variable bind trigger.
 * - When bound: shows a pill with variable path (replaces fallback content)
 * - When unbound: shows fallback content + small {x} icon on hover
 */
export function VariableBindTrigger({ nodeId, target, binding, fallback }: VariableBindTriggerProps) {
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  function handleClick(e: React.MouseEvent) {
    setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }

  function handleBind(variablePath: string) {
    applyVariableBinding(nodeId, target, variablePath);
    setAnchorRect(null);
  }

  function handleDetach() {
    removeVariableBinding(nodeId, target);
    setAnchorRect(null);
  }

  return (
    <>
      {binding ? (
        <button
          type="button"
          onClick={handleClick}
          className="flex-1 flex items-center gap-1 min-w-0 overflow-hidden"
          title={`{${binding.variablePath}}`}
        >
          <span className="shrink-0 px-1.5 py-0.5 rounded bg-[var(--surface-hover)] text-[9px] font-mono text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors truncate max-w-[80px]">
            {`{${binding.variablePath}}`}
          </span>
          {fallback && <span className="opacity-50 truncate">{fallback}</span>}
        </button>
      ) : (
        <>
          {fallback}
          <button
            type="button"
            onClick={handleClick}
            className="p-0.5 rounded opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity"
            title="Bind variable"
          >
            <Braces size={10} className="text-[var(--foreground-muted)]" />
          </button>
        </>
      )}

      {anchorRect && (
        <VariablePicker
          target={target}
          anchorRect={anchorRect}
          currentBinding={binding?.variablePath}
          onBind={handleBind}
          onDetach={handleDetach}
          onClose={() => setAnchorRect(null)}
        />
      )}
    </>
  );
}
