import { useSceneStore } from '@/store/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { Select } from '@repo/ui-kit/inputs/Select';
import { PropertyGrid } from '@repo/ui-kit/layout/PropertyGrid';
import type { SectionProps } from './NodeProperties';
import type { ArrowProperties } from '@/types/nodes/properties';

const ARROWHEAD_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'arrow', label: 'Arrow' },
  { value: 'circle', label: 'Circle' },
];

export default function ArrowheadsSection({ node }: SectionProps) {
  const updateProperties = useSceneStore((s) => s.updateProperties);
  const props = node.properties as ArrowProperties;

  return (
    <Section label="Arrowheads">
      <PropertyGrid>
        <Select value={props.startArrowhead} onChange={(v) => updateProperties(node.id, { startArrowhead: v })} options={ARROWHEAD_OPTIONS} />
        <Select value={props.endArrowhead} onChange={(v) => updateProperties(node.id, { endArrowhead: v })} options={ARROWHEAD_OPTIONS} />
      </PropertyGrid>
    </Section>
  );
}
