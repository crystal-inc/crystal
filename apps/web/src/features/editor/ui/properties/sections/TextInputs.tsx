import { AlignLeft, AlignCenter, AlignRight } from 'lucide-react';
import { useText } from '../hooks/useText';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import type { TextComponent } from '@repo/engine/nodes';

const WEIGHT_OPTIONS = [
  { value: '100', label: 'Thin' },
  { value: '200', label: 'Extra Light' },
  { value: '300', label: 'Light' },
  { value: '400', label: 'Regular' },
  { value: '500', label: 'Medium' },
  { value: '600', label: 'Semi Bold' },
  { value: '700', label: 'Bold' },
  { value: '800', label: 'Extra Bold' },
  { value: '900', label: 'Black' },
];

const TEXT_ALIGN: { value: TextComponent['textAlign']; icon: typeof AlignLeft }[] = [
  { value: 'left', icon: AlignLeft },
  { value: 'center', icon: AlignCenter },
  { value: 'right', icon: AlignRight },
];

const VERTICAL_ALIGN: TextComponent['verticalAlign'][] = ['top', 'center', 'bottom'];

export function TextInputs({ nodeId }: { nodeId: string }) {
  const {
    exists, fontFamily, fontSize, fontWeight, lineHeight, textAlign, verticalAlign,
    setFontFamily, setFontSize, setFontWeight, setLineHeight, setTextAlign, setVerticalAlign,
  } = useText(nodeId);
  if (!exists) return null;

  return (
    <Properties.Section label="Text">
      <Properties.Stack>
        <InputRow>
          <input
            type="text"
            value={fontFamily}
            onChange={(e) => setFontFamily(e.target.value)}
            className="flex-1 min-w-0 text-[11px] text-foreground-secondary bg-transparent border-none focus:outline-none"
          />
        </InputRow>
        <Properties.Grid>
          <ScrubInput label="Size" value={fontSize} onChange={setFontSize} min={1} />
          <Select
            value={String(fontWeight)}
            onChange={(v) => setFontWeight(Number(v))}
            options={WEIGHT_OPTIONS}
          />
        </Properties.Grid>
        <InputRow>
          <input
            type="text"
            value={lineHeight === 'auto' ? 'auto' : lineHeight}
            onChange={(e) => {
              const v = e.target.value;
              setLineHeight(v === 'auto' ? 'auto' : Math.max(0, Number(v)) || 'auto');
            }}
            placeholder="Line height"
            className="flex-1 min-w-0 text-[11px] text-foreground-secondary bg-transparent border-none focus:outline-none"
          />
        </InputRow>
        <div className="flex gap-2 pt-1">
          <div className="flex gap-0.5">
            {TEXT_ALIGN.map(({ value, icon }) => (
              <IconButton
                key={value}
                icon={icon}
                size={14}
                onClick={() => setTextAlign(value)}
                active={textAlign === value}
                className={`!w-7 !h-7 !rounded ${
                  textAlign === value ? '' : '!text-foreground-muted hover:!text-foreground'
                }`}
              />
            ))}
          </div>
          <div className="flex gap-0.5">
            {VERTICAL_ALIGN.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setVerticalAlign(value)}
                className={`h-7 px-1.5 flex items-center justify-center rounded text-[10px] cursor-pointer transition-colors ${
                  verticalAlign === value ? 'bg-primary/10 text-primary' : 'text-foreground-muted hover:text-foreground'
                }`}
                style={verticalAlign !== value ? { background: 'var(--panel-input-bg)' } : undefined}
              >
                {value.charAt(0).toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </Properties.Stack>
    </Properties.Section>
  );
}
