import type { CompositeToken, PrimitiveToken, PrimitiveTokenType, BorderParts, AnyToken } from '@repo/engine/variables';
import { TypedField } from './TypedField';
import { VariableSelect } from './VariableInput';

interface Props {
  value: CompositeToken<'border'>;
  onChange: (value: CompositeToken<'border'>) => void;
}

const BORDER_STYLES = ['solid', 'dashed', 'dotted'] as const;

const DEFAULT_PARTS: BorderParts = {
  color: '#000000ff',
  width: '1',
  style: 'solid',
};

export function BorderValueInput({ value, onChange }: Props) {
  // If the token has a whole-composite source (reference), show a text input
  if ('source' in value && value.source !== undefined) {
    return (
      <input
        className="h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono"
        value={value.source}
        onChange={(e) => onChange({ type: 'border', source: e.target.value })}
        placeholder="{variable.reference}"
      />
    );
  }

  const parts: BorderParts = ('parts' in value && value.parts) ? value.parts as BorderParts : DEFAULT_PARTS;

  function update(partial: Partial<BorderParts>) {
    const next = { ...parts, ...partial };
    onChange({ type: 'border', parts: next });
  }

  const colorToken: PrimitiveToken<PrimitiveTokenType> = { type: 'color', source: parts.color ?? '#000000ff' };
  const widthToken: PrimitiveToken<PrimitiveTokenType> = { type: 'dimension', source: parts.width ?? '1' };

  return (
    <div className="flex flex-col gap-1.5">
      <TypedField
        label="Color"
        token={colorToken}
        expectedType="color"
        onChange={(t) => update({ color: (t as AnyToken & { source: string }).source })}
      />
      <TypedField
        label="Width"
        token={widthToken}
        expectedType="dimension"
        onChange={(t) => update({ width: (t as AnyToken & { source: string }).source })}
      />
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-[var(--foreground-muted)] w-24 shrink-0">Style</span>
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
