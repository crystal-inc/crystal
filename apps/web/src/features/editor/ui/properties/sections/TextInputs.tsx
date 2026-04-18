import { useMemo } from 'react';
import { useText } from '../hooks/useText';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { TextAlignButtons } from './TextAlignButtons';
import { FontPicker } from '../fonts/FontPicker';
import { FONT_LIST } from '@/features/editor/core/fonts/fontList';
import { useNodeBindings, getBindingForTarget, useDetachOnEdit } from '@/features/variables/shared/hooks';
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

const TEXT_TARGETS: Record<string, BindingTarget> = {
  fontSize: { kind: 'text', field: 'fontSize' },
  fontWeight: { kind: 'text', field: 'fontWeight' },
  lineHeight: { kind: 'text', field: 'lineHeight' },
  letterSpacing: { kind: 'text', field: 'letterSpacing' },
  paragraphSpacing: { kind: 'text', field: 'paragraphSpacing' },
};

/** Displays font family, size, weight, and line height inputs for a text node. */
export function TextInputs({ nodeId }: { nodeId: string }) {
  const {
    exists, fontFamily, fontSize, fontWeight, lineHeight, textAlign, verticalAlign, autoResize,
    letterSpacing, paragraphSpacing, textDecoration, textTransform,
    setFontFamily, setFontSize, setFontWeight, setLineHeight, setTextAlign, setVerticalAlign, setAutoResize,
    setLetterSpacing, setParagraphSpacing, setTextDecoration, setTextTransform,
  } = useText(nodeId);
  const bindings = useNodeBindings(nodeId);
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
          <div className="flex items-center gap-0.5 group">
            <ScrubInput label="Size" value={fontSize} onChange={(v) => { detach(TEXT_TARGETS.fontSize); setFontSize(v); }} min={1} />
            <VariableBindTrigger nodeId={nodeId} target={TEXT_TARGETS.fontSize} binding={getBindingForTarget(bindings, TEXT_TARGETS.fontSize)} />
          </div>
          <Select
            value={String(fontWeight)}
            onChange={(v) => setFontWeight(Number(v))}
            options={weightOptions}
          />
        </Properties.Grid>
        <InputRow className="group">
          <input
            type="text"
            value={lineHeight === 'auto' ? 'auto' : lineHeight}
            onChange={(e) => {
              const v = e.target.value;
              detach(TEXT_TARGETS.lineHeight);
              setLineHeight(v === 'auto' ? 'auto' : Math.max(0, Number(v)) || 'auto');
            }}
            placeholder="Line height"
            className="flex-1 min-w-0 text-[11px] text-foreground-secondary bg-transparent border-none focus:outline-none"
          />
          <VariableBindTrigger nodeId={nodeId} target={TEXT_TARGETS.lineHeight} binding={getBindingForTarget(bindings, TEXT_TARGETS.lineHeight)} />
        </InputRow>
        <TextAlignButtons
          textAlign={textAlign}
          verticalAlign={verticalAlign}
          onTextAlignChange={setTextAlign}
          onVerticalAlignChange={setVerticalAlign}
        />
        <Properties.Grid>
          <div className="flex items-center gap-0.5 group">
            <ScrubInput label="Letter" value={letterSpacing} onChange={(v) => { detach(TEXT_TARGETS.letterSpacing); setLetterSpacing(v); }} />
            <VariableBindTrigger nodeId={nodeId} target={TEXT_TARGETS.letterSpacing} binding={getBindingForTarget(bindings, TEXT_TARGETS.letterSpacing)} />
          </div>
          <div className="flex items-center gap-0.5 group">
            <ScrubInput label="Paragraph" value={paragraphSpacing} onChange={(v) => { detach(TEXT_TARGETS.paragraphSpacing); setParagraphSpacing(v); }} min={0} />
            <VariableBindTrigger nodeId={nodeId} target={TEXT_TARGETS.paragraphSpacing} binding={getBindingForTarget(bindings, TEXT_TARGETS.paragraphSpacing)} />
          </div>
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
