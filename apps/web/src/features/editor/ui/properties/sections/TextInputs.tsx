import { useText } from '../hooks/useText';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { TextAlignButtons } from './TextAlignButtons';

const AUTO_RESIZE_OPTIONS = [
  { value: 'width', label: 'Auto width' },
  { value: 'height', label: 'Auto height' },
  { value: 'fixed', label: 'Fixed' },
];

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

/** Displays font family, size, weight, and line height inputs for a text node. */
export function TextInputs({ nodeId }: { nodeId: string }) {
  const {
    exists, fontFamily, fontSize, fontWeight, lineHeight, textAlign, verticalAlign, autoResize,
    setFontFamily, setFontSize, setFontWeight, setLineHeight, setTextAlign, setVerticalAlign, setAutoResize,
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
        <TextAlignButtons
          textAlign={textAlign}
          verticalAlign={verticalAlign}
          onTextAlignChange={setTextAlign}
          onVerticalAlignChange={setVerticalAlign}
        />
        <Select
          value={autoResize}
          onChange={(v) => setAutoResize(v as 'width' | 'height' | 'fixed')}
          options={AUTO_RESIZE_OPTIONS}
        />
      </Properties.Stack>
    </Properties.Section>
  );
}
