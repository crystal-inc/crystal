import { canvasReference } from '@repo/api-contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgentComposerDrafts } from '@/features/agent/application/agentComposerDrafts';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function installDraftStorage() {
  const values = new Map<string, string>();
  const storage = {
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  vi.stubGlobal('window', { localStorage: storage });
  return values;
}

it('restores unsent new and existing chats without mixing documents or accounts', () => {
  installDraftStorage();
  const drafts = createAgentComposerDrafts('account-a');
  drafts.get('doc', null).setText('An unsent first message');
  drafts.get('doc', 'chat').setText('A follow-up');
  drafts.get('other-doc', null).setText('New chat in the other document');
  drafts.get('doc', 'sent').setText('Already sent');
  drafts.get('doc', 'sent').acceptSubmission('Already sent', []);
  drafts.clear();

  const reopened = createAgentComposerDrafts('account-a');
  expect(reopened.get('doc', null).store.getState().text).toBe(
    'An unsent first message',
  );
  expect(reopened.get('doc', 'chat').store.getState().text).toBe('A follow-up');
  expect(reopened.get('doc', 'sent').store.getState().text).toBe('');
  expect(reopened.get('other-doc', null).store.getState().text).toBe(
    'New chat in the other document',
  );
  expect(
    createAgentComposerDrafts('account-b').get('doc', 'chat').store.getState().text,
  ).toBe('');
  reopened.clear();
});

it('keeps live canvas selection out of the local copy until the user edits the draft', () => {
  installDraftStorage();
  const drafts = createAgentComposerDrafts('account');
  const draft = drafts.get('doc', null);
  const pill = canvasReference({ label: 'Hero', nodeIds: ['hero'] });
  draft.canvasReferenceState.provisional = { offsetFromEnd: 2, baseText: 'Use ' };
  draft.setText('Use ' + pill);
  draft.prependText('Earlier request');
  expect(draft.store.getState().text).toBe('Earlier request\nUse ' + pill);

  const otherInstance = createAgentComposerDrafts('account');
  expect(otherInstance.get('doc', null).store.getState().text).toBe(
    'Earlier request\nUse ',
  );
  otherInstance.clear();

  draft.discardProvisionalCanvasReference();
  expect(draft.store.getState().text).toBe('Earlier request\nUse ');
  const pinnedText = 'Use ' + pill + ' please';
  draft.setText(pinnedText);
  drafts.clear();

  const reopened = createAgentComposerDrafts('account');
  expect(reopened.get('doc', null).store.getState().text).toBe(pinnedText);
  reopened.clear();
});

it('expires a draft after 24 hours without edits and removes expired storage even for unopened chats', () => {
  const storage = installDraftStorage();
  vi.useFakeTimers();
  const day = 24 * 60 * 60 * 1000;
  const drafts = createAgentComposerDrafts('account');
  drafts.get('doc', 'expired').setText('Abandoned');
  drafts.clear();

  const reopened = createAgentComposerDrafts('account');
  const fresh = reopened.get('doc', null);
  fresh.setText('One');
  vi.advanceTimersByTime(day - 1);
  fresh.setText('Two');
  vi.advanceTimersByTime(1);
  expect(fresh.store.getState().text).toBe('Two');
  const anotherService = createAgentComposerDrafts('account');
  expect([...storage.values()]).toHaveLength(1);
  expect(anotherService.get('doc', 'expired').store.getState().text).toBe('');
  anotherService.clear();

  vi.advanceTimersByTime(day - 1);
  expect(fresh.store.getState().text).toBe('');
  expect(storage.size).toBe(0);
  reopened.clear();
});

describe('composer draft file lifecycle', () => {
  it('restores text around a pasted TXT after restarting the composer service', () => {
    installDraftStorage();
    const drafts = createAgentComposerDrafts('account');
    const draft = drafts.get('doc', 'chat');
    const text = 'ą'.repeat(10_001);
    draft.setAttachments([
      {
        id: 'paste',
        name: 'Pasted text.txt',
        kind: 'file',
        file: {
          name: 'Pasted text.txt',
          toFile: async () =>
            new File([text], 'Pasted text.txt', { type: 'text/plain' }),
        },
      },
    ]);
    draft.setText('Read [[attachment:paste]]before replying');
    drafts.clear();

    const reopened = createAgentComposerDrafts('account');
    expect(reopened.get('doc', 'chat').store.getState()).toEqual({
      text: 'Read before replying',
      attachments: [],
    });
    reopened.clear();
  });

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
