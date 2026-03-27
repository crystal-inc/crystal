import { useState } from 'react';
import { Eye, EyeOff, Plus, Minus } from 'lucide-react';
import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { rgbaToHex } from '@repo/engine';
import type { Paint } from '@repo/engine';
import type { Stroke, BlendMode } from '@repo/engine/nodes';
import type { SectionProps } from './NodeProperties';
import { BLEND_OPTIONS } from './blendOptions';
import { PropertyGrid, PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import { ColorSwatch } from '../color/ColorSwatch';
import { ColorPickerPopover } from '../color/ColorPickerPopover';

const POSITION_OPTIONS = [
  { value: 'inside', label: 'Inside' },
  { value: 'center', label: 'Center' },
  { value: 'outside', label: 'Outside' },
];

export default function StrokeSection({ nodeId }: SectionProps) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const strokeComponent = useSceneStore((s) => s.getNode(nodeId)?.components.strokes);
  const strokes = strokeComponent?.strokes ?? [];

  const [pickerIndex, setPickerIndex] = useState<number | null>(null);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  function update(index: number, patch: Partial<Stroke>) {
    const next = strokes.map((s, i) => (i === index ? { ...s, ...patch } : s));
    updateComponent(nodeId, 'strokes', { strokes: next });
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

  function addStroke() {
    updateComponent(nodeId, 'strokes', {
      strokes: [...strokes, { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, width: 1, opacity: 1, position: 'center' as const, visible: true }],
    });
  }

  function removeStroke(index: number) {
    updateComponent(nodeId, 'strokes', { strokes: strokes.filter((_, i) => i !== index) });
  }

  return (
    <Section
      label="Stroke"
      action={<IconButton icon={Plus} variant="compact" size={12} onClick={addStroke} />}
    >
      <PropertyStack gap="1.5">
        {strokes.map((stroke, i) => (
          <PropertyStack key={i}>
            <InputRow>
              <ColorSwatch paint={stroke.paint} size={16} onClick={(e) => openPicker(i, e)} />
              {pickerIndex === i && anchorRect && (
                <ColorPickerPopover
                  paint={stroke.paint}
                  opacity={stroke.opacity}
                  onChange={(paint, opacity) => handlePaintChange(i, paint, opacity)}
                  onClose={closePicker}
                  anchorRect={anchorRect}
                />
              )}
              <span className="flex-1 text-[11px] text-foreground font-mono truncate">
                {stroke.paint.type === 'solid' ? rgbaToHex(stroke.paint.color) : stroke.paint.type}
              </span>
              <IconButton icon={stroke.visible ? Eye : EyeOff} variant="compact" onClick={() => update(i, { visible: !stroke.visible })} />
              <IconButton icon={Minus} variant="compact" onClick={() => removeStroke(i)} />
            </InputRow>
            <PropertyGrid columns={3}>
              <ScrubInput label="W" value={stroke.width} onChange={(v) => update(i, { width: v })} min={0} />
              <Select value={stroke.position} onChange={(v) => update(i, { position: v as Stroke['position'] })} options={POSITION_OPTIONS} className="px-1.5" />
              <ScrubInput value={Math.round(stroke.opacity * 100)} onChange={(v) => update(i, { opacity: v / 100 })} suffix="%" min={0} max={100} />
            </PropertyGrid>
            <InputRow>
              <Select
                value={stroke.blendMode ?? 'normal'}
                onChange={(v) => update(i, { blendMode: v as BlendMode })}
                options={BLEND_OPTIONS}
                className="text-[10px] flex-1"
              />
            </InputRow>
          </PropertyStack>
        ))}
        {strokes.length === 0 && <span className="text-[10px] text-foreground-muted">No strokes</span>}
      </PropertyStack>
    </Section>
  );
}
