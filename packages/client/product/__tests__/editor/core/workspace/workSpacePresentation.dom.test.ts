import { afterEach, expect, it } from 'vitest';
import {
  createWorkSpacePresentation,
  restoreAgentsPanels,
  restoreWorkSpaceView,
} from '@/features/editor/core/workspace/workSpacePresentation';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';

afterEach(() => localStorage.clear());

it('restores chat and Agents visibility for the same document without leaking to another library', () => {
  const owner = createWorkSpacePresentation({
    documentKey: 'library-a:doc',
    documentId: 'doc',
    mode: 'design',
    listOpen: false,
    chatOpen: false,
    view: { kind: 'new-chat', modelId: null },
  });
  owner.set((current) => ({
    ...current,
    listOpen: true,
    chatOpen: true,
    view: { kind: 'chat', sessionId: 'selected' },
  }));
  expect(restoreAgentsPanels('library-a:doc', 'design', true)).toEqual({
    listOpen: true,
    chatOpen: true,
  });
  expect(restoreWorkSpaceView('library-a:doc')).toEqual({
    kind: 'chat',
    sessionId: 'selected',
  });
  expect(restoreWorkSpaceView('library-b:doc')).toEqual({
    kind: 'new-chat',
    modelId: null,
  });
  expect(restoreAgentsPanels('library-b:doc', 'design', true)).toEqual({
    listOpen: false,
    chatOpen: false,
  });
  expect(restoreAgentsPanels('library-a:doc', 'design', false)).toEqual({
    listOpen: false,
    chatOpen: false,
  });
});

it('remembers an empty new chat, excluding transient delivery errors and prompt recovery', () => {
  const owner = createWorkSpacePresentation({
    documentKey: 'doc',
    documentId: 'doc',
    mode: 'design',
    listOpen: false,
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

it('falls back safely when stored preferences are invalid', () => {
  editorStorage.set(`${EDITOR_STORAGE_KEYS.workSpaceView}:doc`, {
    kind: 'chat',
    sessionId: '',
  });
  editorStorage.set(`${EDITOR_STORAGE_KEYS.workSpaceView}:agents:design:doc`, {
    chatOpen: 'yes',
  });
  expect(restoreWorkSpaceView('doc')).toEqual({
    kind: 'new-chat',
    modelId: null,
  });
  expect(restoreAgentsPanels('doc', 'design', true)).toEqual({
    listOpen: false,
    chatOpen: false,
  });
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
