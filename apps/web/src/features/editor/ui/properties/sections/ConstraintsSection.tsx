import type { ReactNode } from 'react';
import { Select } from '@repo/ui-kit/inputs/Select';
import type { ConstraintValue } from '@repo/engine/nodes';
import { Properties } from '../index';
import { useConstraints } from '../hooks/useConstraints';
import { constraintEdgeStates } from './constraintEdgeStates';
import { isMixed } from '@/features/editor/core/utils/mixed';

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
function nextAxisValue(clicked: 'start' | 'end', cur: ConstraintValue | undefined): ConstraintValue {
  const startActive = cur === 'min' || cur === 'stretch';
  const endActive = cur === 'max' || cur === 'stretch';
  if (clicked === 'start') {
    if (!startActive) return 'min';
    return endActive ? 'max' : 'stretch';
  }
  if (!endActive) return 'max';
  return startActive ? 'min' : 'stretch';
}

export function ConstraintsSection({ ids }: { ids: readonly string[] }) {
  const { canConstrain, horizontal, vertical, setHorizontal, setVertical } = useConstraints(ids);

  // Self-gate (mutual exclusivity): only for a child of a resizable, NON-auto-layout
  // parent. A root node, or a child of an auto-layout parent, shows no constraints.
  if (!canConstrain) return null;

  const hMixed = isMixed(horizontal);
  const vMixed = isMixed(vertical);
  // `isMixed` removes the MIXED sentinel; the reader's symbol widens to `symbol`,
  // so cast the narrowed value (matches TextInputs' idiom).
  const hVal: ConstraintValue | undefined = hMixed ? undefined : (horizontal as ConstraintValue | undefined);
  const vVal: ConstraintValue | undefined = vMixed ? undefined : (vertical as ConstraintValue | undefined);

  // Shared with the Position-header mini glyph, so both agree on "active".
  const {
    startH: startActiveH,
    endH: endActiveH,
    startV: startActiveV,
    endV: endActiveV,
    center: centerActive,
  } = constraintEdgeStates(hVal, vVal);

  const edgeCls = (active: boolean) =>
    `absolute transition-colors ${active ? 'bg-primary' : 'bg-[var(--panel-separator)] hover:bg-foreground-muted'}`;

  // Rendered inline (revealed by the Position toggle) directly under X / Y — a
  // light labelled block, NOT a bordered sub-section, so it reads as part of
  // Position rather than a nested section.
  return (
    <div>
      <div className='mb-1.5 text-label font-medium text-foreground-secondary'>Constraints</div>
      <div className='flex items-center gap-2'>
        {/* Pin widget — 3×3: 4 edge bars + a center dot. */}
        <div
          role='group'
          aria-label='Constraints pin'
          className='relative shrink-0 rounded-md border border-[var(--panel-separator)]'
          style={{ width: 56, height: 56, background: 'var(--panel-input-bg)' }}
        >
          <button
            type='button'
            aria-label='Constrain top'
            aria-pressed={startActiveV}
            onClick={() => setVertical(nextAxisValue('start', vVal))}
            className={`${edgeCls(startActiveV)} left-1/2 top-1 -translate-x-1/2 rounded`}
            style={{ width: 3, height: 14, cursor: 'pointer' }}
          />
          <button
            type='button'
            aria-label='Constrain bottom'
            aria-pressed={endActiveV}
            onClick={() => setVertical(nextAxisValue('end', vVal))}
            className={`${edgeCls(endActiveV)} left-1/2 bottom-1 -translate-x-1/2 rounded`}
            style={{ width: 3, height: 14, cursor: 'pointer' }}
          />
          <button
            type='button'
            aria-label='Constrain left'
            aria-pressed={startActiveH}
            onClick={() => setHorizontal(nextAxisValue('start', hVal))}
            className={`${edgeCls(startActiveH)} top-1/2 left-1 -translate-y-1/2 rounded`}
            style={{ width: 14, height: 3, cursor: 'pointer' }}
          />
          <button
            type='button'
            aria-label='Constrain right'
            aria-pressed={endActiveH}
            onClick={() => setHorizontal(nextAxisValue('end', hVal))}
            className={`${edgeCls(endActiveH)} top-1/2 right-1 -translate-y-1/2 rounded`}
            style={{ width: 14, height: 3, cursor: 'pointer' }}
          />
          <button
            type='button'
            aria-label='Constrain center'
            aria-pressed={centerActive}
            onClick={() => {
              setHorizontal('center');
              setVertical('center');
            }}
            className={`${edgeCls(centerActive)} left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full`}
            style={{ width: 8, height: 8, cursor: 'pointer' }}
          />
        </div>

        {/* Accessible dropdown fallback (full 5-value control incl. scale). */}
        <Properties.Stack className='flex-1' gap='1.5'>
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

interface AxisConstraintProps {
  /** Fixed-width axis glyph — replaces a "Horizontal" / "Vertical" text label so
   *  both rows are the same width and line up (mature-tool style). */
  icon: ReactNode;
  ariaLabel: string;
  mixed: boolean;
  value: ConstraintValue | undefined;
  options: { value: ConstraintValue; label: string }[];
  onChange: (v: ConstraintValue) => void;
}

function AxisConstraint({ icon, ariaLabel, mixed, value, options, onChange }: AxisConstraintProps) {
  return (
    <div className='flex items-center gap-2'>
      <span className='flex w-4 shrink-0 justify-center text-foreground-muted' title={ariaLabel}>
        {icon}
      </span>
      <Select
        aria-label={ariaLabel}
        value={mixed ? MIXED_SENTINEL : value ?? 'min'}
        onChange={(v) => onChange(v as ConstraintValue)}
        options={mixed ? [MIXED_OPTION, ...options] : options}
        className='flex-1'
      />
    </div>
  );
}

/** Horizontal-axis glyph — a horizontal span with end caps. */
function HorizontalAxisIcon() {
  return (
    <svg width='12' height='12' viewBox='0 0 12 12' fill='none' stroke='currentColor' strokeWidth='1' strokeLinecap='round'>
      <path d='M2 6 H10 M2 3.5 V8.5 M10 3.5 V8.5' />
    </svg>
  );
}

/** Vertical-axis glyph — a vertical span with end caps. */
function VerticalAxisIcon() {
  return (
    <svg width='12' height='12' viewBox='0 0 12 12' fill='none' stroke='currentColor' strokeWidth='1' strokeLinecap='round'>
      <path d='M6 2 V10 M3.5 2 H8.5 M3.5 10 H8.5' />
    </svg>
  );
}
