import type { TypedValue, VariableType, TypographyValue } from '@repo/engine/variables';
import { TypedField } from './TypedField';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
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
