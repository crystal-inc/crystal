import { useMemo } from 'react';
import { useAppearance } from '../hooks/useAppearance';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { Select } from '@repo/ui-kit/inputs/Select';
import type { BlendMode } from '@repo/paint';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import {
  MixedValuesPopover,
  type MixedValueItem,
} from '../components/MixedValuesPopover';
import { Blend } from '@repo/ui-kit/icons';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { TokenThemeOverrideField } from './TokenThemeOverrideField';

export function AppearanceInputs({
  selection,
  themeOverrideNodeId,
}: {
  selection: PropertyPanelSelection;
  /**
   * The node whose Token Theme override belongs in this section, when there is
   * one. A Theme is resolved per container, so the panel offers the row for a
   * single node that can hold children and passes nothing otherwise — the
   * decision is made once, where the panel already reads the selection, rather
   * than re-derived here.
   */
  themeOverrideNodeId?: string;
}) {
  const { exists, opacity, blendMode, setOpacity, setBlendMode } =
    useAppearance(selection.targets);
  const { nodes } = selection;

  const opacityItems = useMemo<MixedValueItem[] | null>(
    () =>
      selection.targets.length < 2
        ? null
        : nodes.map((n) => ({
            id: n.id,
            name: n.name,
            display: `${Math.round(n.components.appearance.opacity * 100)}%`,
          })),
    [nodes, selection.targets.length],
  );

  if (!exists) return null;
  // Single-selection callers thread token-binding state via the first id;
  // multi-selection legs deliberately bypass binding plumbing (binding fan-out
  // lives on the token picker, not the property panel).
  const nodeId = selection.bindingNodeId;

  return (
    <Properties.Section label='Appearance' defaultOpen={false}>
      <Properties.Field>
        <Properties.Grid>
          <PropertyInput
            nodeId={nodeId}
            target={{ kind: 'appearance', field: 'opacity' }}
            label={<Blend size={12} />}
            // The label is a glyph, so without this the field has no accessible
            // name at all and its Token-binding readout falls back to the
            // internal key `appearance:opacity`.
            ariaLabel='Opacity'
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
      {themeOverrideNodeId !== undefined && (
        <TokenThemeOverrideField nodeId={themeOverrideNodeId} />
      )}
    </Properties.Section>
  );
}
