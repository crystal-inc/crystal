import {
  isCanonicalImageAdjustments,
  isImageCropTransform,
  isImageScaleMode,
  type ImageAdjustments,
  type ImageCropTransform,
  type ImageScaleMode,
} from './image';

export type Hex = string;
export interface Point {
  x: number;
  y: number;
}

export class InvalidPaintError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'InvalidPaintError';
  }
}

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
export const isValidHex = (s: string): boolean => HEX.test(s);
const assertHex = (s: string): void => {
  if (!isValidHex(s)) throw new InvalidPaintError(`invalid hex color: "${s}"`);
};

export interface Solid {
  type: 'solid';
  color: Hex;
  opacity?: number;
}
export interface Stop {
  color: Hex;
  position: number;
}
/**
 * An optional 2×3 affine gradient transform, row-major
 * `[m00, m01, m02, m10, m11, m12]`, mapping the node's box space → gradient-unit
 * space (the SAME convention as crystal's engine `GradientTransform` and Figma's
 * `gradientTransform`: `u(x, y) = m00·x + m01·y + m02`). Absent = axis-aligned
 * (identity), so a transform-less gradient is unchanged. Carries rotation AND
 * shear — the axis-only `angle` cannot express shear, so a bearing transform is
 * the faithful path and `angle` becomes a derived fallback.
 */
export type GradientTransform = [
  number,
  number,
  number,
  number,
  number,
  number,
];
export interface LinearGradient {
  type: 'linear-gradient';
  angle: number;
  stops: Stop[];
  opacity?: number;
  transform?: GradientTransform;
}
export interface RadialGradient {
  type: 'radial-gradient';
  center: Point;
  radius: Point;
  stops: Stop[];
  opacity?: number;
  transform?: GradientTransform;
}
export interface ImagePaint {
  type: 'image';
  imageHash: string;
  scaleMode: ImageScaleMode;
  opacity?: number;
  adjustments?: ImageAdjustments;
  cropTransform?: ImageCropTransform;
  tileScale?: number;
}
export type Paint = Solid | LinearGradient | RadialGradient | ImagePaint;

export function assertValidImagePaint(paint: ImagePaint): void {
  if (typeof paint.imageHash !== 'string' || paint.imageHash.length === 0) {
    throw new InvalidPaintError('imageHash must not be empty');
  }
  if (!isImageScaleMode(paint.scaleMode)) {
    throw new InvalidPaintError(
      `unknown image scale mode: ${JSON.stringify(paint.scaleMode)}`,
    );
  }
  if (
    paint.opacity !== undefined &&
    (!Number.isFinite(paint.opacity) || paint.opacity < 0 || paint.opacity > 1)
  ) {
    throw new InvalidPaintError(
      'image opacity must be a finite number in [0,1]',
    );
  }
  if (paint.adjustments) {
    if (!isCanonicalImageAdjustments(paint.adjustments)) {
      throw new InvalidPaintError(
        'image adjustments must contain exactly the seven canonical fields in [-1,1]',
      );
    }
  }
  if (paint.cropTransform) {
    if (paint.scaleMode !== 'crop')
      throw new InvalidPaintError('cropTransform requires scaleMode "crop"');
    if (!isImageCropTransform(paint.cropTransform)) {
      throw new InvalidPaintError(
        'cropTransform must contain six finite numbers',
      );
    }
  }
  if (paint.tileScale !== undefined) {
    if (paint.scaleMode !== 'tile')
      throw new InvalidPaintError('tileScale requires scaleMode "tile"');
    if (!Number.isFinite(paint.tileScale) || paint.tileScale <= 0) {
      throw new InvalidPaintError('tileScale must be a finite positive number');
    }
  }
}

const clampStops = (stops: Stop[]): Stop[] => {
  if (stops.length === 0)
    throw new InvalidPaintError('gradient requires at least one stop');
  return stops.map((s) => {
    assertHex(s.color);
    return { color: s.color, position: Math.min(1, Math.max(0, s.position)) };
  });
};

export function solid(color: Hex, opacity?: number): Solid {
  assertHex(color);
  return opacity === undefined
    ? { type: 'solid', color }
    : { type: 'solid', color, opacity };
}
export function linearGradient(o: {
  angle: number;
  stops: Stop[];
  opacity?: number;
  transform?: GradientTransform;
}): LinearGradient {
  const g: LinearGradient = {
    type: 'linear-gradient',
    angle: o.angle,
    stops: clampStops(o.stops),
  };
  if (o.opacity !== undefined) g.opacity = o.opacity;
  if (o.transform) g.transform = [...o.transform];
  return g;
}
export function radialGradient(o: {
  center?: Point;
  radius?: Point;
  stops: Stop[];
  opacity?: number;
  transform?: GradientTransform;
}): RadialGradient {
  const g: RadialGradient = {
    type: 'radial-gradient',
    center: o.center ? { ...o.center } : { x: 0.5, y: 0.5 },
    radius: o.radius ? { ...o.radius } : { x: 0.5, y: 0.5 },
    stops: clampStops(o.stops),
  };
  if (o.opacity !== undefined) g.opacity = o.opacity;
  if (o.transform) g.transform = [...o.transform];
  return g;
}

export function imageFill(o: {
  imageHash: string;
  scaleMode: ImageScaleMode;
  opacity?: number;
  adjustments?: ImageAdjustments;
  cropTransform?: ImageCropTransform;
  tileScale?: number;
}): ImagePaint {
  const paint: ImagePaint = {
    type: 'image',
    imageHash: o.imageHash,
    scaleMode: o.scaleMode,
    ...(o.opacity === undefined ? {} : { opacity: o.opacity }),
    ...(o.adjustments ? { adjustments: { ...o.adjustments } } : {}),
    ...(o.cropTransform
      ? { cropTransform: [...o.cropTransform] as ImageCropTransform }
      : {}),
    ...(o.tileScale === undefined ? {} : { tileScale: o.tileScale }),
  };
  assertValidImagePaint(paint);
  return paint;
}
