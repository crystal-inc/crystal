import { useTransform } from '../hooks/useTransform';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { RotateCw } from 'lucide-react';

export function TransformInputs({ nodeId }: { nodeId: string }) {
  const { x, y, width, height, rotation, isLineOrArrow, exists, setX, setY, setWidth, setHeight, setRotation } = useTransform(nodeId);
  if (!exists) return null;

  return (
    <Properties.Section label="Position">
      <Properties.Stack>
        <Properties.Grid>
          <ScrubInput label="X" value={x} onChange={setX} />
          <ScrubInput label="Y" value={y} onChange={setY} />
          <ScrubInput label="W" value={width} onChange={setWidth} readOnly={isLineOrArrow} min={1} />
          <ScrubInput label="H" value={height} onChange={setHeight} readOnly={isLineOrArrow} min={1} />
        </Properties.Grid>
        <ScrubInput label={<RotateCw size={12} />} value={rotation} onChange={setRotation} suffix="°" />
      </Properties.Stack>
    </Properties.Section>
  );
}
