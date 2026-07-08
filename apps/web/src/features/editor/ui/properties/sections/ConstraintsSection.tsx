import { Select } from '@repo/ui-kit/inputs/Select';
import type { ConstraintValue } from '@repo/engine/nodes';
import { Properties } from '../index';
import { useConstraints } from '../hooks/useConstraints';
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

  const startActiveH = hVal === 'min' || hVal === 'stretch';
  const endActiveH = hVal === 'max' || hVal === 'stretch';
  const startActiveV = vVal === 'min' || vVal === 'stretch';
  const endActiveV = vVal === 'max' || vVal === 'stretch';
  const centerH = hVal === 'center';
  const centerV = vVal === 'center';

  const edgeCls = (active: boolean) =>
    `absolute transition-colors ${active ? 'bg-primary' : 'bg-[var(--panel-separator)] hover:bg-foreground-muted'}`;

  return (
    <Properties.Section label='Constraints'>
      <div className='flex items-center gap-3'>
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
            aria-pressed={centerH || centerV}
            onClick={() => {
              setHorizontal('center');
              setVertical('center');
            }}
            className={`${edgeCls(centerH || centerV)} left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full`}
            style={{ width: 8, height: 8, cursor: 'pointer' }}
          />
        </div>

        {/* Accessible dropdown fallback (full 5-value control incl. scale). */}
        <div className='flex flex-1 flex-col gap-2'>
          <LabeledConstraint
            label='Horizontal'
            mixed={hMixed}
            value={hVal}
            options={H_OPTIONS}
            onChange={setHorizontal}
          />
          <LabeledConstraint
            label='Vertical'
            mixed={vMixed}
            value={vVal}
            options={V_OPTIONS}
            onChange={setVertical}
          />
        </div>
      </div>
    </Properties.Section>
  );
}

interface LabeledConstraintProps {
  label: string;
  mixed: boolean;
  value: ConstraintValue | undefined;
  options: { value: ConstraintValue; label: string }[];
  onChange: (v: ConstraintValue) => void;
}

function LabeledConstraint({ label, mixed, value, options, onChange }: LabeledConstraintProps) {
  return (
    <div
      className='relative flex items-center h-7 rounded-md pl-2 gap-1 text-[11px]'
      style={{ background: 'var(--panel-input-bg)' }}
    >
      <span className='text-foreground-muted shrink-0 w-16'>{label}</span>
      <Select
        aria-label={label}
        value={mixed ? MIXED_SENTINEL : value ?? 'min'}
        onChange={(v) => onChange(v as ConstraintValue)}
        options={mixed ? [MIXED_OPTION, ...options] : options}
      />
    </div>
  );
}
