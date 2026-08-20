import { useState } from 'react';
import { useCornerRadius } from '../hooks/useCornerRadius';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import {
  CornerRadiusIcon,
  LinkCornersIcon,
  SmoothingIcon,
  UniformRadiusIcon,
  UnlinkCornersIcon,
} from '@repo/ui-kit/icons';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { SmoothingSlider } from './SmoothingSlider';

const CORNER_BUTTON_CLASS =
  'flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-[var(--panel-bg)] hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)]';

/**
 * Corner radius: one value, or four, and how smoothly they turn.
 *
 * Its own category. It briefly lived inside Appearance, on the argument that a
 * radius is one of the things that change how a node is DRAWN without changing
 * what it is — true, but it is also the only one of those that carries a whole
 * apparatus: four values, two modes, a smoothing slider, and a gutter of its
 * own. A category earns its heading by having more than a row in it, and this
 * has five.
 *
 * What did NOT come back is the empty state it used to open with. A radius of
 * zero is a FACT about the node — worth reading at a glance the way an opacity
 * of 100% is — so the field is always here, rather than behind a `+` that had
 * to be pressed before the section would tell you it was zero.
 */
export function CornerRadiusInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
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

  const smoothingButton = offerSmoothing ? (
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
      // Top and bottom of one column, so the expand control keeps the row it
      // belongs to and smoothing lands at the corner grid's own foot.
      // `justify-between` rather than two placements: there is one gutter, and
      // where a button sits in it is which end it is pinned to.
      <div
        data-corner-radius-actions=''
        className='flex h-full flex-col justify-between'
      >
        {modeButton}
        {smoothingButton}
      </div>
    ) : undefined;

  return (
    <Properties.Section label='Corner Radius'>
      {/* One row, one gutter — even while the corners are expanded, so the four
       *  values line up under the one they stand for and the gutter beside them
       *  stays a single column. Splitting this into a row each would put a
       *  gutter beside every one of them and lose that column. */}
      <Properties.Field className='!items-stretch' gutter={cornerActions}>
        <div className='flex flex-col gap-1.5'>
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

          {showPerCorner && (
            // The one gap this block keeps in every direction: `PropertyGrid`
            // defaults to 2px between columns while a stack and a field's
            // gutter both use 6px, which left four values almost touching each
            // other and six pixels from everything around them.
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
    </Properties.Section>
  );
}
