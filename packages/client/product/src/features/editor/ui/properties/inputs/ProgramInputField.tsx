import { useId, type ReactNode } from 'react';
import {
  writeProgramInput,
  type ProgramInputSpec,
  type RGBA,
} from '@repo/paint';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Select } from '@repo/ui-kit/inputs/Select';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { MIXED } from '@/features/editor/core/utils/mixed';
import {
  isAxisEdit,
  type ProgramKnobEdit,
  type ProgramKnobValue,
} from '@/features/editor/core/utils/programInputsAcross';
import { Properties } from '../index';
import { ColorInput } from './ColorInput';
import { PropertyInput } from './PropertyInput';

/** A choice with at most this many options reads as a segmented control; more become a select. */
const SEGMENTED_CHOICE_MAX = 4;
const MAX_SHOWN_DECIMALS = 4;

export interface ProgramInputFieldProps {
  spec: ProgramInputSpec;
  value: ProgramKnobValue;
  /**
   * Receives the value already clamped to the spec. A point whose axes are not
   * both known (a selection that shares only one) emits the edited axis alone.
   */
  onChange(spec: ProgramInputSpec, value: ProgramKnobEdit): void;
  disabled?: boolean;
}

function decimalsOf(...values: readonly (number | undefined)[]): number {
  let decimals = 0;
  for (const value of values) {
    if (value === undefined || !Number.isFinite(value)) continue;
    const text = String(value);
    const point = text.indexOf('.');
    if (point >= 0) decimals = Math.max(decimals, text.length - point - 1);
  }
  return Math.min(decimals, MAX_SHOWN_DECIMALS);
}

/** The knob's own step; without one, a range as narrow as 0 to 1 still has values to pick from. */
function stepOf({ step, min = 0, max = 0 }: ProgramInputSpec): number {
  return step ?? (max - min <= 2 ? 0.01 : 1);
}

function toRgba(value: readonly number[]): RGBA {
  return {
    r: value[0] ?? 0,
    g: value[1] ?? 0,
    b: value[2] ?? 0,
    a: value[3] ?? 1,
  };
}

/**
 * One program input spec as one property control. Presentational: the caller
 * owns where the value is stored. Every emitted value is clamped by
 * `writeProgramInput`, so a typed 250 on a 0..100 number arrives as 100.
 */
export function ProgramInputField({
  spec,
  value,
  onChange,
  disabled,
}: ProgramInputFieldProps) {
  const descriptionId = useId();
  const emit = (next: ProgramKnobEdit) => {
    if (isAxisEdit(next)) {
      const point = writeProgramInput(spec, [next.value, next.value]) as [
        number,
        number,
      ];
      onChange(spec, { axis: next.axis, value: point[0] });
      return;
    }
    onChange(spec, writeProgramInput(spec, next));
  };

  return renderControl(
    spec,
    value === MIXED ? null : value,
    emit,
    disabled === true,
    spec.description ? descriptionId : undefined,
    spec.description ? (
      <span id={descriptionId} className='sr-only'>
        {spec.description}
      </span>
    ) : null,
  );
}

function renderControl(
  spec: ProgramInputSpec,
  value: Exclude<ProgramKnobValue, typeof MIXED> | null,
  emit: (next: ProgramKnobEdit) => void,
  disabled: boolean,
  describedBy: string | undefined,
  description: ReactNode,
): ReactNode {
  const control = renderBare(spec, value, emit, disabled, describedBy);
  return (
    <>
      {control}
      {description}
    </>
  );
}

function renderBare(
  spec: ProgramInputSpec,
  value: Exclude<ProgramKnobValue, typeof MIXED> | null,
  emit: (next: ProgramKnobEdit) => void,
  disabled: boolean,
  describedBy: string | undefined,
): ReactNode {
  const mixed = value === null;
  switch (spec.type) {
    case 'number':
      return (
        <Properties.Field>
          <PropertyInput
            label={<span className={KNOB_LABEL}>{spec.label}</span>}
            ariaLabel={spec.label}
            ariaDescribedBy={describedBy}
            value={typeof value === 'number' ? value : (spec.default as number)}
            mixed={mixed}
            onChange={emit}
            suffix={spec.unit || undefined}
            min={spec.min}
            max={spec.max}
            step={stepOf(spec)}
            precision={decimalsOf(
              stepOf(spec),
              typeof value === 'number' ? value : undefined,
            )}
            readOnly={disabled}
          />
        </Properties.Field>
      );
    case 'point': {
      // Each axis is a number or MIXED; a wholly mixed point (null) has both
      // axes mixed. An axis the layers share keeps showing its value.
      const axes: readonly (number | typeof MIXED)[] =
        value === null
          ? [MIXED, MIXED]
          : (value as readonly (number | typeof MIXED)[]);
      const whole = axes.every((axis) => axis !== MIXED)
        ? (axes as readonly number[])
        : null;
      const axis = (index: 0 | 1, name: string) => {
        const own = axes[index];
        const shown =
          own === MIXED || own === undefined
            ? ((spec.default as readonly number[])[index] ?? 0)
            : own;
        const percent = Math.round(shown * 1000) / 10;
        return (
          <PropertyInput
            label={name}
            ariaLabel={name}
            ariaDescribedBy={describedBy}
            value={percent}
            mixed={own === MIXED}
            suffix='%'
            min={0}
            max={100}
            step={1}
            precision={decimalsOf(percent)}
            readOnly={disabled}
            onChange={(next) => {
              if (whole === null) {
                emit({ axis: index, value: next / 100 });
                return;
              }
              const point: [number, number] = [whole[0] ?? 0, whole[1] ?? 0];
              point[index] = next / 100;
              emit(point);
            }}
          />
        );
      };
      return (
        <ProgramInputRow name={spec.label} bare>
          <div className='flex min-w-0 flex-1 gap-2'>
            {axis(0, 'X')}
            {axis(1, 'Y')}
          </div>
        </ProgramInputRow>
      );
    }
    case 'color': {
      const rgba = toRgba(
        Array.isArray(value)
          ? (value as readonly number[])
          : (spec.default as readonly number[]),
      );
      return (
        <ProgramInputRow name={spec.label}>
          <ColorInput
            paint={{ type: 'solid', color: rgba }}
            opacity={1}
            ariaLabel={spec.label}
            ariaDescribedBy={describedBy}
            onPaintChange={(paint) => {
              if (paint.type !== 'solid') return;
              const { r, g, b, a } = paint.color;
              emit([r, g, b, a]);
            }}
          />
          {mixed ? <span className='text-foreground-muted'>Mixed</span> : null}
        </ProgramInputRow>
      );
    }
    case 'toggle':
      return (
        <ProgramInputRow name={spec.label}>
          <Toggle
            aria-label={spec.label}
            aria-describedby={describedBy}
            checked={value === true}
            mixed={mixed}
            disabled={disabled}
            onChange={emit}
          />
        </ProgramInputRow>
      );
    case 'choice': {
      const options = spec.options ?? [];
      return (
        <ProgramInputRow name={spec.label} bare>
          {options.length <= SEGMENTED_CHOICE_MAX ? (
            <SegmentedControl
              value={typeof value === 'number' ? String(value) : null}
              ariaLabel={spec.label}
              ariaDescribedBy={describedBy}
              onChange={(next) => emit(Number(next))}
              options={options.map((option) => ({
                value: String(option.value),
                content: option.label,
                disabled,
              }))}
              className='min-w-0 flex-1'
            />
          ) : (
            <Select
              aria-label={spec.label}
              aria-describedby={describedBy}
              value={typeof value === 'number' ? String(value) : ''}
              placeholder={mixed ? 'Mixed' : undefined}
              disabled={disabled}
              onChange={(next) => emit(Number(next))}
              options={options.map((option) => ({
                value: String(option.value),
                label: option.label,
              }))}
              className='min-w-0 flex-1'
            />
          )}
        </ProgramInputRow>
      );
    }
  }
}

/** The quiet name every knob shows, in its pill or beside its control. */
const KNOB_LABEL =
  'block w-20 shrink-0 truncate text-left text-control text-app-label-muted';

/**
 * One knob row: the knob's name, then its control. A control that is a field
 * on its own (`bare`: a point's two fields, a segmented choice) sits beside
 * the name; anything else shares one pill with it, as a number knob does.
 */
function ProgramInputRow({
  name,
  bare = false,
  children,
}: {
  name: string;
  bare?: boolean;
  children: ReactNode;
}) {
  const body = (
    <>
      <span className={KNOB_LABEL}>{name}</span>
      <div className='flex min-w-0 flex-1 items-center gap-1.5'>{children}</div>
    </>
  );
  return (
    <Properties.Field>
      {bare ? (
        <div className='flex min-w-0 items-center gap-1.5 pl-2'>{body}</div>
      ) : (
        <InputRow className='min-w-0'>{body}</InputRow>
      )}
    </Properties.Field>
  );
}
