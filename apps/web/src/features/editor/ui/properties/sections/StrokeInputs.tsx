import { useState } from 'react';
import { Eye, EyeOff, Plus, Minus } from 'lucide-react';
import { rgbaToHex } from '@repo/paint';
import type { Paint } from '@repo/paint';
import type { Stroke, BlendMode } from '@repo/paint';
import { useStroke } from '../hooks/useStroke';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import { DocumentColors, ColorStylesPanel } from '@/features/editor/ui/properties/color';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';

const POSITION_OPTIONS = [
  { value: 'inside', label: 'Inside' },
  { value: 'center', label: 'Center' },
  { value: 'outside', label: 'Outside' },
];

export function StrokeInputs({ nodeId }: { nodeId: string }) {
  const { strokes, addStroke, removeStroke, updateStroke, toggleStrokeVisibility } = useStroke(nodeId);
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
    updateStroke(index, { paint, opacity, ...(styleId ? { styleId } : {}) });
  }

  return (
    <Properties.Section
      label="Stroke"
      action={<IconButton icon={Plus} variant="compact" size={12} onClick={addStroke} />}
    >
      <Properties.Stack gap="1.5">
        {strokes.map((stroke, i) => (
          <Properties.Stack key={i}>
            <InputRow className="group">
              <ColorSwatch paint={stroke.paint} size={18} onClick={(e) => openPicker(i, e)} />
              {pickerIndex === i && anchorRect && (
                <ColorPickerPopover
                  paint={stroke.paint}
                  opacity={stroke.opacity}
                  onChange={(paint, opacity, styleId) => handlePaintChange(i, paint, opacity, styleId)}
                  onClose={closePicker}
                  anchorRect={anchorRect}
                  extraTabs={
                    <>
                      <DocumentColors onSelect={(color) => updateStroke(i, { paint: { type: 'solid', color } })} />
                      <ColorStylesPanel
                        currentPaint={stroke.paint}
                        onApplyStyle={(paint, styleId) => updateStroke(i, { paint, styleId })}
                      />
                    </>
                  }
                />
              )}
              <span className="flex-1 text-[11px] text-foreground font-mono truncate">
                {stroke.paint.type === 'solid' ? rgbaToHex(stroke.paint.color) : stroke.paint.type}
              </span>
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
            <InputRow>
              <ScrubInput
                label={
                  <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round">
                    <line x1="4" y1="12" x2="20" y2="12" />
                  </svg>
                }
                value={stroke.width}
                onChange={(v) => updateStroke(i, { width: v })}
                min={0}
                transparent
                className="!w-14 !px-1"
              />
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
        ))}
        {strokes.length === 0 && <span className="text-[11px] text-foreground-muted italic opacity-60">No strokes</span>}
      </Properties.Stack>
    </Properties.Section>
  );
}
