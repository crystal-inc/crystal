import type { JSX } from 'react';
import { cn } from '../utils/cn';

/** Total inset (both edges combined) between the box and the shape, px. */
const BOX_INSET = 4;

interface AspectPreviewProps {
  width: number;
  height: number;
  /** Square viewport the shape is inscribed in, px. */
  box?: number;
  /** Floor for the shorter side so extreme ratios stay visible, px. */
  minSide?: number;
  className?: string;
}

/**
 * A grey rounded rectangle carrying a size's proportions — the glyph that makes
 * a list of numeric dimensions scannable (portrait vs landscape at a glance).
 *
 * Decorative: `aria-hidden`, because every caller renders the name and the
 * dimensions as text alongside it.
 */
export function AspectPreview({
  width,
  height,
  box = 20,
  minSide = 3,
  className,
}: AspectPreviewProps): JSX.Element {
  const shape = aspectPreviewShape(width, height, box, minSide);

  return (
    <div
      aria-hidden='true'
      className={cn('flex shrink-0 items-center justify-center', className)}
      style={{ width: box, height: box }}
    >
      {shape !== null && (
        <div
          className='rounded-[2px] bg-foreground/20'
          style={{ width: shape.width, height: shape.height }}
        />
      )}
    </div>
  );
}

/**
 * The rectangle inscribed in a `box`-sized square, scaled on its longer side and
 * floored on its shorter one. Returns `null` for input that cannot produce a
 * shape, so the component never emits `NaN` dimensions.
 */
export function aspectPreviewShape(
  width: number,
  height: number,
  box: number,
  minSide: number,
): { width: number; height: number } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width <= 0 || height <= 0) return null;

  const available = Math.max(box - BOX_INSET, 1);
  const scale = available / Math.max(width, height);

  return {
    width: Math.max(Math.round(width * scale), minSide),
    height: Math.max(Math.round(height * scale), minSide),
  };
}
