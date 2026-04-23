import type { TypedValue, VariableType } from '@repo/engine/variables';
import { getDefaultValue } from '@repo/engine/variables';
import { rgbaToHex, hexToRgba, rgbaToCss, isRGBA, BLACK } from '@repo/paint';
import { ReferenceInput } from '@/features/variables/shared/components/ReferenceInput';
import { VARIABLE_INPUT_CLASS } from '@/features/variables/shared/constants';

const inputClass = `${VARIABLE_INPUT_CLASS} font-mono flex-1 min-w-0`;

export function ColorField({
  typedValue,
  onChange,
}: {
  typedValue: TypedValue<'color'>;
  onChange: (tv: TypedValue<'color'>) => void;
}) {
  const rgba = typedValue.kind === 'raw' && isRGBA(typedValue.value) ? typedValue.value : BLACK;
  const hex = rgbaToHex(rgba);

  return (
    <div className="flex items-center gap-1.5 flex-1 min-w-0">
      <span
        className="w-5 h-5 rounded border border-[var(--panel-separator)] shrink-0"
        style={{ backgroundColor: rgbaToCss(rgba) }}
      />
      <input
        className={inputClass}
        value={hex}
        onChange={(e) => {
          const parsed = hexToRgba(e.target.value);
          if (parsed) onChange({ kind: 'raw', value: parsed });
        }}
      />
    </div>
  );
}

export function TypedField({
  label,
  labelWidth = 'w-24',
  typedValue,
  expectedType,
  onChange,
}: {
  label: string;
  labelWidth?: string;
  typedValue: TypedValue<VariableType>;
  expectedType: VariableType;
  onChange: (tv: TypedValue<VariableType>) => void;
}) {
  const isRef = typedValue.kind === 'reference';
  const raw = typedValue.kind === 'raw' ? String(typedValue.value) : '';
  const isNumeric = expectedType === 'dimension' || expectedType === 'number' || expectedType === 'fontWeight';

  return (
    <div className="flex items-center gap-2">
      <span className={`text-[10px] text-[var(--foreground-muted)] ${labelWidth} shrink-0`}>{label}</span>
      <ReferenceInput
        referencePath={isRef ? typedValue.path : null}
        expectedType={expectedType}
        onSetReference={(path) =>
          onChange({ kind: 'reference', path, expectedType } as TypedValue<VariableType>)
        }
        onClearReference={() => onChange(getDefaultValue(expectedType))}
      >
        {expectedType === 'color' ? (
          <ColorField
            typedValue={typedValue as TypedValue<'color'>}
            onChange={onChange as (tv: TypedValue<'color'>) => void}
          />
        ) : isNumeric ? (
          <input
            className={inputClass}
            type="number"
            value={raw}
            onChange={(e) => {
              const num = Number(e.target.value);
              if (!Number.isNaN(num)) onChange({ kind: 'raw', value: num });
            }}
          />
        ) : (
          <input
            className={inputClass}
            value={raw}
            onChange={(e) => onChange({ kind: 'raw', value: e.target.value })}
          />
        )}
      </ReferenceInput>
    </div>
  );
}
