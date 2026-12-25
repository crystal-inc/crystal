import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { useWorkspaceSceneContext } from '@/features/editor/core/hooks/useWorkspaceSceneContext';
import {
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { Input, useInputContext } from '@repo/ui-kit/inputs/Input';
import { cn } from '@repo/ui-kit/utils/cn';
import { resizeCursorValue } from '@repo/renderer/cursors';
import {
  asPureReference,
  bindingTargetKey,
  formatNumberLiteral,
  type BindingTarget,
  type TokenType,
  expectedTypeForTarget,
  isPropertySourceTarget,
} from '@repo/engine/tokens';
import type {
  ClearBindingIntent,
  SetBindingSourceIntent,
} from '@repo/engine/operations';
import type { SceneTarget } from '@repo/engine/scene';
import {
  resolveNumericValueSource,
  setNumericPropertySource,
  setValueSource,
} from '@/features/editor/core/operations/values';
import { useOwnedLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useScenePageId } from '@/features/editor/core/hooks';
import { useValueSource } from '@/features/editor/core/values/hooks/useValueSource';
import { useNodeValueSources } from '@/features/editor/core/values/hooks/useNodeValueSources';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';
import { formatFieldNumber } from '@/features/editor/core/values/resolve/format';
import { ValueSourceInput } from '@/features/editor/ui/values/ValueSourceInput';
import { IdleValueCell } from '@/features/editor/ui/values/binding/IdleValueCell';
import type { NumberEditBinding } from '@/features/editor/ui/properties/inputs/NumberEditBinding';
import { propertyScrubSnapStep } from '@/features/editor/ui/properties/inputs/propertyScrubSnapStep';
import { compatibleTokenTypesForTarget } from '@/features/editor/core/values/autocomplete/filterTokens';

const PROPERTY_RESIZE_CURSOR = resizeCursorValue(0);

interface SourceablePropertyInputProps {
  nodeId: string;
  /** Exact semantic owner. Instance roots/layers must not write source nodes. */
  sceneTarget?: SceneTarget;
  target: BindingTarget;
  /** The resolved px value to display when idle (blurred). */
  value: number;
  /**
   * Plain-number write path used by the scrub live-drag: the SAME setter the
   * plain numeric field uses (e.g. `useTransform().setWidth`), so a drag lands
   * as one undo entry on release (it routes through `useLiveEditSession().write`,
   * previewing during the gesture). Numeric commits with an exact scene target
   * use this same semantic path; advanced source strings route through
   * `setValueSource`. The source-entry detach rides the SAME gesture as a
   * `valueSources` preview patch (see `handleScrub`), so commit persists it in
   * the one entry and Escape reverts it for free.
   */
  onChange: (n: number) => void;
  label?: ReactNode;
  labelTooltip?: string;
  suffix?: string;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  mixed?: boolean;
  className?: string;
  /** `Input.Root` variant: `'inline'` drops the box background (for fields
   * that already sit inside another bordered row, e.g. a fill's opacity in
   * `InputRow`). Forwarded straight to `Input.Root`. Defaults to `'default'`. */
  variant?: 'default' | 'inline';
  /** Accessible name for the focused-edit input: forwarded so DOM tests can
   * query via `getByLabelText`. */
  ariaLabel?: string;
  ariaDescribedBy?: string;
  /** Stable id supplied by a composing property field. Direct callers get a
   * generated id so a string drag label can still use native label semantics. */
  inputId?: string;
  /** Which edge of the field the value sits on. */
  valueAlign?: 'start' | 'end';
  /** Drawn over the value cell's end, which the value leaves empty (the Token trigger). */
  valueTrigger?: ReactNode;
  /** Drawn over the idle value (the bound Token's pill); hidden while editing or scrubbing. */
  valueOverlay?: ReactNode;
  /** Typing `{` as the first edit hands the field to its Token picker. */
  onTokenPickerRequest?: () => void;
  /** Domain-owned lifecycle for semantic previews such as text marks. */
  editBinding?: NumberEditBinding;
  /** Position fields discard invalid edits; other fields retain diagnostics. */
  invalidSourcePolicy?: 'retain' | 'discard';
  /** Text shown while idle; focusing still edits the authored numeric value. */
  displayValueOverride?: string;
  /** Domain command such as Auto, handled before numeric/source parsing. */
  onSpecialTextCommit?: (text: string) => boolean;
}

type ScrubAwareValueSourceInputProps = Omit<
  ComponentProps<typeof ValueSourceInput>,
  'text'
> & {
  focused: boolean;
  draft: string;
  precision: number;
  /** The selection disagrees about this value; see the blanking below. */
  mixed?: boolean;
  displayValueOverride?: string;
  /** Drawn against the value whenever it reads as a plain number. */
  unit: string;
};

function ScrubAwareValueSourceInput({
  focused,
  draft,
  precision,
  mixed,
  displayValueOverride,
  unit,
  ...props
}: ScrubAwareValueSourceInputProps) {
  const { state } = useInputContext();
  const displayText = formatFieldNumber(Number(state.displayValue), precision);
  // A mixed field shows NOTHING while it is not being edited, so its "Mixed"
  // placeholder is what the reader sees.
  //
  // The placeholder was always set; it just never got the chance to render,
  // because a placeholder only shows in an empty field and every caller hands
  // this one a concrete number: a `valueOrFallback(x, 0)`, or a corner
  // radius's top-left standing in for four that disagree. So the field stated
  // one of the values as though it were THE value, and the reader had no way
  // to tell a genuine 4 from four corners of which one happens to be 4.
  //
  // Focused is different: the draft is what the reader is typing, and typing
  // into a mixed field is how they make it uniform.
  const idleText = mixed
    ? ''
    : state.scrubbing
      ? displayText
      : (displayValueOverride ?? displayText);
  return (
    <>
      <ValueSourceInput {...props} text={focused ? draft : idleText} />
      {unit !== '' && !focused && idleText !== '' ? (
        // The unit stands right after the number, wherever that ends: an
        // unseen copy of the number, on top of the real one, places it.
        <span
          aria-hidden='true'
          className='pointer-events-none absolute inset-0 flex items-center overflow-hidden text-control text-foreground-secondary tabular-nums'
        >
          <span className='invisible'>{idleText}</span>
          {unit}
        </span>
      ) : null}
    </>
  );
}

/**
 * A property-panel number field that ALSO accepts advanced values: math
 * (`25 + 3`), unit literals (`1rem`, `50%`), and token references
 * (`{spacing.base}`).
 *
 * - **Blurred (idle):** shows the resolved px number. The label is a
 *   drag-to-scrub handle, exactly like the plain numeric field.
 * - **Focused:** swaps to an editable text field showing the *source string*
 *   for the target (from the node's stored `valueSources` entry, or the
 *   formatted px when there's no entry). Typing `{` opens token
 *   autocomplete and a `= <resolved>` hint shows live (reusing
 *   `ValueSourceInput`).
 * - **Commit (Enter/blur):** a plain number with an exact scene target uses the
 *   semantic setter so instance ownership is preserved; advanced source text
 *   routes through `setValueSource`. Invalid text **fails closed**: the field
 *   reverts to the prior value and shows a brief inline error.
 * - **Scrub (drag the label):** collapses the field to a plain px number. Each
 *   tick the `onChange` setter previews the dragged px AND a `valueSources`
 *   detach patch (the target's source entry removed) rides the SAME gesture, so
 *   the whole drag, detach included, lands as ONE undo entry on release, and
 *   Escape/cancel reverts everything (px and source) for free (the committed
 *   graph was never touched during the drag).
 *
 * A very subtle `=` glyph indicates a non-trivial source entry (a unit literal
 * or expression) exists. A pure-reference entry is drawn by the parent as the
 * bound Token's pill, passed in as `valueOverlay` over the idle value, and a
 * plain number shows no glyph.
 *
 * `valueTrigger` (the field's Token trigger) sits over the field's end, which
 * the left-aligned value leaves empty, and with
 * `onTokenPickerRequest` typing `{` as the first edit of a focus hands the
 * field to that picker instead of starting a reference by hand.
 *
 * The scrub handle comes from `Input.DragLabel` and `Input.Provider`, while the value cell
 * is owned here so focus can swap px ↔ source string. We do NOT use
 * `Input.Value` for the value cell: it owns its own px editing draft and has no
 * way to show a source string on focus, so nesting `ValueSourceInput` inside it
 * would have the two editing models fight. Instead the value cell is a single
 * always-mounted `ValueSourceInput` whose controlled `text` swaps between the
 * formatted px (blurred) and the editable source draft (focused), keeping the
 * same element focused across the swap (no unmount-on-focus focus loss).
 */
export function SourceablePropertyInput({
  nodeId,
  sceneTarget,
  target,
  value,
  onChange,
  label,
  labelTooltip,
  suffix,
  min,
  max,
  step,
  precision = 0,
  mixed,
  className,
  variant,
  ariaLabel,
  ariaDescribedBy,
  inputId: suppliedInputId,
  valueAlign = 'start',
  valueTrigger,
  valueOverlay,
  onTokenPickerRequest,
  editBinding,
  invalidSourcePolicy = 'retain',
  displayValueOverride,
  onSpecialTextCommit,
}: SourceablePropertyInputProps) {
  const scene = useWorkspaceSceneContext();
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const generatedInputId = useId();
  const inputId = suppliedInputId ?? generatedInputId;
  const stringLabel = typeof label === 'string' ? label : undefined;
  const inputAriaLabel =
    ariaLabel !== undefined && ariaLabel !== stringLabel
      ? ariaLabel
      : undefined;
  const { begin, preview, end, cancel } = useOwnedLiveEditSession();
  const sources = useNodeValueSources(nodeId);
  const indexed = useValueSource(nodeId, target, sceneTarget);
  const entry =
    sceneTarget && pageId && isPropertySourceTarget(target)
      ? indexed
      : getBindingForTarget(sources, target);
  const entrySource = entry?.source ?? null;

  const tokenType = expectedTypeForTarget(target) as TokenType;
  const compatibleTypes = compatibleTokenTypesForTarget(target);

  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');
  const initialDraft = useRef('');
  const [error, setError] = useState(false);

  // Discard an in-progress edit when the field switches to a DIFFERENT node /
  // target without blurring first (a keyboard / AI / marquee selection change
  // doesn't fire blur). Otherwise a draft typed for the previous node would
  // commit against the new one. "Adjust state during render" (no effect): the
  // conditional setState re-renders immediately with the reset draft.
  const targetKey = `${nodeId}:${bindingTargetKey(target)}`;
  const [activeKey, setActiveKey] = useState(targetKey);
  if (activeKey !== targetKey) {
    setActiveKey(targetKey);
    setFocused(false);
    setDraft('');
    setError(false);
  }

  // A non-trivial source entry (unit literal / expression) gets the quiet `=`
  // glyph. A pure reference belongs to the binding pill (parent), and a plain
  // number leaves no entry at all.
  const hasNonTrivialSource =
    entrySource !== null && asPureReference(entrySource) === null;

  const pxText = formatFieldNumber(value, precision);

  function seedDraftOnFocus() {
    // Seed the editable draft from the stored source string, or the formatted
    // px when there's no entry.
    const valueOnFocus = entrySource ?? pxText;
    initialDraft.current = valueOnFocus;
    setDraft(valueOnFocus);
    setError(false);
    setFocused(true);
  }

  async function commit(committed: string) {
    // A scrub (or target switch) can leave the native input focused while this
    // component has already exited source-edit mode. Ignore its later debounced
    // blur; otherwise numeric scrub presentation would be committed as source.
    if (!focused) return;
    setFocused(false);
    setDraft('');
    if (
      (invalidSourcePolicy === 'discard' ||
        displayValueOverride !== undefined) &&
      committed === initialDraft.current
    ) {
      setError(false);
      return;
    }
    const trimmed = committed.trim();
    if (onSpecialTextCommit?.(trimmed)) {
      setError(false);
      return;
    }
    const numericValue = Number(trimmed);
    if (editBinding && trimmed.length > 0 && Number.isFinite(numericValue)) {
      // A domain-owned binding must also own direct keyboard commits, not
      // only label scrubs. This matters for semantic values such as a text
      // cursor's stored font size: writing the node's generic value source
      // would bypass the active PM selection/stored-mark scope.
      //
      // `ValueSourceInput` calls `onCommit` before it performs its native
      // `blur()`. Yield once so that blur completes before the domain binding
      // restores focus to the active text editor; otherwise the remainder of
      // the input event can steal focus back and clear PM stored marks.
      await Promise.resolve();
      editBinding.begin();
      editBinding.write(numericValue);
      editBinding.end();
      setError(false);
      return;
    }
    // A percent field DISPLAYS a fraction scaled by 100, so a bare number typed
    // here is a percent and the stored value is a hundredth of it. Committing
    // the text as written would put 40 in a 0..1 field and the row would read
    // back 4000%.
    //
    // Scaled here rather than routed through `onChange`, because that would take
    // TWO workspace actions: the source entry has to be dropped as well, and
    // the runner rejects nesting, so a token-bound field would split one edit
    // into two undo entries. One `setValueSource` clears the entry and writes
    // the value together, and a bare fraction is still a trivial literal, so a
    // plain percent edit leaves no source entry behind, exactly as before.
    //
    // An explicit `40%` or `{token}` is untouched: the generic writer converts
    // the unit itself.
    const isBarePercent =
      suffix === '%' && trimmed.length > 0 && Number.isFinite(numericValue);
    const authoredSource = isBarePercent
      ? formatNumberLiteral(numericValue / 100)
      : committed;
    if (sceneTarget && isPropertySourceTarget(target)) {
      if (!pageId) {
        setError(true);
        return;
      }
      const result = await setNumericPropertySource({
        doc,
        pageId,
        sceneTarget,
        target,
        text: authoredSource,
        invalidSourcePolicy,
        captureSelection: scene?.captureSelection,
      });
      // `no-op` means the text already matches the Property (a focus and
      // blur with no edit). Nothing to write, and nothing invalid.
      setError(!result.ok && result.error?.code !== 'no-op');
      return;
    }
    if (sceneTarget) {
      const resolved = resolveNumericValueSource(target, authoredSource, doc);
      if (!resolved) {
        setError(true);
        return;
      }
      begin();
      onChange(resolved.value);
      const intent: ClearBindingIntent | SetBindingSourceIntent | null =
        resolved.source === null
          ? detachIntent()
          : {
              kind: 'set-binding-source',
              target: sceneTarget,
              binding: target,
              source: { source: resolved.source },
            };
      if (intent) preview([intent]);
      end();
      setError(false);
      return;
    }
    const result = await setValueSource(
      {
        nodeId,
        target,
        text: authoredSource,
      },
      scene,
      true,
    );
    if (!result.ok) {
      // Fail closed: the field reverts to the prior px (text falls back to
      // pxText now that focused is false) and a brief inline error is shown.
      setError(true);
      return;
    }
    setError(false);
  }

  /** Semantic binding detach that rides the same gesture as the new value. */
  function detachIntent(): ClearBindingIntent | null {
    if (!entry) return null;
    return {
      kind: 'clear-binding',
      target: sceneTarget ?? { kind: 'node', nodeId },
      binding: target,
    };
  }

  function handleScrub(n: number) {
    if (editBinding) {
      editBinding.write(n);
      return;
    }
    // Live drag: preview the dragged px through `onChange` (the setter routes it
    // through `useLiveEditSession().write` → an overlay preview). Then preview the
    // source-entry detach as a `valueSources` patch on the SAME gesture. Neither
    // touches the committed graph, on release both land as ONE atomic; on Escape
    // both revert. Idempotent per tick (the patch is deterministic).
    onChange(n);
    const intent = detachIntent();
    if (intent) preview([intent]);
  }

  function handleScrubStart() {
    // Pointer-lock scrubbing can start while this input still owns DOM focus.
    // Leave source-edit presentation without blurring (blur would commit the
    // abandoned text after its debounce) so the numeric draft wins immediately.
    setFocused(false);
    setDraft('');
    setError(false);
    if (editBinding) editBinding.begin();
    else begin();
  }

  function handleDraftChange(next: string) {
    // `{` as the first edit of this focus asks for the picker rather than
    // starting a reference by hand: wherever the caret sat (a click on a
    // right-aligned field can leave it at the start); `{` after other edits (an
    // expression) keeps the inline autocomplete. Leave editing without
    // committing and hand the keyboard to the picker.
    if (
      onTokenPickerRequest &&
      isPickerRequestEdit(initialDraft.current, next)
    ) {
      flushSync(() => {
        setFocused(false);
        setDraft('');
        setError(false);
      });
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      onTokenPickerRequest();
      return;
    }
    // The label's pointerdown deliberately preserves DOM focus. If the user
    // types again after scrubbing, re-enter source editing on that first input.
    // Keep the controlled DOM value synchronized before the next native key
    // event. Under a busy property panel, a queued render could otherwise
    // briefly restore the previous draft and make `25` arrive as `5`.
    flushSync(() => {
      setFocused(true);
      setDraft(next);
    });
  }

  return (
    <div
      className='relative min-w-0'
      onKeyDown={(event) => {
        // This Enter commits a Property, and can restore focus to the selected
        // canvas text. Consume its native default so WebKit cannot insert the
        // keypad Enter's U+0003 into that newly focused editor. ValueSourceInput
        // still leaves Enter available to its other hosts, such as Token forms.
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault();
        }
      }}
    >
      <Input.Provider
        value={value}
        onChange={handleScrub}
        onScrubStart={handleScrubStart}
        onScrubEnd={editBinding?.end ?? end}
        onScrubCancel={editBinding?.cancel ?? cancel}
        min={min}
        max={max}
        step={step}
        precision={precision}
        shiftSnapStep={propertyScrubSnapStep(target, step)}
        mixed={mixed}
      >
        <Input.Root
          variant={variant}
          className={cn('group/field', className)}
          tooltip={labelTooltip}
        >
          {label && (
            <Input.DragLabel
              htmlFor={stringLabel === undefined ? undefined : inputId}
              cursor={PROPERTY_RESIZE_CURSOR}
            >
              {label}
            </Input.DragLabel>
          )}
          <IdleValueCell
            overlay={valueOverlay}
            trigger={valueTrigger}
            align={valueAlign}
            editing={focused}
            className={valueAlign === 'start' ? 'min-w-8' : 'min-w-0'}
          >
            <ScrubAwareValueSourceInput
              id={inputId}
              aria-invalid={
                error && invalidSourcePolicy === 'retain' ? true : undefined
              }
              aria-describedby={
                [
                  ariaDescribedBy,
                  error && invalidSourcePolicy === 'retain'
                    ? `${inputId}-error`
                    : undefined,
                ]
                  .filter(Boolean)
                  .join(' ') || undefined
              }
              focused={focused}
              draft={draft}
              precision={precision}
              mixed={mixed}
              displayValueOverride={displayValueOverride}
              unit={
                valueAlign === 'start' && !valueOverlay ? (suffix ?? '') : ''
              }
              onTextChange={handleDraftChange}
              onCommit={commit}
              onFocus={seedDraftOnFocus}
              tokenType={tokenType}
              compatibleTypes={[...compatibleTypes]}
              directBindingOnly
              ariaLabel={inputAriaLabel}
              placeholder={mixed ? 'Mixed' : undefined}
              // The wrapper is the flex child of the value cell. It must grow/shrink
              // to the cell (`flex-1 min-w-0`); the input then fills the wrapper
              // (`w-full min-w-0`). Putting `flex-1` on the input instead is inert
              // (its parent is the block `relative` wrapper) and the input overflows
              // the cell to the right.
              containerClassName='min-w-0 flex-1'
              className={cn(
                'w-full min-w-0 bg-transparent border-none focus:outline-none text-foreground-secondary text-control tabular-nums',
                valueAlign === 'start' ? 'text-left' : 'text-right',
              )}
            />
          </IdleValueCell>

          {hasNonTrivialSource && !focused && (
            <span
              aria-hidden
              className='shrink-0 text-[var(--foreground-muted)]/40 text-caption select-none'
            >
              =
            </span>
          )}

          {suffix && valueAlign === 'end' && (
            <Input.Suffix>{suffix}</Input.Suffix>
          )}
        </Input.Root>
      </Input.Provider>

      {error && invalidSourcePolicy === 'retain' && (
        <InlineNotice
          appearance='plain'
          severity='error'
          live='off'
          id={`${inputId}-error`}
          className='absolute -bottom-4 left-0 max-w-full'
        >
          <OverflowFadeText>Invalid value</OverflowFadeText>
        </InlineNotice>
      )}
    </div>
  );
}

/**
 * Whether `next` is the unedited `initial` draft with exactly one `{` inserted
 * (at any caret position), or a lone `{`: the first-edit picker request.
 */
function isPickerRequestEdit(initial: string, next: string): boolean {
  if (next.trim() === '{') return true;
  if (next.length !== initial.length + 1) return false;
  for (let i = 0; i < next.length; i++) {
    if (next[i] === '{' && next.slice(0, i) + next.slice(i + 1) === initial) {
      return true;
    }
  }
  return false;
}
