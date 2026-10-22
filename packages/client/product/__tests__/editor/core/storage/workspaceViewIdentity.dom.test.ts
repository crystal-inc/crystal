import { expect, it } from 'vitest';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { useOpenPageTabsStore } from '@/features/editor/core/stores/openPageTabs';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';
import type { WorkspaceRef } from '@repo/workspace';
it('keeps same-ID native page preferences separate and reads previous hosted UI state', () => {
  const ref = (libraryId: string): WorkspaceRef => ({
    workspaceId: 'same-id',
    origin: { kind: 'local', accountId: 'account', libraryId },
  });
  const a = workspaceViewIdentity('same-id', ref('library-a'));
  const b = workspaceViewIdentity('same-id', ref('library-b'));
  const hosted = workspaceViewIdentity('same-id', {
    workspaceId: 'same-id',
    origin: {
      kind: 'hosted',
      accountId: 'account',
      endpoint: 'https://api.example.test/',
      sessionId: 'current-session',
    },
  });
  editorStorage.set(EDITOR_STORAGE_KEYS.openPageTabs, {
    'same-id': ['legacy-page'],
  });
  const store = useOpenPageTabsStore.getState();
  store.setWorkspaceId(a.key, a.legacyKey);
  expect(useOpenPageTabsStore.getState().open).toBeNull();
  useOpenPageTabsStore.getState().setOpen(['native-page']);
  store.setWorkspaceId(b.key, b.legacyKey);
  expect(useOpenPageTabsStore.getState().open).toBeNull();
  store.setWorkspaceId(a.key, a.legacyKey);
  expect(useOpenPageTabsStore.getState().open).toEqual(['native-page']);
  store.setWorkspaceId(hosted.key, hosted.legacyKey);
  expect(useOpenPageTabsStore.getState().open).toEqual(['legacy-page']);
});
