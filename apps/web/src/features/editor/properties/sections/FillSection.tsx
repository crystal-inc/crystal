import { useState } from 'react';
import { Eye, EyeOff, Plus, Minus } from 'lucide-react';
import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import { Select } from '@repo/ui-kit/inputs/Select';
import { rgbaToHex } from '@repo/engine';
import type { Paint } from '@repo/engine';
import type { Fill, BlendMode } from '@repo/engine/nodes';
import type { SectionProps } from './NodeProperties';
import { BLEND_OPTIONS } from './blendOptions';
import { ColorSwatch } from '../color/ColorSwatch';
import { ColorPickerPopover } from '../color/ColorPickerPopover';

export default function FillSection({ nodeId }: SectionProps) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const fillComponent = useSceneStore((s) => s.getNode(nodeId)?.components.fills);
  const fills = fillComponent?.fills ?? [];

  const [pickerIndex, setPickerIndex] = useState<number | null>(null);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  function update(index: number, patch: Partial<Fill>) {
    const next = fills.map((f, i) => (i === index ? { ...f, ...patch } : f));
    updateComponent(nodeId, 'fills', { fills: next });
  }

  function handlePaintChange(index: number, paint: Paint, opacity: number) {
    update(index, { paint, opacity });
  }

  function openPicker(index: number, e: React.MouseEvent) {
    setPickerIndex(index);
    setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }

  function closePicker() {
    setPickerIndex(null);
    setAnchorRect(null);
  }

  function addFill() {
    updateComponent(nodeId, 'fills', {
      fills: [...fills, { paint: { type: 'solid', color: { r: 0.851, g: 0.851, b: 0.851, a: 1 } }, opacity: 1, visible: true }],
    });
  }

  function removeFill(index: number) {
    updateComponent(nodeId, 'fills', { fills: fills.filter((_, i) => i !== index) });
  }

  return (
    <Section
      label="Fill"
      action={<IconButton icon={Plus} variant="compact" size={12} onClick={addFill} />}
    >
      <PropertyStack gap="1">
        {fills.map((fill, i) => (
          <PropertyStack key={i} gap="0.5">
            <InputRow>
              <ColorSwatch paint={fill.paint} size={16} onClick={(e) => openPicker(i, e)} />
              {pickerIndex === i && anchorRect && (
                <ColorPickerPopover
                  paint={fill.paint}
                  opacity={fill.opacity}
                  onChange={(paint, opacity) => handlePaintChange(i, paint, opacity)}
                  onClose={closePicker}
                  anchorRect={anchorRect}
                />
              )}
              <span className="flex-1 text-[11px] text-foreground font-mono truncate">
                {fill.paint.type === 'solid' ? rgbaToHex(fill.paint.color) : fill.paint.type}
              </span>
              {fill.paint.type === 'solid' && (
                <ScrubInput
                  value={Math.round(fill.opacity * 100)}
                  onChange={(v) => update(i, { opacity: v / 100 })}
                  suffix="%"
                  min={0}
                  max={100}
                  transparent
                  className="!w-16 !px-1"
                />
              )}
              <IconButton icon={fill.visible ? Eye : EyeOff} variant="compact" onClick={() => update(i, { visible: !fill.visible })} />
              <IconButton icon={Minus} variant="compact" onClick={() => removeFill(i)} />
            </InputRow>
            <InputRow>
              <Select
                value={fill.blendMode ?? 'normal'}
                onChange={(v) => update(i, { blendMode: v as BlendMode })}
                options={BLEND_OPTIONS}
                className="text-[10px] flex-1"
              />
            </InputRow>
          </PropertyStack>
        ))}
        {fills.length === 0 && <span className="text-[10px] text-foreground-muted">No fills</span>}
      </PropertyStack>
    </Section>
  );
}
