import { type ReactNode } from 'react';
import { Braces } from 'lucide-react';
import type { BindingTarget } from '@repo/engine/variables';
import type { VariableBinding } from '@repo/engine/nodes';
import { useVariableBindingTrigger } from '../hooks/useVariableBindingTrigger';
import { VariableBindingPill } from './VariableBindingPill';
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
 * - When bound: shows the `{variable.path}` pill (red when unresolved)
 * - When unbound: shows fallback content + small {x} icon on hover
 */
export function VariableBindTrigger({ nodeId, target, binding, fallback }: VariableBindTriggerProps) {
  const { anchorRect, openPicker, closePicker, bind, detach } = useVariableBindingTrigger(
    nodeId,
    target,
  );

  return (
    <>
      {binding ? (
        <button
          type="button"
          onClick={openPicker}
          className="flex-1 flex items-center gap-1 min-w-0 overflow-hidden"
        >
          <VariableBindingPill path={binding.variablePath} className="max-w-[80px]" />
          {fallback && <span className="opacity-50 truncate">{fallback}</span>}
        </button>
      ) : (
        <>
          {fallback}
          <button
            type="button"
            onClick={openPicker}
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
          onBind={bind}
          onDetach={detach}
          onClose={closePicker}
        />
      )}
    </>
  );
}
