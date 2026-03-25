import { Eye, EyeOff, Plus, Minus } from 'lucide-react';
import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import type { Stroke } from '@repo/engine/nodes';
import type { SectionProps } from './NodeProperties';
import { PropertyGrid, PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import { HexInput } from '@repo/ui-kit/inputs/HexInput';

const POSITION_OPTIONS = [
  { value: 'inside', label: 'Inside' },
  { value: 'center', label: 'Center' },
  { value: 'outside', label: 'Outside' },
];

export default function StrokeSection({ nodeId }: SectionProps) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const strokeComponent = useSceneStore((s) => s.getNode(nodeId)?.components.strokes);
  const strokes = strokeComponent?.strokes ?? [];

  function update(index: number, patch: Partial<Stroke>) {
    const next = strokes.map((s, i) => (i === index ? { ...s, ...patch } : s));
    updateComponent(nodeId, 'strokes', { strokes: next });
  }

  function addStroke() {
    updateComponent(nodeId, 'strokes', {
      strokes: [...strokes, { color: '#000000', width: 1, opacity: 1, position: 'center', visible: true }],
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
              <div className="w-4 h-4 rounded-sm shrink-0 border border-border" style={{ backgroundColor: stroke.color }} />
              <HexInput value={stroke.color} onChange={(v) => update(i, { color: v })} />
              <IconButton icon={stroke.visible ? Eye : EyeOff} variant="compact" onClick={() => update(i, { visible: !stroke.visible })} />
              <IconButton icon={Minus} variant="compact" onClick={() => removeStroke(i)} />
            </InputRow>
            <PropertyGrid columns={3}>
              <ScrubInput label="W" value={stroke.width} onChange={(v) => update(i, { width: v })} min={0} />
              <Select value={stroke.position} onChange={(v) => update(i, { position: v as Stroke['position'] })} options={POSITION_OPTIONS} className="px-1.5" />
              <ScrubInput value={Math.round(stroke.opacity * 100)} onChange={(v) => update(i, { opacity: v / 100 })} suffix="%" min={0} max={100} />
            </PropertyGrid>
          </PropertyStack>
        ))}
        {strokes.length === 0 && <span className="text-[10px] text-foreground-muted">No strokes</span>}
      </PropertyStack>
    </Section>
  );
}
