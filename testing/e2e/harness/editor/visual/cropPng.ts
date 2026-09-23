import { decode, encode } from 'fast-png';

import type { Rect } from '../../core/input/input.ts';

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function cropPngToRect(
  png: Buffer,
  sourceBounds: Readonly<Rect>,
  targetBounds: Readonly<Rect>,
  padding = 0,
): Buffer {
  const image = decode(png);
  if (image.depth !== 8) {
    throw new Error('PNG crop requires an 8-bit image');
  }
  if (sourceBounds.width <= 0 || sourceBounds.height <= 0) {
    throw new Error('PNG crop source bounds must have positive dimensions');
  }

  const scaleX = image.width / sourceBounds.width;
  const scaleY = image.height / sourceBounds.height;
  const relativeLeft = targetBounds.x - sourceBounds.x;
  const relativeTop = targetBounds.y - sourceBounds.y;
  const left = clamp(
    Math.floor((relativeLeft - padding) * scaleX),
    0,
    image.width,
  );
  const top = clamp(
    Math.floor((relativeTop - padding) * scaleY),
    0,
    image.height,
  );
  const right = clamp(
    Math.ceil((relativeLeft + targetBounds.width + padding) * scaleX),
    0,
    image.width,
  );
  const bottom = clamp(
    Math.ceil((relativeTop + targetBounds.height + padding) * scaleY),
    0,
    image.height,
  );
  if (right <= left || bottom <= top) {
    throw new Error('PNG crop target does not intersect the source image');
  }

  const width = right - left;
  const height = bottom - top;
  const data = new Uint8Array(width * height * image.channels);
  const sourceStride = image.width * image.channels;
  const targetStride = width * image.channels;
  for (let row = 0; row < height; row += 1) {
    const sourceOffset = (top + row) * sourceStride + left * image.channels;
    const targetOffset = row * targetStride;
    data.set(
      image.data.subarray(sourceOffset, sourceOffset + targetStride),
      targetOffset,
    );
  }

  return Buffer.from(
    encode({
      width,
      height,
      channels: image.channels,
      depth: 8,
      data,
    }),
  );
}
