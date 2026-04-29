import type { CompositeToken, TypographyParts, PrimitiveToken, PrimitiveTokenType, AnyToken } from '@repo/engine/variables';
import { TypedField } from './TypedField';

interface Props {
  value: CompositeToken<'typography'>;
  onChange: (value: CompositeToken<'typography'>) => void;
}

const DEFAULT_PARTS: TypographyParts = {
  fontFamily: 'Inter',
  fontSize: '16',
  fontWeight: '400',
  lineHeight: '24',
  letterSpacing: '0',
};

export function TypographyValueInput({ value, onChange }: Props) {
  // If the token has a whole-composite source (reference), show a text input
  if ('source' in value && value.source !== undefined) {
    return (
      <input
        className="h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono"
        value={value.source}
        onChange={(e) => onChange({ type: 'typography', source: e.target.value })}
        placeholder="{variable.reference}"
      />
    );
  }

  const parts: TypographyParts = ('parts' in value && value.parts) ? value.parts as TypographyParts : DEFAULT_PARTS;

  function update(field: keyof TypographyParts, token: PrimitiveToken<PrimitiveTokenType>) {
    const next: TypographyParts = { ...parts, [field]: (token as AnyToken & { source: string }).source };
    onChange({ type: 'typography', parts: next });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <TypedField
        label="Font Family"
        token={{ type: 'fontFamily', source: parts.fontFamily ?? '' }}
        expectedType="fontFamily"
        onChange={(t) => update('fontFamily', t)}
      />
      <TypedField
        label="Font Size"
        token={{ type: 'dimension', source: parts.fontSize ?? '16' }}
        expectedType="dimension"
        onChange={(t) => update('fontSize', t)}
      />
      <TypedField
        label="Font Weight"
        token={{ type: 'fontWeight', source: parts.fontWeight ?? '400' }}
        expectedType="fontWeight"
        onChange={(t) => update('fontWeight', t)}
      />
      <TypedField
        label="Line Height"
        token={{ type: 'dimension', source: parts.lineHeight ?? '24' }}
        expectedType="dimension"
        onChange={(t) => update('lineHeight', t)}
      />
      <TypedField
        label="Letter Spacing"
        token={{ type: 'dimension', source: parts.letterSpacing ?? '0' }}
        expectedType="dimension"
        onChange={(t) => update('letterSpacing', t)}
      />
    </div>
  );
}
