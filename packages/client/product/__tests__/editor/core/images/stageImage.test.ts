import { describe, expect, it } from 'vitest';
import { computeImageHash } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  prepareRasterImage,
  stageImage,
} from '@/features/editor/core/images/stageImage';
import { stageImagePaint } from '@/features/editor/core/images/stageImagePaint';
import { ImageConversionError } from '@/shared/images/convertImage';
import { HEIC_BYTES, pngHeader } from '@test/shared/images/_imageBytes';

describe('stageImage', () => {
  it('keeps a PNG with the document under its SHA-256, byte for byte', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'stage-image' });
    const bytes = pngHeader(64, 48);
    const key = await stageImage(doc, new Blob([bytes]));
    expect(key).toBe(computeImageHash(bytes));
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(doc.getImage(key)).toEqual(bytes);
    expect(await stageImagePaint(doc, new Blob([bytes]))).toEqual({
      type: 'image',
      imageHash: key,
      scaleMode: 'fill',
    });
    await doc.destroy();
  });

  it('keeps SVG bytes as they are', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'stage-image-svg' });
    const bytes = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    );
    const key = await stageImage(
      doc,
      new Blob([bytes], { type: 'image/svg+xml' }),
    );
    expect(doc.getImage(key)).toEqual(bytes);
    await doc.destroy();
  });

  it('prepares a picture without giving it to a document', async () => {
    const png = pngHeader(64, 48);
    expect(await prepareRasterImage(new Blob([png]))).toEqual({
      key: computeImageHash(png),
      bytes: png,
      width: 64,
      height: 48,
    });
  });

  it('adds nothing for an image no decoder here reads', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'stage-image-heic',
    });
    await expect(
      stageImage(doc, new Blob([HEIC_BYTES])),
    ).rejects.toBeInstanceOf(ImageConversionError);
    expect(doc.getImage(computeImageHash(HEIC_BYTES))).toBeFalsy();
    await doc.destroy();
  });
});
