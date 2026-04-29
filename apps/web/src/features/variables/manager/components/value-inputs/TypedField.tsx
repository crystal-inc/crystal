import type { PrimitiveVariableValue, PrimitiveVariableType } from '@repo/engine/variables';
import { getDefaultVariableValue } from '@repo/engine/variables';
import { rgbaToCss, cssToRgba, rgbaToHex, BLACK } from '@repo/paint';
import { ReferenceInput } from '@/features/variables/shared/components/ReferenceInput';
import { VariableInput } from './VariableInput';
import { PURE_REF_RE } from '@/features/variables/shared/constants/refPatterns';

const fieldClass = 'flex-1 min-w-0';

export function ColorField({
  value,
  onChange,
}: {
  value: PrimitiveVariableValue<'color'>;
  onChange: (t: PrimitiveVariableValue<'color'>) => void;
}) {
  const rgba = cssToRgba(value.source) ?? BLACK;
  const hex = rgbaToHex(rgba);

  return (
    <div className="flex items-center gap-1.5 flex-1 min-w-0">
      <span
        className="w-5 h-5 rounded border border-[var(--panel-separator)] shrink-0"
        style={{ backgroundColor: rgbaToCss(rgba) }}
      />
      <VariableInput
        className={fieldClass}
        value={hex}
        onChange={(e) => {
          const parsed = cssToRgba(e.target.value);
          if (parsed) onChange({ type: 'color', source: rgbaToHex(parsed) });
        }}
      />
    </div>
  );
}

export function TypedField({
  label,
  labelWidth = 'w-24',
  value,
  expectedType,
  onChange,
}: {
  label: string;
  labelWidth?: string;
  value: PrimitiveVariableValue<PrimitiveVariableType>;
  expectedType: PrimitiveVariableType;
  onChange: (t: PrimitiveVariableValue<PrimitiveVariableType>) => void;
}) {
  const refMatch = value.source.match(PURE_REF_RE);
  const isRef = !!refMatch;
  const isNumeric = expectedType === 'dimension' || expectedType === 'number' || expectedType === 'fontWeight';

  return (
    <div className="flex items-center gap-2">
      <span className={`text-[10px] text-[var(--foreground-muted)] ${labelWidth} shrink-0`}>{label}</span>
      <ReferenceInput
        referencePath={isRef ? refMatch![1]! : null}
        expectedType={expectedType}
        onSetReference={(path) =>
          onChange({ type: expectedType, source: `{${path}}` } as PrimitiveVariableValue<PrimitiveVariableType>)
        }
        onClearReference={() => onChange(getDefaultVariableValue(expectedType) as PrimitiveVariableValue<PrimitiveVariableType>)}
      >
        {expectedType === 'color' ? (
          <ColorField
            value={value as PrimitiveVariableValue<'color'>}
            onChange={onChange as (t: PrimitiveVariableValue<'color'>) => void}
          />
        ) : isNumeric ? (
          <VariableInput
            className={fieldClass}
            type="number"
            value={value.source}
            onChange={(e) =>
              onChange({ type: expectedType, source: e.target.value } as PrimitiveVariableValue<PrimitiveVariableType>)
            }
          />
        ) : (
          <VariableInput
            className={fieldClass}
            value={value.source}
            onChange={(e) =>
              onChange({ type: expectedType, source: e.target.value } as PrimitiveVariableValue<PrimitiveVariableType>)
            }
          />
        )}
      </ReferenceInput>
    </div>
  );
}
