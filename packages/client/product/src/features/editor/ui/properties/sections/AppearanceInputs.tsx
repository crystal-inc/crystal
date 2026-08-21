import { useMemo } from 'react';
import { useAppearance } from '../hooks/useAppearance';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import {
  MixedValuesPopover,
  type MixedValueItem,
} from '../components/MixedValuesPopover';
import { Blend } from '@repo/ui-kit/icons';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { TokenThemeOverrideField } from './TokenThemeOverrideField';

/**
 * Appearance: opacity, and the node's Token Theme override.
 *
 * Corner radius briefly lived here too, on the argument that a radius changes
 * how a node is DRAWN without changing what it is — the sentence this section
 * is. It went back to a category of its own because it is the only one of those
 * that brings an apparatus with it: four values, two modes, a smoothing slider
 * and a gutter. A row belongs in a section; five rows and their own controls
 * are a section.
 *
 * Each row here takes the WHOLE width, which is what a section of single
 * controls should do rather than parking each in one half of a two-column grid
 * — a gap where a control might be reads as a control that failed to render.
 * That falls out of `Properties.Field`, which spans its row when it has no
 * gutter; it is not a span set by hand, so nothing has to be undone if a second
 * control ever sits beside one of these.
 */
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
  const { exists, opacity, setOpacity } = useAppearance(selection.targets);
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
  const singleSceneTarget =
    selection.targets.length === 1 ? selection.targets[0]?.target : undefined;
  const nodeId =
    selection.bindingNodeId ??
    (singleSceneTarget?.kind === 'instance-layer'
      ? singleSceneTarget.instanceId
      : undefined);

  return (
    <Properties.Section label='Appearance' defaultOpen={false}>
      {/* The stack is what puts air between the rows, at the same gap every
       *  other section in the panel separates its rows by. */}
      <Properties.Stack>
        <Properties.Field>
          <PropertyInput
            nodeId={nodeId}
            sceneTarget={singleSceneTarget}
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
        </Properties.Field>

        {/* TODO(blend-mode-ui): the blend-mode control is not offered here.
            The canvas does not honour the modes it could set — a reader picking
            Multiply or Saturation watched a menu close and nothing change,
            which is worse than the absence: an ineffective control and a broken
            renderer look the same from the panel.

            Only the WAY IN is gone. `BlendMode`, `BLEND_OPTIONS`,
            `useAppearance`'s `blendMode` / `setBlendMode`, the component field
            and its serialization all stand, so a document that already carries
            a blend mode keeps it and round-trips it, and restoring this is
            rendering the control again rather than rebuilding the feature. */}

        {themeOverrideNodeId !== undefined && (
          <TokenThemeOverrideField nodeId={themeOverrideNodeId} />
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}
