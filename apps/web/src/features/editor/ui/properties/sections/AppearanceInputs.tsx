import { useAppearance } from '../hooks/useAppearance';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { Select } from '@repo/ui-kit/inputs/Select';
import type { BlendMode } from '@repo/paint';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { Blend } from 'lucide-react';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useNodeBindings, getBindingForTarget } from '@/features/variables/shared/hooks';
import { VariableBindTrigger } from '@/features/variables/shared/components/VariableBindTrigger';
import type { BindingTarget } from '@repo/engine/variables';

const OPACITY_TARGET: BindingTarget = { kind: 'appearance', field: 'opacity' };

export function AppearanceInputs({ nodeId }: { nodeId: string }) {
  const { exists, opacity, blendMode, setOpacity, setBlendMode } = useAppearance(nodeId);
  const graph = useSceneStore((s) => s.graph);
  const bindings = useNodeBindings(nodeId);

  if (!exists) return null;

  return (
    <Properties.Section label="Appearance">
      <Properties.Grid>
        <div className="flex items-center gap-0.5 group">
          <ScrubInput
            label={<Blend size={12} />}
            value={Math.round(opacity * 100)}
            onChange={(v) => setOpacity(v / 100)}
            suffix="%"
            min={0}
            max={100}
          />
          <VariableBindTrigger graph={graph} nodeId={nodeId} target={OPACITY_TARGET} binding={getBindingForTarget(bindings, OPACITY_TARGET)} />
        </div>
        <Select
          value={blendMode}
          onChange={(v) => setBlendMode(v as BlendMode)}
          options={BLEND_OPTIONS}
        />
      </Properties.Grid>
    </Properties.Section>
  );
}
