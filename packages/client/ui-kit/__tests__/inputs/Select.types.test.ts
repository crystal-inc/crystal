/**
 * `Select`'s two selection modes are mutually exclusive AT THE TYPE LEVEL — a
 * caller cannot hand it a single value and a value set at once, so the
 * component never has to decide which one wins at runtime.
 *
 * Typecheck-only (no runtime blocks): see `.oneagent/rules/testing-conventions.md`.
 */
import { describe, it, expectTypeOf } from 'vitest';
import type { ReactNode } from 'react';
import type {
  SelectNode,
  SelectOption,
  SelectProps,
} from '../../src/inputs/Select';

const OPTIONS: SelectNode[] = [{ value: 'a', label: 'A' }];

describe('SelectProps', () => {
  it('accepts a trigger variant and optional option icon and accent', () => {
    expectTypeOf<SelectProps['trigger']>().toEqualTypeOf<
      'label' | 'icon' | undefined
    >();
    expectTypeOf<SelectOption['icon']>().toEqualTypeOf<ReactNode>();
    expectTypeOf<SelectOption['accent']>().toEqualTypeOf<string | undefined>();
  });

  it('accepts the single-value mode on its own', () => {
    const single: SelectProps = {
      options: OPTIONS,
      value: 'a',
      onChange: () => {},
    };
    expectTypeOf(single).toExtend<SelectProps>();
  });

  it('accepts the multiple mode on its own', () => {
    const multiple: SelectProps = {
      options: OPTIONS,
      multiple: true,
      values: ['a'],
      onToggle: () => {},
    };
    expectTypeOf(multiple).toExtend<SelectProps>();
  });

  it('rejects the two modes together', () => {
    // @ts-expect-error — `values`/`onToggle` cannot accompany `value`/`onChange`
    const mixed: SelectProps = {
      options: OPTIONS,
      value: 'a',
      onChange: () => {},
      values: ['a'],
      onToggle: () => {},
    };
    expectTypeOf(mixed).toExtend<SelectProps>();
  });

  it('rejects a single value smuggled into the multiple mode', () => {
    // @ts-expect-error — `value` is not part of the multiple mode
    const smuggled: SelectProps = {
      options: OPTIONS,
      multiple: true,
      values: ['a'],
      onToggle: () => {},
      value: 'a',
    };
    expectTypeOf(smuggled).toExtend<SelectProps>();
  });

  it('rejects the multiple mode without its value set', () => {
    // @ts-expect-error — `multiple` requires `values` + `onToggle`
    const incomplete: SelectProps = {
      options: OPTIONS,
      multiple: true,
    };
    expectTypeOf(incomplete).toExtend<SelectProps>();
  });

  it('keeps the trigger summary out of the single-value mode', () => {
    // @ts-expect-error — `summary` belongs to the multiple mode only
    const summarised: SelectProps = {
      options: OPTIONS,
      value: 'a',
      onChange: () => {},
      summary: '2 selected',
    };
    expectTypeOf(summarised).toExtend<SelectProps>();
  });
});
