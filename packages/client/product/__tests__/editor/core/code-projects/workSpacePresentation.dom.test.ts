import { afterEach, expect, it } from 'vitest';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';
import {
  createWorkSpacePresentation,
  restoreAgentsPanels,
  restoreWorkSpaceView,
} from '@/features/editor/core/workspace/workSpacePresentation';

afterEach(() => localStorage.clear());

it('restores legacy visibility once and prioritizes the shared preference', () => {
  const documentKey = 'library-a:doc';
  const prefix = `${EDITOR_STORAGE_KEYS.workSpaceView}:agents`;
  editorStorage.set(`${prefix}:code:${documentKey}`, {
    listOpen: true,
    chatOpen: true,
  });
  expect(restoreAgentsPanels(documentKey)).toEqual({
    listOpen: true,
    chatOpen: true,
  });
  editorStorage.set(`${prefix}:design:${documentKey}`, {
    listOpen: true,
    chatOpen: false,
  });
  expect(restoreAgentsPanels(documentKey)).toEqual({
    listOpen: true,
    chatOpen: false,
  });
  const owner = createWorkSpacePresentation({
    documentKey,
    documentId: 'doc',
    ...restoreAgentsPanels(documentKey),
    view: { kind: 'new-chat', modelId: null },
  });
  owner.set((current) => ({ ...current, listOpen: false, chatOpen: false }));
  expect(restoreAgentsPanels(documentKey)).toEqual({
    listOpen: false,
    chatOpen: false,
  });
});

it('restores an empty chat without persisting failed hidden prompt contents', () => {
  const owner = createWorkSpacePresentation({
    documentKey: 'doc',
    documentId: 'doc',
    listOpen: false,
    chatOpen: true,
    view: { kind: 'chat', sessionId: 'old' },
  });
  owner.set((current) => ({
    ...current,
    view: {
      kind: 'new-chat',
      modelId: 'chosen',
      draft: '',
      error: 'Delivery failed',
    },
  }));
  expect(restoreWorkSpaceView('doc')).toEqual({
    kind: 'new-chat',
    modelId: 'chosen',
  });
});
