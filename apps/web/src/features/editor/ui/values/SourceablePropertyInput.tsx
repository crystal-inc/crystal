import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Input, useInputContext } from '@repo/ui-kit/inputs/Input';
import {
  asPureReference,
  bindingTargetKey,
  clearValueSourceEntries,
  type BindingTarget,
  type VariableType,
  expectedTypeForTarget,
} from '@repo/engine/variables';
import { setValueSource } from '@/features/editor/core/operations/values';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useNodeValueSources } from '@/features/editor/core/values/hooks/useNodeValueSources';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';
import { ValueSourceInput } from '@/features/editor/ui/values/ValueSourceInput';

interface SourceablePropertyInputProps {
  nodeId: string;
  target: BindingTarget;
  /** The resolved px value to display when idle (blurred). */
  value: number;
  /**
   * Plain-number write path used by the scrub live-drag — the SAME bare
   * `updateComponent` setter the plain numeric field uses, so a drag coalesces
   * into ~one undo entry. Source commits (Enter/blur) route through
   * `setValueSource` instead. On scrub start the component drops any source
   * entry ONCE (a bare graph write that joins the same coalesced undo step),
   * NOT per tick.
   */
  onChange: (n: number) => void;
  label?: ReactNode;
  suffix?: string;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  mixed?: boolean;
  className?: string;
  /** `Input.Root` variant — `'inline'` drops the box background (for fields
   * that already sit inside another bordered row, e.g. a fill's opacity in
   * `InputRow`). Forwarded straight to `Input.Root`. Defaults to `'default'`. */
  variant?: 'default' | 'inline';
  /** Accessible name for the focused-edit input — forwarded so DOM tests can
   * query via `getByLabelText`. */
  ariaLabel?: string;
  /**
   * Optional affordance rendered inside the input row, between the value cell
   * (`=` glyph included) and the suffix. The parent (`PropertyInput`) uses this
   * slot to mount the variable-binding pill / picker trigger so it sits inside
   * the shared `Input.Root` (gets the `group` hover behavior + the same
   * baseline). Pure-reference bindings own the pill here; this component keeps
   * the `=` glyph suppressed for them, so there's never a pill + glyph double-up.
   */
  affordance?: ReactNode;
}

/** Round/format a px number the same way `Input.Provider` displays it. */
function formatPx(value: number, precision: number): string {
  return precision > 0 ? value.toFixed(precision) : String(Math.round(value));
}

/**
 * Invisible bridge that observes the `Input.Provider`'s scrub state from inside
 * the provider and fires `onScrubStart` on the idle→scrubbing transition. Lets
 * `SourceablePropertyInput` (which owns the `onChange` passed INTO the provider,
 * so it can't read the context directly) reset its per-gesture "already dropped
 * the source entry" latch exactly once per drag.
 */
function ScrubLifecycle({ onScrubStart }: { onScrubStart: () => void }) {
  const { state } = useInputContext();
  const wasScrubbing = useRef(false);
  useEffect(() => {
    if (state.scrubbing && !wasScrubbing.current) onScrubStart();
    wasScrubbing.current = state.scrubbing;
  }, [state.scrubbing, onScrubStart]);
  return null;
}

/**
 * A property-panel number field that ALSO accepts advanced values — math
 * (`25 + 3`), unit literals (`1rem`, `50%`), and variable references
 * (`{spacing.base}`).
 *
 * - **Blurred (idle):** shows the resolved px number. The label is a
 *   drag-to-scrub handle, exactly like the plain numeric field.
 * - **Focused:** swaps to an editable text field showing the *source string*
 *   for the target (from the node's stored `valueSources` entry, or the
 *   formatted px when there's no entry). Typing `{` opens variable
 *   autocomplete and a `= <resolved>` hint shows live (reusing
 *   `ValueSourceInput`).
 * - **Commit (Enter/blur):** routes through the `setValueSource` op. On an
 *   invalid value it **fails closed** — the field reverts to the prior value
 *   and a brief inline error is shown; the bad text is never left behind.
 * - **Scrub (drag the label):** collapses the field to a plain px number. The
 *   source entry is dropped ONCE on scrub start (a bare graph write); each tick
 *   writes the dragged px through the plain `onChange`, so the whole gesture is
 *   ~one undo entry (like the plain numeric field).
 *
 * A very subtle `=` glyph indicates a non-trivial source entry (a unit literal
 * or expression) exists. A pure-reference entry is rendered by the parent's
 * `VariableBindingPill` instead, and a plain number shows no glyph.
 *
 * `@repo/ui-kit` stays untouched — the scrub handle (`Input.DragLabel` +
 * `useScrub` inside `Input.Provider`) is composed as-is, while the value cell
 * is owned here so focus can swap px ↔ source string. We do NOT use
 * `Input.Value` for the value cell: it owns its own px editing draft and has no
 * way to show a source string on focus, so nesting `ValueSourceInput` inside it
 * would have the two editing models fight. Instead the value cell is a single
 * always-mounted `ValueSourceInput` whose controlled `text` swaps between the
 * formatted px (blurred) and the editable source draft (focused) — keeping the
 * same element focused across the swap (no unmount-on-focus focus loss).
 */
export function SourceablePropertyInput({
  nodeId,
  target,
  value,
  onChange,
  label,
  suffix,
  min,
  max,
  step,
  precision = 0,
  mixed,
  className,
  variant,
  ariaLabel,
  affordance,
}: SourceablePropertyInputProps) {
  const sources = useNodeValueSources(nodeId);
  const entry = getBindingForTarget(sources, target);
  const entrySource = entry?.source ?? null;

  const variableType = expectedTypeForTarget(target) as VariableType;

  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState(false);

  // Scrub turns a sourced field into a plain number (detach-on-edit). The drop
  // happens exactly ONCE per gesture (on scrub start), NOT per tick — so the
  // whole drag coalesces into a single undo entry. This latch is armed on
  // scrub start and consumed on the first tick.
  const scrubClearedRef = useRef(true);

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
  const hasNonTrivialSource = entrySource !== null && asPureReference(entrySource) === null;

  const pxText = formatPx(value, precision);

  // When focused, the editor shows the editable draft; when idle, the resolved
  // px. The same `<input>` stays mounted across the swap.
  const text = focused ? draft : pxText;

  function seedDraftOnFocus() {
    // Seed the editable draft from the stored source string, or the formatted
    // px when there's no entry.
    setDraft(entrySource ?? pxText);
    setError(false);
    setFocused(true);
  }

  async function commit(committed: string) {
    setFocused(false);
    setDraft('');
    const result = await setValueSource({ nodeId, target, text: committed });
    if (!result.ok) {
      // Fail closed — the field reverts to the prior px (text falls back to
      // pxText now that focused is false) and a brief inline error is shown.
      setError(true);
      return;
    }
    setError(false);
  }

  function handleScrubStart() {
    // Arm the per-gesture detach. The actual clear happens on the first tick
    // (below) so it lands in the same Yjs capture window as the px writes.
    scrubClearedRef.current = false;
  }

  function handleScrub(n: number) {
    // Live drag: write the px through the plain `onChange` (a bare
    // `updateComponent`, NO atomic) so every tick coalesces into ~one undo
    // entry — exactly like the plain numeric field. NO `setValueSource` per
    // tick (each of those forces an undo-step boundary → drag-end undo spam).
    if (!scrubClearedRef.current) {
      // Detach-on-edit, ONCE per gesture: drop the source entry with a BARE
      // graph write (no `doc.atomic`) so it joins the same coalesced undo step
      // as the px writes rather than opening its own.
      clearValueSourceEntries(requireGraph(), nodeId, [bindingTargetKey(target)]);
      scrubClearedRef.current = true;
    }
    onChange(n);
  }

  return (
    <div className="relative">
      <Input.Provider
        value={value}
        onChange={handleScrub}
        min={min}
        max={max}
        step={step}
        precision={precision}
        mixed={mixed}
      >
        <ScrubLifecycle onScrubStart={handleScrubStart} />
        <Input.Root variant={variant} className={className}>
          {label && <Input.DragLabel>{label}</Input.DragLabel>}

          <ValueSourceInput
            text={text}
            onTextChange={setDraft}
            onCommit={commit}
            onFocus={seedDraftOnFocus}
            variableType={variableType}
            compatibleTypes={[variableType]}
            ariaLabel={ariaLabel ?? (typeof label === 'string' ? label : undefined)}
            placeholder={mixed ? 'Mixed' : undefined}
            // The wrapper is the flex child of `Input.Root` — it must grow/shrink
            // to the cell (`flex-1 min-w-0`); the input then fills the wrapper
            // (`w-full min-w-0`). Putting `flex-1` on the input instead is inert
            // (its parent is the block `relative` wrapper) and the input overflows
            // the cell to the right.
            containerClassName="flex-1 min-w-0"
            className="w-full min-w-0 bg-transparent border-none focus:outline-none text-foreground-secondary text-right text-[11px] tabular-nums"
          />

          {hasNonTrivialSource && !focused && (
            <span
              aria-hidden
              className="shrink-0 text-[var(--foreground-muted)]/40 text-[10px] select-none"
            >
              =
            </span>
          )}

          {affordance}

          {suffix && <Input.Suffix>{suffix}</Input.Suffix>}
        </Input.Root>
      </Input.Provider>

      {error && (
        <div
          role="alert"
          className="absolute -bottom-4 left-0 text-[9px] truncate max-w-full text-red-400/70"
        >
          Invalid value
        </div>
      )}
    </div>
  );
}
