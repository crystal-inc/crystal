/**
 * Auto-layout padding shorthand input. Accepts CSS-style 1/2/3/4 values
 * (e.g. `"16"`, `"16 8"`, `"16 8 4"`, `"16 8 4 2"`) and expands them into
 * the four `paddingTop/Right/Bottom/Left` slots on the layout config.
 *
 * Parse errors keep the draft text so the user can fix the typo —
 * surfaced via tooltip text + a red focus ring rather than silently
 * snapping back to the previous value.
 */
import { useRef, useState } from 'react';
import {
  parseCssShorthand,
  expandShorthandToSides,
} from '@repo/ui-kit/inputs/parseCssShorthand';
import type { LayoutConfig } from '@repo/engine/layout';
import { useBaseFontSize } from '@/features/variables/shared/hooks';

interface PaddingShorthandInputProps {
  layout: LayoutConfig;
  onCommit: (partial: Partial<LayoutConfig>) => void;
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
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Escape calls cancel() then synchronously blurs the input. The state
  // update queued by setDraft(null) hasn't flushed by the time the onBlur
  // commit() callback reads `draft` from closure — so it would re-commit
  // the discarded value. The ref short-circuits that one synchronous blur.
  const skipNextCommitRef = useRef(false);
  const display = draft ?? paddingsToShorthand(layout);

  const commit = () => {
    if (skipNextCommitRef.current) {
      skipNextCommitRef.current = false;
      return;
    }
    if (draft === null) return;
    const result = parseCssShorthand(draft, { baseFontSize });
    if ('values' in result) {
      const sides = expandShorthandToSides(result.values);
      onCommit({
        paddingTop: sides.top,
        paddingRight: sides.right,
        paddingBottom: sides.bottom,
        paddingLeft: sides.left,
      });
      setDraft(null);
      setError(null);
      return;
    }
    setError(result.error);
  };

  const cancel = () => {
    skipNextCommitRef.current = true;
    setDraft(null);
    setError(null);
  };

  return (
    <input
      type="text"
      aria-label="Padding shorthand"
      title={error ?? 'Padding shorthand — 1/2/3/4 values like "16" or "16 8 4"'}
      aria-invalid={error !== null || undefined}
      value={display}
      onChange={(e) => {
        setDraft(e.target.value);
        if (error) setError(null);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          cancel();
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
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
