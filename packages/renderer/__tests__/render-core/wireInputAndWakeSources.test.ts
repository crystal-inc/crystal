import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import { wireInputAndWakeSources } from '../../src/render-core/wireInputAndWakeSources';
import { testCanvasStateProvider } from '../interactions/_testCanvasStateProvider';
import { nodeSelection } from '../_sceneSelection';

describe('local collaboration view publication', () => {
  it('publishes pointer and selection directly, follows viewport/page changes, and tears down', () => {
    const canvas = document.createElement('canvas');
    const graph = createStandaloneSceneGraph();
    let viewport = { x: 10, y: 20, scale: 2 };
    let page = 'a';
    let selection = nodeSelection(new Set<string>());
    const stateListeners = new Set<() => void>();
    const state = testCanvasStateProvider(graph, {
      getActivePageId: () => page,
      getViewport: () => viewport,
      getSelection: () => selection,
      getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
      subscribe: (callback: () => void) => {
        stateListeners.add(callback);
        return () => {
          stateListeners.delete(callback);
        };
      },
    });
    const publish = vi.fn();
    const presence: PresenceProvider = {
      getLocalPresence: () => null,
      setLocalPresence: () => {},
      getRemotePresences: () => new Map(),
      subscribe: () => () => {},
      setLocalKey: () => {},
      setSharedKey: () => {},
      getKeyedPresences: () => new Map(),
      subscribeKeyed: () => () => {},
      publishLocalViewState: publish,
    };
    const off = wireInputAndWakeSources({
      canvas,
      state,
      presence,
      onPointerDown: () => {},
      onPointerMove: () => {},
      onPointerUp: () => {},
      onPointerLeave: () => {},
      wake: () => {},
    });
    expect(publish).toHaveBeenLastCalledWith({
      pageId: 'a',
      cursor: null,
      selectedNodeIds: [],
      tool: 'move',
    });
    canvas.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 100, clientY: 200 }),
    );
    expect(publish.mock.lastCall![0].cursor).toEqual({ x: 45, y: 90 });
    viewport = { x: 20, y: 40, scale: 2 };
    page = 'b';
    selection = nodeSelection(new Set(['node']));
    for (const callback of stateListeners) callback();
    expect(publish).toHaveBeenLastCalledWith({
      pageId: 'b',
      cursor: { x: 40, y: 80 },
      selectedNodeIds: ['node'],
      tool: 'move',
    });
    off();
    expect(publish.mock.lastCall![0].cursor).toBeNull();
    const calls = publish.mock.calls.length;
    canvas.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 50, clientY: 50 }),
    );
    expect(publish).toHaveBeenCalledTimes(calls);
    expect(stateListeners.size).toBe(0);
  });
});
