import { useTransform } from '../hooks/useTransform';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { RotateCw } from 'lucide-react';

export function TransformInputs({ nodeId }: { nodeId: string }) {
  const { x, y, width, height, rotation, isLineOrArrow, exists, setX, setY, setWidth, setHeight, setRotation } = useTransform(nodeId);

  if (!exists) return null;

  return (
    <Properties.Section label="Position">
      <Properties.Stack>
        <Properties.Grid>
          <PropertyInput nodeId={nodeId} target={{ kind: 'transform', field: 'x' }} label="X" value={x} onChange={setX} />
          <PropertyInput nodeId={nodeId} target={{ kind: 'transform', field: 'y' }} label="Y" value={y} onChange={setY} />
          <PropertyInput nodeId={nodeId} target={{ kind: 'transform', field: 'width' }} label="W" value={width} onChange={setWidth} readOnly={isLineOrArrow} min={1} />
          <PropertyInput nodeId={nodeId} target={{ kind: 'transform', field: 'height' }} label="H" value={height} onChange={setHeight} readOnly={isLineOrArrow} min={1} />
        </Properties.Grid>
        <PropertyInput label={<RotateCw size={12} />} value={rotation} onChange={setRotation} suffix="°" />
      </Properties.Stack>
    </Properties.Section>
  );
}
