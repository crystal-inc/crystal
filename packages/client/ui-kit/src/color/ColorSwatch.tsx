import type { Paint } from '@repo/paint';
import type { Ref } from 'react';
import { cn } from '../utils/cn';
import { paintToCss } from './paintToCss';
import { CHECKERBOARD_STYLE } from './checkerboard';

export type ColorSwatchAppearance = 'default' | 'flat';

const COLOR_SWATCH_SHADOW: Record<ColorSwatchAppearance, string> = {
  default: '0 0.5px 2px rgba(0,0,0,0.06)',
  flat: '0 0 0 1px var(--app-hairline), 0 0.5px 1px rgba(0, 0, 0, 0.1)',
};

const COLOR_SWATCH_APPEARANCE_CLASS_NAME: Record<
  ColorSwatchAppearance,
  string
> = {
  default:
    'rounded-[5px] border border-border transition-shadow hover:border-border-hover',
  flat: 'rounded-[6px] border-0',
};

interface ColorSwatchProps {
  /** Focus target when the interactive swatch opens another editor. */
  ref?: Ref<HTMLButtonElement>;
  paint: Paint;
  imagePreviewSrc?: string;
  size?: number;
  onClick?: (e: React.MouseEvent) => void;
  className?: string;
  appearance?: ColorSwatchAppearance;
  ariaLabel?: string;
  value?: string;
  /**
   * Multi-selection: paints diverge across the selection. Renders a brand-
   * gradient "M" on a neutral swatch instead of the paint preview: a compact
   * "Mixed" signal that fits any swatch size (the full word lives beside the
   * swatch). The "M" is filled (via `background-clip: text`) with the app's
   * `--primary-gradient`: the SAME single brand-gradient token the primary
   * pill uses, so the mark's colors can never drift from the logo's.
   */
  mixed?: boolean;
}

export function ColorSwatch({
  ref,
  paint,
  imagePreviewSrc,
  size = 20,
  onClick,
  className,
  mixed,
  appearance = 'default',
  ariaLabel,
  value,
}: ColorSwatchProps) {
  const classes = cn(
    'relative shrink-0 overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground',
    COLOR_SWATCH_APPEARANCE_CLASS_NAME[appearance],
    className,
  );
  const style = {
    width: size,
    height: size,
    boxShadow: COLOR_SWATCH_SHADOW[appearance],
  };
  const inner = mixed ? (
    <>
      <span
        className='absolute inset-0'
        style={{ background: 'var(--panel-input-bg)' }}
      />
      <span
        className='absolute inset-0 flex items-center justify-center font-bold leading-none select-none'
        style={{
          fontSize: Math.round(size * 0.62),
          background: 'var(--primary-gradient)',
          WebkitBackgroundClip: 'text',
          backgroundClip: 'text',
          color: 'transparent',
        }}
      >
        M
      </span>
    </>
  ) : (
    <>
      <span className='absolute inset-0' style={CHECKERBOARD_STYLE} />
      {paint.type === 'image' && imagePreviewSrc ? (
        <img
          src={imagePreviewSrc}
          alt='Image fill preview'
          className='absolute inset-0 h-full w-full object-cover'
        />
      ) : (
        <span
          className='absolute inset-0'
          style={{ background: paintToCss(paint) }}
        />
      )}
    </>
  );

  // A swatch is a real <button> ONLY when it's interactive. Without an onClick it's
  // presentational: render a <span> so a swatch placed inside another <button>
  // (e.g. a color-row trigger) doesn't nest buttons (invalid HTML → hydration error).
  if (!onClick) {
    return (
      <span className={`inline-block ${classes}`} style={style}>
        {inner}
      </span>
    );
  }
  return (
    <button
      ref={ref}
      type='button'
      onClick={onClick}
      aria-label={ariaLabel}
      value={value}
      className={classes}
      style={style}
    >
      {inner}
    </button>
  );
}
