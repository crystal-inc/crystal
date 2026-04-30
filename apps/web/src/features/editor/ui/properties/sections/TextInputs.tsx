import { useMemo } from 'react';
import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';
import { useText } from '../hooks/useText';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { TextAlignButtons } from './TextAlignButtons';
import { FontPicker } from '../fonts/FontPicker';
import { FONT_LIST } from '@/features/editor/core/fonts/fontList';
import { useNodeVariableBindings, useDetachOnEdit } from '@/features/variables/shared/hooks';
import { getBindingForTarget } from '@/features/variables/shared/domain';
import { VariableBindTrigger } from '@/features/variables/shared/components/VariableBindTrigger';
import type { BindingTarget } from '@repo/engine/variables';

const TEXT_DECORATION_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'underline', label: 'Underline' },
  { value: 'strikethrough', label: 'Strikethrough' },
];

const TEXT_TRANSFORM_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'uppercase', label: 'Uppercase' },
  { value: 'lowercase', label: 'Lowercase' },
  { value: 'capitalize', label: 'Capitalize' },
];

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

const LINE_HEIGHT_TARGET: BindingTarget = { kind: 'text', field: 'lineHeight' };

/** Displays font family, size, weight, and line height inputs for a text node. */
export function TextInputs({ nodeId }: { nodeId: string }) {
  const {
    exists, fontFamily, fontSize, fontWeight, lineHeight, textAlign, verticalAlign, autoResize,
    letterSpacing, paragraphSpacing, textDecoration, textTransform,
    setFontFamily, setFontSize, setFontWeight, setLineHeight, setTextAlign, setVerticalAlign, setAutoResize,
    setLetterSpacing, setParagraphSpacing, setTextDecoration, setTextTransform,
  } = useText(nodeId);
  const bindings = useNodeVariableBindings(nodeId);
  const detach = useDetachOnEdit(nodeId);
  const weightOptions = useMemo(() => {
    const entry = FONT_LIST.find((f) => f.family === fontFamily);
    if (!entry) return WEIGHT_OPTIONS;
    return WEIGHT_OPTIONS.filter((w) => entry.weights.includes(Number(w.value)));
  }, [fontFamily]);

  if (!exists) return null;

  return (
    <Properties.Section label="Text">
      <Properties.Stack>
        <FontPicker value={fontFamily} onChange={setFontFamily} />
        <Properties.Grid>
          <PropertyInput
            nodeId={nodeId}
            target={{ kind: 'text', field: 'fontSize' }}
            label="Size"
            value={fontSize}
            onChange={setFontSize}
            min={1}
          />
          <Select
            value={String(fontWeight)}
            onChange={(v) => setFontWeight(Number(v))}
            options={weightOptions}
          />
        </Properties.Grid>
        <InputRow className="group">
          <LineHeightInput
            lineHeight={lineHeight}
            onCommit={(next) => {
              detach(LINE_HEIGHT_TARGET);
              setLineHeight(next);
            }}
          />
          <VariableBindTrigger nodeId={nodeId} target={LINE_HEIGHT_TARGET} binding={getBindingForTarget(bindings, LINE_HEIGHT_TARGET)} />
        </InputRow>
        <TextAlignButtons
          textAlign={textAlign}
          verticalAlign={verticalAlign}
          onTextAlignChange={setTextAlign}
          onVerticalAlignChange={setVerticalAlign}
        />
        <Properties.Grid>
          <PropertyInput
            nodeId={nodeId}
            target={{ kind: 'text', field: 'letterSpacing' }}
            label="Letter"
            value={letterSpacing}
            onChange={setLetterSpacing}
          />
          <PropertyInput
            nodeId={nodeId}
            target={{ kind: 'text', field: 'paragraphSpacing' }}
            label="Paragraph"
            value={paragraphSpacing}
            onChange={setParagraphSpacing}
            min={0}
          />
        </Properties.Grid>
        <Properties.Grid>
          <Select
            value={textDecoration}
            onChange={(v) => setTextDecoration(v as 'none' | 'underline' | 'strikethrough')}
            options={TEXT_DECORATION_OPTIONS}
          />
          <Select
            value={textTransform}
            onChange={(v) => setTextTransform(v as 'none' | 'uppercase' | 'lowercase' | 'capitalize')}
            options={TEXT_TRANSFORM_OPTIONS}
          />
        </Properties.Grid>
        <Select
          value={autoResize}
          onChange={(v) => setAutoResize(v as 'width' | 'height' | 'fixed')}
          options={AUTO_RESIZE_OPTIONS}
        />
      </Properties.Stack>
    </Properties.Section>
  );
}

/** Line-height accepts a non-negative number (px) or the literal `"auto"`.
 *  Parses with a single `useDraftEditor` so transient garbage (`"1."`, `"1.x"`)
 *  doesn't snap the field to "auto" mid-typing — and so binding detach fires
 *  exactly once on commit instead of per keystroke. */
function LineHeightInput({
  lineHeight,
  onCommit,
}: {
  lineHeight: number | 'auto';
  onCommit: (next: number | 'auto') => void;
}) {
  const { bindings } = useDraftEditor<number | 'auto', number | 'auto'>({
    external: lineHeight,
    format: (v) => (v === 'auto' ? 'auto' : String(v)),
    parse: (input): ParseResult<number | 'auto'> => {
      const trimmed = input.trim().toLowerCase();
      if (trimmed === '' || trimmed === 'auto') return { ok: true, value: 'auto' };
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n < 0) return { ok: false, error: `Expected a non-negative number or "auto"` };
      return { ok: true, value: n };
    },
    onCommit,
  });
  return (
    <input
      type="text"
      placeholder="Line height"
      {...bindings}
      className="flex-1 min-w-0 text-[11px] text-foreground-secondary bg-transparent border-none focus:outline-none"
    />
  );
}
