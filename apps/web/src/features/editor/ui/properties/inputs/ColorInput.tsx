import { useState, type ReactNode } from 'react';
import { Braces } from 'lucide-react';
import { rgbaToHex, type Paint } from '@repo/paint';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import { Input } from '@repo/ui-kit/inputs/Input';
import { asPureReference, type BindingTarget } from '@repo/engine/variables';
import {
  useDetachOnEdit,
  useVariablePicker,
} from '@/features/editor/core/values/hooks';
import { VariableBindingPill } from '@/features/editor/ui/values/binding/VariableBindingPill';
import { BoundColorModifierControl } from '@/features/editor/ui/values/color/BoundColorModifierControl';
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
  const detach = useDetachOnEdit(nodeId ?? '');
  const [colorRect, setColorRect] = useState<DOMRect | null>(null);
  const { binding, anchorRect, openPicker, closePicker, bind, detach: detachBinding } =
    useVariablePicker(nodeId, target);

  const hasBinding = !!(nodeId && target);
  const boundPath = binding ? asPureReference(binding.source) : null;

  function openColorPicker(e: React.MouseEvent) {
    setColorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }

  function handlePaintChange(p: Paint, o: number) {
    if (hasBinding && target) detach(target);
    onPaintChange(p, o);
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

      {hasBinding && boundPath !== null ? (
        <button
          onClick={openPicker}
          className="flex-1 flex items-center min-w-0 overflow-hidden"
        >
          <VariableBindingPill path={boundPath} className="max-w-[80px]" />
        </button>
      ) : (
        <span className="flex-1 text-[11px] text-foreground font-mono truncate">
          {paint.type === 'solid' ? rgbaToHex(paint.color) : paint.type}
        </span>
      )}

      {hasBinding && boundPath === null && (
        <Input.HoverAction onClick={openPicker}>
          <Braces size={10} />
        </Input.HoverAction>
      )}

      {anchorRect && hasBinding && target && (
        <VariablePicker
          target={target}
          anchorRect={anchorRect}
          currentBinding={boundPath ?? undefined}
          onBind={bind}
          onDetach={detachBinding}
          onClose={closePicker}
          advanced={
            nodeId && boundPath !== null ? (
              <BoundColorModifierControl nodeId={nodeId} target={target} />
            ) : undefined
          }
        />
      )}
    </div>
  );
}
