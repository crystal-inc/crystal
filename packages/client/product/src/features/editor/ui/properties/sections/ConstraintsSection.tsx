import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { Tooltip } from '@repo/ui-kit/overlays';
import type { ReactNode } from 'react';
import { PropertySelect } from '../components/PropertySelect';
import type { ConstraintValue } from '@repo/engine/nodes';
import { Properties } from '../index';
import { useConstraints } from '../hooks/useConstraints';
import { constraintEdgeStates } from './constraintEdgeStates';
import { ConstraintsGlyph } from './icons/ConstraintsGlyph';
import { isMixed } from '@/features/editor/core/utils/mixed';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

const MIXED_SENTINEL = '__mixed__';
const MIXED_OPTION = { value: MIXED_SENTINEL, label: 'Mixed' };

const H_OPTIONS: { value: ConstraintValue; label: string }[] = [
  { value: 'min', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'max', label: 'Right' },
  { value: 'stretch', label: 'Left & right' },
  { value: 'scale', label: 'Scale' },
];
const V_OPTIONS: { value: ConstraintValue; label: string }[] = [
  { value: 'min', label: 'Top' },
  { value: 'center', label: 'Center' },
  { value: 'max', label: 'Bottom' },
  { value: 'stretch', label: 'Top & bottom' },
  { value: 'scale', label: 'Scale' },
];

/** Toggle model for the pin-widget edges: clicking an inactive edge selects it
 *  exclusively; clicking an active single edge extends to `stretch`; clicking one
 *  edge of a `stretch` drops back to the opposite single edge. */
function nextAxisValue(
  clicked: 'start' | 'end',
  cur: ConstraintValue | undefined,
): ConstraintValue {
  const startActive = cur === 'min' || cur === 'stretch';
  const endActive = cur === 'max' || cur === 'stretch';
  if (clicked === 'start') {
    if (!startActive) return 'min';
    return endActive ? 'max' : 'stretch';
  }
  if (!endActive) return 'max';
  return startActive ? 'min' : 'stretch';
}

export function ConstraintsSection({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { canConstrain, horizontal, vertical, setHorizontal, setVertical } =
    useConstraints(selection.targets);

  // Self-gate (mutual exclusivity): only for a child of a resizable, NON-auto-layout
  // parent. A root node, or a child of an auto-layout parent, shows no constraints.
  if (!canConstrain) return null;

  const hMixed = isMixed(horizontal);
  const vMixed = isMixed(vertical);
  // `isMixed` removes the MIXED sentinel; the reader's symbol widens to `symbol`,
  // so cast the narrowed value (matches TextInputs' idiom).
  const hVal: ConstraintValue | undefined = hMixed
    ? undefined
    : (horizontal as ConstraintValue | undefined);
  const vVal: ConstraintValue | undefined = vMixed
    ? undefined
    : (vertical as ConstraintValue | undefined);

  // Shared with the Position-header mini glyph, so both agree on "active".
  const {
    startH: startActiveH,
    endH: endActiveH,
    startV: startActiveV,
    endV: endActiveV,
    center: centerActive,
  } = constraintEdgeStates(hVal, vVal);

  // Rendered inline (revealed by the constraints toggle) directly under X / Y,
  // with no heading of its own, so it reads as part of the position block.
  return (
    <div>
      <div className='flex items-center gap-2'>
        {/* Interactive pin: the SAME crossing-arms glyph as the header toggle,
            enlarged, with a transparent hit target over each arm + the centre. */}
        <div
          role='group'
          aria-label='Constraints pin'
          className={`relative size-14 shrink-0 rounded-md ${FIELD_SURFACE_CLASS}`}
        >
          <div className='pointer-events-none absolute inset-0 grid place-items-center text-foreground'>
            <ConstraintsGlyph
              startH={startActiveH}
              endH={endActiveH}
              startV={startActiveV}
              endV={endActiveV}
              center={centerActive}
              size={54}
            />
          </div>
          <EdgeHit
            label='Constrain top'
            pressed={startActiveV}
            onClick={() => setVertical(nextAxisValue('start', vVal))}
            className='left-1/2 top-1 h-5 w-4 -translate-x-1/2'
          />
          <EdgeHit
            label='Constrain bottom'
            pressed={endActiveV}
            onClick={() => setVertical(nextAxisValue('end', vVal))}
            className='bottom-1 left-1/2 h-5 w-4 -translate-x-1/2'
          />
          <EdgeHit
            label='Constrain left'
            pressed={startActiveH}
            onClick={() => setHorizontal(nextAxisValue('start', hVal))}
            className='left-1 top-1/2 h-4 w-5 -translate-y-1/2'
          />
          <EdgeHit
            label='Constrain right'
            pressed={endActiveH}
            onClick={() => setHorizontal(nextAxisValue('end', hVal))}
            className='right-1 top-1/2 h-4 w-5 -translate-y-1/2'
          />
          <EdgeHit
            label='Constrain center'
            pressed={centerActive}
            onClick={() => {
              setHorizontal('center');
              setVertical('center');
            }}
            className='left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2'
          />
        </div>

        {/* Accessible dropdown fallback (full 5-value control incl. scale). */}
        <Properties.Stack className='flex-1'>
          <AxisConstraint
            icon={<HorizontalAxisIcon />}
            ariaLabel='Horizontal'
            mixed={hMixed}
            value={hVal}
            options={H_OPTIONS}
            onChange={setHorizontal}
          />
          <AxisConstraint
            icon={<VerticalAxisIcon />}
            ariaLabel='Vertical'
            mixed={vMixed}
            value={vVal}
            options={V_OPTIONS}
            onChange={setVertical}
          />
        </Properties.Stack>
      </div>
    </div>
  );
}

/** A transparent, rounded hit target laid over one arm (or the centre) of the
 *  constraints pin. The `ConstraintsGlyph` underneath shows state; this only
 *  captures the click and washes a soft foreground tint on hover (`.constraint-hit`
 *  in index.css). Positioned via the passed `className`. */
function EdgeHit({
  label,
  pressed,
  onClick,
  className,
}: {
  label: string;
  pressed: boolean;
  onClick: () => void;
  className: string;
}) {
  return (
    <button
      type='button'
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={`constraint-hit absolute cursor-pointer rounded-full ${className}`}
    />
  );
}

interface AxisConstraintProps {
  /** Axis glyph inside the select, before its value: stands in for a
   *  "Horizontal" / "Vertical" text label. */
  icon: ReactNode;
  ariaLabel: string;
  mixed: boolean;
  value: ConstraintValue | undefined;
  options: { value: ConstraintValue; label: string }[];
  onChange: (v: ConstraintValue) => void;
}

function AxisConstraint({
  icon,
  ariaLabel,
  mixed,
  value,
  options,
  onChange,
}: AxisConstraintProps) {
  return (
    <PropertySelect
      aria-label={ariaLabel}
      leadingIcon={
        <Tooltip text={ariaLabel} size='compact'>
          <span className='flex text-foreground-muted'>{icon}</span>
        </Tooltip>
      }
      value={mixed ? MIXED_SENTINEL : (value ?? 'min')}
      onChange={(v) => onChange(v as ConstraintValue)}
      options={mixed ? [MIXED_OPTION, ...options] : options}
      className='w-full'
    />
  );
}

/** Horizontal-axis glyph: a horizontal span with end caps. */
function HorizontalAxisIcon() {
  return (
    <svg
      width='12'
      height='12'
      viewBox='0 0 12 12'
      fill='none'
      stroke='currentColor'
      strokeWidth='1'
      strokeLinecap='round'
    >
      <path d='M2 6 H10 M2 3.5 V8.5 M10 3.5 V8.5' />
    </svg>
  );
}

/** Vertical-axis glyph: a vertical span with end caps. */
function VerticalAxisIcon() {
  return (
    <svg
      width='12'
      height='12'
      viewBox='0 0 12 12'
      fill='none'
      stroke='currentColor'
      strokeWidth='1'
      strokeLinecap='round'
    >
      <path d='M6 2 V10 M3.5 2 H8.5 M3.5 10 H8.5' />
    </svg>
  );
}
