import { useTransform } from '../hooks/useTransform';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { RotateCw } from 'lucide-react';
import { useNodeBindings, getBindingForTarget, useDetachOnEdit } from '@/features/variables/shared/hooks';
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
  const bindings = useNodeBindings(nodeId);
  const detach = useDetachOnEdit(nodeId);

  if (!exists) return null;

  return (
    <Properties.Section label="Position">
      <Properties.Stack>
        <Properties.Grid>
          <div className="flex items-center gap-0.5 group">
            <ScrubInput label="X" value={x} onChange={(v) => { detach(TRANSFORM_TARGETS.x); setX(v); }} />
            <VariableBindTrigger nodeId={nodeId} target={TRANSFORM_TARGETS.x} binding={getBindingForTarget(bindings, TRANSFORM_TARGETS.x)} />
          </div>
          <div className="flex items-center gap-0.5 group">
            <ScrubInput label="Y" value={y} onChange={(v) => { detach(TRANSFORM_TARGETS.y); setY(v); }} />
            <VariableBindTrigger nodeId={nodeId} target={TRANSFORM_TARGETS.y} binding={getBindingForTarget(bindings, TRANSFORM_TARGETS.y)} />
          </div>
          <div className="flex items-center gap-0.5 group">
            <ScrubInput label="W" value={width} onChange={(v) => { detach(TRANSFORM_TARGETS.w); setWidth(v); }} readOnly={isLineOrArrow} min={1} />
            <VariableBindTrigger nodeId={nodeId} target={TRANSFORM_TARGETS.w} binding={getBindingForTarget(bindings, TRANSFORM_TARGETS.w)} />
          </div>
          <div className="flex items-center gap-0.5 group">
            <ScrubInput label="H" value={height} onChange={(v) => { detach(TRANSFORM_TARGETS.h); setHeight(v); }} readOnly={isLineOrArrow} min={1} />
            <VariableBindTrigger nodeId={nodeId} target={TRANSFORM_TARGETS.h} binding={getBindingForTarget(bindings, TRANSFORM_TARGETS.h)} />
          </div>
        </Properties.Grid>
        <ScrubInput label={<RotateCw size={12} />} value={rotation} onChange={setRotation} suffix="°" />
      </Properties.Stack>
    </Properties.Section>
  );
}
