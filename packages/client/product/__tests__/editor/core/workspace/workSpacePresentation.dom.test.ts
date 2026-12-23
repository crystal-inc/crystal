import { afterEach, expect, it } from 'vitest';
import {
  createWorkSpacePresentation,
  sentDraftChat,
  restoreChatOpen,
  restoreWorkSpaceView,
} from '@/features/editor/core/workspace/workSpacePresentation';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';

afterEach(() => localStorage.clear());

it('restores the chat for the same document without leaking to another library', () => {
  const owner = createWorkSpacePresentation({
    documentKey: 'library-a:doc',
    chatOpen: false,
    view: { kind: 'new-chat', modelId: null },
  });
  owner.set((current) => ({
    ...current,
    chatOpen: true,
    view: { kind: 'chat', sessionId: 'selected' },
  }));
  expect(restoreChatOpen('library-a:doc', true)).toBe(true);
  expect(restoreWorkSpaceView('library-a:doc')).toEqual({
    kind: 'chat',
    sessionId: 'selected',
  });
  expect(restoreWorkSpaceView('library-b:doc')).toEqual({
    kind: 'new-chat',
    modelId: null,
  });
  expect(restoreChatOpen('library-b:doc', true)).toBe(false);
  expect(restoreChatOpen('library-a:doc', false)).toBe(false);
});

it('remembers an empty new chat, excluding transient delivery errors and prompt recovery', () => {
  const owner = createWorkSpacePresentation({
    documentKey: 'doc',
    chatOpen: true,
    view: { kind: 'chat', sessionId: 'old' },
  });
  owner.set((current) => ({
    ...current,
    view: {
      kind: 'new-chat',
      modelId: 'chosen',
      draft: 'Retry this',
      error: 'Delivery failed',
    },
  }));
  expect(restoreWorkSpaceView('doc')).toEqual({
    kind: 'new-chat',
    modelId: 'chosen',
  });
});

it('gives what the chat shows a tab, and keeps the tabs for the same document', () => {
  const open = (documentKey: string, chatOpen = false) =>
    createWorkSpacePresentation({
      documentKey,
      chatOpen,
      view: { kind: 'new-chat', modelId: null },
    });
  const owner = open('doc');
  expect(owner.getOpenChats()).toEqual([]);
  for (const sessionId of ['a', 'b', 'a'])
    owner.set((current) => ({
      ...current,
      chatOpen: true,
      view: { kind: 'chat', sessionId },
    }));
  owner.set((current) => ({
    ...current,
    view: { kind: 'new-chat', modelId: null },
  }));
  expect(owner.getOpenChats()).toEqual(['a', 'b', null]);
  owner.updateOpenChats((ids) => sentDraftChat(ids, 'c'));
  expect(open('doc').getOpenChats()).toEqual(['a', 'b', 'c']);
  expect(open('other').getOpenChats()).toEqual([]);
  expect(open('other', true).getOpenChats()).toEqual([null]);
});

it('falls back safely when stored preferences are invalid', () => {
  editorStorage.set(`${EDITOR_STORAGE_KEYS.workSpaceView}:doc`, {
    kind: 'chat',
    sessionId: '',
  });
  editorStorage.set(`${EDITOR_STORAGE_KEYS.workSpaceView}:agents:doc`, {
    chatOpen: 'yes',
  });
  expect(restoreWorkSpaceView('doc')).toEqual({
    kind: 'new-chat',
    modelId: null,
  });
  expect(restoreChatOpen('doc', true)).toBe(false);
});

it('reads what 1.0.x saved, whose chat list this editor does not have', () => {
  const key = `${EDITOR_STORAGE_KEYS.workSpaceView}:agents:doc`;
  editorStorage.set(key, { listOpen: true, chatOpen: true });
  expect(restoreChatOpen('doc', true)).toBe(true);
  editorStorage.set(key, { listOpen: true, chatOpen: false });
  expect(restoreChatOpen('doc', true)).toBe(false);
});

it('does not remove another preference when resetting a scoped family', () => {
  editorStorage.set(`${EDITOR_STORAGE_KEYS.workSpaceView}:doc`, true);
  editorStorage.set(`${EDITOR_STORAGE_KEYS.workSpaceView}-other`, true);
  editorStorage.removePrefix(EDITOR_STORAGE_KEYS.workSpaceView);
  expect(
    editorStorage.get(`${EDITOR_STORAGE_KEYS.workSpaceView}:doc`, null),
  ).toBeNull();
  expect(
    editorStorage.get(`${EDITOR_STORAGE_KEYS.workSpaceView}-other`, null),
  ).toBe(true);
});
