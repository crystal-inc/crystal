import {
  getDefaultTokenValue,
  compositeFieldsForParts,
} from '@repo/engine/tokens';
import {
  EffectFields,
  type EffectFieldKey,
} from '@/features/editor/ui/values/effect/EffectFields';
import { EffectTypeSelect } from '@/features/editor/ui/values/effect/EffectTypeSelect';
import { isEffectType } from '@/features/editor/ui/values/effect/effectPresentation';
import { useResolvedColor } from '@/features/editor/core/values/hooks';
import { ColorOpacityRow } from '@/features/editor/ui/values/color/ColorOpacityRow';
import { OpacitySourceInput } from '@/features/editor/ui/values/color/OpacitySourceInput';
import { CompositeFieldInput } from './CompositeFieldInput';
import {
  type CompositeEntry,
  type CompositeValue,
  defaultCompositeFieldSource,
} from '../../domain/tokenAuthoring';

const FIELD_KEYS: Record<EffectFieldKey, string> = {
  color: 'color',
  offsetX: 'x',
  offsetY: 'y',
  radius: 'radius',
  spread: 'spread',
};

export function EffectValueInput({
  value,
  onChange,
}: {
  readonly value: CompositeValue;
  readonly onChange: (value: CompositeValue) => void;
}) {
  const entry = value.parts as CompositeEntry | undefined;
  const type =
    entry?.type && isEffectType(entry.type) ? entry.type : 'dropShadow';
  const color = useResolvedColor({ type: 'color', source: entry?.color ?? '' });
  const fields = compositeFieldsForParts('effect', { ...entry, type });

  function changeType(nextType: typeof type) {
    const defaults = getDefaultTokenValue('effect');
    const seed = 'parts' in defaults ? defaults.parts : {};
    const next: Record<string, string> = { type: nextType };
    for (const field of compositeFieldsForParts('effect', next)) {
      if (field.key === 'type') continue;
      if (!field.required && entry?.[field.key] === undefined) continue;
      next[field.key] =
        entry?.[field.key] ??
        (seed as CompositeEntry)[field.key] ??
        defaultCompositeFieldSource(field);
    }
    onChange({ type: 'effect', parts: next });
  }

  return (
    <div className='flex flex-col gap-1.5'>
      <div className='flex min-w-0 items-center'>
        <EffectTypeSelect type={type} onChange={changeType} />
      </div>
      <EffectFields
        type={type}
        renderField={(key) => {
          const field = fields.find(
            (candidate) => candidate.key === FIELD_KEYS[key],
          );
          if (!field) return null;
          const input = (
            <CompositeFieldInput
              key={field.key}
              compositeType='effect'
              field={field}
              source={entry?.[field.key] ?? ''}
              layout={key === 'color' ? 'control' : 'inline'}
              label={key === 'radius' ? 'Blur' : undefined}
              onChange={(source) =>
                onChange({
                  type: 'effect',
                  parts: { ...entry, type, [field.key]: source },
                })
              }
            />
          );
          if (key !== 'color') return input;
          return (
            <ColorOpacityRow
              color={input}
              opacity={
                <OpacitySourceInput
                  source={entry?.opacity}
                  opacity={color?.kind === 'color' ? color.rgba.a : 1}
                  onChange={(opacity) => {
                    const parts = { ...entry };
                    delete parts.opacity;
                    onChange({
                      type: 'effect',
                      parts: {
                        ...parts,
                        type,
                        ...(opacity === undefined ? {} : { opacity }),
                      },
                    });
                  }}
                />
              }
            />
          );
        }}
      />
    </div>
  );
}
