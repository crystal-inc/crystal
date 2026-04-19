import type { TypedValue, VariableType, BorderValue } from '@repo/engine/variables';
import { getDefaultValue } from '@repo/engine/variables';
import { rgbaToHex, hexToRgba, rgbaToCss, isRGBA, BLACK } from '@repo/paint';
import { ReferenceInput } from '@/features/variables/shared/components/ReferenceInput';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
}

const inputClass =
  'h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono flex-1 min-w-0';

const BORDER_STYLES = ['solid', 'dashed', 'dotted'] as const;

const DEFAULT_BORDER: BorderValue = {
  color: { kind: 'raw', value: { ...BLACK } },
  width: { kind: 'raw', value: 1 },
  style: 'solid',
};

function TypedField({
  label,
  typedValue,
  expectedType,
  onChange,
}: {
  label: string;
  typedValue: TypedValue<VariableType>;
  expectedType: VariableType;
  onChange: (tv: TypedValue<VariableType>) => void;
}) {
  const isRef = typedValue.kind === 'reference';

  return (
    <div className="flex items-center gap-2">
      <span className="text-[10px] text-[var(--foreground-muted)] w-24 shrink-0">{label}</span>
      <ReferenceInput
        referencePath={isRef ? typedValue.path : null}
        expectedType={expectedType}
        onSetReference={(path) => onChange({ kind: 'reference', path, expectedType })}
        onClearReference={() => onChange(getDefaultValue(expectedType))}
      >
        {expectedType === 'color' ? (
          <ColorField
            typedValue={typedValue as TypedValue<'color'>}
            onChange={onChange as (tv: TypedValue<'color'>) => void}
          />
        ) : (
          <input
            className={inputClass}
            type="number"
            value={typedValue.kind === 'raw' ? String(typedValue.value) : ''}
            onChange={(e) => {
              const num = Number(e.target.value);
              if (!Number.isNaN(num)) onChange({ kind: 'raw', value: num });
            }}
          />
        )}
      </ReferenceInput>
    </div>
  );
}

function ColorField({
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

export function BorderValueInput({ value, onChange }: Props) {
  const border: BorderValue =
    value.kind === 'raw' && typeof value.value === 'object' && value.value !== null
      ? (value.value as BorderValue)
      : DEFAULT_BORDER;

  function update(partial: Partial<BorderValue>) {
    const next = { ...border, ...partial };
    onChange({ kind: 'raw', value: next });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <TypedField
        label="Color"
        typedValue={border.color}
        expectedType="color"
        onChange={(tv) => update({ color: tv as TypedValue<'color'> })}
      />
      <TypedField
        label="Width"
        typedValue={border.width}
        expectedType="dimension"
        onChange={(tv) => update({ width: tv as TypedValue<'dimension'> })}
      />
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-[var(--foreground-muted)] w-24 shrink-0">Style</span>
        <select
          className={inputClass}
          value={border.style}
          onChange={(e) => update({ style: e.target.value as BorderValue['style'] })}
        >
          {BORDER_STYLES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
