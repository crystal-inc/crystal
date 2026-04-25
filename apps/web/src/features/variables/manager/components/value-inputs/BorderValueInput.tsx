import type { TypedValue, VariableType, BorderValue } from '@repo/engine/variables';
import { BLACK } from '@repo/paint';
import { TypedField } from './TypedField';
import { VariableSelect } from './VariableInput';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
}

const BORDER_STYLES = ['solid', 'dashed', 'dotted'] as const;

const DEFAULT_BORDER: BorderValue = {
  color: { kind: 'raw', value: { ...BLACK } },
  width: { kind: 'raw', value: 1 },
  style: 'solid',
};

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
        <VariableSelect
          className="flex-1 min-w-0"
          value={border.style}
          onChange={(e) => update({ style: e.target.value as BorderValue['style'] })}
        >
          {BORDER_STYLES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </VariableSelect>
      </div>
    </div>
  );
}
