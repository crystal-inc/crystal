import { describe, expect, it } from 'vitest';
import {
  attachmentFromLocalFile,
  mergeAttachments,
} from '@/features/editor/ai-chat/attachmentModel';

describe('AI attachment references', () => {
  it('classifies image extensions without reading contents', () => {
    expect(
      attachmentFromLocalFile({
        path: '/tmp/hero.WEBP',
        name: 'hero.WEBP',
        previewUrl: 'asset://hero',
      }),
    ).toMatchObject({
      path: '/tmp/hero.WEBP',
      name: 'hero.WEBP',
      kind: 'image',
      previewUrl: 'asset://hero',
    });

    expect(
      attachmentFromLocalFile({
        path: '/tmp/brief.md',
        name: 'brief.md',
      }),
    ).toMatchObject({ kind: 'file' });
  });

  it('deduplicates by exact local path', () => {
    const first = attachmentFromLocalFile({
      path: '/tmp/hero.png',
      name: 'hero.png',
    });
    const duplicate = { ...first, id: 'another-id' };

    expect(mergeAttachments([first], [duplicate])).toEqual([first]);
  });
});
