import { beforeEach, describe, expect, it } from 'vitest';
import { resetE2EEditorStorageBaseline } from '@/features/e2e-fixtures/editorStorageBaseline';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';

describe('E2E editor storage baseline', () => {
  beforeEach(() => localStorage.clear());

  it('forgets workspace panel width before the next mount', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.workSpaceWidth, 517);
    editorStorage.set(EDITOR_STORAGE_KEYS.workSpaceCollapsed, false);
    editorStorage.set(EDITOR_STORAGE_KEYS.codeWorkSpaceWidth, 816);
    editorStorage.set(EDITOR_STORAGE_KEYS.codeWorkSpaceCollapsed, true);

    resetE2EEditorStorageBaseline();

    expect(editorStorage.get(EDITOR_STORAGE_KEYS.workSpaceWidth, null)).toBe(
      null,
    );
    expect(
      editorStorage.get(EDITOR_STORAGE_KEYS.workSpaceCollapsed, null),
    ).toBeNull();
    expect(
      editorStorage.get(EDITOR_STORAGE_KEYS.codeWorkSpaceWidth, null),
    ).toBeNull();
    expect(
      editorStorage.get(EDITOR_STORAGE_KEYS.codeWorkSpaceCollapsed, null),
    ).toBeNull();
  });
});
