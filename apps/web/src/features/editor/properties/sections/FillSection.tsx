import { Eye, EyeOff, Plus, Minus } from 'lucide-react';
import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import type { Fill } from '@repo/engine/nodes';
import type { SectionProps } from './NodeProperties';
import { HexInput } from '@repo/ui-kit/inputs/HexInput';

export default function FillSection({ nodeId }: SectionProps) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const fillComponent = useSceneStore((s) => s.getNode(nodeId)?.components.fills);
  const fills = fillComponent?.fills ?? [];

  function update(index: number, patch: Partial<Fill>) {
    const next = fills.map((f, i) => (i === index ? { ...f, ...patch } : f));
    updateComponent(nodeId, 'fills', { fills: next });
  }

  function addFill() {
    updateComponent(nodeId, 'fills', {
      fills: [...fills, { type: 'solid', color: '#D9D9D9', opacity: 1, visible: true }],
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
          <InputRow key={i}>
            {fill.type === 'gradient' ? (
              <span className="flex-1 text-[11px] text-foreground-muted">Gradient</span>
            ) : (
              <>
                <div className="w-4 h-4 rounded-sm shrink-0 border border-border" style={{ backgroundColor: fill.color }} />
                <HexInput value={fill.color} onChange={(v) => update(i, { color: v })} />
                <ScrubInput
                  value={Math.round(fill.opacity * 100)}
                  onChange={(v) => update(i, { opacity: v / 100 })}
                  suffix="%"
                  min={0}
                  max={100}
                  transparent
                  className="!w-16 !px-1"
                />
              </>
            )}
            <IconButton icon={fill.visible ? Eye : EyeOff} variant="compact" onClick={() => update(i, { visible: !fill.visible })} />
            <IconButton icon={Minus} variant="compact" onClick={() => removeFill(i)} />
          </InputRow>
        ))}
        {fills.length === 0 && <span className="text-[10px] text-foreground-muted">No fills</span>}
      </PropertyStack>
    </Section>
  );
}
