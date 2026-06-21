import { useState, type ReactNode } from 'react';
import { Input } from '@repo/ui-kit/inputs/Input';
import {
  asPureReference,
  type BindingTarget,
  type VariableType,
  expectedTypeForTarget,
} from '@repo/engine/variables';
import {
  setValueSource,
  clearValueSource,
} from '@/features/editor/core/operations/values';
import { useNodeValueSources } from '@/features/editor/core/values/hooks/useNodeValueSources';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';
import { ValueSourceInput } from '@/features/editor/ui/values/ValueSourceInput';

interface SourceablePropertyInputProps {
  nodeId: string;
  target: BindingTarget;
  /** The resolved px value to display when idle (blurred). */
  value: number;
  /**
   * Plain-number write path used only by the scrub live-drag. Source commits
   * route through `setValueSource` instead. The component itself collapses the
   * source entry on scrub via `clearValueSource` + a number write.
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
 * - **Scrub (drag the label):** collapses the field to a plain px number —
 *   drops the source entry (`clearValueSource`) and writes the dragged number.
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

  async function handleScrub(n: number) {
    // Collapse to a plain px number: drop the source entry, then land the
    // dragged number. setValueSource's trivial-number path would clear the
    // entry too, but we keep the explicit clear + the live-drag `onChange`.
    await clearValueSource({ nodeId, target });
    await setValueSource({ nodeId, target, text: String(n) });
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
        <Input.Root className={className}>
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
            className="flex-1 min-w-0 bg-transparent border-none focus:outline-none text-foreground-secondary text-right text-[11px] tabular-nums"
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
