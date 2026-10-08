import type { ReactElement, AriaAttributes } from 'react';
import type {
  TokenType,
  TokenValue,
  PrimitiveTokenValue,
} from '@repo/engine/tokens';
import {
  tokenTypeSummary,
  type CompositeValue,
} from '../domain/tokenAuthoring';
import {
  ColorValueInput,
  TextValueInput,
  SelectValueInput,
  CompositeValueInput,
} from './value-inputs';

interface Props extends Pick<
  AriaAttributes,
  'aria-describedby' | 'aria-invalid'
> {
  type: TokenType;
  value: TokenValue;
  onChange: (value: TokenValue) => void;
  /** Path of the Token being edited — excluded from autocomplete to prevent self-reference. */
  editingPath?: string;
  /** The field's visible (and accessible) name. */
  label?: string;
  labelClassName?: string;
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
  const { label = 'Value', labelClassName = LABEL_CLASS } = props;

  if (authoring.kind === 'fields') {
    return (
      <fieldset
        className='flex flex-col gap-1.5'
        aria-describedby={props['aria-describedby']}
        aria-invalid={props['aria-invalid']}
      >
        <legend className={labelClassName}>{label}</legend>
        <ValueControl {...props} />
      </fieldset>
    );
  }

  return (
    <label className='flex flex-col gap-1.5'>
      <span className={labelClassName}>{label}</span>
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
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
}: Props): ReactElement {
  const accessibility = {
    'aria-describedby': describedBy,
    'aria-invalid': invalid,
  };
  const { authoring } = tokenTypeSummary(type);

  switch (authoring.kind) {
    case 'color':
      return (
        <ColorValueInput
          {...accessibility}
          value={value as PrimitiveTokenValue<'color'>}
          onChange={onChange as (v: PrimitiveTokenValue<'color'>) => void}
        />
      );

    case 'select':
      return (
        <SelectValueInput
          {...accessibility}
          value={value}
          onChange={onChange}
          options={authoring.options}
        />
      );

    case 'number-source':
      return (
        <TextValueInput
          {...accessibility}
          value={value}
          onChange={onChange}
          tokenType={type}
          excludePath={editingPath}
          numeric
        />
      );

    case 'text':
      return (
        <TextValueInput
          {...accessibility}
          value={value}
          onChange={onChange}
          tokenType={type}
          excludePath={editingPath}
        />
      );

    case 'fields':
      // Narrowing, not reinterpreting: the engine's per-type `parts` shapes ARE
      // `CompositeEntry` records, so these are single assertions that pick the
      // composite arm out of the value union and its handler.
      return (
        <CompositeValueInput
          value={value as CompositeValue}
          onChange={onChange as (v: CompositeValue) => void}
        />
      );
  }
}
