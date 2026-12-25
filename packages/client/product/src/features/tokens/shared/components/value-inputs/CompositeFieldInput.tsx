import { useId, type ReactElement, type ReactNode } from 'react';
import {
  type TokenCompositeField,
  type TokenType,
  containsReference,
  compositeFieldContract,
} from '@repo/engine/tokens';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Select } from '@repo/ui-kit/inputs/Select';
import { SourceReferencePicker } from '@/features/editor/ui/values/SourceReferencePicker';
import { ValueSourceInput } from '@/features/editor/ui/values/ValueSourceInput';
import { cn } from '@repo/ui-kit/utils/cn';
import { TOKEN_INPUT_CLASS } from '@/features/editor/ui/values/TokenInput';
import {
  compositeFieldControl,
  compositeFieldLabel,
  defaultCompositeFieldSource,
  type CompositeFieldControl,
} from '../../domain/tokenAuthoring';
import { ColorValueInput } from './ColorValueInput';

const fieldClass = 'flex-1 min-w-0';

interface CompositeFieldInputProps {
  compositeType: TokenType;
  field: TokenCompositeField;
  /** The authored source for this part, or `''` when the part is absent. */
  source: string;
  /** Commit the part. `''` means "not set": an optional part is then removed. */
  onChange: (source: string) => void;
  /** Label column width, so a group of fields lines up. */
  labelWidth?: string;
  label?: string;
  layout?: 'row' | 'inline' | 'control';
  children?: ReactNode;
  labelAdornment?: ReactNode;
}

/**
 * ONE composite field, authored the way the registry says its Token type is.
 *
 * The control, its options and its fallback all come from the field's schema,
 * so Typography's `fontSize` gets the font-size autocomplete rather than a
 * generic dimension one, Effect's kind gets its declared options, and
 * a field the registry adds is authorable with no change here.
 */
export function CompositeFieldInput({
  compositeType,
  field,
  source,
  onChange,
  labelWidth = 'w-24',
  label = compositeFieldLabel(field.key),
  layout = 'row',
  children,
  labelAdornment,
}: CompositeFieldInputProps) {
  const id = useId();
  const control = compositeFieldControl(field);
  const contract = compositeFieldContract(compositeType, field.key);
  const rawControl =
    children ??
    renderControl({
      control,
      field,
      id,
      label,
      source,
      onChange,
      compatibleTypes: contract?.types ?? [],
      inline: layout === 'inline',
    });

  const controlInput =
    contract && contract.types.length > 0 ? (
      <SourceReferencePicker
        source={source}
        grammar={field.type ?? 'keyword'}
        property={contract.property}
        label={label}
        onChange={onChange}
        onClearReference={() =>
          onChange(defaultCompositeFieldSource(field, control))
        }
      >
        {rawControl}
      </SourceReferencePicker>
    ) : (
      rawControl
    );
  if (layout === 'control') return controlInput;
  if (layout === 'inline')
    return (
      <InputRow>
        <label htmlFor={id} className='text-caption text-app-label-muted'>
          {labelAdornment ?? label}
        </label>
        {controlInput}
      </InputRow>
    );
  return (
    <div className='flex items-center gap-2'>
      <label
        htmlFor={id}
        className={`text-caption text-[var(--foreground-muted)] ${labelWidth} shrink-0`}
      >
        {labelAdornment ?? label}
      </label>
      {controlInput}
    </div>
  );
}

/**
 * The control itself, chosen EXHAUSTIVELY over the authoring vocabulary.
 *
 * A `switch` with no `default`, returning `ReactElement` rather than
 * `ReactNode`. Both halves are load-bearing: without the `default` a new
 * control kind falls through, and `ReactNode` ADMITS the `undefined` that
 * falling through produces, so annotating the narrower type is what turns a
 * silently-rendered text box into a compile error. The claim this file makes,
 * that a kind the registry adds is authorable here without a change, is only
 * true because adding one fails to compile until it is handled.
 */
function renderControl({
  control,
  field,
  id,
  label,
  source,
  onChange,
  compatibleTypes,
  inline,
}: {
  inline: boolean;
  control: CompositeFieldControl;
  field: TokenCompositeField;
  id: string;
  label: string;
  source: string;
  onChange: (source: string) => void;
  compatibleTypes: readonly TokenType[];
}): ReactElement {
  const inputClass = inline
    ? 'flex-1 min-w-0 rounded-none bg-transparent px-0 text-right shadow-none focus-visible:ring-0'
    : fieldClass;
  switch (control.kind) {
    case 'select':
      return (
        <Select
          id={id}
          aria-label={label}
          appearance={inline ? 'plain' : 'surface'}
          className={
            inline
              ? 'min-w-0 flex-1 justify-end text-foreground'
              : cn('w-full', fieldClass)
          }
          value={source}
          onChange={onChange}
          options={[
            // An optional enumerated field must be able to say "not set":
            // without this a select would author a value the designer never
            // chose, and a part nobody filled in must not be persisted.
            ...(field.required ? [] : [{ value: '', label: '-' }]),
            ...[
              ...(containsReference(source) ? [source] : []),
              ...control.options,
            ].map((option) => ({ value: option, label: option })),
          ]}
        />
      );

    case 'color':
      return (
        <ColorValueInput
          id={id}
          value={{ type: 'color', source }}
          onChange={(value) => onChange(value.source)}
          allowModifiers={false}
        />
      );

    case 'number':
    case 'text':
      return (
        <ValueSourceInput
          id={id}
          ariaLabel={label}
          className={cn(TOKEN_INPUT_CLASS, 'w-full', inputClass)}
          containerClassName='min-w-0 flex-1'
          text={source}
          onTextChange={onChange}
          onCommit={onChange}
          tokenType={field.type ?? 'keyword'}
          compatibleTypes={compatibleTypes}
          showResolvedHint={false}
        />
      );
  }
}
