import { useState } from 'react';
import { Eye, EyeOff, Plus, Minus } from 'lucide-react';
import { rgbaToHex, type Paint, type Stroke, type BlendMode } from '@repo/paint';
import { generateId } from '@repo/shared/utils/id';
import { useStroke } from '../hooks/useStroke';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import { StrokeWidthIcon } from '@repo/ui-kit/icons';
import { DocumentColors } from '@/features/editor/ui/properties/color';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { useNodeBindings, getBindingForTarget, useDetachOnEdit } from '@/features/variables/shared/hooks';
import { VariableBindTrigger } from '@/features/variables/shared/components/VariableBindTrigger';
import type { BindingTarget } from '@repo/engine/variables';

const POSITION_OPTIONS = [
  { value: 'inside', label: 'Inside' },
  { value: 'center', label: 'Center' },
  { value: 'outside', label: 'Outside' },
];

function strokeTarget(stroke: { referenceId?: string }, field: 'paint' | 'opacity' | 'width'): BindingTarget {
  return { kind: 'stroke', strokeKey: stroke.referenceId ?? generateId(), field };
}

export function StrokeInputs({ nodeId }: { nodeId: string }) {
  const { strokes, addStroke, removeStroke, updateStroke, toggleStrokeVisibility } = useStroke(nodeId);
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
    const stroke = strokes[index];
    if (stroke) detach(strokeTarget(stroke, 'paint'));
    updateStroke(index, { paint, opacity });
  }

  return (
    <Properties.Section
      label="Stroke"
      action={<IconButton icon={Plus} variant="compact" size={12} onClick={addStroke} />}
    >
      <Properties.Stack gap="1.5">
        {strokes.map((stroke, i) => {
          const paintTarget = strokeTarget(stroke, 'paint');
          const widthTarget = strokeTarget(stroke, 'width');

          return (
            <Properties.Stack key={i}>
              <InputRow className="group">
                <ColorSwatch paint={stroke.paint} size={18} onClick={(e) => openPicker(i, e)} />
                {pickerIndex === i && anchorRect && (
                  <ColorPickerPopover
                    paint={stroke.paint}
                    opacity={stroke.opacity}
                    onChange={(paint, opacity) => handlePaintChange(i, paint, opacity)}
                    onClose={closePicker}
                    anchorRect={anchorRect}
                    extraTabs={
                      <DocumentColors onSelect={(color) => updateStroke(i, { paint: { type: 'solid', color } })} />
                    }
                  />
                )}
                <span className="flex-1 text-[11px] text-foreground font-mono truncate">
                  {stroke.paint.type === 'solid' ? rgbaToHex(stroke.paint.color) : stroke.paint.type}
                </span>
                <VariableBindTrigger nodeId={nodeId} target={paintTarget} binding={getBindingForTarget(bindings, paintTarget)} />
                <ScrubInput
                  value={Math.round(stroke.opacity * 100)}
                  onChange={(v) => updateStroke(i, { opacity: v / 100 })}
                  suffix="%"
                  min={0}
                  max={100}
                  transparent
                  className="!w-16 !px-1"
                />
                <IconButton icon={stroke.visible ? Eye : EyeOff} variant="compact" className="opacity-60 group-hover:opacity-100 transition-opacity" onClick={() => toggleStrokeVisibility(i)} />
                <IconButton icon={Minus} variant="compact" onClick={() => removeStroke(i)} />
              </InputRow>
              <InputRow className="group">
                <ScrubInput
                  label={<StrokeWidthIcon />}
                  value={stroke.width}
                  onChange={(v) => { detach(strokeTarget(stroke, 'width')); updateStroke(i, { width: v }); }}
                  min={0}
                  transparent
                  className="!w-14 !px-1"
                />
                <VariableBindTrigger nodeId={nodeId} target={widthTarget} binding={getBindingForTarget(bindings, widthTarget)} />
                <Select value={stroke.position} onChange={(v) => updateStroke(i, { position: v as Stroke['position'] })} options={POSITION_OPTIONS} className="flex-1" />
              </InputRow>
              {stroke.blendMode && stroke.blendMode !== 'normal' && (
                <InputRow>
                  <Select
                    value={stroke.blendMode}
                    onChange={(v) => updateStroke(i, { blendMode: v as BlendMode })}
                    options={BLEND_OPTIONS}
                    className="text-[10px] flex-1"
                  />
                </InputRow>
              )}
            </Properties.Stack>
          );
        })}
        {strokes.length === 0 && <span className="text-[11px] text-foreground-muted italic opacity-60">No strokes</span>}
      </Properties.Stack>
    </Properties.Section>
  );
}
