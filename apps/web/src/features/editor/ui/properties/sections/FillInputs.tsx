import { useState } from 'react';
import { Eye, EyeOff, Plus, Minus } from 'lucide-react';
import { rgbaToHex, type Paint, type BlendMode } from '@repo/paint';
import { generateId } from '@repo/shared/utils/id';
import { useFill } from '../hooks/useFill';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Select } from '@repo/ui-kit/inputs/Select';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import { DocumentColors } from '@/features/editor/ui/properties/color';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { useNodeBindings, getBindingForTarget, useDetachOnEdit } from '@/features/variables/shared/hooks';
import { VariableBindTrigger } from '@/features/variables/shared/components/VariableBindTrigger';
import type { BindingTarget } from '@repo/engine/variables';

export function FillInputs({ nodeId }: { nodeId: string }) {
  const { fills, addFill, removeFill, updateFill, toggleFillVisibility } = useFill(nodeId);
  const bindings = useNodeBindings(nodeId);
  const detach = useDetachOnEdit(nodeId);
  const [pickerIndex, setPickerIndex] = useState<number | null>(null);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  function openPicker(index: number, e: React.MouseEvent) {
    setPickerIndex(index);
    setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }

  function closePicker() {
    setPickerIndex(null);
    setAnchorRect(null);
  }

  function handlePaintChange(index: number, paint: Paint, opacity: number) {
    const fill = fills[index];
    if (fill) detach(getFillTarget(fill, 'paint'));
    updateFill(index, { paint, opacity });
  }

  function getFillTarget(fill: { referenceId?: string }, field: 'paint' | 'opacity'): BindingTarget {
    return { kind: 'fill', fillKey: fill.referenceId ?? generateId(), field };
  }

  return (
    <Properties.Section
      label="Fill"
      action={<IconButton icon={Plus} variant="compact" size={12} onClick={addFill} />}
    >
      <Properties.Stack gap="1">
        {fills.map((fill, i) => {
          const paintTarget = getFillTarget(fill, 'paint');
          const paintBinding = getBindingForTarget(bindings, paintTarget);

          return (
            <Properties.Stack key={i} gap="0.5">
              <InputRow className="group">
                <ColorSwatch paint={fill.paint} size={18} onClick={(e) => openPicker(i, e)} />
                {pickerIndex === i && anchorRect && (
                  <ColorPickerPopover
                    paint={fill.paint}
                    opacity={fill.opacity}
                    onChange={(paint, opacity) => handlePaintChange(i, paint, opacity)}
                    onClose={closePicker}
                    anchorRect={anchorRect}
                    extraTabs={
                      <DocumentColors onSelect={(color) => { detach(getFillTarget(fill, 'paint')); updateFill(i, { paint: { type: 'solid', color } }); }} />
                    }
                  />
                )}
                <span className="flex-1 text-[11px] text-foreground font-mono truncate">
                  {fill.paint.type === 'solid' ? rgbaToHex(fill.paint.color) : fill.paint.type}
                </span>
                <VariableBindTrigger
                  nodeId={nodeId}
                  target={paintTarget}
                  binding={paintBinding}
                />
                <ScrubInput
                  value={Math.round(fill.opacity * 100)}
                  onChange={(v) => { detach(getFillTarget(fill, 'opacity')); updateFill(i, { opacity: v / 100 }); }}
                  suffix="%"
                  min={0}
                  max={100}
                  transparent
                  className="!w-16 !px-1"
                />
                <IconButton icon={fill.visible ? Eye : EyeOff} variant="compact" className="opacity-60 group-hover:opacity-100 transition-opacity" onClick={() => toggleFillVisibility(i)} />
                <IconButton icon={Minus} variant="compact" onClick={() => removeFill(i)} />
              </InputRow>
              {fill.blendMode && fill.blendMode !== 'normal' && (
                <InputRow>
                  <Select
                    value={fill.blendMode}
                    onChange={(v) => updateFill(i, { blendMode: v as BlendMode })}
                    options={BLEND_OPTIONS}
                    className="text-[10px] flex-1"
                  />
                </InputRow>
              )}
            </Properties.Stack>
          );
        })}
        {fills.length === 0 && <span className="text-[11px] text-foreground-muted italic opacity-60">No fills</span>}
      </Properties.Stack>
    </Properties.Section>
  );
}
