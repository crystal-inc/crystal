import { describe, expect, it } from 'vitest';
import {
  attachmentFromLink,
  attachmentFromPickedFile,
  mergeAttachments,
  normalizeLinkInput,
} from '@/features/agent/domain/agentAttachments';

describe('agent attachments', () => {
  it('keeps directory context as a path without a file body or preview', () => {
    const folder = attachmentFromPickedFile({
      kind: 'directory',
      name: 'screens.png',
      mediaType: 'inode/directory',
      localReference: {
        path: '/tmp/screens.png',
        name: 'screens.png',
        previewUrl: 'asset://invalid',
      },
      toFile: async () => {
        throw new Error('Must not materialize');
      },
    });
    expect(folder).toMatchObject({
      kind: 'folder',
      path: '/tmp/screens.png',
      name: 'screens.png',
    });
    expect(folder).not.toHaveProperty('file');
    expect(folder).not.toHaveProperty('previewUrl');
  });

  it('builds file and link chips and deduplicates them by path or URL', () => {
    const file = attachmentFromPickedFile({
      name: 'ref.png',
      localReference: {
        path: '/tmp/ref.png',
        name: 'ref.png',
        previewUrl: 'asset://ref',
      },
      toFile: async () => new File([], 'ref.png'),
    });
    expect(file).toMatchObject({
      name: 'ref.png',
      kind: 'image',
      path: '/tmp/ref.png',
      previewUrl: 'asset://ref',
    });
    expect(
      attachmentFromPickedFile({
        name: 'logo.svg',
        mediaType: 'image/svg+xml',
        toFile: async () => new File([], 'logo.svg'),
      }),
    ).toMatchObject({ name: 'logo.svg', kind: 'file' });
    const link = attachmentFromLink('https://stripe.com/pricing');
    expect(link).toMatchObject({
      kind: 'link',
      name: 'stripe.com/pricing',
      url: 'https://stripe.com/pricing',
    });
    expect(
      mergeAttachments(
        [file, link],
        [
          { ...file, id: 'other' },
          { ...link, id: 'again' },
        ],
      ),
    ).toEqual([file, link]);
    expect(normalizeLinkInput(' stripe.com ')).toBe('https://stripe.com/');
    expect(normalizeLinkInput('ftp://x')).toBeNull();
    expect(normalizeLinkInput('javascript:alert(1)')).toBeNull();
  });
});
