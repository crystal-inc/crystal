import { useState, type ReactNode } from 'react';
import { Braces } from 'lucide-react';
import { cssToRgba, rgbaToHex, rgbaToHex8, type Paint } from '@repo/paint';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import { Input } from '@repo/ui-kit/inputs/Input';
import { asPureReference, type BindingTarget } from '@repo/engine/variables';
import {
  useDetachOnEdit,
  useVariablePicker,
} from '@/features/editor/core/values/hooks';
import { useLiveGesture } from '@/features/editor/core/workspace/useLiveGesture';
import { setColorBase } from '@/features/editor/core/operations/values';
import { VariableBindingPill } from '@/features/editor/ui/values/binding/VariableBindingPill';
import { ColorAdvancedSection } from '@/features/editor/ui/values/color/ColorAdvancedSection';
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
  // A color drag fires onChange every frame; open a batch-on-release session so
  // the whole drag lands as ONE undo entry (onPaintChange routes through the
  // fill/stroke `edit` → live-scrub `run`).
  const { begin, end } = useLiveGesture();
  const [colorRect, setColorRect] = useState<DOMRect | null>(null);
  const { binding, anchorRect, openPicker, closePicker, bind, detach: detachBinding } =
    useVariablePicker(nodeId, target);

  const hasBinding = !!(nodeId && target);
  const boundPath = binding ? asPureReference(binding.source) : null;

  // A PLAIN color carrying a modifier: the entry's `source` is a hex LITERAL (not
  // a variable reference) and a modifier rides on it. In that case the swatch /
  // fill shows the RESOLVED (modified) color, but the picker must edit the BASE
  // hex — otherwise editing would compound the modifier. Bound colors (with or
  // without a modifier) are NOT base-edited here: their base is the variable, and
  // editing through the picker detaches (current behavior).
  const literalModifier =
    binding && binding.modifier && boundPath === null ? binding.source : null;
  const baseRgba = literalModifier ? cssToRgba(literalModifier) : undefined;
  const pickerPaint: Paint =
    baseRgba ? { type: 'solid', color: baseRgba } : paint;

  function openColorPicker(e: React.MouseEvent) {
    setColorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }

  function handlePaintChange(p: Paint, o: number) {
    if (literalModifier && target && nodeId && p.type === 'solid') {
      // Editing the base of a plain modified color: rewrite the entry's source,
      // keep the modifier, re-resolve. Opacity flows separately through onChange.
      void setColorBase({ nodeId, target, source: rgbaToHex8(p.color) });
      if (o !== opacity) onPaintChange(paint, o);
      return;
    }
    if (hasBinding && target) detach(target);
    onPaintChange(p, o);
  }

  return (
    <div className="flex items-center gap-1.5 flex-1 group min-w-0">
      <ColorSwatch paint={paint} size={18} onClick={openColorPicker} />
      {colorRect && (
        <ColorPickerPopover
          paint={pickerPaint}
          opacity={opacity}
          onChange={handlePaintChange}
          onClose={() => setColorRect(null)}
          anchorRect={colorRect}
          onInteractionStart={begin}
          onInteractionEnd={end}
          extraTabs={extraPickerTabs}
          advanced={
            nodeId && target ? (
              <ColorAdvancedSection nodeId={nodeId} target={target} paint={paint} />
            ) : undefined
          }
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
        <span className="flex-1 text-label text-foreground font-mono truncate">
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
        />
      )}
    </div>
  );
}
