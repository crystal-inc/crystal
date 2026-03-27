import { useState } from 'react';
import { Eye, EyeOff, Plus, Minus } from 'lucide-react';
import { rgbaToHex } from '@repo/engine';
import type { Paint } from '@repo/engine';
import type { BlendMode } from '@repo/engine/nodes';
import { useFill } from '../hooks/useFill';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Select } from '@repo/ui-kit/inputs/Select';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import { DocumentColors } from '@/features/editor/ui/properties/color/DocumentColors';
import { ColorStylesPanel } from '@/features/editor/ui/properties/color/ColorStylesPanel';
import { BLEND_OPTIONS } from '@/features/editor/core/constants/blendOptions';

export function FillInputs({ nodeId }: { nodeId: string }) {
  const { fills, addFill, removeFill, updateFill, toggleFillVisibility } = useFill(nodeId);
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

  function handlePaintChange(index: number, paint: Paint, opacity: number, styleId?: string) {
    updateFill(index, { paint, opacity, ...(styleId ? { styleId } : {}) });
  }

  return (
    <Properties.Section
      label="Fill"
      action={<IconButton icon={Plus} variant="compact" size={12} onClick={addFill} />}
    >
      <Properties.Stack gap="1">
        {fills.map((fill, i) => (
          <Properties.Stack key={i} gap="0.5">
            <InputRow>
              <ColorSwatch paint={fill.paint} size={16} onClick={(e) => openPicker(i, e)} />
              {pickerIndex === i && anchorRect && (
                <ColorPickerPopover
                  paint={fill.paint}
                  opacity={fill.opacity}
                  onChange={(paint, opacity, styleId) => handlePaintChange(i, paint, opacity, styleId)}
                  onClose={closePicker}
                  anchorRect={anchorRect}
                  extraTabs={
                    <>
                      <DocumentColors onSelect={(color) => updateFill(i, { paint: { type: 'solid', color } })} />
                      <ColorStylesPanel
                        currentPaint={fill.paint}
                        onApplyStyle={(paint, styleId) => updateFill(i, { paint, styleId })}
                      />
                    </>
                  }
                />
              )}
              <span className="flex-1 text-[11px] text-foreground font-mono truncate">
                {fill.paint.type === 'solid' ? rgbaToHex(fill.paint.color) : fill.paint.type}
              </span>
              <ScrubInput
                value={Math.round(fill.opacity * 100)}
                onChange={(v) => updateFill(i, { opacity: v / 100 })}
                suffix="%"
                min={0}
                max={100}
                transparent
                className="!w-16 !px-1"
              />
              <IconButton icon={fill.visible ? Eye : EyeOff} variant="compact" onClick={() => toggleFillVisibility(i)} />
              <IconButton icon={Minus} variant="compact" onClick={() => removeFill(i)} />
            </InputRow>
            <InputRow>
              <Select
                value={fill.blendMode ?? 'normal'}
                onChange={(v) => updateFill(i, { blendMode: v as BlendMode })}
                options={BLEND_OPTIONS}
                className="text-[10px] flex-1"
              />
            </InputRow>
          </Properties.Stack>
        ))}
        {fills.length === 0 && <span className="text-[10px] text-foreground-muted">No fills</span>}
      </Properties.Stack>
    </Properties.Section>
  );
}
