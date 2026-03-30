import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { PropertyGrid } from '@repo/ui-kit/layout/PropertyGrid';
import { RectangleHorizontal } from 'lucide-react';
import type { SectionProps } from './NodeProperties';

export default function CornerRadiusSection({ nodeId }: SectionProps) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const cr = useSceneStore((s) => s.getNode(nodeId)?.components.cornerRadius?.cornerRadius) ?? 0;
  const cs = useSceneStore(
    (s) => s.getNode(nodeId)?.components.cornerSmoothing?.cornerSmoothing,
  ) ?? 0;
  const perCorner = Array.isArray(cr);
  const values: [number, number, number, number] = perCorner ? cr : [cr, cr, cr, cr];

  const toggleMode = () => {
    if (perCorner) {
      updateComponent(nodeId, 'cornerRadius', { cornerRadius: values[0] });
    } else {
      const v = typeof cr === 'number' ? cr : 0;
      updateComponent(nodeId, 'cornerRadius', { cornerRadius: [v, v, v, v] });
    }
  };

  const handleCorner = (index: number, v: number) => {
    const next: [number, number, number, number] = [...values];
    next[index] = v;
    updateComponent(nodeId, 'cornerRadius', { cornerRadius: next });
  };

  return (
    <Section label="Corner Radius">
      <div className="flex items-start gap-1">
        <div className="flex-1 flex flex-col gap-0.5">
          {perCorner ? (
            <PropertyGrid>
              {/* Data order: [TL=0, TR=1, BR=2, BL=3]. Visual grid: TL TR / BL BR */}
              {([
                { label: 'TL', index: 0 },
                { label: 'TR', index: 1 },
                { label: 'BL', index: 3 },
                { label: 'BR', index: 2 },
              ] as const).map(({ label, index }) => (
                <ScrubInput key={label} label={label} value={values[index]} onChange={(v) => handleCorner(index, v)} min={0} />
              ))}
            </PropertyGrid>
          ) : (
            <ScrubInput label="⌐" value={typeof cr === 'number' ? cr : values[0]} onChange={(v) => updateComponent(nodeId, 'cornerRadius', { cornerRadius: v })} min={0} />
          )}
        </div>
        <IconButton
          icon={RectangleHorizontal}
          variant="compact"
          size={12}
          onClick={toggleMode}
          title={perCorner ? 'Uniform radius' : 'Per-corner radius'}
        />
      </div>
      {(perCorner ? values.some((v) => v > 0) : cr > 0) && (
        <ScrubInput
          label="S"
          value={Math.round(cs * 100)}
          onChange={(v) =>
            updateComponent(nodeId, 'cornerSmoothing', {
              cornerSmoothing: Math.max(0, Math.min(1, v / 100)),
            })
          }
          min={0}
          max={100}
          suffix="%"
        />
      )}
    </Section>
  );
}
