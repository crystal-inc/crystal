import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { PropertyGrid, PropertyStack } from '@repo/ui-kit/layout/PropertyGrid';
import type { SectionProps } from './NodeProperties';

export default function TransformSection({ nodeId }: SectionProps) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const t = useSceneStore((s) => s.getNode(nodeId)?.components.transform);
  const nodeType = useSceneStore((s) => s.getNode(nodeId)?.type);
  if (!t) return null;
  const isLineOrArrow = nodeType === 'line' || nodeType === 'arrow';

  return (
    <Section label="Position">
      <PropertyStack>
        <PropertyGrid>
          <ScrubInput label="X" value={t.x} onChange={(v) => updateComponent(nodeId, 'transform', { x: v })} />
          <ScrubInput label="Y" value={t.y} onChange={(v) => updateComponent(nodeId, 'transform', { y: v })} />
          <ScrubInput label="W" value={t.width} onChange={(v) => updateComponent(nodeId, 'transform', { width: v })} readOnly={isLineOrArrow} min={1} />
          <ScrubInput label="H" value={t.height} onChange={(v) => updateComponent(nodeId, 'transform', { height: v })} readOnly={isLineOrArrow} min={1} />
        </PropertyGrid>
        <ScrubInput label="↻" value={t.rotation} onChange={(v) => updateComponent(nodeId, 'transform', { rotation: v })} suffix="°" />
      </PropertyStack>
    </Section>
  );
}
