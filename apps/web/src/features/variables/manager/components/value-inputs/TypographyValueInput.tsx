import type { TypedValue, VariableType, TypographyValue } from '@repo/engine/variables';
import { getDefaultValue } from '@repo/engine/variables';
import { ReferenceInput } from '@/features/variables/shared/components/ReferenceInput';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
}

const inputClass =
  'h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono flex-1 min-w-0';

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
  const raw = typedValue.kind === 'raw' ? String(typedValue.value) : '';

  return (
    <div className="flex items-center gap-2">
      <span className="text-[10px] text-[var(--foreground-muted)] w-24 shrink-0">{label}</span>
      <ReferenceInput
        referencePath={isRef ? typedValue.path : null}
        expectedType={expectedType}
        onSetReference={(path) => onChange({ kind: 'reference', path, expectedType })}
        onClearReference={() => onChange(getDefaultValue(expectedType))}
      >
        {expectedType === 'dimension' || expectedType === 'fontWeight' ? (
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

const DEFAULT_TYPOGRAPHY: TypographyValue = {
  fontFamily: { kind: 'raw', value: 'Inter' },
  fontSize: { kind: 'raw', value: 16 },
  fontWeight: { kind: 'raw', value: 400 },
  lineHeight: { kind: 'raw', value: 1.5 },
  letterSpacing: { kind: 'raw', value: 0 },
};

export function TypographyValueInput({ value, onChange }: Props) {
  const typo: TypographyValue =
    value.kind === 'raw' && typeof value.value === 'object' && value.value !== null
      ? (value.value as TypographyValue)
      : DEFAULT_TYPOGRAPHY;

  function update(field: keyof TypographyValue, tv: TypedValue<VariableType>) {
    const next = { ...typo, [field]: tv };
    onChange({ kind: 'raw', value: next });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <TypedField
        label="Font Family"
        typedValue={typo.fontFamily}
        expectedType="fontFamily"
        onChange={(tv) => update('fontFamily', tv)}
      />
      <TypedField
        label="Font Size"
        typedValue={typo.fontSize}
        expectedType="dimension"
        onChange={(tv) => update('fontSize', tv)}
      />
      <TypedField
        label="Font Weight"
        typedValue={typo.fontWeight}
        expectedType="fontWeight"
        onChange={(tv) => update('fontWeight', tv)}
      />
      <TypedField
        label="Line Height"
        typedValue={typo.lineHeight}
        expectedType="dimension"
        onChange={(tv) => update('lineHeight', tv)}
      />
      <TypedField
        label="Letter Spacing"
        typedValue={typo.letterSpacing}
        expectedType="dimension"
        onChange={(tv) => update('letterSpacing', tv)}
      />
    </div>
  );
}
