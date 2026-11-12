import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import type { ReactNode } from 'react';
import { hexToRgba, rgbaToHex, rgbaToHex8 } from '@repo/paint';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { PropertySelect } from '../components/PropertySelect';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import type { BehaviorParam, BehaviorParamValue } from '@repo/engine/nodes';
import { Properties } from '../index';
import { ColorInput, PropertyInput } from '../inputs';

const MAX_SHOWN_DECIMALS = 4;

/** Decimals a number field shows: enough for its step and its current value. */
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

/**
 * One agent-authored behavior param as an ordinary property field: a number
 * scrubs (label as the drag handle, unit as the suffix), a colour opens the
 * panel's colour picker, a select offers exactly its options and a toggle is a
 * checkbox. Every change goes to `onChange`; how it is written is the caller's.
 */
export function BehaviorParamField({
  label,
  param,
  onChange,
}: {
  /** The field's accessible name. */
  label: string;
  param: BehaviorParam;
  onChange: (value: BehaviorParamValue) => void;
}) {
  switch (param.type) {
    case 'number':
      return (
        <Properties.Field>
          <PropertyInput
            label={
              <OverflowFadeText className='max-w-28'>
                {param.label}
              </OverflowFadeText>
            }
            labelTooltip={param.label}
            ariaLabel={label}
            value={param.value}
            onChange={onChange}
            suffix={param.unit || undefined}
            min={param.min}
            max={param.max}
            step={param.step}
            precision={decimalsOf(param.step, param.value)}
          />
        </Properties.Field>
      );
    case 'color':
      return (
        <BehaviorParamRow name={param.label}>
          <InputRow>
            <ColorInput
              paint={{ type: 'solid', color: hexToRgba(param.value) }}
              opacity={1}
              onPaintChange={(paint) => {
                if (paint.type !== 'solid') return;
                onChange(
                  paint.color.a < 1
                    ? rgbaToHex8(paint.color)
                    : rgbaToHex(paint.color),
                );
              }}
              ariaLabel={label}
            />
          </InputRow>
        </BehaviorParamRow>
      );
    case 'select':
      return (
        <BehaviorParamRow name={param.label}>
          <PropertySelect
            aria-label={label}
            value={param.value}
            onChange={(next) => {
              if (next !== param.value) onChange(next);
            }}
            options={param.options.map((option) => ({
              value: option,
              label: option,
            }))}
            className='min-w-0 flex-1'
          />
        </BehaviorParamRow>
      );
    case 'toggle':
      return (
        <BehaviorParamRow name={param.label}>
          <Toggle
            aria-label={label}
            checked={param.value}
            onChange={(checked) => onChange(checked)}
          />
        </BehaviorParamRow>
      );
  }
}

/** A labelled param row: the param's name on the left, its control on the right. */
function BehaviorParamRow({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  return (
    <Properties.Field>
      <div className='flex min-w-0 items-center gap-1.5'>
        <Properties.Label className='w-20 shrink-0'>
          <OverflowFadeText>{name}</OverflowFadeText>
        </Properties.Label>
        <div className='flex min-w-0 flex-1 items-center justify-end'>
          {children}
        </div>
      </div>
    </Properties.Field>
  );
}
