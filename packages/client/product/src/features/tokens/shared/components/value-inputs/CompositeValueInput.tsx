import { compositeFieldsForParts } from '@repo/engine/tokens';
import {
  type CompositeEntry,
  type CompositeValue,
  defaultCompositeFieldSource,
} from '../../domain/tokenAuthoring';
import { CompositeFieldInput } from './CompositeFieldInput';
import { EffectValueInput } from './EffectValueInput';

interface CompositeValueInputProps {
  value: CompositeValue;
  onChange: (value: CompositeValue) => void;
}

/** Composite source editing with registry-owned fields and specialized field layouts. */
export function CompositeValueInput({
  value,
  onChange,
}: CompositeValueInputProps) {
  if (value.source !== undefined) {
    return (
      <input
        aria-label='Reference'
        className='h-7 w-full px-2 rounded-md text-label bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono'
        value={value.source}
        onChange={(event) =>
          onChange({ type: value.type, source: event.target.value })
        }
        placeholder='{token.reference}'
      />
    );
  }
  if (value.type === 'effect')
    return <EffectValueInput value={value} onChange={onChange} />;
  const fields = compositeFieldsForParts(value.type, value.parts ?? {});
  const entry: CompositeEntry =
    value.parts ??
    Object.fromEntries(
      fields
        .filter((field) => field.required)
        .map((field) => [field.key, defaultCompositeFieldSource(field)]),
    );
  return (
    <div className='flex flex-col gap-1.5'>
      {fields.map((field) => (
        <CompositeFieldInput
          key={field.key}
          compositeType={value.type}
          field={field}
          source={entry[field.key] ?? ''}
          onChange={(source) => {
            const next = { ...entry };
            if (source === '' && !field.required) delete next[field.key];
            else next[field.key] = source;
            onChange({ type: value.type, parts: next });
          }}
        />
      ))}
    </div>
  );
}
