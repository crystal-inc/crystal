import { useMemo, useState } from 'react';
import { useAppearance } from '../hooks/useAppearance';
import { useCornerRadius } from '../hooks/useCornerRadius';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import {
  MixedValuesPopover,
  type MixedValueItem,
} from '../components/MixedValuesPopover';
import {
  Blend,
  CornerRadiusIcon,
  LinkCornersIcon,
  SmoothingIcon,
  UniformRadiusIcon,
  UnlinkCornersIcon,
} from '@repo/ui-kit/icons';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { SmoothingSlider } from './SmoothingSlider';
import { TokenThemeOverrideField } from './TokenThemeOverrideField';

/**
 * Appearance: opacity, corner radius, and the node's Token Theme override —
 * the three things that change how a node is drawn without changing what it
 * is, which is the sentence this section is.
 *
 * Corner radius used to be a category of its own, opened from a `+` and closed
 * again when it held nothing. It is here now, beside opacity, and always shown
 * where the node supports it. Neither reason is tidiness. A radius of zero is a
 * FACT about the node — worth reading at a glance, the way an opacity of 100%
 * is — and a category that has to be opened before it will tell you that is a
 * category you open to learn nothing. And opacity was always its neighbour.
 *
 * The corner controls ride the row's own gutter as one column: the expand
 * control at its head, smoothing at its foot once the corners are expanded.
 */
export function AppearanceInputs({
  selection,
  cornerRadiusSelection,
  themeOverrideNodeId,
}: {
  selection: PropertyPanelSelection;
  /**
   * The selection corner radius applies to, when the node supports one.
   *
   * A separate selection rather than this one because the two are genuinely
   * different: a group has no radius of its own and resolves the property onto
   * its children, so the panel resolves style targets per property and hands
   * the answer down. Absent when nothing in the selection can carry a radius.
   */
  cornerRadiusSelection?: PropertyPanelSelection;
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
  const nodeId = selection.bindingNodeId;

  return (
    <Properties.Section label='Appearance' defaultOpen={false}>
      {/* The stack is what puts air between the rows — opacity and radius on
       *  one line, then the Theme override — at the same gap every other
       *  section in the panel separates its rows by. */}
      <Properties.Stack>
        <CornerRadiusRows
          selection={cornerRadiusSelection}
          opacityInput={
            <PropertyInput
              nodeId={nodeId}
              target={{ kind: 'appearance', field: 'opacity' }}
              label={<Blend size={12} />}
              // The label is a glyph, so without this the field has no
              // accessible name at all and its Token-binding readout falls back
              // to the internal key `appearance:opacity`.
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
          }
        />

        {/* TODO(blend-mode-ui): the blend-mode control is not offered here.
            The canvas does not honour the modes it could set — a reader
            picking Multiply or Saturation watched a menu close and nothing
            change, which is worse than the absence: an ineffective control and
            a broken renderer look the same from the panel.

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

/**
 * Opacity and corner radius on one line, and the corner controls that belong
 * with them.
 *
 * Split out because the corner hook must not be called when nothing in the
 * selection can carry a radius, and a hook cannot be called conditionally.
 * Mounting can — the same reason the canvas Tokens module reads its own store.
 *
 * The opacity input is passed IN rather than built here: it belongs to
 * Appearance, and this component's job is where the two sit relative to each
 * other, not what either of them is.
 */
function CornerRadiusRows({
  selection,
  opacityInput,
}: {
  selection?: PropertyPanelSelection;
  opacityInput: React.ReactNode;
}) {
  if (!selection) {
    // Alone on its row, opacity takes the whole width rather than sitting in
    // one half of a two-column grid with nothing in the other — a gap where a
    // control might be reads as a control that failed to render.
    return (
      <Properties.Field>
        <Properties.Grid className='gap-1.5'>
          <div className='col-span-2'>{opacityInput}</div>
        </Properties.Grid>
      </Properties.Field>
    );
  }
  return <CornerRadiusRowsWithRadius selection={selection} opacityInput={opacityInput} />;
}

function CornerRadiusRowsWithRadius({
  selection,
  opacityInput,
}: {
  selection: PropertyPanelSelection;
  opacityInput: React.ReactNode;
}) {
  const {
    perCorner,
    supportsPerCorner,
    values,
    uniformValue,
    smoothing,
    toggleMode,
    setUniform,
    setCorner,
    setSmoothing,
  } = useCornerRadius(selection.targets);
  const nodeId = selection.bindingNodeId;
  // Radial shapes (polygon/star) are uniform-radius-only — never show the
  // per-corner grid or the link/unlink toggle for them (per-corner values would
  // silently drop all rounding in the kernel).
  const showPerCorner = perCorner && supportsPerCorner;
  // What the uniform field says while the four corners disagree. Read off the
  // corners themselves rather than off the mode: expanding to per-corner does
  // not by itself make them differ, and collapsing does not by itself make
  // them agree.
  const cornersDiffer =
    new Set([
      values.topLeft,
      values.topRight,
      values.bottomLeft,
      values.bottomRight,
    ]).size > 1;

  // The smoothing slider stays revealed once opened — independent of its value
  // — so dragging to 0 doesn't collapse it. A non-zero stored value also keeps
  // it open. Reset the manual-open flag when the selection changes (render-time
  // pattern, no effect).
  const [showSmoothing, setShowSmoothing] = useState(false);
  const idsKey = selection.key;
  const [prevIdsKey, setPrevIdsKey] = useState(idsKey);
  if (idsKey !== prevIdsKey) {
    setPrevIdsKey(idsKey);
    setShowSmoothing(false);
  }
  const smoothingVisible = showSmoothing || smoothing > 0;

  const toggleSmoothing = () => {
    if (smoothingVisible) {
      setShowSmoothing(false);
      if (smoothing > 0) setSmoothing(0);
    } else {
      setShowSmoothing(true);
    }
  };

  const CORNER_BUTTON_CLASS =
    'flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-[var(--panel-bg)] hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)]';

  const modeButton = supportsPerCorner ? (
    <button
      type='button'
      onClick={toggleMode}
      title={perCorner ? 'Uniform radius' : 'Per-corner radius'}
      aria-pressed={perCorner}
      className={`${CORNER_BUTTON_CLASS} ${
        perCorner
          ? 'bg-primary/10 text-primary ring-1 ring-inset ring-primary/30'
          : 'text-foreground-muted'
      }`}
      style={perCorner ? undefined : { background: 'var(--panel-input-bg)' }}
    >
      {perCorner ? <LinkCornersIcon /> : <UnlinkCornersIcon />}
    </button>
  ) : null;

  // Smoothing is reachable only once the corners are expanded, and it sits at
  // the BOTTOM of that gutter — beneath the corners it smooths rather than
  // beside the single field that stands in for them. Collapsed, the row has
  // one control and one meaning; a second button there was a second question
  // asked before the first was answered.
  //
  /**
   * When smoothing is offered.
   *
   * Expanding the corners is the ordinary way in — collapsed, the row states
   * one value and offers the one control that acts on it, and a second button
   * there asks a second question before the first is answered.
   *
   * But that rule assumes expanding is POSSIBLE. A polygon or a star takes one
   * radius at every vertex, so it never offers the expand control, and gating
   * on expansion alone put its smoothing behind a door it does not have — the
   * engine's corner kernel smooths a star exactly as it smooths a rectangle,
   * and the panel was the only thing saying otherwise.
   *
   * And a shape that ARRIVES smoothed has something to report whatever mode it
   * is in. Hiding a stored value behind a mode the reader has not entered is
   * how a document ends up carrying a setting nobody can see or clear.
   *
   * Not gated on there being a radius, though: smoothing at radius zero changes
   * no pixel, but hiding it until a radius exists makes the control appear from
   * nowhere the moment one is typed, and leaves a reader who came to smooth a
   * corner unable to find the setting before they have made the corner.
   */
  const offerSmoothing = showPerCorner || !supportsPerCorner || smoothing > 0;

  const smoothingButton =
    offerSmoothing ? (
      <button
        type='button'
        onClick={toggleSmoothing}
        title={smoothingVisible ? 'Remove corner smoothing' : 'Corner smoothing'}
        aria-pressed={smoothingVisible}
        className={`${CORNER_BUTTON_CLASS} ${
          smoothingVisible
            ? 'bg-primary/10 text-primary ring-1 ring-inset ring-primary/30'
            : 'text-foreground-muted'
        }`}
        style={
          smoothingVisible ? undefined : { background: 'var(--panel-input-bg)' }
        }
      >
        <SmoothingIcon />
      </button>
    ) : null;

  const cornerActions =
    modeButton || smoothingButton ? (
      // Top and bottom of one column, so the expand control keeps the top row
      // it belongs to and smoothing lands in the corner grid's own bottom
      // right. `justify-between` rather than two placements: there is one
      // gutter, and where a button sits in it is which end it is pinned to.
      <div
        data-corner-radius-actions=''
        className='flex h-full flex-col justify-between'
      >
        {modeButton}
        {smoothingButton}
      </div>
    ) : undefined;

  return (
    <>
      {/* One row, one gutter — even while the corners are expanded. The corner
       *  grid keeps the width the opacity and radius fields set, so the four
       *  values line up under the two they stand for, and the gutter beside
       *  them stays a single column with the expand control at its top and
       *  smoothing at its foot. Splitting this into a row each would put a
       *  gutter beside every one of them and lose that column. */}
      {/* One gap in this block, in every direction. `PropertyGrid` defaults to
       *  2px between columns while a row stack and a field's gutter both use
       *  6px, so opacity sat almost touching the radius beside it while the
       *  same pair sat six pixels from the button and from the row beneath.
       *  Three different distances between four things that read as one block.
       *  The rest of the panel still uses the 2px default — worth unifying,
       *  but that is every section at once and belongs in its own change. */}
      <Properties.Field className='!items-stretch' gutter={cornerActions}>
        <div className='flex flex-col gap-1.5'>
          <Properties.Grid className='gap-1.5'>
            {opacityInput}
            {/* Kept in per-corner mode too. Expanding to four corners reveals
             *  what each one is; it does not take away the ability to say "all
             *  of them, this". The field reads MIXED while they disagree, which
             *  is what every other multi-valued input in the panel says, and
             *  typing into it still writes all four. */}
            <PropertyInput
              nodeId={nodeId}
              target={{ kind: 'cornerRadius', field: 'all' }}
              label={<UniformRadiusIcon />}
              ariaLabel='Corner radius'
              value={uniformValue}
              onChange={setUniform}
              min={0}
              mixed={cornersDiffer}
            />
          </Properties.Grid>

          {showPerCorner && (
            <Properties.Grid className='gap-1.5'>
              {[
                {
                  iconCorner: 'tl' as const,
                  field: 'topLeft' as const,
                  name: 'Corner radius top left',
                },
                {
                  iconCorner: 'tr' as const,
                  field: 'topRight' as const,
                  name: 'Corner radius top right',
                },
                {
                  iconCorner: 'bl' as const,
                  field: 'bottomLeft' as const,
                  name: 'Corner radius bottom left',
                },
                {
                  iconCorner: 'br' as const,
                  field: 'bottomRight' as const,
                  name: 'Corner radius bottom right',
                },
              ].map(({ iconCorner, field, name }) => (
                <PropertyInput
                  key={field}
                  nodeId={nodeId}
                  target={{ kind: 'cornerRadius', field }}
                  label={<CornerRadiusIcon corner={iconCorner} />}
                  // The label is a corner glyph, so the name has to be carried
                  // here — otherwise the field is nameless and its Token-binding
                  // readout falls back to `cornerRadius:topLeft`. Qualified after
                  // the property, like the uniform field's `Corner radius` and
                  // the per-side `Stroke 1 width top` next door.
                  ariaLabel={name}
                  value={values[field]}
                  onChange={(v) => setCorner(field, v)}
                  min={0}
                />
              ))}
            </Properties.Grid>
          )}
        </div>
      </Properties.Field>

      {offerSmoothing && smoothingVisible && (
        <SmoothingSlider
          value={Math.round(smoothing * 100)}
          onChange={setSmoothing}
        />
      )}
    </>
  );
}
