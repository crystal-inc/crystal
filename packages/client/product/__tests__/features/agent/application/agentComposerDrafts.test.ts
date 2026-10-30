import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgentComposerDrafts } from '@/features/agent/application/agentComposerDrafts';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

afterEach(() => vi.restoreAllMocks());

describe('composer draft file lifecycle', () => {
  it('retains a pasted file preview on navigation, releases it on removal and recreates it on undo', async () => {
    const create = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:first')
      .mockReturnValueOnce('blob:undo');
    const revoke = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => undefined);
    const drafts = createAgentComposerDrafts();
    const draft = drafts.get('doc', 'chat');
    const attachment: AiAttachmentRef = {
      id: 'file',
      name: 'photo.png',
      kind: 'image',
      file: {
        name: 'photo.png',
        toFile: async () => new File([], 'photo.png'),
      },
    };
    draft.setAttachments([attachment]);
    draft.loadPreview(attachment);
    await vi.waitFor(() =>
      expect(draft.store.getState().attachments[0]?.previewUrl).toBe(
        'blob:first',
      ),
    );
    expect(drafts.get('doc', 'chat')).toBe(draft);
    expect(revoke).not.toHaveBeenCalled();
    const restored = draft.store.getState().attachments[0]!;
    draft.setAttachments([]);
    expect(revoke).toHaveBeenCalledWith('blob:first');
    draft.setAttachments([restored]);
    draft.loadPreview(restored);
    await vi.waitFor(() =>
      expect(draft.store.getState().attachments[0]?.previewUrl).toBe(
        'blob:undo',
      ),
    );
    expect(create).toHaveBeenCalledTimes(2);
    drafts.clear();
    expect(revoke).toHaveBeenCalledWith('blob:undo');
    expect(draft.store.getState()).toEqual({ text: '', attachments: [] });
  });

  it('reconciles send acceptance atomically and keeps previews referenced by newer text', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:retained');
    const revoke = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {});
    const drafts = createAgentComposerDrafts();
    const draft = drafts.get('doc', 'chat');
    const attachment: AiAttachmentRef = {
      id: 'file',
      name: 'photo.png',
      kind: 'image',
      file: {
        name: 'photo.png',
        toFile: async () => new File([], 'photo.png'),
      },
    };
    draft.setAttachments([attachment]);
    await draft.resolvePreview(attachment);
    const submitted = draft.store.getState().attachments;
    draft.setText('Use [[attachment:file]] with a blue background');
    const changes = vi.fn();
    const release = draft.store.subscribe(changes);
    draft.acceptSubmission('Use [[attachment:file]]', submitted);
    expect(draft.store.getState().attachments).toEqual(submitted);
    expect(draft.store.getState().attachments[0]?.previewUrl).toBe(
      'blob:retained',
    );
    expect(revoke).not.toHaveBeenCalled();
    changes.mockClear();
    draft.acceptSubmission(draft.store.getState().text, submitted);
    expect(changes).toHaveBeenCalledTimes(1);
    expect(draft.store.getState()).toEqual({ text: '', attachments: [] });
    expect(revoke).toHaveBeenCalledWith('blob:retained');
    release();
    drafts.clear();
  });

  it('ignores late file reads and edits after the account owner is retired', async () => {
    const create = vi.spyOn(URL, 'createObjectURL');
    let resolve!: (file: File) => void;
    const file = {
      name: 'photo.png',
      toFile: () =>
        new Promise<File>((done) => {
          resolve = done;
        }),
    };
    const drafts = createAgentComposerDrafts();
    const draft = drafts.get('doc', null, 'secret draft');
    const attachment: AiAttachmentRef = {
      id: 'file',
      name: file.name,
      kind: 'image',
      file,
    };
    draft.setAttachments([attachment]);
    draft.loadPreview(attachment);
    drafts.clear();
    draft.setText('late edit');
    draft.setAttachments([attachment]);
    resolve(new File([], file.name));
    await Promise.resolve();
    expect(create).not.toHaveBeenCalled();
    expect(draft.store.getState()).toEqual({ text: '', attachments: [] });
    expect(drafts.get('doc', null).store.getState()).toEqual({
      text: '',
      attachments: [],
    });
  });
});
