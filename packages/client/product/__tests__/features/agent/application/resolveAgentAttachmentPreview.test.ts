import { describe, expect, it, vi } from 'vitest';
import { createAgentComposerDrafts } from '@/features/agent/application/agentComposerDrafts';
import { resolveAgentAttachmentPreview } from '@/features/agent/application/resolveAgentAttachmentPreview';
import { attachmentFromPickedFile } from '@/features/agent/domain/agentAttachments';

describe('attachment preview ownership', () => {
  it('resolves and releases unsent previews independently for new and existing drafts', async () => {
    const createUrl = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:new')
      .mockReturnValueOnce('blob:existing');
    const revoke = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {});
    const drafts = createAgentComposerDrafts();
    const readAttachment = vi.fn(() => {
      throw new Error('Unsent IDs are not uploaded');
    });
    const readLocalFile = vi.fn();
    const service = {
      drafts,
      readAttachment,
      readLocalFile,
      registerPickedFile: vi.fn(),
      openLocalFile: vi.fn(),
    };
    try {
      const entries = [
        { sessionId: null, preview: 'blob:new' },
        { sessionId: 'existing-session', preview: 'blob:existing' },
      ].map(({ sessionId, preview }) => {
        const attachment = attachmentFromPickedFile({
          name: 'extensionless',
          mediaType: 'image/png',
          size: 10,
          toFile: async () =>
            new File(['bytes'], 'extensionless', { type: 'image/png' }),
        });
        const draft = drafts.get('doc', sessionId);
        draft.setAttachments([attachment]);
        return { sessionId, preview, attachment, draft };
      });
      for (const { sessionId, preview, attachment } of entries) {
        expect(
          await resolveAgentAttachmentPreview(
            service,
            { documentId: 'doc', sessionId },
            attachment,
          ),
        ).toEqual({ kind: 'image', src: preview });
      }
      expect(readAttachment).not.toHaveBeenCalled();
      expect(readLocalFile).not.toHaveBeenCalled();
      expect(revoke).not.toHaveBeenCalled();
      entries[0]!.draft.setAttachments([]);
      expect(revoke.mock.calls).toEqual([['blob:new']]);
      entries[1]!.draft.setAttachments([]);
      expect(revoke.mock.calls).toEqual([['blob:new'], ['blob:existing']]);
    } finally {
      drafts.clear();
      createUrl.mockRestore();
      revoke.mockRestore();
    }
  });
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
    const registerPickedFile = vi.fn(async () => file);
    const readLocalFile = vi.fn(async () => null);
    const openLocalFile = vi.fn(async () => {});
    const readAttachment = vi.fn();
    const attachment = attachmentFromPickedFile({
      name: file.name,
      localReference: { name: file.name, path: file.path },
      toFile: vi.fn(),
    });
    const source = await resolveAgentAttachmentPreview(
      {
        drafts,
        readLocalFile,
        registerPickedFile,
        openLocalFile,
        readAttachment,
      },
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
    expect(registerPickedFile).toHaveBeenCalledWith({
      documentId: 'doc',
      path: file.path,
    });
    expect(readLocalFile).not.toHaveBeenCalled();
    expect(readAttachment).not.toHaveBeenCalled();
    drafts.clear();
  });

  it('resolves historical paths without promoting them to picker grants', async () => {
    const drafts = createAgentComposerDrafts();
    const readLocalFile = vi.fn(async () => null);
    const registerPickedFile = vi.fn();
    expect(
      await resolveAgentAttachmentPreview(
        {
          drafts,
          readLocalFile,
          registerPickedFile,
          readAttachment: vi.fn(),
          openLocalFile: vi.fn(),
        },
        { documentId: 'doc', sessionId: 'session' },
        {
          id: 'history',
          kind: 'image',
          name: 'photo.png',
          path: '/photo.png',
          previewUrl: 'asset://stale',
        },
      ),
    ).toBeNull();
    expect(readLocalFile).toHaveBeenCalledWith({
      documentId: 'doc',
      reference: { path: '/photo.png' },
    });
    expect(registerPickedFile).not.toHaveBeenCalled();
    drafts.clear();
  });

  it('keeps a denied picker grant denied instead of falling back to a supplied preview URL', async () => {
    const drafts = createAgentComposerDrafts();
    const registerPickedFile = vi.fn(async () => {
      throw new Error('LOCAL_AI_FILE_NOT_SELECTED');
    });
    await expect(
      resolveAgentAttachmentPreview(
        {
          drafts,
          registerPickedFile,
          readLocalFile: vi.fn(),
          readAttachment: vi.fn(),
          openLocalFile: vi.fn(),
        },
        { documentId: 'doc', sessionId: null },
        attachmentFromPickedFile({
          name: 'photo.png',
          localReference: {
            name: 'photo.png',
            path: '/photo.png',
            previewUrl: 'asset://picked',
          },
          toFile: vi.fn(),
        }),
      ),
    ).rejects.toThrow('LOCAL_AI_FILE_NOT_SELECTED');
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
      registerPickedFile: vi.fn(),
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

it('never resolves, opens or materializes a folder preview', async () => {
  const drafts = createAgentComposerDrafts();
  const readLocalFile = vi.fn();
  const registerPickedFile = vi.fn();
  const readAttachment = vi.fn();
  const openLocalFile = vi.fn();
  const toFile = vi.fn();
  const attachment = {
    id: 'folder',
    kind: 'folder' as const,
    name: 'references.png',
    path: '/references.png',
    file: { name: 'references.png', toFile },
  };
  const draft = drafts.get('doc', 'session');
  draft.setAttachments([attachment]);
  await draft.resolvePreview(attachment);
  expect(
    await resolveAgentAttachmentPreview(
      {
        drafts,
        readLocalFile,
        registerPickedFile,
        readAttachment,
        openLocalFile,
      },
      { documentId: 'doc', sessionId: 'session' },
      attachment,
    ),
  ).toBeNull();
  expect(readLocalFile).not.toHaveBeenCalled();
  expect(registerPickedFile).not.toHaveBeenCalled();
  expect(readAttachment).not.toHaveBeenCalled();
  expect(openLocalFile).not.toHaveBeenCalled();
  expect(toFile).not.toHaveBeenCalled();
  drafts.clear();
});
