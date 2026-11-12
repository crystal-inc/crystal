import { Fragment } from 'react';
import type { ProgramInputSpec, ProgramInputValue } from '@repo/paint';
import type { MIXED } from '@/features/editor/core/utils/mixed';
import { Properties } from '../index';
import { ProgramInputField } from './ProgramInputField';

export interface ProgramInputsProps {
  specs: readonly ProgramInputSpec[];
  /** Already read through `readProgramInput`; `MIXED` where a selection disagrees. */
  values: Readonly<Record<string, ProgramInputValue | typeof MIXED>>;
  onChange(spec: ProgramInputSpec, value: ProgramInputValue): void;
  disabled?: boolean;
}

/** One control per program input spec, with a heading where a group begins. */
export function ProgramInputs({
  specs,
  values,
  onChange,
  disabled,
}: ProgramInputsProps) {
  return (
    <>
      {specs.map((spec, index) => {
        const heading =
          spec.group && spec.group !== specs[index - 1]?.group
            ? spec.group
            : undefined;
        return (
          <Fragment key={spec.name}>
            {heading ? <Properties.Label>{heading}</Properties.Label> : null}
            <ProgramInputField
              spec={spec}
              value={values[spec.name] as ProgramInputValue | typeof MIXED}
              onChange={onChange}
              disabled={disabled}
            />
          </Fragment>
        );
      })}
    </>
  );
}
