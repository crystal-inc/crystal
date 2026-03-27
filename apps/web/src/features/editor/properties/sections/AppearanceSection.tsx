import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { Select } from '@repo/ui-kit/inputs/Select';
import { PropertyGrid } from '@repo/ui-kit/layout/PropertyGrid';
import type { SectionProps } from './NodeProperties';
import type { BlendMode } from '@repo/engine/nodes';
import { BLEND_OPTIONS } from './blendOptions';

export default function AppearanceSection({ nodeId }: SectionProps) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const appearance = useSceneStore((s) => s.getNode(nodeId)?.components.appearance);
  if (!appearance) return null;
  const { opacity, blendMode } = appearance;

  return (
    <Section label="Appearance">
      <PropertyGrid>
        <ScrubInput
          label="⬕"
          value={Math.round(opacity * 100)}
          onChange={(v) => updateComponent(nodeId, 'appearance', { opacity: v / 100 })}
          suffix="%"
          min={0}
          max={100}
        />
        <Select
          value={blendMode}
          onChange={(v) => updateComponent(nodeId, 'appearance', { blendMode: v as BlendMode })}
          options={BLEND_OPTIONS}
        />
      </PropertyGrid>
    </Section>
  );
}
