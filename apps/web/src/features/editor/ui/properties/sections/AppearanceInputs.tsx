import { useAppearance } from '../hooks/useAppearance';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { Select } from '@repo/ui-kit/inputs/Select';
import type { BlendMode } from '@repo/paint';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { Blend } from 'lucide-react';

export function AppearanceInputs({ nodeId }: { nodeId: string }) {
  const { exists, opacity, blendMode, setOpacity, setBlendMode } = useAppearance(nodeId);

  if (!exists) return null;

  return (
    <Properties.Section label="Appearance">
      <Properties.Grid>
        <PropertyInput
          nodeId={nodeId}
          target={{ kind: 'appearance', field: 'opacity' }}
          label={<Blend size={12} />}
          value={Math.round(opacity * 100)}
          onChange={(v) => setOpacity(v / 100)}
          suffix="%"
          min={0}
          max={100}
        />
        <Select
          value={blendMode}
          onChange={(v) => setBlendMode(v as BlendMode)}
          options={BLEND_OPTIONS}
        />
      </Properties.Grid>
    </Properties.Section>
  );
}
