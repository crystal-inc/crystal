import { useState } from 'react';
import { useSelectedIds } from '@/features/editor/core/hooks';
import { useInspectBindings } from '../hooks/useInspectBindings';
import { removeVariableBinding } from '@/features/editor/core/operations/variables';
import { parseBindingTargetKey } from '@repo/engine/variables';

interface InspectViewProps {
  onNavigateToVariable: (setId: string, variablePath: string) => void;
}

export function InspectView({ onNavigateToVariable }: InspectViewProps) {
  const selectedIds = useSelectedIds();
  const [deep, setDeep] = useState(false);
  const bindings = useInspectBindings(selectedIds, deep);

  if (selectedIds.size === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-[11px] text-[var(--foreground-muted)]">
        Select a node to inspect bindings
      </div>
    );
  }

  if (bindings.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-2 text-[11px] text-[var(--foreground-muted)]">
        <span>No variable bindings on this node</span>
        <button
          type="button"
          className="text-[10px] px-2 py-0.5 rounded border border-[var(--panel-separator)]"
          onClick={() => setDeep(!deep)}
        >
          {deep ? 'Hide children' : 'Include children'}
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--panel-separator)]">
        <span className="text-[11px] text-[var(--foreground)]">
          {bindings.length} binding{bindings.length !== 1 ? 's' : ''}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={`text-[10px] px-2 py-0.5 rounded border ${
              deep
                ? 'bg-[var(--color-accent)] text-white border-transparent'
                : 'border-[var(--panel-separator)] text-[var(--foreground-muted)]'
            }`}
            onClick={() => setDeep(!deep)}
          >
            Deep
          </button>
          <button
            type="button"
            className="text-[10px] px-2 py-0.5 rounded border border-[var(--panel-separator)] text-[var(--foreground-muted)] hover:text-red-400"
            onClick={() => {
              for (const b of bindings) {
                const target = parseBindingTargetKey(b.targetKey);
                removeVariableBinding(b.nodeId, target);
              }
            }}
          >
            Detach All
          </button>
        </div>
      </div>

      <div className="p-2">
        {bindings.map((b) => (
          <div
            key={`${b.nodeId}:${b.targetKey}`}
            className="flex items-center gap-2 px-2 py-1 rounded hover:bg-[var(--surface-hover)] cursor-pointer text-[11px]"
            onClick={() => b.setId && onNavigateToVariable(b.setId, b.variablePath)}
          >
            {deep && (
              <span className="text-[var(--foreground-muted)] w-20 truncate shrink-0">
                {b.nodeName}
              </span>
            )}
            <span className="text-[var(--foreground-muted)] w-24 shrink-0 truncate">
              {b.targetLabel}
            </span>
            <span className="flex-1 truncate font-mono text-[10px]">
              {b.variablePath}
            </span>
            <button
              type="button"
              className="text-[10px] text-[var(--foreground-muted)] hover:text-red-400 shrink-0"
              onClick={(e) => {
                e.stopPropagation();
                const target = parseBindingTargetKey(b.targetKey);
                removeVariableBinding(b.nodeId, target);
              }}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
