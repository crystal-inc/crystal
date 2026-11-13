import { Tooltip } from '@repo/ui-kit/overlays';
import { createStrokeEndpointRow } from './createStrokeEndpointRow';
import { useEndpoints } from '../hooks/useEndpoints';
import type { SplitFieldRow } from '../components/SplitFields';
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
import { cn } from '@repo/ui-kit/utils/cn';
import { PropertySelect } from '../components/PropertySelect';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import {
  StrokeWidthIcon,
  SquareDashedBottom,
  LinkCornersIcon,
  UnlinkCornersIcon,
  PaddingTopIcon,
  PaddingRightIcon,
  PaddingBottomIcon,
  PaddingLeftIcon,
  SlidersHorizontal,
} from '@repo/ui-kit/icons';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { useStableTargetKey } from '@/features/editor/core/values/hooks';
import type { BindingTarget } from '@repo/engine/tokens';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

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
  const endpointRow = createStrokeEndpointRow(
    selection,
    useEndpoints(selection.targets),
  );

  // Which stroke the settings below the list describe. Clamped on read, so a
  // removed stroke falls back to the last remaining one without an effect.
  const [chosenIndex, setChosenIndex] = useState(0);
  const activeIndex = Math.min(chosenIndex, Math.max(0, strokes.length - 1));
  const active = strokes[activeIndex];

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
          <SectionAddButton
            label={mixed ? 'Replace mixed strokes' : 'Add stroke'}
            onClick={
              mixed
                ? () => collapseTo(DEFAULT_STROKE_PAINT, 1)
                : () => {
                    addStroke();
                    setChosenIndex(strokes.length);
                  }
            }
          />
        ) : null
      }
    >
      <Properties.Stack gap='2'>
        {showMixed ? (
          <MixedPaintRow
            onCollapse={collapseTo}
            onClearAll={clearAll}
            onPickerOpenChange={setCollapsing}
          />
        ) : (
          <Properties.Stack gap='2'>
            <Properties.Stack gap='1'>
              {/* Index key (deliberately NOT `referenceId ?? i`) — same reasoning
                as FillInputs: a stroke gains a `referenceId` mid-session on the
                first bind / colour modifier from the OPEN picker, and a
                referenceId-derived key would flip there → remount → close the
                popover. */}
              {strokes.map((stroke, i) => (
                <StrokePaintRow
                  key={i}
                  index={i}
                  nodeId={nodeId}
                  stroke={stroke}
                  selectable={strokes.length > 1}
                  active={i === activeIndex}
                  onActivate={() => setChosenIndex(i)}
                  onPaintChange={(paint, opacity) =>
                    updateStroke(i, { paint, opacity })
                  }
                  onOpacityChange={(opacity) => updateStroke(i, { opacity })}
                  onToggleVisibility={() => toggleStrokeVisibility(i)}
                  onRemove={() => removeStroke(i)}
                />
              ))}
            </Properties.Stack>
            {active && (
              <StrokeSettings
                key={activeIndex}
                index={activeIndex}
                nodeId={nodeId}
                stroke={active}
                supportsPerSide={supportsPerSide}
                endpointRow={endpointRow}
                onWidthChange={(width) =>
                  updateStroke(activeIndex, { weight: uniformValue(width) })
                }
                onSideChange={(side, v) => setStrokeSide(activeIndex, side, v)}
                onToggleWeightMode={() => toggleStrokeWeightMode(activeIndex)}
                onPositionChange={(position) =>
                  updateStroke(activeIndex, { position })
                }
                onBlendModeChange={(blendMode) =>
                  updateStroke(activeIndex, { blendMode })
                }
                onPatch={(patch) => updateStroke(activeIndex, patch)}
              />
            )}
          </Properties.Stack>
        )}
        {(showMixed || !active) && endpointRow && (
          <Properties.SplitFields rows={[endpointRow]} />
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}

/**
 * One stroke's paint in the list. With several strokes the row is selectable —
 * pressing anywhere in it (its colour, its opacity) makes it the stroke the
 * settings below describe, and the chosen one is marked by a bar on its left.
 */
function StrokePaintRow({
  index,
  nodeId,
  stroke,
  selectable,
  active,
  onActivate,
  onPaintChange,
  onOpacityChange,
  onToggleVisibility,
  onRemove,
}: {
  /** This stroke's position in `strokes[]` — passed to the write-back as
   * `itemIndex` so a commit targets THIS stroke even when several strokes are
   * still unstamped (see engine `ensureCollectionReferenceId`). */
  index: number;
  nodeId: string;
  stroke: Stroke;
  selectable: boolean;
  active: boolean;
  onActivate: () => void;
  onPaintChange: (paint: Stroke['paint'], opacity: number) => void;
  onOpacityChange: (opacity: number) => void;
  onToggleVisibility: () => void;
  onRemove: () => void;
}) {
  const strokeKey = useStableTargetKey(stroke.referenceId);
  const position = index + 1;
  return (
    <div
      role='group'
      aria-label={`Stroke ${position}`}
      aria-current={selectable && active ? true : undefined}
      onPointerDownCapture={selectable ? onActivate : undefined}
      onFocusCapture={selectable ? onActivate : undefined}
      className={cn(selectable && 'relative -mx-3 px-3')}
    >
      {selectable && active && (
        // The chosen stroke: a thin vertical bar in the panel's left margin.
        <span
          aria-hidden
          className='absolute top-1/2 left-1 h-3.5 w-[3px] -translate-y-1/2 rounded-full bg-foreground'
        />
      )}
      <PaintRow
        nodeId={nodeId}
        paint={stroke.paint}
        opacity={stroke.opacity}
        visible={stroke.visible}
        paintTarget={{
          kind: 'stroke',
          strokeKey,
          field: 'paint',
          itemIndex: index,
        }}
        opacityTarget={{
          kind: 'stroke',
          strokeKey,
          field: 'opacity',
          itemIndex: index,
        }}
        onPaintChange={onPaintChange}
        onOpacityChange={onOpacityChange}
        onToggleVisibility={onToggleVisibility}
        onRemove={onRemove}
        rowLabel={`Stroke ${position}`}
        kind='stroke'
        position={position}
      />
    </div>
  );
}

/** A labelled column over a control — Position / Weight / Style / Blend. */
function LabelledControl({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className='flex min-w-0 flex-col gap-1'>
      <Properties.Label>{label}</Properties.Label>
      {children}
    </div>
  );
}

/**
 * The chosen stroke's settings: position and weight up front, per-side widths
 * and the rest (style, dash, blend) one toggle away in the gutter.
 */
function StrokeSettings({
  index,
  nodeId,
  stroke,
  supportsPerSide,
  endpointRow,
  onWidthChange,
  onSideChange,
  onToggleWeightMode,
  onPositionChange,
  onBlendModeChange,
  onPatch,
}: {
  index: number;
  nodeId: string;
  stroke: Stroke;
  /** Rect-only: offer the uniform↔per-side width toggle + the 4-side grid. */
  supportsPerSide: boolean;
  endpointRow?: SplitFieldRow;
  onWidthChange: (width: number) => void;
  onSideChange: (side: Side, value: number) => void;
  onToggleWeightMode: () => void;
  onPositionChange: (position: Stroke['position']) => void;
  onBlendModeChange: (blendMode: BlendMode) => void;
  onPatch: (patch: Partial<Stroke>) => void;
}) {
  const strokeKey = useStableTargetKey(stroke.referenceId);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const widthTarget: BindingTarget = {
    kind: 'stroke',
    strokeKey,
    field: 'width',
    itemIndex: index,
  };
  const position = index + 1;
  const perSide = stroke.weight.kind === 'per-side';
  const showPerSide = supportsPerSide && perSide;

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

  // Rows without gutter buttons reserve the same gutter, so their columns line
  // up with the position / weight row above them.
  const gutterSpacer = (
    <>
      <span aria-hidden className='size-5' />
      {supportsPerSide && <span aria-hidden className='size-5' />}
    </>
  );

  return (
    <Properties.Stack gap='1.5'>
      <Properties.SplitFields
        rows={[
          {
            id: 'stroke-settings',
            left: (
              <PropertySelect
                aria-label={`Stroke ${position} position`}
                leadingIcon={
                  <SquareDashedBottom
                    size={12}
                    className='text-foreground-muted'
                  />
                }
                value={stroke.position}
                onChange={(v) => onPositionChange(v as Stroke['position'])}
                options={POSITION_OPTIONS}
                className='min-w-0 w-full'
              />
            ),
            right: showPerSide ? (
              <InputRow className='text-app-label-muted'>Per side</InputRow>
            ) : (
              <PropertyInput
                nodeId={nodeId}
                target={widthTarget}
                label={<StrokeWidthIcon />}
                ariaLabel={`Stroke ${position} width`}
                labelTooltip='Stroke width'
                value={strokeScalarWidth(stroke.weight)}
                onChange={onWidthChange}
                min={0}
              />
            ),
            gutter: (
              <>
                <IconButton
                  icon={SlidersHorizontal}
                  variant='compact'
                  size={14}
                  tooltip='More stroke options'
                  ariaLabel='More stroke options'
                  ariaPressed={advancedOpen}
                  onClick={() => setAdvancedOpen((open) => !open)}
                />
                {supportsPerSide ? (
                  <Tooltip
                    label={
                      perSide ? 'Uniform stroke width' : 'Per-side stroke width'
                    }
                    size='compact'
                  >
                    <button
                      type='button'
                      onClick={onToggleWeightMode}
                      aria-label={
                        perSide
                          ? 'Uniform stroke width'
                          : 'Per-side stroke width'
                      }
                      aria-pressed={perSide}
                      className='flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground'
                    >
                      {perSide ? <LinkCornersIcon /> : <UnlinkCornersIcon />}
                    </button>
                  </Tooltip>
                ) : null}
              </>
            ),
          },
          ...(endpointRow ? [endpointRow] : []),
        ]}
      />
      {showPerSide && (
        <Properties.Grid>
          {STROKE_SIDES.map(({ side, Icon }) => (
            <PropertyInput
              key={side}
              nodeId={nodeId}
              target={{ kind: 'borderSide', side, aspect: 'width' }}
              label={<Icon />}
              ariaLabel={`Stroke ${position} width ${side}`}
              labelTooltip={`Width (${side})`}
              value={sideValueAt(stroke.weight, side)}
              onChange={(v) => onSideChange(side, v)}
              min={0}
            />
          ))}
        </Properties.Grid>
      )}
      {advancedOpen && (
        <Properties.Field gutter={gutterSpacer}>
          <div className='grid min-w-0 grid-cols-2 gap-1.5'>
            <LabelledControl label='Style'>
              <PropertySelect
                aria-label={`Stroke ${position} style`}
                value={dashStyle}
                onChange={(v) => onDashStyleChange(v as DashStyle)}
                options={DASH_STYLE_OPTIONS}
                className='min-w-0 w-full'
              />
            </LabelledControl>
            <LabelledControl label='Blend'>
              <PropertySelect
                aria-label={`Stroke ${position} blend mode`}
                value={stroke.blendMode ?? 'normal'}
                onChange={(v) => onBlendModeChange(v as BlendMode)}
                options={BLEND_OPTIONS}
                className='min-w-0 w-full'
              />
            </LabelledControl>
          </div>
        </Properties.Field>
      )}
      {advancedOpen && dashStyle === 'custom' && (
        <Properties.Field gutter={gutterSpacer}>
          <div className='grid min-w-0 grid-cols-3 gap-1.5'>
            <PropertyInput
              nodeId={nodeId}
              label='Dash'
              ariaLabel={`Stroke ${position} dash length`}
              labelTooltip='Dash length'
              value={dashLen}
              onChange={(d) => onPatch({ dashPattern: [d, dashGap] })}
              min={0}
            />
            <PropertyInput
              nodeId={nodeId}
              label='Gap'
              ariaLabel={`Stroke ${position} dash gap`}
              labelTooltip='Dash gap'
              value={dashGap}
              onChange={(g) => onPatch({ dashPattern: [dashLen, g] })}
              min={0}
            />
            <PropertyInput
              nodeId={nodeId}
              label='Offset'
              ariaLabel={`Stroke ${position} dash offset`}
              labelTooltip='Dash offset'
              value={dashOffset}
              onChange={(o) => onPatch({ dashOffset: o })}
            />
          </div>
        </Properties.Field>
      )}
    </Properties.Stack>
  );
}
