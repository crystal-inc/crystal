import { useSceneStore } from '@/store/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { PropertyGrid, PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import type { SectionProps } from './NodeProperties';

export default function TransformSection({ node }: SectionProps) {
  const updateNode = useSceneStore((s) => s.updateNode);
  const isLineOrArrow = node.type === 'line' || node.type === 'arrow';

  return (
    <Section label="Position">
      <PropertyStack>
        <PropertyGrid>
          <ScrubInput label="X" value={node.x} onChange={(v) => updateNode(node.id, { x: v })} />
          <ScrubInput label="Y" value={node.y} onChange={(v) => updateNode(node.id, { y: v })} />
          <ScrubInput label="W" value={node.width} onChange={(v) => updateNode(node.id, { width: v })} readOnly={isLineOrArrow} min={1} />
          <ScrubInput label="H" value={node.height} onChange={(v) => updateNode(node.id, { height: v })} readOnly={isLineOrArrow} min={1} />
        </PropertyGrid>
        <ScrubInput label="↻" value={node.rotation} onChange={(v) => updateNode(node.id, { rotation: v })} suffix="°" />
      </PropertyStack>
    </Section>
  );
}
