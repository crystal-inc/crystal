// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';
import {
  DEFAULT_CANVAS_PREFERENCES,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';

describe('canvas preferences', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useCanvasPreferencesStore.setState(DEFAULT_CANVAS_PREFERENCES);
  });

  it('persists locally without writing Yjs, undo, or a peer-visible root', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'local-canvas-preferences' });
    const updateListener = vi.fn();
    doc.ydoc.on('update', updateListener);
    const undoLength = doc.undo.undoStackLength;

    useCanvasPreferencesStore.getState().setBackground({
      pattern: 'plain',
      color: '#112233',
    });

    expect(useCanvasPreferencesStore.getState().background).toEqual({
      pattern: 'plain',
      color: '#112233',
    });
    expect(updateListener).not.toHaveBeenCalled();
    expect(doc.undo.undoStackLength).toBe(undoLength);
    expect(JSON.parse(window.localStorage.getItem(`editor:${EDITOR_STORAGE_KEYS.canvasPreferences}`)!))
      .toEqual({ background: { pattern: 'plain', color: '#112233' } });

    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc.ydoc));
    expect(peer.share.has('canvasBackground')).toBe(false);

    await doc.destroy();
  });

  it('updates a partial background against the latest local value', () => {
    useCanvasPreferencesStore.getState().setBackground({ color: '#abcdef' });
    useCanvasPreferencesStore.getState().setBackground({ pattern: 'plain' });

    expect(useCanvasPreferencesStore.getState().background).toEqual({
      pattern: 'plain',
      color: '#abcdef',
    });
  });
});
