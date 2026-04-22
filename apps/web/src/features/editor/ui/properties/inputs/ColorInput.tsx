import { useState, type ReactNode } from 'react';
import { Braces } from 'lucide-react';
import { rgbaToHex, type Paint } from '@repo/paint';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import { Input } from '@repo/ui-kit/inputs/Input';
import type { BindingTarget } from '@repo/engine/variables';
import {
  useNodeBindings,
  getBindingForTarget,
  useDetachOnEdit,
  useBindingUnresolved,
} from '@/features/variables/shared/hooks';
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
  const unresolved = useBindingUnresolved(binding?.variablePath);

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
    <div className="flex items-center gap-1.5 flex-1 group min-w-0">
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
        <button
          onClick={openVariablePicker}
          className="flex-1 flex items-center gap-1 min-w-0 overflow-hidden"
          title={unresolved ? `{${binding.variablePath}} — unresolved` : `{${binding.variablePath}}`}
        >
          {unresolved && (
            <span className="w-1.5 h-1.5 rounded-full bg-red-400 shrink-0" aria-hidden />
          )}
          <span
            className={`px-1.5 py-0.5 rounded text-[9px] font-mono transition-colors truncate max-w-[80px] ${
              unresolved
                ? 'bg-red-500/15 text-red-400 border border-red-400/40 hover:text-red-300'
                : 'bg-[var(--surface-hover)] text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
            }`}
          >
            {`{${binding.variablePath}}`}
          </span>
        </button>
      ) : (
        <span className="flex-1 text-[11px] text-foreground font-mono truncate">
          {paint.type === 'solid' ? rgbaToHex(paint.color) : paint.type}
        </span>
      )}

      {hasBinding && !binding && (
        <Input.HoverAction onClick={openVariablePicker}>
          <Braces size={10} />
        </Input.HoverAction>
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
    </div>
  );
}
