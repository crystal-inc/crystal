// packages/renderer/__tests__/render-core/RenderCoreHost.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import type { RGBA } from '@repo/paint';
import { RenderCoreCanvasEngine } from '../../src/render-core/RenderCoreCanvasEngine';
import type { RenderCoreHost } from '../../src/render-core/RenderCoreHost';
import { SpatialIndexSystem } from '../../src/systems/SpatialIndexSystem';
import {
  resolveExtentsFromSource,
  setActiveTextLayoutSource,
} from '../../src/render-core/activeTextLayoutSource';
import type { CanvasStateProvider } from '../../src/types';
import type { GesturePresence, PresenceProvider } from '../../src/core/PresenceProvider';

/**
 * A recording {@link RenderCoreHost}: the Task-1 conformance object. It records
 * the host-owned text read-backs so the test can prove the engine drives
 * `textExtents` / `layoutSnapshot` THROUGH the host (not the old raw `readback`
 * wasm exports). `textExtents` returns a fixed known value the test asserts
 * propagates out of `resolveExtentsFromSource`.
 */
function recordingHost(extents: { width: number; height: number }): {
  host: RenderCoreHost;
  textExtents: ReturnType<typeof vi.fn>;
  layoutSnapshot: ReturnType<typeof vi.fn>;
} {
  const textExtents = vi.fn((_nodeId: number) => extents);
  const layoutSnapshot = vi.fn((_nodeId: number): Uint8Array | null => null);
  const host: RenderCoreHost = {
    applyDeltas: () => 0,
    setViewport: () => {},
    setChrome: () => {},
    setBackground: () => {},
    setModifier: () => {},
    setModifierBox: () => {},
    setModifierCorner: () => {},
    registerFont: () => {},
    registerAsset: () => {},
    cleanModifiers: () => {},
    render: () => 0,
    isContextLost: () => false,
    textExtents,
    layoutSnapshot,
    samplePixel: (): RGBA | null => null,
    teardown: () => {},
  };
  return { host, textExtents, layoutSnapshot };
}

function makePresence(): PresenceProvider {
  let local: GesturePresence | null = null;
  const subs = new Set<() => void>();
  return {
    getLocalPresence: () => local,
    setLocalPresence: (next: GesturePresence | null) => {
      local = next;
      subs.forEach((c) => c());
    },
    getRemotePresences: () => new Map(),
    subscribe: (cb: () => void) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  } as unknown as PresenceProvider;
}

function makeStateProvider(initial: SceneGraph): { provider: CanvasStateProvider } {
  const graph = initial;
  const subs = new Set<() => void>();
  let viewport = { x: 0, y: 0, scale: 1 };
  const provider = {
    getScene: () => ({ nodes: graph.getAllNodes(), rootIds: graph.getRootIds() }),
    getGraph: () => graph,
    getSelection: () => ({ selectedIds: new Set<string>(), hoveredId: null, dropTargetFrameId: null }),
    getViewport: () => viewport,
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getTheme: () => ({
      theme: 'light' as const,
      dotColor: 0xcccccc,
      background: 0xf5f5f5,
      primaryColor: 0x4f6ef7,
      selectionColor: 0x0d99ff,
      backgroundPattern: 'dots' as const,
      canvasColor: '#f5f5f5',
    }),
    getEditingPathId: () => null,
    getPages: () => [{ id: 'p1', name: 'Page 1' }],
    getActivePageId: () => 'p1',
    getLocks: () => ({ isEscapeLocked: () => false, isEnterLocked: () => false }),
    addNode: vi.fn(), removeNode: vi.fn(), moveNode: vi.fn(),
    reorderChildren: vi.fn(), updateNode: vi.fn(), updateComponent: vi.fn(),
    updateCollectionItem: vi.fn(), insertCollectionItem: vi.fn(), removeCollectionItem: vi.fn(),
    commit: (_l: string, fn: () => void) => Promise.resolve(fn()),
    commitEphemeral: (fn: () => void) => fn(),
    select: vi.fn(), deselect: vi.fn(), toggleSelect: vi.fn(),
    clearSelection: vi.fn(), setHovered: vi.fn(), setDropTargetFrame: vi.fn(),
    setViewport: (v: Partial<typeof viewport>) => {
      viewport = { ...viewport, ...v };
    },
    setActiveTool: vi.fn(), setActiveSubTool: vi.fn(), setCursor: vi.fn(),
    setActivePage: vi.fn(),
    setLock: vi.fn(), clearLock: vi.fn(), tryReleaseLock: vi.fn(), setEditingPathId: vi.fn(),
    getEditingState: () => ({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null }),
    enterEditing: vi.fn(), exitEditing: vi.fn(), updateEditingCursor: vi.fn(),
    createComponentFromSelection: vi.fn(),
    createInstance: vi.fn().mockReturnValue(null),
    removeComponent: vi.fn(),
    toggleAutoLayoutOnSelection: vi.fn(),
    subscribe: (cb: () => void) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    getVariableStore: () => null,
  } as unknown as CanvasStateProvider;
  return { provider };
}

let rafQueue: FrameRequestCallback[] = [];
function flushFrames(n = 1): void {
  for (let i = 0; i < n; i++) {
    const queued = rafQueue;
    rafQueue = [];
    for (const cb of queued) cb(performance.now());
  }
}

function makeCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 600;
  c.setPointerCapture = () => {};
  c.releasePointerCapture = () => {};
  c.hasPointerCapture = () => false;
  return c;
}

beforeEach(() => {
  setActiveTextLayoutSource(null);
  rafQueue = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  setActiveTextLayoutSource(null);
});

function textGraph(): { graph: SceneGraph; textId: string } {
  const graph = createStandaloneSceneGraph();
  const text = createNode('text', { transform: { x: 0, y: 0, width: 200, height: 40 } });
  graph.addNode(text, null);
  return { graph, textId: text.id };
}

describe('RenderCoreHost — host-owned text read-backs', () => {
  it('installs a text-layout source that routes getExtents through host.textExtents', () => {
    const { host, textExtents } = recordingHost({ width: 137, height: 41 });
    const { graph, textId } = textGraph();
    const engine = new RenderCoreCanvasEngine(host, makeCanvas());
    engine.systems.register(new SpatialIndexSystem());
    engine.init(document.createElement('div'), makeStateProvider(graph).provider, makePresence());
    // One frame serializes the bulk → interns every node id, so the source's
    // getExtents can resolve the text node's interned id and reach the host.
    flushFrames(1);

    const resolved = resolveExtentsFromSource(textId);
    expect(resolved).toEqual({ width: 137, height: 41 });
    expect(textExtents).toHaveBeenCalled();

    engine.destroy();
  });
});
