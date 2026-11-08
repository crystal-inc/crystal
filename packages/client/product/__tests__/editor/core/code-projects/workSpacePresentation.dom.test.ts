import { afterEach, expect, it } from 'vitest';
import {
  createWorkSpacePresentation,
  restoreAgentsPanels,
  restoreWorkSpaceView,
} from '@/features/editor/core/workspace/workSpacePresentation';

afterEach(() => localStorage.clear());

it('restores the selected chat per document while remembering Agents visibility per mode', () => {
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
  owner.set((current) => ({
    ...current,
    mode: 'code',
    listOpen: false,
    chatOpen: false,
  }));
  expect(restoreAgentsPanels('library-a:doc', 'design', true)).toEqual({
    listOpen: true,
    chatOpen: true,
  });
  expect(restoreAgentsPanels('library-a:doc', 'code', true)).toEqual({
    listOpen: false,
    chatOpen: false,
  });
  expect(restoreWorkSpaceView('library-a:doc')).toEqual({
    kind: 'chat',
    sessionId: 'selected',
  });
  expect(restoreWorkSpaceView('library-b:doc')).toEqual({
    kind: 'new-chat',
    modelId: null,
  });
  expect(restoreAgentsPanels('library-b:doc', 'code', true, true)).toEqual({
    listOpen: false,
    chatOpen: true,
  });
});

it('restores an empty chat without persisting failed hidden prompt contents', () => {
  const owner = createWorkSpacePresentation({
    documentKey: 'doc',
    documentId: 'doc',
    mode: 'code',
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
