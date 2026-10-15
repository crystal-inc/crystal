import { useAppearance } from '../hooks/useAppearance';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import { MixedValuesPopover } from '../components/MixedValuesPopover';
import { Blend } from '@repo/ui-kit/icons';
import type {
  PanelPropertyAvailability,
  PropertyPanelSelection,
} from '../propertyPanelRegistry';
import { CornerRadiusFields } from './CornerRadiusInputs';
import { TokenThemeOverrideField } from './TokenThemeOverrideField';

/**
 * Appearance, as in Figma: opacity and corner radius side by side, the corner
 * controls in that row's gutter and the four corners / smoothing beneath, then
 * the node's Token Theme override.
 *
 * A row with nothing beside it takes the WHOLE width — that falls out of
 * `Properties.Field`, which spans its row when it has no gutter.
 */
export function AppearanceInputs({
  selection,
  themeOverrideNodeId,
  cornerRadius,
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
  /**
   * The selection corner radius applies to, and whether it can be edited —
   * given only when the selection can be rounded. Resolved by the panel
   * through the style-target policy, so a group rounds its children.
   */
  cornerRadius?: {
    readonly selection: PropertyPanelSelection;
    readonly availability: PanelPropertyAvailability;
  };
}) {
  const { exists, opacity, setOpacity } = useAppearance(selection.targets);
  const { nodes } = selection;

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

  const opacityField = (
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
        selection.targets.length > 1 ? (
          <MixedValuesPopover
            getItems={() =>
              nodes.map((n) => ({
                id: n.id,
                name: n.name,
                display: `${Math.round(n.components.appearance.opacity * 100)}%`,
              }))
            }
          />
        ) : undefined
      }
    />
  );

  return (
    <Properties.Section label='Appearance'>
      {/* The stack is what puts air between the rows, at the same gap every
       *  other section in the panel separates its rows by. */}
      <Properties.Stack>
        {cornerRadius ? (
          <CornerRadiusFields
            selection={cornerRadius.selection}
            availability={cornerRadius.availability}
            leading={opacityField}
          />
        ) : (
          <Properties.Field>{opacityField}</Properties.Field>
        )}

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
