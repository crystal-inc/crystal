import { sideValueAt, uniformValue, type Side } from '@repo/shared';
import { useState, type JSX } from 'react';
import {
  strokeScalarWidth,
  type Stroke,
  type BlendMode,
  type Paint,
} from '@repo/paint';
import { useStroke } from '../hooks/useStroke';
import { Properties } from '../index';
import { PropertyInput, PaintRow, MixedPaintRow } from '../inputs';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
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
  MoreHorizontal,
} from '@repo/ui-kit/icons';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { useStableTargetKey } from '@/features/editor/core/values/hooks';
import type { BindingTarget } from '@repo/engine/tokens';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import {
  strokeTokenValue,
  type StrokeLineStyle,
} from '@/features/editor/core/values/binding';
import { CompositeTokenSlot } from '@/features/editor/ui/values/binding/CompositeTokenSlot';
import { useCompositeTokenBinding } from '@/features/editor/ui/values/binding/useCompositeTokenBinding';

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

/** The Stroke Token vocabulary for a stroke's dash state; a custom dash reads as dashed. */
function strokeLineStyle(stroke: Stroke): StrokeLineStyle {
  const dash = dashStyleOf(stroke);
  return dash === 'custom' ? 'dashed' : dash;
}

// The stroke "+" seeds when collapsing a mixed selection — a black solid,
// matching `useStroke`'s own `newStroke` paint.
const DEFAULT_STROKE_PAINT: Paint = {
  type: 'solid',
  color: { r: 0, g: 0, b: 0, a: 1 },
};

export function StrokeInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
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
  } = useStroke(selection.targets);
  const nodeId = selection.bindingNodeId ?? '';

  // Spec §5.3 / deviation 2: a Stroke Token drives every stroke, so it binds on
  // the section header rather than on one row.
  const firstStroke = strokes[0];
  const strokeStyle = useCompositeTokenBinding({
    nodeId: selection.bindingNodeId,
    property: 'border.all',
    currentValue: firstStroke
      ? strokeTokenValue({
          paint: firstStroke.paint,
          width: strokeScalarWidth(firstStroke.weight),
          style: strokeLineStyle(firstStroke),
        })
      : null,
  });

  // Keep the Mixed row mounted while its collapse picker is open (see FillInputs).
  const [collapsing, setCollapsing] = useState(false);
  const showMixed = mixed || collapsing;
  const hasContent = showMixed || strokes.length > 0;

  return (
    <Properties.Section
      label='Stroke'
      showDisclosure={hasContent}
      empty={!hasContent}
      action={
        selection.targets.length >= 1 ? (
          <div className='flex items-center gap-1'>
            {!mixed && strokes.length > 0 && selection.bindingNodeId ? (
              <CompositeTokenSlot binding={strokeStyle} name='Stroke style' />
            ) : null}
            <SectionAddButton
              label={mixed ? 'Replace mixed strokes' : 'Add stroke'}
              onClick={
                mixed ? () => collapseTo(DEFAULT_STROKE_PAINT, 1) : addStroke
              }
            />
          </div>
        ) : null
      }
    >
      <Properties.Stack gap='1'>
        {showMixed ? (
          <MixedPaintRow
            onCollapse={collapseTo}
            onClearAll={clearAll}
            onPickerOpenChange={setCollapsing}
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
                onPatch={(patch) => updateStroke(i, patch)}
              />
            ))}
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
  onPatch: (patch: Partial<Stroke>) => void;
}) {
  const strokeKey = useStableTargetKey(stroke.referenceId);
  const [advancedOpen, setAdvancedOpen] = useState(false);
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
  const position = index + 1;

  const perSide = stroke.weight.kind === 'per-side';
  const showPerSide = supportsPerSide && perSide;

  // The uniform width field + the position select — reused in the byte-identical
  // uniform paths (with or without the per-side toggle in the gutter).
  const widthInput = (
    <PropertyInput
      nodeId={nodeId}
      target={widthTarget}
      label={<StrokeWidthIcon />}
      ariaLabel={`Stroke ${position} width`}
      value={strokeScalarWidth(stroke.weight)}
      onChange={onWidthChange}
      min={0}
    />
  );
  const positionSelect = (
    <Select
      aria-label={`Stroke ${position} position`}
      value={stroke.position}
      onChange={(v) => onPositionChange(v as Stroke['position'])}
      options={POSITION_OPTIONS}
      className='min-w-0 w-full'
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

  const styleSelect = (
    <Select
      aria-label={`Stroke ${position} style`}
      value={dashStyle}
      onChange={(v) => onDashStyleChange(v as DashStyle)}
      options={DASH_STYLE_OPTIONS}
      className='min-w-0 w-full'
    />
  );
  const primaryControls = (
    <Properties.Field
      gutter={
        <>
          {perSideToggle ?? <span aria-hidden className='size-5' />}
          <IconButton
            icon={MoreHorizontal}
            variant='compact'
            size={14}
            ariaLabel='More stroke options'
            ariaPressed={advancedOpen}
            onClick={() => setAdvancedOpen((open) => !open)}
          />
        </>
      }
    >
      <div
        data-stroke-primary-row=''
        className='grid min-w-0 grid-cols-2 items-center gap-1.5'
      >
        {showPerSide ? <span aria-hidden /> : widthInput}
        {positionSelect}
      </div>
    </Properties.Field>
  );

  return (
    <div role='group' aria-label={`Stroke ${position}`}>
      <Properties.Stack gap='1.5'>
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
          rowLabel={`Stroke ${position}`}
          kind='stroke'
          position={position}
        />
        {primaryControls}
        {showPerSide && (
          <Properties.Grid>
            {STROKE_SIDES.map(({ side, Icon }) => (
              <PropertyInput
                key={side}
                nodeId={nodeId}
                target={{ kind: 'borderSide', side, aspect: 'width' }}
                label={<Icon />}
                ariaLabel={`Stroke ${position} width ${side}`}
                value={sideValueAt(stroke.weight, side)}
                onChange={(v) => onSideChange(side, v)}
                min={0}
              />
            ))}
          </Properties.Grid>
        )}
        {advancedOpen && <Properties.Field>{styleSelect}</Properties.Field>}
        {advancedOpen && dashStyle === 'custom' && (
          <Properties.Field>
            <InputRow className='group'>
              <PropertyInput
                nodeId={nodeId}
                label='Dash'
                ariaLabel={`Stroke ${position} dash length`}
                value={dashLen}
                onChange={(d) => onPatch({ dashPattern: [d, dashGap] })}
                min={0}
                variant='inline'
                className='!w-14 !px-1'
              />
              <PropertyInput
                nodeId={nodeId}
                label='Gap'
                ariaLabel={`Stroke ${position} dash gap`}
                value={dashGap}
                onChange={(g) => onPatch({ dashPattern: [dashLen, g] })}
                min={0}
                variant='inline'
                className='!w-14 !px-1'
              />
              <PropertyInput
                nodeId={nodeId}
                label='Offset'
                ariaLabel={`Stroke ${position} dash offset`}
                value={dashOffset}
                onChange={(o) => onPatch({ dashOffset: o })}
                variant='inline'
                className='!w-14 !px-1'
              />
            </InputRow>
          </Properties.Field>
        )}
        {advancedOpen && stroke.blendMode && stroke.blendMode !== 'normal' && (
          <Properties.Field>
            <InputRow>
              <Select
                aria-label={`Stroke ${position} blend mode`}
                value={stroke.blendMode}
                onChange={(v) => onBlendModeChange(v as BlendMode)}
                options={BLEND_OPTIONS}
                className='text-caption flex-1'
              />
            </InputRow>
          </Properties.Field>
        )}
      </Properties.Stack>
    </div>
  );
}
