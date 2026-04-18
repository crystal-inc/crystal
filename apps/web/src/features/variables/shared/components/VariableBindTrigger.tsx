import { useState } from 'react';
import { Braces } from 'lucide-react';
import { bindingTargetKey, writeResolvedValue, type BindingTarget } from '@repo/engine/variables';
import type { VariableBinding } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { bindVariable, unbindVariable } from '@/features/editor/core/operations/variables';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import { VariablePicker } from '../../picker/components/VariablePicker';

interface VariableBindTriggerProps {
  graph: SceneGraph;
  nodeId: string;
  target: BindingTarget;
  binding: VariableBinding | undefined;
}

/**
 * Small trigger button that opens the Variable Picker popover.
 * Shows {x} icon when unbound, or a pill with variable path when bound.
 */
export function VariableBindTrigger({ graph, nodeId, target, binding }: VariableBindTriggerProps) {
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  function handleClick(e: React.MouseEvent) {
    setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }

  function handleBind(variablePath: string) {
    console.log('[VariableBindTrigger] handleBind called', { variablePath, nodeId, target });

    bindVariable(graph, nodeId, target, variablePath);
    console.log('[VariableBindTrigger] bindVariable done, checking node bindings:', graph.getNode(nodeId)?.components.variableBindings);

    // Immediately resolve and apply the variable value to the node property
    const store = useWorkspaceStore.getState().workspace?.variableStore;
    console.log('[VariableBindTrigger] variableStore exists:', !!store);

    if (store) {
      const resolved = store.resolve(variablePath);
      console.log('[VariableBindTrigger] resolved value:', resolved);

      if (resolved !== undefined) {
        const nodeBefore = graph.getNode(nodeId);
        console.log('[VariableBindTrigger] node BEFORE writeResolvedValue:', {
          fills: nodeBefore?.components.fills?.fills[0]?.paint,
          transform: nodeBefore?.components.transform,
        });

        writeResolvedValue(graph, nodeId, target, resolved);

        const nodeAfter = graph.getNode(nodeId);
        console.log('[VariableBindTrigger] node AFTER writeResolvedValue:', {
          fills: nodeAfter?.components.fills?.fills[0]?.paint,
          transform: nodeAfter?.components.transform,
        });
      } else {
        console.log('[VariableBindTrigger] resolved is undefined — variable not found in flat context');
        console.log('[VariableBindTrigger] flatContext size:', store.getFlatContext().size);
        console.log('[VariableBindTrigger] flatContext keys:', [...store.getFlatContext().keys()]);
      }
    }

    console.log('[VariableBindTrigger] graph version after:', graph.getVersion());
    setAnchorRect(null);
  }

  function handleDetach() {
    unbindVariable(graph, nodeId, bindingTargetKey(target));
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
