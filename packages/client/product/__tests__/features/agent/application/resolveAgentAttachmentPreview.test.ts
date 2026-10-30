import { describe, expect, it, vi } from 'vitest';
import { createAgentComposerDrafts } from '@/features/agent/application/agentComposerDrafts';
import { resolveAgentAttachmentPreview } from '@/features/agent/application/resolveAgentAttachmentPreview';
import { attachmentFromPickedFile } from '@/features/agent/domain/agentAttachments';

describe('attachment preview ownership', () => {
  it.each([null, 'existing-session'])(
    'resolves unsent Files in %s from their draft owner',
    async (sessionId) => {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:draft');
      const revoke = vi
        .spyOn(URL, 'revokeObjectURL')
        .mockImplementation(() => {});
      const drafts = createAgentComposerDrafts();
      const attachment = attachmentFromPickedFile({
        name: 'extensionless',
        mediaType: 'image/png',
        size: 10,
        toFile: async () =>
          new File(['bytes'], 'extensionless', { type: 'image/png' }),
      });
      const draft = drafts.get('doc', sessionId);
      draft.setAttachments([attachment]);
      const readAttachment = vi.fn(() => {
        throw new Error('Unsent IDs are not uploaded');
      });
      const readLocalFile = vi.fn();
      const source = await resolveAgentAttachmentPreview(
        { drafts, readAttachment, readLocalFile, openLocalFile: vi.fn() },
        { documentId: 'doc', sessionId },
        attachment,
      );
      expect(source).toEqual({ kind: 'image', src: 'blob:draft' });
      expect(readAttachment).not.toHaveBeenCalled();
      expect(readLocalFile).not.toHaveBeenCalled();
      expect(revoke).not.toHaveBeenCalled();
      draft.setAttachments([]);
      expect(revoke).toHaveBeenCalledWith('blob:draft');
      drafts.clear();
      vi.restoreAllMocks();
    },
  );
  it('keeps native original, poster and external-open resolution ahead of draft Files', async () => {
    const drafts = createAgentComposerDrafts();
    const file = {
      name: 'movie.mov',
      mediaType: 'video/quicktime',
      byteLength: 100,
      previewUrl: 'native:original',
      posterUrl: 'native:poster',
      canOpenExternally: true,
      path: '/movie.mov',
      deviceId: 'this-device',
      modifiedAt: 0,
    };
    const readLocalFile = vi.fn(async () => file);
    const openLocalFile = vi.fn(async () => {});
    const readAttachment = vi.fn();
    const attachment = attachmentFromPickedFile({
      name: file.name,
      localReference: { name: file.name, path: file.path },
      toFile: vi.fn(),
    });
    const source = await resolveAgentAttachmentPreview(
      { drafts, readLocalFile, openLocalFile, readAttachment },
      { documentId: 'doc', sessionId: null },
      attachment,
    );
    expect(source).toMatchObject({
      kind: 'video',
      src: 'native:original',
      posterUrl: 'native:poster',
    });
    if (source && source.kind !== 'external') await source.openExternal?.();
    expect(openLocalFile).toHaveBeenCalledWith({
      documentId: 'doc',
      reference: file,
    });
    expect(readAttachment).not.toHaveBeenCalled();
    drafts.clear();
  });

  it('resolves uploaded IDs through the session and ignores links', async () => {
    const drafts = createAgentComposerDrafts();
    const readAttachment = vi.fn(async () => ({
      name: 'photo.png',
      mediaType: 'image/png',
      base64: 'AA==',
    }));
    const service = {
      drafts,
      readAttachment,
      readLocalFile: vi.fn(),
      openLocalFile: vi.fn(),
    };
    const context = { documentId: 'doc', sessionId: 'session' };
    expect(
      await resolveAgentAttachmentPreview(service, context, {
        id: 'uploaded',
        kind: 'image',
        name: 'photo.png',
      }),
    ).toEqual({ kind: 'image', src: 'data:image/png;base64,AA==' });
    expect(readAttachment).toHaveBeenCalledWith({
      sessionId: 'session',
      attachmentId: 'uploaded',
    });
    expect(
      await resolveAgentAttachmentPreview(service, context, {
        id: 'link',
        kind: 'link',
        name: 'example',
        url: 'https://example.com/',
      }),
    ).toBeNull();
    expect(readAttachment).toHaveBeenCalledTimes(1);
    drafts.clear();
  });
});
