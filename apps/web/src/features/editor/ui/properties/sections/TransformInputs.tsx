import { useTransform } from '../hooks/useTransform';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { RotateCw } from 'lucide-react';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useNodeBindings, getBindingForTarget } from '@/features/variables/shared/hooks';
import { VariableBindTrigger } from '@/features/variables/shared/components/VariableBindTrigger';
import type { BindingTarget } from '@repo/engine/variables';

const TRANSFORM_TARGETS: Record<string, BindingTarget> = {
  x: { kind: 'transform', field: 'x' },
  y: { kind: 'transform', field: 'y' },
  w: { kind: 'transform', field: 'width' },
  h: { kind: 'transform', field: 'height' },
};

export function TransformInputs({ nodeId }: { nodeId: string }) {
  const { x, y, width, height, rotation, isLineOrArrow, exists, setX, setY, setWidth, setHeight, setRotation } = useTransform(nodeId);
  const graph = useSceneStore((s) => s.graph);
  const bindings = useNodeBindings(nodeId);

  if (!exists) return null;

  return (
    <Properties.Section label="Position">
      <Properties.Stack>
        <Properties.Grid>
          <div className="flex items-center gap-0.5 group">
            <ScrubInput label="X" value={x} onChange={setX} />
            <VariableBindTrigger graph={graph} nodeId={nodeId} target={TRANSFORM_TARGETS.x} binding={getBindingForTarget(bindings, TRANSFORM_TARGETS.x)} />
          </div>
          <div className="flex items-center gap-0.5 group">
            <ScrubInput label="Y" value={y} onChange={setY} />
            <VariableBindTrigger graph={graph} nodeId={nodeId} target={TRANSFORM_TARGETS.y} binding={getBindingForTarget(bindings, TRANSFORM_TARGETS.y)} />
          </div>
          <div className="flex items-center gap-0.5 group">
            <ScrubInput label="W" value={width} onChange={setWidth} readOnly={isLineOrArrow} min={1} />
            <VariableBindTrigger graph={graph} nodeId={nodeId} target={TRANSFORM_TARGETS.w} binding={getBindingForTarget(bindings, TRANSFORM_TARGETS.w)} />
          </div>
          <div className="flex items-center gap-0.5 group">
            <ScrubInput label="H" value={height} onChange={setHeight} readOnly={isLineOrArrow} min={1} />
            <VariableBindTrigger graph={graph} nodeId={nodeId} target={TRANSFORM_TARGETS.h} binding={getBindingForTarget(bindings, TRANSFORM_TARGETS.h)} />
          </div>
        </Properties.Grid>
        <ScrubInput label={<RotateCw size={12} />} value={rotation} onChange={setRotation} suffix="°" />
      </Properties.Stack>
    </Properties.Section>
  );
}
