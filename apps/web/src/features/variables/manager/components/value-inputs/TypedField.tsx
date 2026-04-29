import type { PrimitiveToken, PrimitiveTokenType } from '@repo/engine/variables';
import { getDefaultToken } from '@repo/engine/variables';
import { rgbaToCss, cssToRgba, rgbaToHex, BLACK } from '@repo/paint';
import { ReferenceInput } from '@/features/variables/shared/components/ReferenceInput';
import { VariableInput } from './VariableInput';
import { PURE_REF_RE } from '@/features/variables/shared/constants/refPatterns';

const fieldClass = 'flex-1 min-w-0';

export function ColorField({
  token,
  onChange,
}: {
  token: PrimitiveToken<'color'>;
  onChange: (t: PrimitiveToken<'color'>) => void;
}) {
  const rgba = cssToRgba(token.source) ?? BLACK;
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
  token,
  expectedType,
  onChange,
}: {
  label: string;
  labelWidth?: string;
  token: PrimitiveToken<PrimitiveTokenType>;
  expectedType: PrimitiveTokenType;
  onChange: (t: PrimitiveToken<PrimitiveTokenType>) => void;
}) {
  const refMatch = token.source.match(PURE_REF_RE);
  const isRef = !!refMatch;
  const isNumeric = expectedType === 'dimension' || expectedType === 'number' || expectedType === 'fontWeight';

  return (
    <div className="flex items-center gap-2">
      <span className={`text-[10px] text-[var(--foreground-muted)] ${labelWidth} shrink-0`}>{label}</span>
      <ReferenceInput
        referencePath={isRef ? refMatch![1]! : null}
        expectedType={expectedType}
        onSetReference={(path) =>
          onChange({ type: expectedType, source: `{${path}}` } as PrimitiveToken<PrimitiveTokenType>)
        }
        onClearReference={() => onChange(getDefaultToken(expectedType) as PrimitiveToken<PrimitiveTokenType>)}
      >
        {expectedType === 'color' ? (
          <ColorField
            token={token as PrimitiveToken<'color'>}
            onChange={onChange as (t: PrimitiveToken<'color'>) => void}
          />
        ) : isNumeric ? (
          <VariableInput
            className={fieldClass}
            type="number"
            value={token.source}
            onChange={(e) =>
              onChange({ type: expectedType, source: e.target.value } as PrimitiveToken<PrimitiveTokenType>)
            }
          />
        ) : (
          <VariableInput
            className={fieldClass}
            value={token.source}
            onChange={(e) =>
              onChange({ type: expectedType, source: e.target.value } as PrimitiveToken<PrimitiveTokenType>)
            }
          />
        )}
      </ReferenceInput>
    </div>
  );
}
