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
import type { LayoutConfig } from '@repo/engine/layout';
import { useBaseFontSize } from '@/features/variables/shared/hooks';

interface PaddingShorthandInputProps {
  layout: LayoutConfig;
  onCommit: (partial: Partial<LayoutConfig>) => void;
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
export function paddingsToShorthand(layout: LayoutConfig): string {
  const { paddingTop: t, paddingRight: r, paddingBottom: b, paddingLeft: l } = layout;
  if (t === r && r === b && b === l) return String(t);
  if (t === b && l === r) return `${t} ${r}`;
  if (l === r) return `${t} ${r} ${b}`;
  return `${t} ${r} ${b} ${l}`;
}

export function PaddingShorthandInput({ layout, onCommit }: PaddingShorthandInputProps) {
  const [baseFontSize] = useBaseFontSize();

  const { error, bindings } = useDraftEditor<LayoutConfig, Sides>({
    external: layout,
    format: paddingsToShorthand,
    parse: (input): ParseResult<Sides> => {
      const result = parseCssShorthand(input, { baseFontSize });
      if ('values' in result) {
        return { ok: true, value: expandShorthandToSides(result.values) };
      }
      return { ok: false, error: result.error };
    },
    onCommit: (sides) =>
      onCommit({
        paddingTop: sides.top,
        paddingRight: sides.right,
        paddingBottom: sides.bottom,
        paddingLeft: sides.left,
      }),
  });

  return (
    <input
      type="text"
      aria-label="Padding shorthand"
      title={error ?? 'Padding shorthand — 1/2/3/4 values like "16" or "16 8 4"'}
      aria-invalid={error !== null || undefined}
      {...bindings}
      className={`flex items-center h-7 rounded-md px-2 text-[11px] text-foreground w-full focus:outline-none ${
        error
          ? 'ring-1 ring-red-400/60 focus:ring-red-400'
          : 'focus:ring-1 focus:ring-primary'
      }`}
      style={{
        background: 'var(--panel-input-bg)',
        border: '0.5px solid rgba(0,0,0,0.03)',
      }}
    />
  );
}
