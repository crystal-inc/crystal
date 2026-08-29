import { beforeEach, describe, expect, it } from 'vitest';
import { resetE2EEditorStorageBaseline } from '@/features/e2e-fixtures/editorStorageBaseline';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';

describe('E2E editor storage baseline', () => {
  beforeEach(() => localStorage.clear());

  it('forgets workspace panel persistence before the next mount', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.workSpaceCollapsed, false);
    editorStorage.set(EDITOR_STORAGE_KEYS.workSpaceWidth, 517);

    resetE2EEditorStorageBaseline();

    expect(
      editorStorage.get(EDITOR_STORAGE_KEYS.workSpaceCollapsed, true),
    ).toBe(true);
    expect(editorStorage.get(EDITOR_STORAGE_KEYS.workSpaceWidth, null)).toBe(
      null,
    );
  });
});
