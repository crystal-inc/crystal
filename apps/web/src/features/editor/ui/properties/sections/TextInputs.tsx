import { useMemo } from 'react';
import { useText, type TextFieldValue } from '../hooks/useText';
import { MIXED, isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { TextAlignButtons } from './TextAlignButtons';
import { FontPicker } from '../fonts/FontPicker';
import { FONT_LIST } from '@/features/editor/core/fonts/fontList';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useNodeVariableBindings, useDetachOnEdit } from '@/features/variables/shared/hooks';
import { getBindingForTarget } from '@/features/variables/shared/domain';
import { VariableBindTrigger } from '@/features/variables/shared/components/VariableBindTrigger';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { applyTextMark } from '@/features/editor/core/operations/text/applyTextMark';
import { applyParagraphAttr } from '@/features/editor/core/operations/text/applyParagraphAttr';
import { setTextAlignFromActiveContext } from '@/features/editor/core/operations/interactive/setTextAlignFromActiveContext';
import type { BindingTarget } from '@repo/engine/variables';
import { LineHeightInput } from './text/LineHeightInput';
import { LetterSpacingInput } from './text/LetterSpacingInput';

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

function selectOptions(base: { value: string; label: string }[], isMixedField: boolean) {
  return isMixedField ? [MIXED_OPTION, ...base] : base;
}

const FONT_FAMILY_TARGET: BindingTarget = { kind: 'text', field: 'fontFamily' };
const FONT_SIZE_TARGET: BindingTarget = { kind: 'text', field: 'fontSize' };
const FONT_WEIGHT_TARGET: BindingTarget = { kind: 'text', field: 'fontWeight' };
const LINE_HEIGHT_TARGET: BindingTarget = { kind: 'text', field: 'lineHeight' };
const LETTER_SPACING_TARGET: BindingTarget = { kind: 'text', field: 'letterSpacing' };
const TEXT_DECORATION_TARGET: BindingTarget = { kind: 'text', field: 'textDecoration' };
const PARAGRAPH_SPACING_TARGET: BindingTarget = { kind: 'text', field: 'paragraphSpacing' };
const TEXT_CASE_TARGET: BindingTarget = { kind: 'text', field: 'textCase' };

/**
 * Text section — works for single- and multi-text selections.
 *
 *  - Reads route through `useText(ids)`, which two-level-reduces over PM runs /
 *    paragraphs (within each node) and then over the selection (across nodes).
 *    Every field surfaces as `WithMixed<T>`; UI uses `isMixed(...)` for
 *    placeholder/empty rendering and `valueOrFallback(...)` for the concrete
 *    value passed to inputs.
 *  - Writes fan out to all selected nodes via the canonical mark / paragraph
 *    ops (which accept `nodeIds[]`) and `useEditSelection` for container-field
 *    `updateComponent` calls.
 *  - Variable binding affordances target the first selected id — same
 *    convention as `TransformInputs` (single-node binding picker, multi-node
 *    detach is a known follow-up across the whole property panel).
 */
export function TextInputs({ ids }: { ids: readonly string[] }) {
  const result = useText(ids);
  const firstId = ids[0];
  const bindings = useNodeVariableBindings(firstId ?? '');
  const detach = useDetachOnEdit(firstId ?? '');
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const edit = useEditSelection(ids);

  // Writes inherit the active PM selection range when the user is editing one
  // of the selected text nodes — same `read` semantics surface in the panel,
  // so clicking an input applies to what the panel is showing. When the
  // selection is collapsed or no text node is being edited, writes fan out
  // to the whole fragment of every selected node (engine ops handle the loop).
  const editingNodeId = useEditingStore((s) => s.nodeId);
  const selectionStart = useEditingStore((s) => s.selectionStart);
  const selectionEnd = useEditingStore((s) => s.selectionEnd);
  const writeRange =
    editingNodeId !== null &&
    ids.includes(editingNodeId) &&
    selectionStart !== null &&
    selectionEnd !== null &&
    selectionStart !== selectionEnd
      ? { from: Math.min(selectionStart, selectionEnd), to: Math.max(selectionStart, selectionEnd) }
      : undefined;
  // When the PM editor is open, writes target only the edited node (PM owns
  // the range semantics). Otherwise the panel fans the write out across the
  // full multi-selection.
  const writeIds = writeRange ? [editingNodeId!] : ids;

  const mark = (markName: string, value: unknown) => {
    applyTextMark({ nodeIds: writeIds, markName, value, range: writeRange })
      .catch((e) => console.error('Edit text failed:', e));
  };
  const paragraph = (attrName: string, value: unknown) => {
    applyParagraphAttr({ nodeIds: writeIds, attrName, value, range: writeRange })
      .catch((e) => console.error('Edit text failed:', e));
  };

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

  const fontFamilyValue = isMixed(fontFamily) ? '' : (fontFamily as string) ?? '';

  return (
    <Properties.Section label="Text">
      <Properties.Stack>
        <FontPicker
          value={fontFamilyValue}
          mixed={isMixed(fontFamily)}
          onChange={(v) => {
            detach(FONT_FAMILY_TARGET);
            mark('fontFamily', v);
          }}
        />
        <Properties.Grid>
          <PropertyInput
            nodeId={firstId}
            target={FONT_SIZE_TARGET}
            label="Size"
            value={valueOrFallback<number>(fontSize, 16)}
            onChange={(v) => { detach(FONT_SIZE_TARGET); mark('fontSize', v); }}
            mixed={isMixed(fontSize)}
            min={1}
          />
          <Select
            value={isMixed(fontWeight) ? MIXED_SENTINEL : String(fontWeight)}
            onChange={(v) => {
              if (v === MIXED_SENTINEL) return;
              detach(FONT_WEIGHT_TARGET);
              mark('fontWeight', Number(v));
            }}
            options={isMixed(fontWeight) ? [MIXED_OPTION, ...weightOptions] : weightOptions}
          />
        </Properties.Grid>
        <InputRow className="group">
          <LineHeightInput
            lineHeight={lineHeight}
            onCommit={(next) => {
              detach(LINE_HEIGHT_TARGET);
              mark('lineHeight', next);
            }}
          />
          <VariableBindTrigger nodeId={firstId} target={LINE_HEIGHT_TARGET} binding={getBindingForTarget(bindings, LINE_HEIGHT_TARGET)} />
        </InputRow>
        <TextAlignButtons
          textAlign={textAlign}
          verticalAlign={verticalAlign}
          onTextAlignChange={(v) => {
            setTextAlignFromActiveContext(ids, v).catch((e) => console.error('Edit text failed:', e));
          }}
          onVerticalAlignChange={(v) => {
            edit(EDIT_LABEL.verticalAlign, (id) => updateComponent(id, 'text', { verticalAlign: v }));
          }}
        />
        <Properties.Grid>
          <LetterSpacingInput
            letterSpacing={letterSpacing}
            onCommit={(next) => {
              detach(LETTER_SPACING_TARGET);
              mark('letterSpacing', next);
            }}
          />
          <PropertyInput
            nodeId={firstId}
            target={PARAGRAPH_SPACING_TARGET}
            label="Paragraph"
            value={valueOrFallback<number>(paragraphSpacing, 0)}
            onChange={(v) => { detach(PARAGRAPH_SPACING_TARGET); paragraph('paragraphSpacing', v); }}
            mixed={isMixed(paragraphSpacing)}
            min={0}
          />
        </Properties.Grid>
        <Properties.Grid>
          <Select
            value={selectValue(textDecoration)}
            onChange={(v) => {
              if (v === MIXED_SENTINEL) return;
              detach(TEXT_DECORATION_TARGET);
              mark('textDecoration', v);
            }}
            options={selectOptions(TEXT_DECORATION_OPTIONS, isMixed(textDecoration))}
          />
          <Select
            value={selectValue(textCase)}
            onChange={(v) => {
              if (v === MIXED_SENTINEL) return;
              detach(TEXT_CASE_TARGET);
              mark('textCase', v);
            }}
            options={selectOptions(TEXT_CASE_OPTIONS, isMixed(textCase))}
          />
        </Properties.Grid>
        <Select
          value={selectValue(autoResize)}
          onChange={(v) => {
            if (v === MIXED_SENTINEL) return;
            edit(EDIT_LABEL.autoResize, (id) => updateComponent(id, 'text', { autoResize: v as 'auto-width' | 'auto-height' | 'fixed' }));
          }}
          options={selectOptions(AUTO_RESIZE_OPTIONS, isMixed(autoResize))}
        />
      </Properties.Stack>
    </Properties.Section>
  );
}
