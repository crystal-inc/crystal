import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { Select } from '@repo/ui-kit/inputs/Select';
import { PropertyGrid } from '@repo/ui-kit/layout/PropertyGrid';
import type { SectionProps } from './NodeProperties';

const ARROWHEAD_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'arrow', label: 'Arrow' },
  { value: 'circle', label: 'Circle' },
];

export default function ArrowheadsSection({ node }: SectionProps) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const arrowheads = node.components.arrowheads!;

  return (
    <Section label="Arrowheads">
      <PropertyGrid>
        <Select value={arrowheads.startArrowhead} onChange={(v) => updateComponent(node.id, 'arrowheads', { startArrowhead: v as 'none' | 'arrow' | 'circle' })} options={ARROWHEAD_OPTIONS} />
        <Select value={arrowheads.endArrowhead} onChange={(v) => updateComponent(node.id, 'arrowheads', { endArrowhead: v as 'none' | 'arrow' | 'circle' })} options={ARROWHEAD_OPTIONS} />
      </PropertyGrid>
    </Section>
  );
}
