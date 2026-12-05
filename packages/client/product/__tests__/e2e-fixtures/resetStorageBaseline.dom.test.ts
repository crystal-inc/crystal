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
    editorStorage.set(EDITOR_STORAGE_KEYS.tokensPanelCollapsed, false);
    editorStorage.set(EDITOR_STORAGE_KEYS.agentsPanelWidth, 480);

    const tokensKey = `${EDITOR_STORAGE_KEYS.tokensPanelCollapsed}:document-a`;
    const viewKey = `${EDITOR_STORAGE_KEYS.workSpaceView}:agents:document-a`;
    const deselectionsKey = `${EDITOR_STORAGE_KEYS.codeCanvasDeselections}:document-a:page-a`;
    editorStorage.set(tokensKey, true);
    editorStorage.set(viewKey, { listOpen: true, chatOpen: false });
    editorStorage.set(deselectionsKey, ['frame-a']);
    editorStorage.set(EDITOR_STORAGE_KEYS.agentsPanelWidth, 480);

    resetE2EEditorStorageBaseline();

    expect(editorStorage.get(EDITOR_STORAGE_KEYS.workSpaceWidth, null)).toBe(
      null,
    );
    expect(editorStorage.get(tokensKey, null)).toBeNull();
    expect(editorStorage.get(viewKey, null)).toBeNull();
    expect(editorStorage.get(deselectionsKey, null)).toBeNull();
    expect(
      editorStorage.get(EDITOR_STORAGE_KEYS.agentsPanelWidth, null),
    ).toBeNull();
  });
});
