/**
 * Auto-layout padding shorthand input. Accepts CSS-style 1/2/3/4 values
 * (e.g. `"16"`, `"16 8"`, `"16 8 4"`, `"16 8 4 2"`) and expands them into
 * the four `paddingTop/Right/Bottom/Left` slots on the layout config.
 *
 * Parse errors keep the draft text so the user can fix the typo —
 * surfaced via tooltip text + a red focus ring rather than silently
 * snapping back to the previous value. The draft / commit / cancel /
 * error machinery lives in the shared {@link useDraftEditor} hook.
 */
import {
  parseCssShorthand,
  expandShorthandToSides,
} from '@repo/ui-kit/inputs/parseCssShorthand';
import { useDraftEditor, type ParseResult } from '@repo/ui-kit/hooks';
import { Square } from '@repo/ui-kit/icons';
import type { FlexLayout } from '@repo/engine/layout';
import { useBaseFontSize } from '@/features/editor/core/tokens';
import { isMixed, type WithMixed } from '@/features/editor/core/utils/mixed';

type PaddingSelection = {
  readonly paddingTop: WithMixed<number>;
  readonly paddingRight: WithMixed<number>;
  readonly paddingBottom: WithMixed<number>;
  readonly paddingLeft: WithMixed<number>;
};
type ConcretePadding = {
  readonly paddingTop: number;
  readonly paddingRight: number;
  readonly paddingBottom: number;
  readonly paddingLeft: number;
};

function isConcretePadding(
  padding: PaddingSelection,
): padding is ConcretePadding {
  return (
    !isMixed(padding.paddingTop) &&
    !isMixed(padding.paddingRight) &&
    !isMixed(padding.paddingBottom) &&
    !isMixed(padding.paddingLeft)
  );
}

interface PaddingShorthandInputProps {
  layout: PaddingSelection;
  onCommit: (partial: Partial<FlexLayout['padding']>) => void;
}

interface Sides {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Compact preview of the 4 paddings as a CSS-style shorthand. Collapses
 *  to "T", "T R", or "T R B" when sides are symmetric — same shape the
 *  parser accepts on commit, so what the user sees is what they can type back. */
export function paddingsToShorthand(layout: ConcretePadding): string {
  const {
    paddingTop: t,
    paddingRight: r,
    paddingBottom: b,
    paddingLeft: l,
  } = layout;
  if (t === r && r === b && b === l) return String(t);
  if (t === b && l === r) return `${t} ${r}`;
  if (l === r) return `${t} ${r} ${b}`;
  return `${t} ${r} ${b} ${l}`;
}

export function PaddingShorthandInput({
  layout,
  onCommit,
}: PaddingShorthandInputProps) {
  const [baseFontSize] = useBaseFontSize();
  const mixed =
    isMixed(layout.paddingTop) ||
    isMixed(layout.paddingRight) ||
    isMixed(layout.paddingBottom) ||
    isMixed(layout.paddingLeft);

  const { error, bindings } = useDraftEditor<PaddingSelection, Sides>({
    external: layout,
    format: (next) =>
      isConcretePadding(next) ? paddingsToShorthand(next) : '',
    parse: (input): ParseResult<Sides> => {
      const result = parseCssShorthand(input, {
        baseFontSize,
        allowNegative: true,
      });
      if ('values' in result) {
        return { ok: true, value: expandShorthandToSides(result.values) };
      }
      return { ok: false, error: result.error };
    },
    onCommit: (sides) =>
      onCommit({
        top: sides.top,
        right: sides.right,
        bottom: sides.bottom,
        left: sides.left,
      }),
  });

  return (
    <div
      className={`flex h-7 w-full items-center gap-1 rounded-md px-2 text-label transition-colors ${
        error
          ? 'ring-1 ring-red-400/60 focus-within:ring-red-400'
          : 'focus-within:ring-1 focus-within:ring-primary'
      }`}
      style={{ background: 'var(--panel-input-bg)' }}
    >
      <Square
        size={12}
        className='shrink-0 text-foreground-muted'
        aria-hidden
      />
      <input
        type='text'
        aria-label='Padding shorthand'
        title={
          error ?? 'Padding shorthand — 1/2/3/4 values like "16" or "16 8 4"'
        }
        aria-invalid={error !== null || undefined}
        {...bindings}
        placeholder={mixed ? 'Mixed' : undefined}
        className='min-w-0 flex-1 border-none bg-transparent text-right text-label tabular-nums text-foreground-secondary placeholder:text-foreground-muted focus:outline-none'
      />
    </div>
  );
}
