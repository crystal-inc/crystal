import { useState, type ReactNode } from 'react';
import { Braces } from 'lucide-react';
import { rgbaToHex, type Paint } from '@repo/paint';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import type { BindingTarget } from '@repo/engine/variables';
import { useNodeBindings, getBindingForTarget, useDetachOnEdit } from '@/features/variables/shared/hooks';
import { applyVariableBinding, removeVariableBinding } from '@/features/editor/core/operations/variables';
import { VariablePicker } from '@/features/variables/picker/components/VariablePicker';

interface ColorInputProps {
  paint: Paint;
  opacity: number;
  onPaintChange: (paint: Paint, opacity: number) => void;
  nodeId?: string;
  target?: BindingTarget;
  extraPickerTabs?: ReactNode;
}

export function ColorInput({
  paint, opacity, onPaintChange, nodeId, target, extraPickerTabs,
}: ColorInputProps) {
  const bindings = useNodeBindings(nodeId ?? '');
  const detach = useDetachOnEdit(nodeId ?? '');
  const [colorRect, setColorRect] = useState<DOMRect | null>(null);
  const [variableRect, setVariableRect] = useState<DOMRect | null>(null);

  const hasBinding = !!(nodeId && target);
  const binding = hasBinding ? getBindingForTarget(bindings, target) : undefined;

  function openColorPicker(e: React.MouseEvent) {
    setColorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }

  function handlePaintChange(p: Paint, o: number) {
    if (hasBinding) detach(target);
    onPaintChange(p, o);
  }

  function openVariablePicker(e: React.MouseEvent) {
    setVariableRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }

  function handleBind(variablePath: string) {
    if (hasBinding) applyVariableBinding(nodeId, target, variablePath);
    setVariableRect(null);
  }

  function handleDetach() {
    if (hasBinding) removeVariableBinding(nodeId, target);
    setVariableRect(null);
  }

  return (
    <>
      <ColorSwatch paint={paint} size={18} onClick={openColorPicker} />
      {colorRect && (
        <ColorPickerPopover
          paint={paint}
          opacity={opacity}
          onChange={handlePaintChange}
          onClose={() => setColorRect(null)}
          anchorRect={colorRect}
          extraTabs={extraPickerTabs}
        />
      )}

      {hasBinding && binding ? (
        <button onClick={openVariablePicker} className="flex-1 flex items-center min-w-0 overflow-hidden">
          <span className="px-1.5 py-0.5 rounded bg-[var(--surface-hover)] text-[9px] font-mono text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors truncate max-w-[80px]">
            {`{${binding.variablePath}}`}
          </span>
        </button>
      ) : (
        <span className="flex-1 text-[11px] text-foreground font-mono truncate">
          {paint.type === 'solid' ? rgbaToHex(paint.color) : paint.type}
        </span>
      )}

      {hasBinding && !binding && (
        <button
          onClick={openVariablePicker}
          className="p-0.5 rounded opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity"
          title="Bind variable"
        >
          <Braces size={10} className="text-[var(--foreground-muted)]" />
        </button>
      )}

      {variableRect && hasBinding && (
        <VariablePicker
          target={target}
          anchorRect={variableRect}
          currentBinding={binding?.variablePath}
          onBind={handleBind}
          onDetach={handleDetach}
          onClose={() => setVariableRect(null)}
        />
      )}
    </>
  );
}
