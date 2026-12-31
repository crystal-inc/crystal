import type { RGBA } from './rgba';
import type { ImageAdjustments } from './imageAdjustments';
import type { ProgramPaint } from './program';

export interface ColorStop {
  readonly id: string;
  position: number; // 0-1
  color: RGBA;
}

/**
 * A 2×3 affine gradient transform, row-major: `[m00, m01, m02, m10, m11, m12]`
 * mapping the node's NORMALIZED [0,1]² box space INTO the gradient's parametric
 * unit space (a point maps via `x' = m00·x + m01·y + m02`,
 * `y' = m10·x + m11·y + m12`). This is the FULL affine, rotation + shear +
 * scale + translate, the axis-aligned `angle`/`center`/`radius` fields can't
 * represent. When present it is the source of truth for the gradient's
 * orientation (the renderer applies it as the Skia local matrix); the
 * `angle`/`center`/`radius` fields remain the axis-aligned geometry that the
 * engine's non-render consumers read. Absent = axis-aligned (identity),
 * preserving every current gradient exactly.
 */
export type GradientTransform = [
  number,
  number,
  number,
  number,
  number,
  number,
];

export interface SolidPaint {
  type: 'solid';
  color: RGBA;
}

export interface LinearGradientPaint {
  type: 'linear-gradient';
  stops: ColorStop[];
  angle: number; // degrees 0-360
  transform?: GradientTransform;
}

export interface RadialGradientPaint {
  type: 'radial-gradient';
  stops: ColorStop[];
  center: { x: number; y: number }; // 0-1 normalized to node bounds
  radius: { x: number; y: number };
  transform?: GradientTransform;
}

export interface AngularGradientPaint {
  type: 'angular-gradient';
  stops: ColorStop[];
  center: { x: number; y: number };
  angle: number;
  transform?: GradientTransform;
}

export interface DiamondGradientPaint {
  type: 'diamond-gradient';
  stops: ColorStop[];
  center: { x: number; y: number };
  radius: { x: number; y: number };
  transform?: GradientTransform;
}

export type GradientPaint =
  | LinearGradientPaint
  | RadialGradientPaint
  | AngularGradientPaint
  | DiamondGradientPaint;

/** How an image fill is scaled to its node's box. */
export type ImageScaleMode = 'fill' | 'fit' | 'crop' | 'tile';

/**
 * How an image is drawn larger than its own pixels, as CSS `image-rendering` says
 * it: `smooth` blends neighbouring pixels, `pixelated` keeps every pixel a hard-edged
 * block (pixel art, QR codes). Drawn smaller, both average the pixels they cover.
 */
export const IMAGE_SCALINGS = ['smooth', 'pixelated'] as const;
export type ImageScaling = (typeof IMAGE_SCALINGS)[number];

/**
 * An image paint. `imageHash` is a content hash that resolves the image bytes
 * against the document's image registry (`WorkspaceDoc.getImage`). The bytes
 * themselves never live on the paint: only the handle. `scaleMode` controls
 * how the resolved texture fits the node's box (a `ScaleMode`, lower-cased to
 * match the rest of the engine's paint vocabulary).
 */
export interface ImagePaint {
  type: 'image';
  imageHash: string;
  scaleMode: ImageScaleMode;
  adjustments?: ImageAdjustments;
  cropTransform?: [number, number, number, number, number, number];
  tileScale?: number;
  /** Absent = `smooth`. */
  scaling?: ImageScaling;
}

export type Paint = SolidPaint | GradientPaint | ImagePaint | ProgramPaint;
