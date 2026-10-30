import * as W from '../generated/deltaLayoutV2';
import type {
  CanvasAnimationClip,
  CanvasAnimationPrimitive,
  CanvasAnimationRect,
} from './types';

export interface AnimationWireImage {
  readonly assetId: number;
  readonly width: number;
  readonly height: number;
  readonly padding: number;
}
const invalid = (): never => {
  throw new Error('Invalid canvas animation clip');
};
function uint(value: number, max = 0xffffffff): number {
  if (!Number.isInteger(value) || value < 0 || value > max) invalid();
  return value;
}
function finite(value: number): number {
  const canonical = Math.fround(value);
  if (!Number.isFinite(canonical)) invalid();
  return canonical;
}
function rect(value: CanvasAnimationRect): CanvasAnimationRect {
  if (value.length !== 4) invalid();
  const canonical: CanvasAnimationRect = [
    finite(value[0]),
    finite(value[1]),
    finite(value[2]),
    finite(value[3]),
  ];
  if (canonical[2] < 0 || canonical[3] < 0) invalid();
  return canonical;
}

/** Encodes immutable definitions only; images use the live serializer's asset IDs. */
export function encodeAnimationClip(
  clip: CanvasAnimationClip,
  resolveImage: (id: string) => AnimationWireImage,
): Uint8Array {
  const durationMs = finite(clip.durationMs);
  const introDurationMs = finite(clip.introDurationMs);
  if (
    durationMs <= 0 ||
    introDurationMs < 0 ||
    (!clip.loop && introDurationMs !== 0) ||
    clip.fill !== 'both' ||
    !['world', 'screen'].includes(clip.space)
  )
    invalid();
  const end = finite(durationMs + introDurationMs);
  rect(clip.bounds);
  if (clip.clip) rect(clip.clip);
  uint(clip.primitives.length, W.ANIMATION_MAX_PRIMITIVES);
  uint(clip.reducedMotion.primitives.length, W.ANIMATION_MAX_PRIMITIVES);
  const images = new Map<string, AnimationWireImage>();
  const image = (id: string): AnimationWireImage => {
    const old = images.get(id);
    if (old) return old;
    const next = resolveImage(id);
    if (!uint(next.assetId) || !uint(next.width) || !uint(next.height))
      invalid();
    uint(next.padding);
    if (next.padding * 2 >= Math.min(next.width, next.height)) invalid();
    images.set(id, next);
    return next;
  };
  const validateTimes = (
    items: readonly { readonly timeMs: number }[],
  ): void => {
    let prev = -1;
    for (const item of items) {
      const time = finite(item.timeMs);
      if (time < 0 || time <= prev || time > end) invalid();
      prev = time;
    }
  };
  const measure = (p: CanvasAnimationPrimitive): number => {
    rect(p.bounds);
    uint(p.tintSlot, 15);
    uint(p.samples.length, W.ANIMATION_MAX_SAMPLES);
    if (!p.samples.length) invalid();
    validateTimes(p.samples);
    for (const s of p.samples) {
      if (s.transform.length !== 6) invalid();
      s.transform.forEach(finite);
      const opacity = finite(s.opacity);
      if (opacity < 0 || opacity > 1) invalid();
    }
    let size =
      W.ANIMATION_PRIMITIVE_SIZE + p.samples.length * W.ANIMATION_SAMPLE_SIZE;
    if (p.kind === 'stroke') {
      uint(p.points.length, W.ANIMATION_MAX_POINTS);
      if (p.points.length < 2 || finite(p.widthCssPx) <= 0) invalid();
      for (const point of p.points) {
        if (point.length !== 2) invalid();
        point.forEach(finite);
      }
      return size + p.points.length * W.ANIMATION_POINT_SIZE;
    }
    if (p.kind === 'roundedRect') {
      if (
        finite(p.radius) < 0 ||
        finite(p.radius) > Math.min(...p.bounds.slice(2).map(finite)) / 2
      )
        invalid();
      return size;
    }
    if (p.kind !== 'mask' && p.kind !== 'image') invalid();
    uint(p.variants.length, W.ANIMATION_MAX_VARIANTS);
    if (!p.variants.length) invalid();
    let density = 0;
    for (const v of p.variants) {
      const nextDensity = finite(v.density);
      if (nextDensity <= density) invalid();
      density = nextDensity;
      const img = image(v.imageId);
      uint(v.frames.length, W.ANIMATION_MAX_FRAMES);
      if (!v.frames.length) invalid();
      validateTimes(v.frames);
      for (const frame of v.frames) {
        const [x, y, w, h] = rect(frame.rect);
        if (
          x < 0 ||
          y < 0 ||
          !w ||
          !h ||
          x + w > img.width ||
          y + h > img.height
        )
          invalid();
      }
      size +=
        W.ANIMATION_VARIANT_SIZE + v.frames.length * W.ANIMATION_FRAME_SIZE;
    }
    return size;
  };
  const primitives = [...clip.primitives, ...clip.reducedMotion.primitives];
  const size =
    W.ANIMATION_HEADER_SIZE +
    primitives.reduce((sum, p) => sum + measure(p), 0);
  uint(size, W.ANIMATION_MAX_BYTES);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  const record = (size: number) => {
    const base = offset;
    offset += size;
    return {
      u: (field: number, value: number) =>
        view.setUint32(base + field, value, true),
      f: (field: number, ...values: number[]) =>
        values.forEach((v, i) =>
          view.setFloat32(base + field + i * 4, v, true),
        ),
    };
  };
  const h = record(W.ANIMATION_HEADER_SIZE);
  h.u(W.ANIMATION_HEADER_OFFSET_MAGIC, W.ANIMATION_MAGIC);
  h.u(W.ANIMATION_HEADER_OFFSET_VERSION, W.ANIMATION_VERSION);
  h.u(W.ANIMATION_HEADER_OFFSET_BYTE_LENGTH, size);
  h.f(W.ANIMATION_HEADER_OFFSET_DURATION_MS, clip.durationMs);
  h.f(W.ANIMATION_HEADER_OFFSET_INTRO_DURATION_MS, clip.introDurationMs);
  h.u(
    W.ANIMATION_HEADER_OFFSET_FLAGS,
    (clip.loop ? 1 : 0) |
      (clip.space === 'screen' ? 2 : 0) |
      (clip.clip ? 4 : 0),
  );
  h.f(W.ANIMATION_HEADER_OFFSET_BOUNDS, ...clip.bounds);
  h.f(W.ANIMATION_HEADER_OFFSET_CLIP, ...(clip.clip ?? [0, 0, 0, 0]));
  h.u(W.ANIMATION_HEADER_OFFSET_PRIMITIVE_COUNT, clip.primitives.length);
  h.u(
    W.ANIMATION_HEADER_OFFSET_REDUCED_PRIMITIVE_COUNT,
    clip.reducedMotion.primitives.length,
  );
  for (const p of primitives) {
    const stroke = p.kind === 'stroke';
    const header = record(W.ANIMATION_PRIMITIVE_SIZE);
    header.u(
      W.ANIMATION_PRIMITIVE_OFFSET_KIND,
      p.kind === 'image'
        ? 0
        : p.kind === 'mask'
          ? 1
          : p.kind === 'stroke'
            ? 2
            : 3,
    );
    header.u(W.ANIMATION_PRIMITIVE_OFFSET_TINT_SLOT, p.tintSlot);
    header.f(W.ANIMATION_PRIMITIVE_OFFSET_BOUNDS, ...p.bounds);
    header.u(W.ANIMATION_PRIMITIVE_OFFSET_SAMPLE_COUNT, p.samples.length);
    header.u(
      W.ANIMATION_PRIMITIVE_OFFSET_VARIANT_COUNT,
      p.kind === 'image' || p.kind === 'mask' ? p.variants.length : 0,
    );
    header.u(
      W.ANIMATION_PRIMITIVE_OFFSET_POINT_COUNT,
      stroke ? p.points.length : 0,
    );
    header.u(W.ANIMATION_PRIMITIVE_OFFSET_CLOSED, stroke && p.closed ? 1 : 0);
    header.f(
      W.ANIMATION_PRIMITIVE_OFFSET_WIDTH_CSS_PX,
      stroke ? p.widthCssPx : 0,
    );
    header.f(
      W.ANIMATION_PRIMITIVE_OFFSET_RADIUS,
      p.kind === 'roundedRect' ? p.radius : 0,
    );
    for (const sample of p.samples) {
      const out = record(W.ANIMATION_SAMPLE_SIZE);
      out.f(W.ANIMATION_SAMPLE_OFFSET_TIME_MS, sample.timeMs);
      out.f(W.ANIMATION_SAMPLE_OFFSET_A, sample.transform[0]);
      out.f(W.ANIMATION_SAMPLE_OFFSET_B, sample.transform[1]);
      out.f(W.ANIMATION_SAMPLE_OFFSET_C, sample.transform[2]);
      out.f(W.ANIMATION_SAMPLE_OFFSET_D, sample.transform[3]);
      out.f(W.ANIMATION_SAMPLE_OFFSET_E, sample.transform[4]);
      out.f(W.ANIMATION_SAMPLE_OFFSET_F, sample.transform[5]);
      out.f(W.ANIMATION_SAMPLE_OFFSET_OPACITY, sample.opacity);
    }
    if (stroke) {
      for (const point of p.points) {
        const out = record(W.ANIMATION_POINT_SIZE);
        out.f(W.ANIMATION_POINT_OFFSET_X, point[0]);
        out.f(W.ANIMATION_POINT_OFFSET_Y, point[1]);
      }
    } else if (p.kind === 'image' || p.kind === 'mask')
      for (const v of p.variants) {
        const img = image(v.imageId);
        const out = record(W.ANIMATION_VARIANT_SIZE);
        out.f(W.ANIMATION_VARIANT_OFFSET_DENSITY, v.density);
        out.u(W.ANIMATION_VARIANT_OFFSET_ASSET_ID, img.assetId);
        out.u(W.ANIMATION_VARIANT_OFFSET_WIDTH, img.width);
        out.u(W.ANIMATION_VARIANT_OFFSET_HEIGHT, img.height);
        out.u(W.ANIMATION_VARIANT_OFFSET_PADDING, img.padding);
        out.u(W.ANIMATION_VARIANT_OFFSET_FRAME_COUNT, v.frames.length);
        for (const frame of v.frames) {
          const out = record(W.ANIMATION_FRAME_SIZE);
          out.f(W.ANIMATION_FRAME_OFFSET_TIME_MS, frame.timeMs);
          out.f(W.ANIMATION_FRAME_OFFSET_RECT, ...frame.rect);
        }
      }
  }
  if (offset !== size) throw new Error('Canvas animation schema mismatch');
  return bytes;
}
