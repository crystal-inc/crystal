import type { CSSProperties } from 'react';
import { EFFECT_PRESENTATION } from '@/features/editor/ui/values/effect/effectPresentation';
import { cn } from '@repo/ui-kit/utils/cn';
import type { PillPreview } from '../domain/pillPreview';

/**
 * An unresolved pill's left edge: the danger colour, softened so it marks
 * rather than alarms. Shared by the List pill and a field's bound pill.
 */
export const UNRESOLVED_EDGE_STYLE: CSSProperties = {
  boxShadow: 'inset 2px 0 0 color-mix(in srgb, var(--danger) 65%, transparent)',
};

/** A 12% ink ring, so a white or near-white swatch still reads against the pill. */
const SWATCH_CLASS =
  'h-3 w-3 shrink-0 rounded-full shadow-[inset_0_0_0_0.5px_color-mix(in_srgb,var(--foreground)_12%,transparent)]';

/** The swatch / "Aa" in front of a Token's name, per its preview. */
export function PillLeading({ preview }: { preview: PillPreview }) {
  if (preview.kind === 'swatch' || preview.kind === 'stroke') {
    return (
      <span
        aria-hidden='true'
        className={SWATCH_CLASS}
        style={{ backgroundColor: preview.color }}
      />
    );
  }
  if (preview.kind === 'unresolved' && preview.swatch) {
    // Hollow: there is no colour to paint, only the place one would go.
    return (
      <span
        aria-hidden='true'
        className='h-3 w-3 shrink-0 rounded-full shadow-[inset_0_0_0_1px_var(--danger)]'
      />
    );
  }
  if (preview.kind === 'effect') {
    const { Icon, label } = EFFECT_PRESENTATION[preview.effectType];
    return <Icon size={12} aria-label={label} className='shrink-0' />;
  }
  if (preview.kind === 'typography') {
    return (
      <span
        aria-hidden='true'
        className='shrink-0 text-label leading-none'
        style={{ fontWeight: preview.fontWeight }}
      >
        Aa
      </span>
    );
  }
  return null;
}

/** The value text (or `?`) after a Token's name, per its preview. */
export function PillTrailing({
  preview,
  applied,
}: {
  preview: PillPreview;
  applied: boolean;
}) {
  if (preview.kind === 'unresolved') {
    // Visual only: the owner describes "Unresolved" in words.
    return (
      <span aria-hidden='true' className='shrink-0 text-caption text-danger'>
        ?
      </span>
    );
  }
  if (preview.kind === 'none' || preview.kind === 'swatch') return null;
  return (
    <span
      className={cn(
        'shrink-0 text-caption font-[375] tabular-nums',
        applied ? 'text-primary-foreground/60' : 'text-app-label-muted',
      )}
    >
      {preview.text}
    </span>
  );
}
