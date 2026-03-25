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

export default function ArrowheadsSection({ nodeId }: SectionProps) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const arrowheads = useSceneStore((s) => s.getNode(nodeId)?.components.arrowheads);
  if (!arrowheads) return null;

  return (
    <Section label="Arrowheads">
      <PropertyGrid>
        <Select value={arrowheads.startArrowhead} onChange={(v) => updateComponent(nodeId, 'arrowheads', { startArrowhead: v as 'none' | 'arrow' | 'circle' })} options={ARROWHEAD_OPTIONS} />
        <Select value={arrowheads.endArrowhead} onChange={(v) => updateComponent(nodeId, 'arrowheads', { endArrowhead: v as 'none' | 'arrow' | 'circle' })} options={ARROWHEAD_OPTIONS} />
      </PropertyGrid>
    </Section>
  );
}
