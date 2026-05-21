import { useMemo } from 'react';
import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';
import { useText, MIXED, type TextFieldValue } from '../hooks/useText';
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
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { getActiveTextEditingContext } from '@/features/text-editor/editMode';
import { setTextAlign, type ParagraphAlign } from '@repo/engine/nodes/text/commands';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import type { BindingTarget } from '@repo/engine/variables';
import {
  parseLineHeight,
  formatLineHeight,
  parseLetterSpacing,
  formatLetterSpacing,
  type LineHeightValue,
  type LetterSpacingValue,
} from '@repo/engine/nodes';

const TEXT_DECORATION_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'underline', label: 'Underline' },
  { value: 'strike', label: 'Strikethrough' },
  { value: 'underline-strike', label: 'Underline + Strike' },
];

const TEXT_CASE_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'upper', label: 'Uppercase' },
  { value: 'lower', label: 'Lowercase' },
  { value: 'title', label: 'Title Case' },
  { value: 'small-caps', label: 'Small Caps' },
];

const AUTO_RESIZE_OPTIONS = [
  { value: 'auto-width', label: 'Auto width' },
  { value: 'auto-height', label: 'Auto height' },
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

const MIXED_SENTINEL = '__mixed__';
const MIXED_OPTION = { value: MIXED_SENTINEL, label: 'Mixed' };

function selectValue<T extends string>(field: TextFieldValue<T>): string {
  return field === MIXED ? MIXED_SENTINEL : (field as string);
}

function selectOptions(base: { value: string; label: string }[], isMixed: boolean) {
  return isMixed ? [MIXED_OPTION, ...base] : base;
}

const FONT_FAMILY_TARGET: BindingTarget = { kind: 'text', field: 'fontFamily' };
const FONT_SIZE_TARGET: BindingTarget = { kind: 'text', field: 'fontSize' };
const FONT_WEIGHT_TARGET: BindingTarget = { kind: 'text', field: 'fontWeight' };
const LINE_HEIGHT_TARGET: BindingTarget = { kind: 'text', field: 'lineHeight' };
const LETTER_SPACING_TARGET: BindingTarget = { kind: 'text', field: 'letterSpacing' };
const TEXT_DECORATION_TARGET: BindingTarget = { kind: 'text', field: 'textDecoration' };
const PARAGRAPH_SPACING_TARGET: BindingTarget = { kind: 'text', field: 'paragraphSpacing' };
const TEXT_CASE_TARGET: BindingTarget = { kind: 'text', field: 'textCase' };

/** Displays font family, size, weight, and line height inputs for a text node. */
export function TextInputs({ nodeId }: { nodeId: string }) {
  const result = useText(nodeId);
  const bindings = useNodeVariableBindings(nodeId);
  const detach = useDetachOnEdit(nodeId);
  const applyTextMark = useSceneStore((s) => s.applyTextMark);
  const applyParagraphAttr = useSceneStore((s) => s.applyParagraphAttr);
  const updateComponent = useSceneStore((s) => s.updateComponent);

  const fontFamily = result?.fontFamily;
  const weightOptions = useMemo(() => {
    const family = fontFamily === MIXED || fontFamily == null ? null : fontFamily;
    if (!family) return WEIGHT_OPTIONS;
    const entry = FONT_LIST.find((f) => f.family === family);
    if (!entry) return WEIGHT_OPTIONS;
    return WEIGHT_OPTIONS.filter((w) => entry.weights.includes(Number(w.value)));
  }, [fontFamily]);

  if (!result) return null;

  const {
    autoResize, verticalAlign, fontSize, fontWeight,
    lineHeight, textAlign, letterSpacing, paragraphSpacing,
    textDecoration, textCase,
  } = result;

  const fontFamilyValue = fontFamily === MIXED ? '' : (fontFamily as string) ?? '';

  return (
    <Properties.Section label="Text">
      <Properties.Stack>
        <FontPicker
          value={fontFamilyValue}
          onChange={(v) => {
            detach(FONT_FAMILY_TARGET);
            applyTextMark(nodeId, 'fontFamily', v);
          }}
        />
        <Properties.Grid>
          {fontSize === MIXED ? (
            <MixedNumberInput label="Size" onCommit={(v) => { detach(FONT_SIZE_TARGET); applyTextMark(nodeId, 'fontSize', v); }} />
          ) : (
            <PropertyInput
              nodeId={nodeId}
              target={FONT_SIZE_TARGET}
              label="Size"
              value={fontSize}
              onChange={(v) => { detach(FONT_SIZE_TARGET); applyTextMark(nodeId, 'fontSize', v); }}
              min={1}
            />
          )}
          <Select
            value={fontWeight === MIXED ? MIXED_SENTINEL : String(fontWeight)}
            onChange={(v) => {
              if (v === MIXED_SENTINEL) return;
              detach(FONT_WEIGHT_TARGET);
              applyTextMark(nodeId, 'fontWeight', Number(v));
            }}
            options={fontWeight === MIXED ? [MIXED_OPTION, ...weightOptions] : weightOptions}
          />
        </Properties.Grid>
        <InputRow className="group">
          <LineHeightInput
            lineHeight={lineHeight}
            onCommit={(next) => {
              detach(LINE_HEIGHT_TARGET);
              applyTextMark(nodeId, 'lineHeight', next);
            }}
          />
          <VariableBindTrigger nodeId={nodeId} target={LINE_HEIGHT_TARGET} binding={getBindingForTarget(bindings, LINE_HEIGHT_TARGET)} />
        </InputRow>
        <TextAlignButtons
          textAlign={textAlign}
          verticalAlign={verticalAlign}
          onTextAlignChange={(v) => {
            // Shared primitive between the keymap (Cmd+L/E/R/Shift+J) and this
            // button: when the user is actively editing the text node, route
            // through `setTextAlign` against the live PM view + Y fragment so
            // the panel applies only to selected paragraphs (same range
            // semantics as the shortcut). When not editing, fall back to the
            // store action that fans out to all paragraphs.
            const ctx = getActiveTextEditingContext();
            if (ctx && ctx.view.state.doc.nodeSize > 0) {
              const doc = getCurrentDoc();
              if (doc) {
                doc.atomic('Edit text', () => {
                  setTextAlign(() => ctx.fragment, v as ParagraphAlign)(
                    ctx.view.state,
                    ctx.view.dispatch,
                  );
                }).catch((e) => console.error('Edit text failed:', e));
                return;
              }
            }
            applyParagraphAttr(nodeId, 'textAlign', v);
          }}
          onVerticalAlignChange={(v) => {
            updateComponent(nodeId, 'text', { verticalAlign: v });
          }}
        />
        <Properties.Grid>
          <LetterSpacingInput
            letterSpacing={letterSpacing}
            onCommit={(next) => {
              detach(LETTER_SPACING_TARGET);
              applyTextMark(nodeId, 'letterSpacing', next);
            }}
          />
          {paragraphSpacing === MIXED ? (
            <MixedNumberInput label="Paragraph" onCommit={(v) => { detach(PARAGRAPH_SPACING_TARGET); applyParagraphAttr(nodeId, 'paragraphSpacing', v); }} />
          ) : (
            <PropertyInput
              nodeId={nodeId}
              target={PARAGRAPH_SPACING_TARGET}
              label="Paragraph"
              value={paragraphSpacing}
              onChange={(v) => { detach(PARAGRAPH_SPACING_TARGET); applyParagraphAttr(nodeId, 'paragraphSpacing', v); }}
              min={0}
            />
          )}
        </Properties.Grid>
        <Properties.Grid>
          <Select
            value={selectValue(textDecoration)}
            onChange={(v) => {
              if (v === MIXED_SENTINEL) return;
              detach(TEXT_DECORATION_TARGET);
              applyTextMark(nodeId, 'textDecoration', v);
            }}
            options={selectOptions(TEXT_DECORATION_OPTIONS, textDecoration === MIXED)}
          />
          <Select
            value={selectValue(textCase)}
            onChange={(v) => {
              if (v === MIXED_SENTINEL) return;
              detach(TEXT_CASE_TARGET);
              applyTextMark(nodeId, 'textCase', v);
            }}
            options={selectOptions(TEXT_CASE_OPTIONS, textCase === MIXED)}
          />
        </Properties.Grid>
        <Select
          value={autoResize}
          onChange={(v) => updateComponent(nodeId, 'text', { autoResize: v as 'auto-width' | 'auto-height' | 'fixed' })}
          options={AUTO_RESIZE_OPTIONS}
        />
      </Properties.Stack>
    </Properties.Section>
  );
}

/** Minimal numeric input rendered when a run-level field is MIXED.
 *  Shows a placeholder; committing calls the provided setter. */
function MixedNumberInput({
  label,
  onCommit,
}: {
  label: string;
  onCommit: (v: number) => void;
}) {
  return (
    <div
      className="h-7 rounded-md px-2 flex items-center gap-1 text-[11px] text-foreground-secondary"
      style={{ background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }}
    >
      {label && <span className="text-foreground-muted shrink-0">{label}</span>}
      <input
        type="text"
        placeholder="Mixed"
        className="flex-1 min-w-0 bg-transparent border-none focus:outline-none text-right"
        onBlur={(e) => {
          const n = parseFloat(e.target.value);
          if (Number.isFinite(n)) onCommit(n);
          e.target.value = '';
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const n = parseFloat(e.currentTarget.value);
            if (Number.isFinite(n)) onCommit(n);
            e.currentTarget.value = '';
            e.currentTarget.blur();
          }
          if (e.key === 'Escape') {
            e.currentTarget.value = '';
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

/** Line-height accepts a non-negative number (px), `<n>%` (percent), or the
 *  literal `"auto"`. Parses with a single `useDraftEditor` so transient garbage
 *  (`"1."`, `"1.x"`) doesn't snap the field mid-typing — and so binding detach
 *  fires exactly once on commit instead of per keystroke. When lineHeight is
 *  MIXED, treats it as auto and lets the placeholder carry intent. */
function LineHeightInput({
  lineHeight,
  onCommit,
}: {
  lineHeight: TextFieldValue<LineHeightValue>;
  onCommit: (next: LineHeightValue) => void;
}) {
  const isMixed = lineHeight === MIXED;
  const externalValue: LineHeightValue = isMixed ? { unit: 'auto' } : lineHeight;

  const { bindings } = useDraftEditor<LineHeightValue, LineHeightValue>({
    external: externalValue,
    format: (v) => (isMixed ? '' : formatLineHeight(v)),
    parse: (input): ParseResult<LineHeightValue> => {
      const parsed = parseLineHeight(input);
      if (parsed === null) {
        return { ok: false, error: 'Expected a non-negative number, "<n>%", or "auto"' };
      }
      return { ok: true, value: parsed };
    },
    onCommit,
  });
  return (
    <input
      type="text"
      placeholder={isMixed ? 'Mixed' : 'Line height'}
      {...bindings}
      className="flex-1 min-w-0 text-[11px] text-foreground-secondary bg-transparent border-none focus:outline-none"
    />
  );
}

/** Letter-spacing accepts a number (px, negative allowed) or `<n>%` (percent,
 *  negative allowed). Empty input commits as `0 px`. MIXED displays empty
 *  string with "Mixed" placeholder. */
function LetterSpacingInput({
  letterSpacing,
  onCommit,
}: {
  letterSpacing: TextFieldValue<LetterSpacingValue>;
  onCommit: (next: LetterSpacingValue) => void;
}) {
  const isMixed = letterSpacing === MIXED;
  const externalValue: LetterSpacingValue = isMixed
    ? { unit: 'px', value: 0 }
    : letterSpacing;

  const { bindings } = useDraftEditor<LetterSpacingValue, LetterSpacingValue>({
    external: externalValue,
    format: (v) => (isMixed ? '' : formatLetterSpacing(v)),
    parse: (input): ParseResult<LetterSpacingValue> => {
      const parsed = parseLetterSpacing(input);
      if (parsed === null) {
        return { ok: false, error: 'Expected a number or "<n>%"' };
      }
      return { ok: true, value: parsed };
    },
    onCommit,
  });

  return (
    <div
      className="h-7 rounded-md px-2 flex items-center gap-1 text-[11px] text-foreground-secondary"
      style={{ background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }}
    >
      <span className="text-foreground-muted shrink-0">Letter</span>
      <input
        type="text"
        placeholder={isMixed ? 'Mixed' : ''}
        {...bindings}
        className="flex-1 min-w-0 bg-transparent border-none focus:outline-none text-right"
      />
    </div>
  );
}
