import type { CSSProperties, SVGProps } from 'react';
import {
  CRYSTAL_MARK_CONTOUR,
  CRYSTAL_MARK_VIEW_BOX,
  crystalMarkPathData,
} from './crystalMarkContour';

const VIEW_BOX = `${CRYSTAL_MARK_VIEW_BOX.x} ${CRYSTAL_MARK_VIEW_BOX.y} ${CRYSTAL_MARK_VIEW_BOX.width} ${CRYSTAL_MARK_VIEW_BOX.height}`;
const PATHS = CRYSTAL_MARK_CONTOUR.map(crystalMarkPathData);

interface CrystalMarkProps extends Omit<SVGProps<SVGSVGElement>, 'fill'> {
  solid?: boolean;
}

/** The editor's two-part Crystal mark, drawn from its one contour (`crystalMarkContour`). */
export function CrystalMark({ solid = false, ...props }: CrystalMarkProps) {
  return (
    <svg
      {...props}
      viewBox={VIEW_BOX}
      fill={solid ? 'currentColor' : 'none'}
      stroke={solid ? 'none' : 'currentColor'}
      strokeWidth={32}
      strokeLinecap='round'
      strokeLinejoin='round'
      aria-hidden='true'
      focusable='false'
    >
      {PATHS.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** One shadow of the embossed mark, in screen px; `color` is straight RGBA in 0..1. */
export interface EmbossShadow {
  readonly x: number;
  readonly y: number;
  readonly blur: number;
  readonly color: { readonly r: number; readonly g: number; readonly b: number; readonly a: number };
}

/**
 * The mark pressed into the surface behind it rather than printed on it: a
 * near-background fill lit by a highlight and a soft shadow. One statement for
 * the DOM mark (`embossedMarkStyle`) and the canvas's own (`emptyCanvasMark`).
 */
export const EMBOSSED_MARK: Record<
  'light' | 'dark',
  { readonly fill: string; readonly shadows: readonly EmbossShadow[] }
> = {
  light: {
    fill: '#F2F3F5',
    shadows: [
      { x: -1, y: -1, blur: 1.5, color: { r: 1, g: 1, b: 1, a: 0.92 } },
      {
        x: 1.5,
        y: 2,
        blur: 2.5,
        color: { r: 31 / 255, g: 36 / 255, b: 48 / 255, a: 0.055 },
      },
    ],
  },
  dark: {
    fill: '#414141',
    shadows: [{ x: 1, y: 2, blur: 2, color: { r: 0, g: 0, b: 0, a: 0.24 } }],
  },
};

const cssShadow = ({ x, y, blur, color }: EmbossShadow) =>
  `drop-shadow(${x}px ${y}px ${blur}px rgba(${Math.round(color.r * 255)},${Math.round(color.g * 255)},${Math.round(color.b * 255)},${color.a}))`;

export function embossedMarkStyle(theme: 'light' | 'dark'): CSSProperties {
  const mark = EMBOSSED_MARK[theme];
  return {
    color: mark.fill,
    filter: mark.shadows.map(cssShadow).join(' '),
  };
}
