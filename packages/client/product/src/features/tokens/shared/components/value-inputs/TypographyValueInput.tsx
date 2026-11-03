import { Type } from '@repo/ui-kit/icons';
import { compositeFieldsForParts } from '@repo/engine/tokens';
import {
  TypographyFields,
  type TypographyFieldKey,
} from '@/features/editor/ui/values/typography/TypographyFields';
import { FontWeightSelect } from '@/features/editor/ui/values/typography/FontWeightSelect';
import { CompositeFieldInput } from './CompositeFieldInput';
import type { CompositeValue } from '../../domain/tokenAuthoring';

export function TypographyValueInput({
  value,
  onChange,
  advanced,
}: {
  readonly value: CompositeValue;
  readonly onChange: (value: CompositeValue) => void;
  readonly advanced: boolean;
}) {
  const parts = value.parts ?? {};
  const fields = compositeFieldsForParts('typography', parts);
  const setPart = (key: string, source: string) => {
    const next = { ...parts };
    if (source === '' && !fields.find((field) => field.key === key)?.required)
      delete next[key];
    else next[key] = source;
    onChange({ type: 'typography', parts: next });
  };
  const renderField = (key: TypographyFieldKey) => {
    const field = fields.find((candidate) => candidate.key === key);
    if (!field) return null;
    return (
      <CompositeFieldInput
        key={key}
        compositeType='typography'
        field={field}
        source={parts[key] ?? ''}
        labelAdornment={
          key === 'fontSize' ? (
            <Type size={12} aria-hidden='true' />
          ) : key === 'lineHeight' ? (
            'Line'
          ) : key === 'letterSpacing' ? (
            'Letter'
          ) : undefined
        }
        layout={
          key === 'fontFamily' || key === 'fontWeight' ? 'control' : 'inline'
        }
        onChange={(source) => setPart(key, source)}
      >
        {key === 'fontWeight' ? (
          <FontWeightSelect
            value={parts.fontWeight ?? ''}
            family={parts.fontFamily}
            onChange={(source) => setPart(key, source)}
            className='w-full min-w-0'
          />
        ) : undefined}
      </CompositeFieldInput>
    );
  };
  const primary = {
    fontFamily: renderField('fontFamily'),
    fontWeight: renderField('fontWeight'),
    fontSize: renderField('fontSize'),
    lineHeight: renderField('lineHeight'),
    letterSpacing: renderField('letterSpacing'),
  };
  return (
    <div className='flex flex-col gap-1.5'>
      <TypographyFields fields={primary} />
      {advanced ? (
        <div className='flex flex-col gap-1.5 border-t border-[var(--panel-separator)] pt-2'>
          {fields
            .filter((field) => !Object.hasOwn(primary, field.key))
            .map((field) => (
              <CompositeFieldInput
                key={field.key}
                compositeType='typography'
                field={field}
                source={parts[field.key] ?? ''}
                onChange={(source) => setPart(field.key, source)}
              />
            ))}
        </div>
      ) : null}
    </div>
  );
}
