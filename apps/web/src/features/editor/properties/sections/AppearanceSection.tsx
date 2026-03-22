import { useSceneStore } from '@/store/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { Select } from '@repo/ui-kit/inputs/Select';
import { PropertyGrid } from '@repo/ui-kit/layout/PropertyGrid';
import type { SectionProps } from './NodeProperties';
import type { BlendMode } from '@/types/nodes/styles';

const BLEND_OPTIONS = [
  { value: 'normal', label: 'Normal' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'screen', label: 'Screen' },
  { value: 'overlay', label: 'Overlay' },
  { value: 'darken', label: 'Darken' },
  { value: 'lighten', label: 'Lighten' },
];

export default function AppearanceSection({ node }: SectionProps) {
  const updateNode = useSceneStore((s) => s.updateNode);
  const updateStyles = useSceneStore((s) => s.updateStyles);

  return (
    <Section label="Appearance">
      <PropertyGrid>
        <ScrubInput
          label="⬕"
          value={Math.round(node.opacity * 100)}
          onChange={(v) => updateNode(node.id, { opacity: v / 100 })}
          suffix="%"
          min={0}
          max={100}
        />
        <Select
          value={node.styles.blendMode}
          onChange={(v) => updateStyles(node.id, { blendMode: v as BlendMode })}
          options={BLEND_OPTIONS}
        />
      </PropertyGrid>
    </Section>
  );
}
