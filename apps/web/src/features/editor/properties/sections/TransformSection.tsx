import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { PropertyGrid, PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import type { SectionProps } from './NodeProperties';

export default function TransformSection({ node }: SectionProps) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const isLineOrArrow = node.type === 'line' || node.type === 'arrow';
  const t = node.components.transform;

  return (
    <Section label="Position">
      <PropertyStack>
        <PropertyGrid>
          <ScrubInput label="X" value={t.x} onChange={(v) => updateComponent(node.id, 'transform', { x: v })} />
          <ScrubInput label="Y" value={t.y} onChange={(v) => updateComponent(node.id, 'transform', { y: v })} />
          <ScrubInput label="W" value={t.width} onChange={(v) => updateComponent(node.id, 'transform', { width: v })} readOnly={isLineOrArrow} min={1} />
          <ScrubInput label="H" value={t.height} onChange={(v) => updateComponent(node.id, 'transform', { height: v })} readOnly={isLineOrArrow} min={1} />
        </PropertyGrid>
        <ScrubInput label="↻" value={t.rotation} onChange={(v) => updateComponent(node.id, 'transform', { rotation: v })} suffix="°" />
      </PropertyStack>
    </Section>
  );
}
