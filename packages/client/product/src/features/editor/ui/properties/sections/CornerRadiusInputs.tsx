import { useState, type ReactNode } from 'react';
import { useCornerRadius } from '../hooks/useCornerRadius';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { PropertyModeButton } from '../components/PropertyModeButton';
import {
  CornerRadiusIcon,
  LinkCornersIcon,
  SmoothingIcon,
  UniformRadiusIcon,
  UnlinkCornersIcon,
} from '@repo/ui-kit/icons';
import type {
  PanelPropertyAvailability,
  PropertyPanelSelection,
} from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';

/**
 * Corner radius: one value, or four, and how smoothly they turn — the fields,
 * without a section of their own. They sit in Appearance, as in Figma: the one
 * radius beside opacity, its expand / smoothing controls in that row's gutter,
 * the four corners and the smoothing amount underneath.
 *
 * A radius of zero is a FACT about the node — worth reading at a glance the way
 * an opacity of 100% is — so the field is always here when the selection can
 * be rounded, never behind a `+`.
 */
export function CornerRadiusFields({
  selection,
  availability,
  leading,
}: {
  selection: PropertyPanelSelection;
  /** Whether the radius can be edited for this selection. */
  availability: PanelPropertyAvailability;
  /** A field that shares the radius row (Appearance's opacity), on its left. */
  leading?: ReactNode;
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

  const guard = (node: ReactNode) => (
    <PropertyDecisionBoundary availability={availability}>
      {node}
    </PropertyDecisionBoundary>
  );

  const modeButton = supportsPerCorner ? (
    <PropertyModeButton
      onClick={toggleMode}
      label={perCorner ? 'Uniform radius' : 'Per-corner radius'}
      active={perCorner}
      icon={perCorner ? <LinkCornersIcon /> : <UnlinkCornersIcon />}
    />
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
    <PropertyModeButton
      onClick={toggleSmoothing}
      label={smoothingVisible ? 'Remove corner smoothing' : 'Corner smoothing'}
      active={smoothingVisible}
      icon={<SmoothingIcon />}
    />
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

  const uniformField = guard(
    // Kept in per-corner mode too. Expanding to four corners reveals what each
    // one is; it does not take away the ability to say "all of them, this".
    // The field reads MIXED while they disagree, and typing into it still
    // writes all four.
    <PropertyInput
      nodeId={nodeId}
      target={{ kind: 'cornerRadius', field: 'all' }}
      label={<UniformRadiusIcon />}
      ariaLabel='Corner radius'
      value={uniformValue}
      onChange={setUniform}
      min={0}
      mixed={cornersDiffer}
    />,
  );

  return (
    <>
      {/* One row, one gutter — even while the corners are expanded, so the
       *  four values line up under the one they stand for and the gutter
       *  beside them stays a single column. */}
      <Properties.Field
        className='!items-stretch'
        gutter={cornerActions && guard(cornerActions)}
      >
        <div className='flex flex-col gap-1.5'>
          {leading ? (
            <div className='grid min-w-0 grid-cols-2 gap-1.5'>
              {leading}
              {uniformField}
            </div>
          ) : (
            uniformField
          )}

          {showPerCorner &&
            guard(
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
                    ariaLabel={name}
                    value={values[field]}
                    onChange={(v) => setCorner(field, v)}
                    min={0}
                  />
                ))}
              </Properties.Grid>,
            )}

          {/* Smoothing is one more field in the block, on the row the
           *  smoothing toggle closes the gutter on — not a slider of its own. */}
          {offerSmoothing &&
            smoothingVisible &&
            guard(
              <PropertyInput
                nodeId={nodeId}
                label={<SmoothingIcon />}
                ariaLabel='Corner smoothing amount'
                labelTooltip='Corner smoothing'
                value={Math.round(smoothing * 100)}
                onChange={setSmoothing}
                suffix='%'
                min={0}
                max={100}
              />,
            )}
        </div>
      </Properties.Field>
    </>
  );
}
