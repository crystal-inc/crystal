import { sideValueAt, uniformValue, type Side } from '@repo/shared';
import { useState, type JSX } from 'react';
import {
  strokeScalarWidth,
  type Stroke,
  type BlendMode,
  type Paint,
  type RGBA,
} from '@repo/paint';
import { useStroke } from '../hooks/useStroke';
import { Properties } from '../index';
import { PropertyInput, PaintRow, MixedPaintRow } from '../inputs';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import {
  StrokeWidthIcon,
  LinkCornersIcon,
  UnlinkCornersIcon,
  PaddingTopIcon,
  PaddingRightIcon,
  PaddingBottomIcon,
  PaddingLeftIcon,
} from '@repo/ui-kit/icons';
import { DocumentColors } from '@/features/editor/ui/properties/color';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { useStableTargetKey } from '@/features/editor/core/values/hooks';
import type { BindingTarget } from '@repo/engine/variables';

/** Per-side stroke-width inputs, ordered + iconed to mirror the padding grid
 *  (top / right / bottom / left → a 2×2 grid). */
const STROKE_SIDES: readonly { side: Side; Icon: () => JSX.Element }[] = [
  { side: 'top', Icon: PaddingTopIcon },
  { side: 'right', Icon: PaddingRightIcon },
  { side: 'bottom', Icon: PaddingBottomIcon },
  { side: 'left', Icon: PaddingLeftIcon },
];

const POSITION_OPTIONS = [
  { value: 'inside', label: 'Inside' },
  { value: 'center', label: 'Center' },
  { value: 'outside', label: 'Outside' },
];

type DashStyle = 'solid' | 'dashed' | 'dotted' | 'custom';

const DASH_STYLE_OPTIONS = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
  { value: 'custom', label: 'Custom' },
];

/** Canonical "Dashed" preset (butt-cap on/off) — the seed the preset applies. */
const DASHED_PATTERN = [8, 4] as const;

/**
 * Classify a stroke's dash for the dropdown. Derived purely from the data (no
 * local UI state): absent/empty = Solid, a `[0, gap]` round-cap array = Dotted,
 * any other array = Custom (its dash/gap/offset become editable). "Dashed" is a
 * one-click PRESET action, not a derived state — it seeds `[8, 4]`, which then
 * reads back as Custom so the user can tweak the exact numbers (mirrors common
 * design tools, whose stroke UI is ultimately dash + gap number fields).
 */
function dashStyleOf(stroke: Stroke): DashStyle {
  const p = stroke.dashPattern;
  if (!p || p.length === 0) return 'solid';
  if (p.length === 2 && p[0] === 0) return 'dotted';
  return 'custom';
}

// The stroke "+" seeds when collapsing a mixed selection — a black solid,
// matching `useStroke`'s own `newStroke` paint.
const DEFAULT_STROKE_PAINT: Paint = {
  type: 'solid',
  color: { r: 0, g: 0, b: 0, a: 1 },
};

export function StrokeInputs({ ids }: { ids: readonly string[] }) {
  const {
    strokes,
    mixed,
    supportsPerSide,
    addStroke,
    removeStroke,
    updateStroke,
    toggleStrokeVisibility,
    setStrokeSide,
    toggleStrokeWeightMode,
    collapseTo,
    clearAll,
  } = useStroke(ids);
  const nodeId = ids.length === 1 ? ids[0] : '';

  // Keep the Mixed row mounted while its collapse picker is open (see FillInputs).
  const [collapsing, setCollapsing] = useState(false);
  const showMixed = mixed || collapsing;

  return (
    <Properties.Section
      label='Stroke'
      action={
        ids.length >= 1 ? (
          <SectionAddButton
            label={mixed ? 'Replace mixed strokes' : 'Add stroke'}
            onClick={
              mixed ? () => collapseTo(DEFAULT_STROKE_PAINT, 1) : addStroke
            }
          />
        ) : null
      }
    >
      <Properties.Stack gap='1.5'>
        {showMixed ? (
          <MixedPaintRow
            onCollapse={collapseTo}
            onClearAll={clearAll}
            onPickerOpenChange={setCollapsing}
            extraPickerTabs={
              <DocumentColors
                onSelect={(color) => collapseTo({ type: 'solid', color }, 1)}
              />
            }
          />
        ) : (
          <>
            {/* Index key (deliberately NOT `referenceId ?? i`) — same reasoning as
                FillInputs: a stroke gains a `referenceId` mid-session on the first
                bind / color modifier from the OPEN picker, and a referenceId-derived
                key would flip there → remount → close the popover. `referenceId` is
                owned by the binding subsystem (not stable, not present at creation),
                so it can't be the key. Trade-off: a middle removal briefly bleeds
                transient row-local UI state onto the shifted item, never data. */}
            {strokes.map((stroke, i) => (
              <StrokeRow
                key={i}
                index={i}
                nodeId={nodeId}
                stroke={stroke}
                supportsPerSide={supportsPerSide}
                onPaintChange={(paint, opacity) =>
                  updateStroke(i, { paint, opacity })
                }
                onOpacityChange={(opacity) => updateStroke(i, { opacity })}
                onWidthChange={(width) =>
                  updateStroke(i, { weight: uniformValue(width) })
                }
                onSideChange={(side, v) => setStrokeSide(i, side, v)}
                onToggleWeightMode={() => toggleStrokeWeightMode(i)}
                onPositionChange={(position) => updateStroke(i, { position })}
                onBlendModeChange={(blendMode) =>
                  updateStroke(i, { blendMode })
                }
                onToggleVisibility={() => toggleStrokeVisibility(i)}
                onRemove={() => removeStroke(i)}
                onPickColor={(color) =>
                  updateStroke(i, { paint: { type: 'solid', color } })
                }
                onPatch={(patch) => updateStroke(i, patch)}
              />
            ))}
            {strokes.length === 0 && (
              <Properties.EmptyState>No strokes</Properties.EmptyState>
            )}
          </>
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}

/**
 * Per-stroke row. Extracted so `useStableTargetKey` runs once per stroke
 * (see `FillInputs` for the same pattern).
 */
function StrokeRow({
  index,
  nodeId,
  stroke,
  supportsPerSide,
  onPaintChange,
  onOpacityChange,
  onWidthChange,
  onSideChange,
  onToggleWeightMode,
  onPositionChange,
  onBlendModeChange,
  onToggleVisibility,
  onRemove,
  onPickColor,
  onPatch,
}: {
  /** This stroke's position in `strokes[]` — passed to the write-back as
   * `itemIndex` so a commit targets THIS stroke even when several strokes are
   * still unstamped (see engine `ensureCollectionReferenceId`). */
  index: number;
  nodeId: string;
  stroke: Stroke;
  /** Rect-only: offer the uniform↔per-side width toggle + the 4-side grid. */
  supportsPerSide: boolean;
  onPaintChange: (paint: Stroke['paint'], opacity: number) => void;
  onOpacityChange: (opacity: number) => void;
  onWidthChange: (width: number) => void;
  onSideChange: (side: Side, value: number) => void;
  onToggleWeightMode: () => void;
  onPositionChange: (position: Stroke['position']) => void;
  onBlendModeChange: (blendMode: BlendMode) => void;
  onToggleVisibility: () => void;
  onRemove: () => void;
  onPickColor: (color: RGBA) => void;
  onPatch: (patch: Partial<Stroke>) => void;
}) {
  const strokeKey = useStableTargetKey(stroke.referenceId);
  const paintTarget: BindingTarget = {
    kind: 'stroke',
    strokeKey,
    field: 'paint',
    itemIndex: index,
  };
  const opacityTarget: BindingTarget = {
    kind: 'stroke',
    strokeKey,
    field: 'opacity',
    itemIndex: index,
  };
  const widthTarget: BindingTarget = {
    kind: 'stroke',
    strokeKey,
    field: 'width',
    itemIndex: index,
  };

  const perSide = stroke.weight.kind === 'per-side';
  const showPerSide = supportsPerSide && perSide;

  // The uniform width field + the position select — reused in the byte-identical
  // uniform paths (with or without the per-side toggle in the gutter).
  const widthInput = (
    <PropertyInput
      nodeId={nodeId}
      target={widthTarget}
      label={<StrokeWidthIcon />}
      ariaLabel='Stroke width'
      value={strokeScalarWidth(stroke.weight)}
      onChange={onWidthChange}
      min={0}
      variant='inline'
      className='!w-14 !px-1'
    />
  );
  const positionSelect = (
    <Select
      aria-label='Stroke position'
      value={stroke.position}
      onChange={(v) => onPositionChange(v as Stroke['position'])}
      options={POSITION_OPTIONS}
      className='flex-1'
    />
  );
  // The link/unlink toggle — reuses the per-corner icons (same "corner radius
  // and stroke are essentially the same" gesture), shown only for rect strokes.
  const perSideToggle = supportsPerSide ? (
    <button
      type='button'
      onClick={onToggleWeightMode}
      title={perSide ? 'Uniform stroke width' : 'Per-side stroke width'}
      className='flex items-center justify-center w-5 h-5 rounded-md text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer shrink-0'
    >
      {perSide ? <LinkCornersIcon /> : <UnlinkCornersIcon />}
    </button>
  ) : null;

  const dashStyle = dashStyleOf(stroke);
  const dashLen = stroke.dashPattern?.[0] ?? 0;
  const dashGap = stroke.dashPattern?.[1] ?? 0;
  const dashOffset = stroke.dashOffset ?? 0;

  const onDashStyleChange = (style: DashStyle) => {
    switch (style) {
      case 'solid':
        // Empty pattern = solid (the wire + engine both read empty as solid).
        onPatch({ dashPattern: [], dashCap: 'butt', dashOffset: 0 });
        break;
      case 'dashed':
        onPatch({ dashPattern: [...DASHED_PATTERN], dashCap: 'butt' });
        break;
      case 'dotted':
        // A zero-length dash with a round cap paints dots.
        onPatch({
          dashPattern: [
            0,
            Math.max(2, Math.round(strokeScalarWidth(stroke.weight) * 2)),
          ],
          dashCap: 'round',
        });
        break;
      case 'custom':
        onPatch({
          dashPattern: stroke.dashPattern?.length
            ? [...stroke.dashPattern]
            : [...DASHED_PATTERN],
        });
        break;
    }
  };

  return (
    <Properties.Stack>
      <PaintRow
        nodeId={nodeId}
        paint={stroke.paint}
        opacity={stroke.opacity}
        visible={stroke.visible}
        paintTarget={paintTarget}
        opacityTarget={opacityTarget}
        onPaintChange={onPaintChange}
        onOpacityChange={onOpacityChange}
        onToggleVisibility={onToggleVisibility}
        onRemove={onRemove}
        extraPickerTabs={<DocumentColors onSelect={onPickColor} />}
      />
      {supportsPerSide ? (
        <>
          <Properties.Field
            className={showPerSide ? '!items-start' : undefined}
            gutter={perSideToggle}
          >
            {showPerSide ? (
              <Properties.Grid>
                {STROKE_SIDES.map(({ side, Icon }) => (
                  <PropertyInput
                    key={side}
                    nodeId={nodeId}
                    target={{ kind: 'borderSide', side, aspect: 'width' }}
                    label={<Icon />}
                    ariaLabel={`Stroke width ${side}`}
                    value={sideValueAt(stroke.weight, side)}
                    onChange={(v) => onSideChange(side, v)}
                    min={0}
                  />
                ))}
              </Properties.Grid>
            ) : (
              <InputRow className='group'>
                {widthInput}
                {positionSelect}
              </InputRow>
            )}
          </Properties.Field>
          {showPerSide && (
            <Properties.Field>
              <InputRow className='group'>{positionSelect}</InputRow>
            </Properties.Field>
          )}
        </>
      ) : (
        <Properties.Field>
          <InputRow className='group'>
            {widthInput}
            {positionSelect}
          </InputRow>
        </Properties.Field>
      )}
      <Properties.Field>
        <InputRow className='group'>
          <Select
            aria-label='Stroke style'
            value={dashStyle}
            onChange={(v) => onDashStyleChange(v as DashStyle)}
            options={DASH_STYLE_OPTIONS}
            className='flex-1'
          />
        </InputRow>
      </Properties.Field>
      {dashStyle === 'custom' && (
        <Properties.Field>
          <InputRow className='group'>
            <PropertyInput
              nodeId={nodeId}
              label='Dash'
              ariaLabel='Dash length'
              value={dashLen}
              onChange={(d) => onPatch({ dashPattern: [d, dashGap] })}
              min={0}
              variant='inline'
              className='!w-14 !px-1'
            />
            <PropertyInput
              nodeId={nodeId}
              label='Gap'
              ariaLabel='Dash gap'
              value={dashGap}
              onChange={(g) => onPatch({ dashPattern: [dashLen, g] })}
              min={0}
              variant='inline'
              className='!w-14 !px-1'
            />
            <PropertyInput
              nodeId={nodeId}
              label='Offset'
              ariaLabel='Dash offset'
              value={dashOffset}
              onChange={(o) => onPatch({ dashOffset: o })}
              variant='inline'
              className='!w-14 !px-1'
            />
          </InputRow>
        </Properties.Field>
      )}
      {stroke.blendMode && stroke.blendMode !== 'normal' && (
        <Properties.Field>
          <InputRow>
            <Select
              aria-label='Stroke blend mode'
              value={stroke.blendMode}
              onChange={(v) => onBlendModeChange(v as BlendMode)}
              options={BLEND_OPTIONS}
              className='text-caption flex-1'
            />
          </InputRow>
        </Properties.Field>
      )}
    </Properties.Stack>
  );
}
