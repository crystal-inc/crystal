import { describe, expect, it } from 'vitest';
import { computeImageHash } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { stageImagePaint } from '@/features/editor/core/images/stageImagePaint';

describe('stageImagePaint', () => {
  it('stores image bytes and returns a content-addressed fill paint', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `stage-image-${crypto.randomUUID()}`,
    });
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const file = new Blob([bytes], { type: 'image/png' });
    const expectedHash = computeImageHash(bytes);

    const first = await stageImagePaint(doc, file);
    const second = await stageImagePaint(doc, file);

    expect(first).toEqual({
      type: 'image',
      imageHash: expectedHash,
      scaleMode: 'fill',
    });
    expect(second).toEqual(first);
    expect(doc.getImage(expectedHash)).toEqual(bytes);
  });
});
