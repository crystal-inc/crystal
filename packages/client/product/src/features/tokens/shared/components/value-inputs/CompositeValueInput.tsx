import { useState, type AriaAttributes } from 'react';
import { Settings2 } from '@repo/ui-kit/icons';
import { PanelToggleButton } from '@/features/editor/ui/properties/components/PanelToggleButton';
import { TypographyValueInput } from './TypographyValueInput';
import { compositeFieldsForParts } from '@repo/engine/tokens';
import {
  type CompositeEntry,
  type CompositeValue,
  defaultCompositeFieldSource,
} from '../../domain/tokenAuthoring';
import { CompositeFieldInput } from './CompositeFieldInput';
import { EffectValueInput } from './EffectValueInput';

interface CompositeValueInputProps extends Pick<
  AriaAttributes,
  'aria-describedby' | 'aria-invalid'
> {
  label?: string;
  labelClassName?: string;
  value: CompositeValue;
  onChange: (value: CompositeValue) => void;
}

/** Registry-owned composite editors share one field group and accessible label. */
export function CompositeValueInput({
  value,
  onChange,
  label = 'Value',
  labelClassName,
  ...accessibility
}: CompositeValueInputProps) {
  const [advanced, setAdvanced] = useState(false);
  return (
    <fieldset className='flex min-w-0 flex-col gap-1.5' {...accessibility}>
      <legend className='w-full'>
        <span className='flex items-center justify-between'>
          <span
            className={
              labelClassName ?? 'text-label text-[var(--foreground-muted)]'
            }
          >
            {label}
          </span>
          {value.type === 'typography' && value.source === undefined ? (
            <PanelToggleButton
              active={advanced}
              icon={<Settings2 size={14} strokeWidth={1.5} />}
              label={
                advanced
                  ? 'Hide advanced typography options'
                  : 'Show advanced typography options'
              }
              onClick={() => setAdvanced((previous) => !previous)}
            />
          ) : null}
        </span>
      </legend>
      <CompositeValueFields
        value={value}
        onChange={onChange}
        advanced={advanced}
      />
    </fieldset>
  );
}

function CompositeValueFields({
  value,
  onChange,
  advanced,
}: CompositeValueInputProps & { advanced: boolean }) {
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
  if (value.type === 'typography')
    return (
      <TypographyValueInput
        value={value}
        onChange={onChange}
        advanced={advanced}
      />
    );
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
