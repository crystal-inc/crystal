import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';
import {
  DEFAULT_CANVAS_PREFERENCES,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';

/**
 * Env is assigned by file name (the node project), not a `@vitest-environment`
 * directive — which the projects config does not honour for a `.test.ts`. So
 * `window` is absent by default: stub a minimal in-memory `window.localStorage`
 * so the local-preferences seam has a backing store, matching `editorStorage.test.ts`.
 */
function createLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
}

describe('canvas preferences', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { localStorage: createLocalStorageMock() });
    useCanvasPreferencesStore.setState(DEFAULT_CANVAS_PREFERENCES);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('hydrates a stored custom background after the module reloads', async () => {
    window.localStorage.setItem(
      `editor:${EDITOR_STORAGE_KEYS.canvasPreferences}`,
      JSON.stringify({
        background: { pattern: 'plain', color: '#112233' },
      }),
    );

    vi.resetModules();
    const { useCanvasPreferencesStore: reloadedStore } =
      await import('@/features/editor/core/stores/canvasPreferences');

    expect(reloadedStore.getState().background).toEqual({
      pattern: 'plain',
      color: '#112233',
    });
  });

  it('reads the preferences a 1.0.0 client stored, ignoring its retired fields', async () => {
    // Written by the 1.0.0 release, which still carried canvas autocomplete and Focus devices.
    window.localStorage.setItem(
      `editor:${EDITOR_STORAGE_KEYS.canvasPreferences}`,
      JSON.stringify({
        background: { pattern: 'dots', color: '#112233' },
        autocomplete: 'on',
        autocompletePropagation: false,
        focusDevices: { 'workspace-1': 'iphone-16' },
        propagationChoiceVersion: 2,
      }),
    );
    vi.resetModules();
    const { useCanvasPreferencesStore: reloadedStore } =
      await import('@/features/editor/core/stores/canvasPreferences');

    const state = reloadedStore.getState();
    expect(state.background).toEqual({ pattern: 'dots', color: '#112233' });
    expect(state.programAnimation).toBe(true);
    expect(state).not.toHaveProperty('autocomplete');
  });

  it('plays program animation unless a stored preference turned it off', async () => {
    // Stored before the setting existed: programs animate.
    window.localStorage.setItem(
      `editor:${EDITOR_STORAGE_KEYS.canvasPreferences}`,
      JSON.stringify({ background: { pattern: 'plain', color: '#112233' } }),
    );
    vi.resetModules();
    const before =
      await import('@/features/editor/core/stores/canvasPreferences');
    expect(before.useCanvasPreferencesStore.getState().programAnimation).toBe(
      true,
    );

    before.useCanvasPreferencesStore.getState().setProgramAnimation(false);
    vi.resetModules();
    const after =
      await import('@/features/editor/core/stores/canvasPreferences');
    expect(after.useCanvasPreferencesStore.getState().programAnimation).toBe(
      false,
    );
  });

  it('persists locally without writing Yjs, undo, or a peer-visible root', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'local-canvas-preferences',
    });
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
    expect(
      JSON.parse(
        window.localStorage.getItem(
          `editor:${EDITOR_STORAGE_KEYS.canvasPreferences}`,
        )!,
      ),
    ).toEqual({
      background: { pattern: 'plain', color: '#112233' },
      programAnimation: true,
    });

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
