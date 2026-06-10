import type { RGBA } from './rgba';

export interface ColorStop {
  position: number; // 0-1
  color: RGBA;
}

export interface SolidPaint {
  type: 'solid';
  color: RGBA;
}

export interface LinearGradientPaint {
  type: 'linear-gradient';
  stops: ColorStop[];
  angle: number; // degrees 0-360
}

export interface RadialGradientPaint {
  type: 'radial-gradient';
  stops: ColorStop[];
  center: { x: number; y: number }; // 0-1 normalized to node bounds
  radius: { x: number; y: number };
}

export interface AngularGradientPaint {
  type: 'angular-gradient';
  stops: ColorStop[];
  center: { x: number; y: number };
  angle: number;
}

export interface DiamondGradientPaint {
  type: 'diamond-gradient';
  stops: ColorStop[];
  center: { x: number; y: number };
  radius: { x: number; y: number };
}

export type GradientPaint =
  | LinearGradientPaint
  | RadialGradientPaint
  | AngularGradientPaint
  | DiamondGradientPaint;

/** How an image fill is scaled to its node's box. */
export type ImageScaleMode = 'fill' | 'fit' | 'crop' | 'tile';

/**
 * An image paint. `imageHash` is a content hash that resolves the image bytes
 * against the document's image registry (`WorkspaceDoc.getImage`). The bytes
 * themselves never live on the paint — only the handle. `scaleMode` controls
 * how the resolved texture fits the node's box (mirrors the figma-api facade's
 * `ScaleMode`, lower-cased to match the rest of the engine's paint vocabulary).
 */
export interface ImagePaint {
  type: 'image';
  imageHash: string;
  scaleMode: ImageScaleMode;
}

export type Paint = SolidPaint | GradientPaint | ImagePaint;
