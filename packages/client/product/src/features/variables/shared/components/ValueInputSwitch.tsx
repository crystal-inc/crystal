import type { ReactElement } from 'react';
import type {
  VariableType,
  AnyVariableValue,
  PrimitiveVariableValue,
} from '@repo/engine/variables';
import {
  tokenTypeSummary,
  type CompositeValue,
} from '../domain/tokenAuthoring';
import {
  ColorValueInput,
  TextValueInput,
  BooleanValueInput,
  SelectValueInput,
  CompositeValueInput,
} from './value-inputs';

interface Props {
  type: VariableType;
  value: AnyVariableValue;
  onChange: (value: AnyVariableValue) => void;
  /** Path of the Token being edited — excluded from autocomplete to prevent self-reference. */
  editingPath?: string;
}

const LABEL_CLASS = 'text-label text-[var(--foreground-muted)]';

/**
 * The labelled Value editor for one Token, chosen by the registry's NEUTRAL
 * AUTHORING SCHEMA rather than by the Token's type name.
 *
 * `TokenTypeSummary.authoring.kind` is the whole vocabulary — six kinds, closed
 * in the engine — so adding a Token type to the registry needs no change here
 * and neither surface can drift into a private per-type list. A custom renderer
 * exists only where the interaction genuinely differs: a colour swatch, a
 * checkbox, an enumerated select, and the composite field editor.
 *
 * The same schema decides how the region is NAMED, which is why the label lives
 * here rather than at the call site: a `fields` type renders one control per
 * registry field, so "Value" names a GROUP; every other kind renders exactly
 * one control, so "Value" is that control's own label.
 */
export function ValueInputSwitch(props: Props) {
  const { authoring } = tokenTypeSummary(props.type);

  if (authoring.kind === 'fields') {
    return (
      <fieldset className='flex flex-col gap-1.5'>
        <legend className={LABEL_CLASS}>Value</legend>
        <ValueControl {...props} />
      </fieldset>
    );
  }

  return (
    <label className='flex flex-col gap-1.5'>
      <span className={LABEL_CLASS}>Value</span>
      <ValueControl {...props} />
    </label>
  );
}

/**
 * Exhaustive over the authoring vocabulary — a `switch` with no `default`,
 * annotated `ReactElement` rather than left to infer. A fall-through yields
 * `undefined`, which `ReactNode` would happily accept, so the narrower return
 * type is what makes a newly registered authoring kind a compile error here
 * instead of an empty Value field at runtime.
 */
function ValueControl({
  type,
  value,
  onChange,
  editingPath,
}: Props): ReactElement {
  const { authoring } = tokenTypeSummary(type);

  switch (authoring.kind) {
    case 'color':
      return (
        <ColorValueInput
          value={value as PrimitiveVariableValue<'color'>}
          onChange={onChange as (v: PrimitiveVariableValue<'color'>) => void}
        />
      );

    case 'toggle':
      return (
        <BooleanValueInput
          value={value as PrimitiveVariableValue<'boolean'>}
          onChange={onChange as (v: PrimitiveVariableValue<'boolean'>) => void}
        />
      );

    case 'select':
      return (
        <SelectValueInput
          value={value}
          onChange={onChange}
          options={authoring.options}
        />
      );

    case 'number-source':
      return (
        <TextValueInput
          value={value}
          onChange={onChange}
          variableType={type}
          excludePath={editingPath}
          numeric
        />
      );

    case 'text':
      return (
        <TextValueInput
          value={value}
          onChange={onChange}
          variableType={type}
          excludePath={editingPath}
        />
      );

    case 'fields':
      // The value model stores every composite part as a source string, which
      // is what `CompositeValue` states; the engine's per-type `parts` shapes
      // are that same record narrowed per type.
      return (
        <CompositeValueInput
          value={value as unknown as CompositeValue}
          onChange={onChange as unknown as (v: CompositeValue) => void}
        />
      );
  }
}
