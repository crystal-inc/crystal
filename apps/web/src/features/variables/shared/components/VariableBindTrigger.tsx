import { useState } from 'react';
import { Braces } from 'lucide-react';
import type { BindingTarget } from '@repo/engine/variables';
import type { VariableBinding } from '@repo/engine/nodes';
import { applyVariableBinding, removeVariableBinding } from '@/features/editor/core/operations/variables';
import { VariablePicker } from '../../picker/components/VariablePicker';

interface VariableBindTriggerProps {
  nodeId: string;
  target: BindingTarget;
  binding: VariableBinding | undefined;
}

/**
 * Small trigger button that opens the Variable Picker popover.
 * Shows {x} icon when unbound, or a pill with variable path when bound.
 */
export function VariableBindTrigger({ nodeId, target, binding }: VariableBindTriggerProps) {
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
          onClick={handleClick}
          className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--surface-hover)] text-[9px] font-mono text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors truncate max-w-[80px]"
          title={binding.variablePath}
        >
          {`{${binding.variablePath}}`}
        </button>
      ) : (
        <button
          onClick={handleClick}
          className="p-0.5 rounded opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity"
          title="Bind variable"
        >
          <Braces size={10} className="text-[var(--foreground-muted)]" />
        </button>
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
