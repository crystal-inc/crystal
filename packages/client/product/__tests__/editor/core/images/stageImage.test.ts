import { describe, expect, it } from 'vitest';
import { computeImageHash } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { stageImage } from '@/features/editor/core/images/stageImage';
import { stageImagePaint } from '@/features/editor/core/images/stageImagePaint';

const bytes = new Uint8Array([137, 80, 78, 71, 7, 7]);

describe('stageImage', () => {
  it('keeps the bytes with the document under their SHA-256', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'stage-image' });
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
});
