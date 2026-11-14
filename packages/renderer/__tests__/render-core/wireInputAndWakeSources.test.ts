import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import { wireInputAndWakeSources } from '../../src/render-core/wireInputAndWakeSources';
import { ProgramPointerTracker } from '../../src/render-core/engine/ProgramPointerTracker';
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
      pointer: new ProgramPointerTracker(),
      onProgramPointerChange: () => {},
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

describe('program pointer tracking', () => {
  function wire() {
    const canvas = document.createElement('canvas');
    const graph = createStandaloneSceneGraph();
    let viewport = { x: 10, y: 20, scale: 2 };
    const state = testCanvasStateProvider(graph, {
      getActivePageId: () => 'a',
      getViewport: () => viewport,
      getSelection: () => nodeSelection(new Set<string>()),
      getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
      subscribe: () => () => {},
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
    const pointer = new ProgramPointerTracker();
    const changed = vi.fn();
    const off = wireInputAndWakeSources({
      canvas,
      state,
      presence,
      onPointerDown: () => {},
      onPointerMove: () => {},
      onPointerUp: () => {},
      onPointerLeave: () => {},
      pointer,
      onProgramPointerChange: changed,
      wake: () => {},
    });
    return {
      canvas,
      pointer,
      changed,
      publish,
      off,
      setViewport: (v: typeof viewport) => {
        viewport = v;
      },
      sample: () => pointer.sample(viewport),
    };
  }

  it('reports a move, a press and a release once each, in world space', () => {
    const { canvas, changed, sample, off } = wire();
    canvas.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 100, clientY: 200 }),
    );
    expect(sample()).toEqual({ worldX: 45, worldY: 90, flags: 1 });
    // The same position again is no change.
    canvas.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 100, clientY: 200 }),
    );
    expect(changed).toHaveBeenCalledTimes(1);
    canvas.dispatchEvent(
      new MouseEvent('pointerdown', { clientX: 100, clientY: 200, buttons: 1 }),
    );
    expect(sample().flags).toBe(3);
    canvas.dispatchEvent(
      new MouseEvent('pointerup', { clientX: 100, clientY: 200, buttons: 0 }),
    );
    expect(sample().flags).toBe(1);
    expect(changed).toHaveBeenCalledTimes(3);
    off();
  });

  it('follows the camera under a still pointer', () => {
    const { canvas, sample, setViewport, off } = wire();
    canvas.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 100, clientY: 200 }),
    );
    setViewport({ x: -150, y: 75, scale: 2 });
    expect(sample()).toEqual({ worldX: 125, worldY: 62.5, flags: 1 });
    off();
  });

  it('publishes absent when the pointer leaves or the window blurs', () => {
    const { canvas, changed, sample, off } = wire();
    canvas.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 100, clientY: 200 }),
    );
    canvas.dispatchEvent(new MouseEvent('pointerleave'));
    expect(sample()).toEqual({ worldX: 0, worldY: 0, flags: 0 });
    canvas.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 100, clientY: 200, buttons: 1 }),
    );
    window.dispatchEvent(new Event('blur'));
    expect(sample().flags).toBe(0);
    expect(changed).toHaveBeenCalledTimes(4);
    off();
    // Torn down: nothing is tracked any more.
    canvas.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 1, clientY: 1 }),
    );
    expect(changed).toHaveBeenCalledTimes(4);
  });

  it('shows collaborators the cursor gone as soon as the window blurs', () => {
    const { canvas, publish, off } = wire();
    canvas.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 100, clientY: 200 }),
    );
    expect(publish.mock.lastCall![0].cursor).toEqual({ x: 45, y: 90 });
    window.dispatchEvent(new Event('blur'));
    expect(publish.mock.lastCall![0].cursor).toBeNull();
    off();
  });

  it('a cancelled pointer releases the button without moving the pointer or the cursor', () => {
    const { canvas, changed, publish, sample, off } = wire();
    canvas.dispatchEvent(
      new MouseEvent('pointerdown', { clientX: 100, clientY: 200, buttons: 1 }),
    );
    expect(sample()).toEqual({ worldX: 45, worldY: 90, flags: 3 });
    const published = publish.mock.calls.length;
    canvas.dispatchEvent(
      new MouseEvent('pointercancel', { clientX: 0, clientY: 0, buttons: 0 }),
    );
    expect(sample()).toEqual({ worldX: 45, worldY: 90, flags: 1 });
    expect(changed).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(published);
    off();
  });
});
