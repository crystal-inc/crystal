import {
  type CompositeVariableValue,
  type PrimitiveVariableValue,
  type PrimitiveVariableType,
  type BorderParts,
  type AnyVariableValue,
  hasParts,
  hasSource,
} from '@repo/engine/variables';
import { TypedField } from './TypedField';
import { VariableSelect } from '@/features/editor/ui/values/VariableInput';

interface Props {
  value: CompositeVariableValue<'border'>;
  onChange: (value: CompositeVariableValue<'border'>) => void;
}

const BORDER_STYLES = ['solid', 'dashed', 'dotted'] as const;

const DEFAULT_PARTS: BorderParts = {
  color: '#000000ff',
  width: '1',
  style: 'solid',
};

export function BorderValueInput({ value, onChange }: Props) {
  // If the token has a whole-composite source (reference), show a text input
  if (hasSource(value)) {
    return (
      <input
        className="h-7 w-full px-2 rounded-md text-label bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono"
        value={value.source}
        onChange={(e) => onChange({ type: 'border', source: e.target.value })}
        placeholder="{variable.reference}"
      />
    );
  }

  const parts: BorderParts = hasParts(value) ? value.parts : DEFAULT_PARTS;

  function update(partial: Partial<BorderParts>) {
    const next = { ...parts, ...partial };
    onChange({ type: 'border', parts: next });
  }

  const colorToken: PrimitiveVariableValue<PrimitiveVariableType> = { type: 'color', source: parts.color ?? '#000000ff' };
  const widthToken: PrimitiveVariableValue<PrimitiveVariableType> = { type: 'dimension', source: parts.width ?? '1' };

  return (
    <div className="flex flex-col gap-1.5">
      <TypedField
        label="Color"
        value={colorToken}
        expectedType="color"
        onChange={(t) => update({ color: (t as AnyVariableValue & { source: string }).source })}
      />
      <TypedField
        label="Width"
        value={widthToken}
        expectedType="dimension"
        onChange={(t) => update({ width: (t as AnyVariableValue & { source: string }).source })}
      />
      <div className="flex items-center gap-2">
        <span className="text-caption text-[var(--foreground-muted)] w-24 shrink-0">Style</span>
        <VariableSelect
          className="flex-1 min-w-0"
          value={parts.style ?? 'solid'}
          onChange={(e) => update({ style: e.target.value })}
        >
          {BORDER_STYLES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </VariableSelect>
      </div>
    </div>
  );
}
