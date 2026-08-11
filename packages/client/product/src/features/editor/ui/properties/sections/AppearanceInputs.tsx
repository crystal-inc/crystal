import { useMemo } from 'react';
import { useAppearance } from '../hooks/useAppearance';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { Select } from '@repo/ui-kit/inputs/Select';
import type { BlendMode } from '@repo/paint';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import {
  MixedValuesPopover,
  type MixedValueItem,
} from '../components/MixedValuesPopover';
import { Blend } from '@repo/ui-kit/icons';

export function AppearanceInputs({ ids }: { ids: readonly string[] }) {
  const { exists, opacity, blendMode, setOpacity, setBlendMode } =
    useAppearance(ids);
  const nodes = useSceneNodes(ids);

  const opacityItems = useMemo<MixedValueItem[] | null>(
    () =>
      ids.length < 2
        ? null
        : nodes.map((n) => ({
            id: n.id,
            name: n.name,
            display: `${Math.round(n.components.appearance.opacity * 100)}%`,
          })),
    [ids.length, nodes],
  );

  if (!exists) return null;
  // Single-selection callers thread variable-binding state via the first id;
  // multi-selection legs deliberately bypass binding plumbing (binding fan-out
  // lives on the variable picker, not the property panel).
  const nodeId = ids.length === 1 ? ids[0] : undefined;

  return (
    <Properties.Section label='Appearance' defaultOpen={false}>
      <Properties.Field>
        <Properties.Grid>
          <PropertyInput
            nodeId={nodeId}
            target={{ kind: 'appearance', field: 'opacity' }}
            label={<Blend size={12} />}
            value={Math.round(valueOrFallback(opacity, 1) * 100)}
            onChange={(v) => setOpacity(v / 100)}
            suffix='%'
            min={0}
            max={100}
            mixed={isMixed(opacity)}
            mixedDetails={
              opacityItems ? (
                <MixedValuesPopover items={opacityItems} />
              ) : undefined
            }
          />
          <Select
            aria-label='Blend mode'
            value={valueOrFallback<BlendMode>(blendMode, 'normal')}
            onChange={(v) => setBlendMode(v as BlendMode)}
            options={BLEND_OPTIONS}
          />
        </Properties.Grid>
      </Properties.Field>
    </Properties.Section>
  );
}
