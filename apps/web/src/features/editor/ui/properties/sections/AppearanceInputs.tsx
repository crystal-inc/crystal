import { useAppearance } from '../hooks/useAppearance';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { Select } from '@repo/ui-kit/inputs/Select';
import type { BlendMode } from '@repo/paint';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { valueOrFallback } from '@/features/editor/core/utils/mixed';
import { Blend } from 'lucide-react';

export function AppearanceInputs({ ids }: { ids: readonly string[] }) {
  const { exists, opacity, blendMode, setOpacity, setBlendMode } = useAppearance(ids);

  if (!exists) return null;
  // Single-selection callers thread variable-binding state via the first id;
  // multi-selection legs deliberately bypass binding plumbing (binding fan-out
  // lives on the variable picker, not the property panel).
  const nodeId = ids.length === 1 ? ids[0] : undefined;

  return (
    <Properties.Section label="Appearance">
      <Properties.Grid>
        <PropertyInput
          nodeId={nodeId}
          target={{ kind: 'appearance', field: 'opacity' }}
          label={<Blend size={12} />}
          value={Math.round(valueOrFallback(opacity, 1) * 100)}
          onChange={(v) => setOpacity(v / 100)}
          suffix="%"
          min={0}
          max={100}
        />
        <Select
          value={valueOrFallback(blendMode, 'normal' as BlendMode)}
          onChange={(v) => setBlendMode(v as BlendMode)}
          options={BLEND_OPTIONS}
        />
      </Properties.Grid>
    </Properties.Section>
  );
}
