import { submitWorkspaceCommand } from '@/features/editor/core/workspace/workspaceActions';
import { useWorkspaceSceneContext } from '@/features/editor/core/hooks/useWorkspaceSceneContext';
import { useMemo, useState, type ReactNode } from 'react';
import {
  Settings2,
  Minus,
  Underline as UnderlineIcon,
  Strikethrough,
  List,
  ListOrdered,
} from '@repo/ui-kit/icons';
import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { useText, type TextFieldValue } from '../hooks/useText';
import {
  MIXED,
  isMixed,
  valueOrFallback,
  type WithMixed,
} from '@/features/editor/core/utils/mixed';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { Select } from '@repo/ui-kit/inputs/Select';
import { TextAlignButtons } from './TextAlignButtons';
import { FontPicker } from '../fonts/FontPicker';
import { FONT_LIST } from '@/features/editor/core/fonts/fontList';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import {
  useDetachOnEdit,
  useNodeValueSources,
} from '@/features/editor/core/values/hooks';
import { getSharedFontLoader } from '@/features/editor/core/fonts/bootstrapWebFonts';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useTextEditScope } from '@/features/editor/core/text/editScope';
import {
  applyMarkAtScope,
  applyParagraphAttrAtScope,
  applyListKindAtScope,
} from '@/features/editor/core/text/applyTextEdit';
import {
  MAX_TEXT_LINES,
  normalizeTextMaxLines,
  type ListKind,
} from '@repo/engine/nodes';
import type { BindingTarget, TokenValue } from '@repo/engine/tokens';
import {
  createTokenTypeForTarget,
  typographyOverrides,
  typographyTokenValue,
  type TypographyTextField,
} from '@/features/editor/core/values/binding';
import { LineHeightInput } from './text/LineHeightInput';
import { LetterSpacingInput } from './text/LetterSpacingInput';
import { useTextMarkNumberEditBinding } from '@/features/editor/core/workspace/useTextMarkNumberEditBinding';
import { createSetPropertyIntent } from '@repo/engine/operations';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PROPERTY_TARGET } from '../propertyTargets';
import { StandaloneTokenSlot } from '@/features/editor/ui/values/binding/StandaloneTokenSlot';
import { CompositeTokenSlot } from '@/features/editor/ui/values/binding/CompositeTokenSlot';
import { StyleOverrideDot } from '@/features/editor/ui/values/binding/StyleOverrideDot';
import { useCompositeTokenBinding } from '@/features/editor/ui/values/binding/useCompositeTokenBinding';

interface ToggleOption<T extends string> {
  value: T;
  title: string;
  render: ReactNode;
}

const DECORATION_OPTIONS: ToggleOption<string>[] = [
  { value: 'none', title: 'None', render: <Minus size={12} /> },
  {
    value: 'underline',
    title: 'Underline',
    render: <UnderlineIcon size={12} />,
  },
  {
    value: 'strike',
    title: 'Strikethrough',
    render: <Strikethrough size={12} />,
  },
  // Combined value — built from underline + strike via inline CSS since lucide
  // has no single-glyph icon for the composite.
  {
    value: 'underline-strike',
    title: 'Underline + Strike',
    render: (
      <span className='underline [text-decoration:underline_line-through] text-caption leading-none'>
        U
      </span>
    ),
  },
];

const CASE_OPTIONS: ToggleOption<string>[] = [
  { value: 'none', title: 'None', render: <Minus size={12} /> },
  { value: 'upper', title: 'Uppercase', render: 'AG' },
  { value: 'lower', title: 'Lowercase', render: 'ag' },
  { value: 'title', title: 'Title Case', render: 'Ag' },
  {
    value: 'small-caps',
    title: 'Small Caps',
    render: (
      <span className='lowercase'>
        A<span className='text-caption'>G</span>
      </span>
    ),
  },
];

const TRUNCATE_OPTIONS: ToggleOption<string>[] = [
  { value: 'none', title: 'No truncation', render: <Minus size={12} /> },
  { value: 'ending', title: 'Truncate with ellipsis', render: 'A…' },
];

const AUTO_RESIZE_OPTIONS = [
  { value: 'auto-width', label: 'Auto width' },
  { value: 'auto-height', label: 'Auto height' },
  { value: 'auto-both', label: 'Auto width & height' },
  { value: 'fixed', label: 'Fixed size' },
];

const LIST_STYLE_OPTIONS: ToggleOption<ListKind>[] = [
  { value: 'none', title: 'No list', render: <Minus size={12} /> },
  { value: 'bullet', title: 'Bullet list', render: <List size={12} /> },
  {
    value: 'ordered',
    title: 'Ordered list',
    render: <ListOrdered size={12} />,
  },
];

/**
 * Inline button-group cell for a `Properties.Row`. Renders each option as a
 * compact panel-input button; the option matching `value` (or every option,
 * if MIXED) renders un-active so multi-selection doesn't visually pick one.
 */
function ToggleGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ToggleOption<T>[];
  value: TextFieldValue<T>;
  onChange: (v: T) => void;
}) {
  const active = value === MIXED ? null : value;
  return (
    <div role='group' aria-label={label} className='flex gap-0.5'>
      {options.map((o) => {
        const isActive = active === o.value;
        return (
          <button
            key={o.value}
            type='button'
            title={o.title}
            aria-label={`${label}: ${o.title}`}
            aria-pressed={isActive}
            value={isActive ? 'selected' : 'not-selected'}
            onClick={() => onChange(o.value)}
            className={`h-7 min-w-7 px-1.5 flex items-center justify-center rounded text-caption cursor-pointer transition-colors ${
              isActive
                ? 'bg-primary/10 text-primary'
                : 'text-foreground-muted hover:text-foreground'
            }`}
            style={
              !isActive ? { background: 'var(--panel-input-bg)' } : undefined
            }
          >
            {o.render}
          </button>
        );
      })}
    </div>
  );
}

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

const FONT_FAMILY_TARGET: BindingTarget = { kind: 'text', field: 'fontFamily' };
const FONT_SIZE_TARGET: BindingTarget = { kind: 'text', field: 'fontSize' };
const FONT_WEIGHT_TARGET: BindingTarget = { kind: 'text', field: 'fontWeight' };
const LINE_HEIGHT_TARGET: BindingTarget = { kind: 'text', field: 'lineHeight' };
const LETTER_SPACING_TARGET: BindingTarget = {
  kind: 'text',
  field: 'letterSpacing',
};
const TEXT_DECORATION_TARGET: BindingTarget = {
  kind: 'text',
  field: 'textDecoration',
};
const PARAGRAPH_SPACING_TARGET: BindingTarget = {
  kind: 'text',
  field: 'paragraphSpacing',
};
const TEXT_CASE_TARGET: BindingTarget = { kind: 'text', field: 'textCase' };

/** A select / toggle field's value as a Token value of the field's type. */
function textTokenValue(
  target: BindingTarget,
  value: WithMixed<string | number> | undefined,
): TokenValue | null {
  const type = createTokenTypeForTarget(target);
  return type === null || value === undefined || isMixed(value)
    ? null
    : ({ type, source: String(value) } as TokenValue);
}

const NO_OVERRIDES: ReadonlySet<TypographyTextField> = new Set();

const TEXT_MARK_PROPERTY = {
  fontFamily: PROPERTY_TARGET.text.fontFamily,
  fontSize: PROPERTY_TARGET.text.fontSize,
  fontWeight: PROPERTY_TARGET.text.fontWeight,
  lineHeight: PROPERTY_TARGET.text.lineHeight,
  letterSpacing: PROPERTY_TARGET.text.letterSpacing,
  paragraphSpacing: PROPERTY_TARGET.text.paragraphSpacing,
  textDecoration: PROPERTY_TARGET.text.textDecoration,
  textCase: PROPERTY_TARGET.text.textCase,
} as const;

const TEXT_PARAGRAPH_PROPERTY = {
  textAlign: PROPERTY_TARGET.text.textAlign,
  paragraphSpacing: PROPERTY_TARGET.text.paragraphSpacing,
} as const;

/**
 * Text section — works for single- and multi-text selections.
 *
 *  - Reads route through `useText(ids)`, which two-level-reduces over PM runs /
 *    paragraphs (within each node) and then over the selection (across nodes).
 *    Every field surfaces as `WithMixed<T>`; UI uses `isMixed(...)` for
 *    placeholder/empty rendering and `valueOrFallback(...)` for the concrete
 *    value passed to inputs.
 *  - Writes fan out to all selected nodes via the canonical mark / paragraph
 *    ops (which accept `nodeIds[]`) and semantic intents for container fields.
 *  - Token binding affordances target the first selected id — same
 *    convention as `TransformInputs` (single-node binding picker, multi-node
 *    detach is a known follow-up across the whole property panel).
 */
export function TextInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const result = useText(selection.targets);
  const ids = selection.nodeIds;
  const firstId = selection.bindingNodeId;
  // A range / cursor edit cannot carry a `clear-binding` intent, so it
  // unbinds first as its own action and writes once that succeeded.
  const detachOnEdit = useDetachOnEdit(firstId ?? '');
  const detachThen = (binding: BindingTarget, write: () => void) => {
    const unbinding = detachOnEdit(binding);
    if (unbinding) void unbinding.then((ok) => ok && write());
    else write();
  };
  const edit = useEditSelection(selection.targets);
  // Less-frequently-touched fields (paragraph spacing, decoration, case,
  // auto-resize) collapse behind the section-header toggle so the default
  // view stays focused on the most-edited typography knobs.
  const [showAdvanced, setShowAdvanced] = useState(false);

  // One scope drives both the panel's reads (via `useText` internally) and
  // its writes — see `TextEditScope` for the three cases. Whole / range /
  // cursor each have a coherent mark / paragraph-attr / list-kind behavior,
  // dispatched through `apply*AtScope`.
  const scene = useWorkspaceSceneContext();
  const submitText = <Result,>(command: () => Promise<Result>) =>
    scene ? submitWorkspaceCommand(scene.doc, command) : command();
  const scope = useTextEditScope(ids);

  // Editing a bound field replaces its Token with the typed value. In the
  // whole-text scope the unbind rides in the same edit batch, so the edit is
  // one undo entry.
  const mark = (
    markName: keyof typeof TEXT_MARK_PROPERTY,
    value: unknown,
    binding: BindingTarget,
  ) => {
    if (scope.kind === 'whole') {
      edit('Edit text', ({ target }) => [
        createSetPropertyIntent(
          target,
          TEXT_MARK_PROPERTY[markName],
          value as never,
        ),
        { kind: 'clear-binding', target, binding },
      ]);
      return;
    }
    detachThen(binding, () => {
      submitText(() =>
        applyMarkAtScope(scope, ids, markName, value, undefined, scene),
      ).catch((e) => console.error('Edit text failed:', e));
    });
  };
  const fontSizeEdit = useTextMarkNumberEditBinding({
    nodeIds: ids,
    scope,
    markName: 'fontSize',
    target: FONT_SIZE_TARGET,
    label: EDIT_LABEL.fontSize,
  });
  const fontSizeEditBinding =
    ids.length === selection.targets.length ? fontSizeEdit : undefined;
  const paragraph = (
    attrName: keyof typeof TEXT_PARAGRAPH_PROPERTY,
    value: unknown,
    binding?: BindingTarget,
  ) => {
    if (scope.kind === 'whole') {
      edit(EDIT_LABEL[attrName], ({ target }) => [
        createSetPropertyIntent(
          target,
          TEXT_PARAGRAPH_PROPERTY[attrName],
          value as never,
        ),
        ...(binding
          ? [{ kind: 'clear-binding' as const, target, binding }]
          : []),
      ]);
      return;
    }
    const write = () => {
      submitText(() =>
        applyParagraphAttrAtScope(scope, ids, attrName, value, scene),
      ).catch((e) => console.error('Edit text failed:', e));
    };
    if (binding) detachThen(binding, write);
    else write();
  };
  const list = (kind: ListKind) => {
    if (scope.kind === 'whole') {
      edit(EDIT_LABEL.listStyle, ({ target }) =>
        createSetPropertyIntent(target, PROPERTY_TARGET.text.listStyle, kind),
      );
      return;
    }
    submitText(() => applyListKindAtScope(scope, ids, kind, scene)).catch((e) =>
      console.error('Edit text failed:', e),
    );
  };

  // Canvas-side font load — fired alongside any mark mutation that changes
  // the active (family, weight, italic) tuple. Without this kick the run
  // mark mutation lands instantly but the new font is not in the font registry
  // yet, so the run paints blank until
  // something else triggers a font load (hover-intent on another picker
  // row, doc reopen, …). Italic is hardcoded false because the panel
  // doesn't expose a fontStyle toggle today — when one ships, plumb the
  // current italic state in here too.
  const ensureCanvasFont = (family: string, weight: number) => {
    getSharedFontLoader()
      .ensureFontLoaded(family, weight, false)
      .catch(() => {
        // Loader marks 'failed' internally — UI surfacing is a separate
        // concern; silently swallow to avoid unhandled rejection noise.
      });
  };

  const fontFamily = result?.fontFamily;
  const weightOptions = useMemo(() => {
    const family =
      fontFamily === MIXED || fontFamily == null ? null : fontFamily;
    if (!family) return WEIGHT_OPTIONS;
    const entry = FONT_LIST.find((f) => f.family === family);
    if (!entry) return WEIGHT_OPTIONS;
    return WEIGHT_OPTIONS.filter((w) =>
      entry.weights.includes(Number(w.value)),
    );
  }, [fontFamily]);

  // Spec §5.3: the Text section binds a whole Typography Token. Each part it
  // defines keeps showing its value; a part edited away is an override.
  const style = useCompositeTokenBinding({
    nodeId: firstId,
    property: 'text.typography',
    currentValue: result ? typographyTokenValue(result) : null,
  });
  const valueSources = useNodeValueSources(firstId ?? '');
  const overrides =
    style.boundPath === null
      ? NO_OVERRIDES
      : typographyOverrides(valueSources, style.definedParts);
  const overrideDot = (field: TypographyTextField, fieldLabel: string) =>
    style.boundPath !== null && overrides.has(field) ? (
      <StyleOverrideDot
        fieldLabel={fieldLabel}
        stylePath={style.boundPath}
        onReset={style.reset}
      />
    ) : null;

  if (!result) return null;

  const {
    verticalAlign,
    fontSize,
    fontWeight,
    lineHeight,
    textAlign,
    letterSpacing,
    paragraphSpacing,
    textDecoration,
    textCase,
    textTruncation,
    autoResize,
    maxLines,
    listStyle,
  } = result;

  const fontFamilyValue = isMixed(fontFamily)
    ? ''
    : ((fontFamily as string) ?? '');

  return (
    <Properties.Section
      label='Text'
      action={
        <div className='flex items-center gap-1'>
          {firstId ? (
            <CompositeTokenSlot binding={style} name='Text style' />
          ) : null}
          <ToolIconButton
            icon={<Settings2 size={12} />}
            active={showAdvanced}
            showIndicator={false}
            aria-label={
              showAdvanced
                ? 'Hide advanced text options'
                : 'Show advanced text options'
            }
            aria-pressed={showAdvanced}
            title={
              showAdvanced
                ? 'Hide advanced text options'
                : 'Show advanced text options'
            }
            className='h-5 w-5 rounded-md'
            onClick={() => setShowAdvanced((v) => !v)}
          />
        </div>
      }
    >
      <Properties.Stack>
        <Properties.Field>
          <div className='group group/field relative flex min-w-0 items-center gap-1'>
            <div className='min-w-0 flex-1'>
              <FontPicker
                value={fontFamilyValue}
                mixed={isMixed(fontFamily)}
                onChange={(v) => {
                  const weight = isMixed(fontWeight) ? 400 : Number(fontWeight);
                  mark('fontFamily', v, FONT_FAMILY_TARGET);
                  // Preload the (new family, current weight) tuple — MIXED weight
                  // falls back to 400 because there's no single tuple to preload;
                  // the per-weight load fires when the user touches that select.
                  ensureCanvasFont(v, weight);
                }}
              />
            </div>
            {firstId && (
              <StandaloneTokenSlot
                nodeId={firstId}
                target={FONT_FAMILY_TARGET}
                fieldLabel='Font family'
                currentValue={textTokenValue(FONT_FAMILY_TARGET, fontFamily)}
                placement='inline'
              />
            )}
            {overrideDot('fontFamily', 'Font family')}
          </div>
        </Properties.Field>
        <Properties.Field>
          <Properties.Grid>
            <div className='group group/field relative flex min-w-0 items-center gap-1'>
              <Select
                aria-label='Font weight'
                value={
                  isMixed(fontWeight) ? MIXED_SENTINEL : String(fontWeight)
                }
                onChange={(v) => {
                  if (v === MIXED_SENTINEL) return;
                  mark('fontWeight', Number(v), FONT_WEIGHT_TARGET);
                  if (!isMixed(fontFamily) && typeof fontFamily === 'string') {
                    ensureCanvasFont(fontFamily, Number(v));
                  }
                }}
                options={
                  isMixed(fontWeight)
                    ? [MIXED_OPTION, ...weightOptions]
                    : weightOptions
                }
              />
              {firstId && (
                <StandaloneTokenSlot
                  nodeId={firstId}
                  target={FONT_WEIGHT_TARGET}
                  fieldLabel='Font weight'
                  currentValue={textTokenValue(FONT_WEIGHT_TARGET, fontWeight)}
                  placement='inline'
                />
              )}
              {overrideDot('fontWeight', 'Font weight')}
            </div>
            <div className='relative min-w-0'>
              <PropertyInput
                nodeId={firstId}
                target={FONT_SIZE_TARGET}
                label='Size'
                value={valueOrFallback<number>(fontSize, 16)}
                onChange={(v) => {
                  mark('fontSize', v, FONT_SIZE_TARGET);
                }}
                editBinding={fontSizeEditBinding}
                mixed={isMixed(fontSize)}
                min={1}
                precision={2}
              />
              {overrideDot('fontSize', 'Size')}
            </div>
          </Properties.Grid>
        </Properties.Field>
        <Properties.Field>
          <Properties.Grid>
            <div className='relative min-w-0'>
              <LineHeightInput
                lineHeight={lineHeight}
                onCommit={(next) => {
                  mark('lineHeight', next, LINE_HEIGHT_TARGET);
                }}
                nodeId={firstId}
                target={LINE_HEIGHT_TARGET}
              />
              {overrideDot('lineHeight', 'Line height')}
            </div>
            <div className='relative min-w-0'>
              <LetterSpacingInput
                letterSpacing={letterSpacing}
                onCommit={(next) => {
                  mark('letterSpacing', next, LETTER_SPACING_TARGET);
                }}
                nodeId={firstId}
                target={LETTER_SPACING_TARGET}
              />
              {overrideDot('letterSpacing', 'Letter spacing')}
            </div>
          </Properties.Grid>
        </Properties.Field>
        <Properties.Field>
          <TextAlignButtons
            textAlign={textAlign}
            verticalAlign={verticalAlign}
            onTextAlignChange={(v) => paragraph('textAlign', v)}
            onVerticalAlignChange={(v) => {
              edit('Edit vertical alignment', ({ target }) =>
                createSetPropertyIntent(
                  target,
                  PROPERTY_TARGET.text.verticalAlign,
                  v,
                ),
              );
            }}
          />
        </Properties.Field>
        {showAdvanced && (
          <>
            <Properties.Field>
              <div className='group/field'>
                <Properties.Row
                  label={
                    <span className='relative flex items-center'>
                      Decoration
                      <StandaloneTokenSlot
                        nodeId={firstId}
                        target={TEXT_DECORATION_TARGET}
                        fieldLabel='Text decoration'
                        currentValue={textTokenValue(
                          TEXT_DECORATION_TARGET,
                          textDecoration,
                        )}
                        placement='after'
                      />
                    </span>
                  }
                >
                  <div className='group flex min-w-0 flex-1 items-center gap-1'>
                    <ToggleGroup
                      label='Decoration'
                      options={DECORATION_OPTIONS}
                      value={textDecoration}
                      onChange={(v) => {
                        mark('textDecoration', v, TEXT_DECORATION_TARGET);
                      }}
                    />
                  </div>
                </Properties.Row>
              </div>
            </Properties.Field>
            <Properties.Field>
              <div className='group/field'>
                <Properties.Row
                  label={
                    <span className='relative flex items-center'>
                      Case
                      <StandaloneTokenSlot
                        nodeId={firstId}
                        target={TEXT_CASE_TARGET}
                        fieldLabel='Text case'
                        currentValue={textTokenValue(
                          TEXT_CASE_TARGET,
                          textCase,
                        )}
                        placement='after'
                      />
                    </span>
                  }
                >
                  <div className='group flex min-w-0 flex-1 items-center gap-1'>
                    <ToggleGroup
                      label='Case'
                      options={CASE_OPTIONS}
                      value={textCase}
                      onChange={(v) => {
                        mark('textCase', v, TEXT_CASE_TARGET);
                      }}
                    />
                  </div>
                </Properties.Row>
              </div>
            </Properties.Field>
            <Properties.Divider />
            <Properties.Field>
              <Properties.Row label='Text resize'>
                <div className='min-w-0 flex-1'>
                  <Select
                    aria-label='Text resize'
                    value={isMixed(autoResize) ? MIXED_SENTINEL : autoResize}
                    onChange={(value) => {
                      if (value === MIXED_SENTINEL) return;
                      edit(EDIT_LABEL.autoResize, ({ target }) =>
                        createSetPropertyIntent(
                          target,
                          PROPERTY_TARGET.text.autoResize,
                          value as
                            | 'fixed'
                            | 'auto-height'
                            | 'auto-width'
                            | 'auto-both',
                        ),
                      );
                    }}
                    options={
                      isMixed(autoResize)
                        ? [MIXED_OPTION, ...AUTO_RESIZE_OPTIONS]
                        : AUTO_RESIZE_OPTIONS
                    }
                  />
                </div>
              </Properties.Row>
            </Properties.Field>
            <Properties.Field>
              <Properties.Row label='List style'>
                <ToggleGroup
                  label='List style'
                  options={LIST_STYLE_OPTIONS}
                  value={listStyle}
                  onChange={(v) => list(v)}
                />
              </Properties.Row>
            </Properties.Field>
            <Properties.Field>
              <Properties.Row label='Paragraph spacing'>
                <div className='w-24'>
                  <PropertyInput
                    nodeId={firstId}
                    target={PARAGRAPH_SPACING_TARGET}
                    value={valueOrFallback<number>(paragraphSpacing, 0)}
                    ariaLabel='Paragraph spacing'
                    onChange={(v) => {
                      paragraph(
                        'paragraphSpacing',
                        v,
                        PARAGRAPH_SPACING_TARGET,
                      );
                    }}
                    mixed={isMixed(paragraphSpacing)}
                    min={0}
                  />
                </div>
              </Properties.Row>
            </Properties.Field>
            <Properties.Field>
              <Properties.Row label='Truncate text'>
                <ToggleGroup
                  label='Truncate text'
                  options={TRUNCATE_OPTIONS}
                  value={textTruncation}
                  onChange={(v) =>
                    edit(EDIT_LABEL.textTruncation, ({ target }) =>
                      createSetPropertyIntent(
                        target,
                        PROPERTY_TARGET.text.textTruncation,
                        v as 'none' | 'ending',
                      ),
                    )
                  }
                />
              </Properties.Row>
            </Properties.Field>
            {textTruncation === 'ending' && autoResize === 'auto-height' && (
              <Properties.Field>
                <Properties.Row label='Max lines'>
                  <MaxLinesInput
                    value={isMixed(maxLines) ? null : maxLines}
                    mixed={isMixed(maxLines)}
                    onCommit={(value) =>
                      edit(EDIT_LABEL.maxLines, ({ target }) =>
                        createSetPropertyIntent(
                          target,
                          PROPERTY_TARGET.text.maxLines,
                          value,
                        ),
                      )
                    }
                  />
                </Properties.Row>
              </Properties.Field>
            )}
          </>
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}

function MaxLinesInput({
  value,
  mixed,
  onCommit,
}: {
  value: number | null;
  mixed: boolean;
  onCommit: (value: number | null) => void;
}) {
  const { bindings } = useDraftEditor<number | null, number | null>({
    external: value,
    format: (current) => (current === null ? '' : String(current)),
    parse: (input) => {
      const trimmed = input.trim();
      if (trimmed === '') return { ok: true, value: null };
      const parsed = Number(trimmed);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return { ok: false, error: 'Enter a positive whole number' };
      }
      const normalized = normalizeTextMaxLines(parsed);
      if (normalized !== parsed) {
        return {
          ok: false,
          error: `Enter a value no greater than ${MAX_TEXT_LINES}`,
        };
      }
      return { ok: true, value: normalized };
    },
    onCommit,
  });

  return (
    <div className='w-24'>
      <input
        {...bindings}
        type='number'
        aria-label='Max lines'
        min={1}
        max={MAX_TEXT_LINES}
        step={1}
        placeholder={mixed ? 'Mixed' : '∞'}
        className='h-7 w-full rounded border-0 bg-[var(--panel-input-bg)] px-2 text-caption text-foreground outline-none'
      />
    </div>
  );
}
