import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentCanvasActivity,
  AgentSessionEventPayload,
} from '@repo/api-contracts';
import { createAgentCanvasActivityStore } from '@/features/agent/application/agentCanvasActivity';
import { createAgentCanvasTints } from '@/features/agent/ui/agentCanvasAnimations';
import { createMcpCanvasActivityBridge } from '@/features/mcp-host/application/mcpCanvasActivity';
import {
  mountAgentCanvasPresentation,
  type AgentCanvasPresentationSource,
} from '@/features/agent/ui/agentCanvasPresentation';
import {
  boxLabelBounds,
  resolveBoxLabelPlacementFromCorners,
  projectBoxLabelPlacement,
  containerLabelAccessoryPlacement,
  type ContainerLabelPresentation,
  type CanvasAnimationInstance,
  type SceneReveal,
} from '@repo/renderer';
import type { ViewportState } from '@repo/engine/geometry';
import type {
  AgentCanvasGeometryChange,
  AgentCanvasGeometryListener,
  CanvasQuad,
} from '@/features/agent/ui/agentCanvasGeometry';
import type { WorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';

import { createInsertedContentReveal } from '@/features/agent/ui/insert-reveal/InsertedContentReveal';
import { createAgentScenePresentation } from '@/features/agent/ui/scene-presentation/AgentScenePresentation';

const receipt = {
  generation: 1,
  serverSequence: 1,
  stateHash: `sha256:${'a'.repeat(64)}`,
};
const box = (width: number): CanvasQuad => [
  { x: 10, y: 20 },
  { x: 10 + width, y: 20 },
  { x: 10 + width, y: 120 },
  { x: 10, y: 120 },
];
const worldPoints = (value: CanvasAnimationInstance | null | undefined) =>
  value?.placement.kind === 'world'
    ? value.placement.quad
        .reduce<
          string[]
        >((all, n, i, q) => (i % 2 ? all : [...all, `${n},${q[i + 1]}`]), [])
        .join(' ')
    : undefined;
const cleanups: (() => void)[] = [];
function fixture(
  reduced = false,
  documentVisibility: 'browser' | 'native-window' = 'browser',
  imageAssets?: AgentCanvasPresentationSource['imageAssets'],
  supportsInstanceTransitions = false,
) {
  let motionChanged: (() => void) | undefined;
  const media = {
    matches: reduced,
    addEventListener: (_: string, listener: () => void) => {
      motionChanged = listener;
    },
    removeEventListener: () => {
      motionChanged = undefined;
    },
  };
  vi.stubGlobal('matchMedia', () => media);
  const store = createAgentCanvasActivityStore();
  store.ready('s1');
  const geometry = new Map<string, CanvasQuad>([['frame', box(100)]]);
  const root = document.createElement('div');
  document.body.append(root);
  let canonical: ((event: WorkspaceCanonicalActivity) => void) | undefined;
  let changed: AgentCanvasGeometryListener | undefined;

  let viewport: ViewportState = { x: 5, y: 6, scale: 2 };
  let instances: readonly CanvasAnimationInstance[] = [];
  let leaseDisposed = false;
  let rendererChanged: (() => void) | undefined;
  let tintsChanged: (() => void) | undefined;
  let labelsChanged: (() => void) | undefined;
  let tints = [0x123456ff, 0xdcecffff, 0xf3f7ffff];
  const acquired: { disposed: boolean }[] = [];
  const invalidations = new Set<() => void>();
  const animationPort = {
    supportsInstanceTransitions,
    subscribeInvalidation: (listener: () => void) => {
      invalidations.add(listener);
      return () => {
        invalidations.delete(listener);
      };
    },
    acquire: () => {
      const state = { disposed: false };
      acquired.push(state);
      return {
        set: (values: readonly CanvasAnimationInstance[]) => {
          if (!state.disposed) instances = values;
        },
        dispose: () => {
          state.disposed = true;
          instances = [];
          leaseDisposed = true;
        },
      };
    },
  };
  const source: AgentCanvasPresentationSource = {
    imageAssets,
    getAnimationPort: () => animationPort,
    subscribeRenderer: (listener) => {
      rendererChanged = listener;
      return () => {
        rendererChanged = undefined;
      };
    },
    subscribeTints: (listener) => {
      tintsChanged = listener;
      return () => {
        tintsChanged = undefined;
      };
    },
    subscribeFrameLabels: (listener) => {
      labelsChanged = listener;
      return () => {
        labelsChanged = undefined;
      };
    },
    getTints: () => tints,
    documentVisibility,
    store,
    getGeometry: (id) => geometry.get(id) ?? null,
    captureGeometry: () => {
      const snapshot = new Map(geometry);
      return (id) => snapshot.get(id) ?? null;
    },
    getRootIds: () => ['frame'],
    setWorkingFrames: () => {},
    getWorkingIndicator: (id) => {
      const quad = geometry.get(id);
      if (!quad) return null;
      const resolved = resolveBoxLabelPlacementFromCorners(quad, {
        side: 'top',
        align: 'start',
        gapPx: 5,
      });
      if (!resolved) return null;
      const placement = projectBoxLabelPlacement(resolved, viewport);
      return containerLabelAccessoryPlacement(
        {
          worldPlacement: resolved,
          placement,
          bounds: boxLabelBounds(placement, { width: 70, height: 13 }),
          opacity: 1,
        },
        8,
      );
    },
    getFrameIds: (ids) =>
      ids.filter((id) => id === 'frame' && geometry.has(id)),
    getPageId: () => 'p1',
    subscribeGeometry: (l) => {
      changed = l;
      return () => {
        changed = undefined;
      };
    },
    subscribeCanonical: (l) => {
      canonical = l;
      return () => {
        canonical = undefined;
      };
    },
  };
  let paint: readonly SceneReveal[] = [];
  const sectionIds = new Set<string>();
  source.captureChanges = () => {
    const previous = new Set(geometry.keys());
    const emitted = new Set<string>();
    return (ids) => {
      const fresh = ids.filter((id) => !previous.has(id) && !emitted.has(id));
      fresh.forEach((id) => emitted.add(id));
      return {
        frames: fresh
          .filter((id) => sectionIds.has(id))
          .map((nodeId) => ({
            nodeId,
            ancestorIds: ['frame'],
            fromHeight: 0,
            toHeight: 100,
          })),
        inserted: fresh
          .filter((id) => !sectionIds.has(id))
          .map((nodeId, revealStep) => ({
            nodeId,
            revealStep,
            ancestorIds: source.getAncestorIds?.(nodeId) ?? [],
          })),
      };
    };
  };
  source.getAncestorIds = (id) =>
    id === 'child' ? ['section', 'frame'] : id === 'section' ? ['frame'] : [];
  source.setReveals = (value) => {
    paint = value;
  };
  const dispose = mountAgentCanvasPresentation(root, source);
  cleanups.push(() => {
    dispose();
    store.dispose();
    root.remove();
  });
  let seq = 0;
  const emit = (payload: AgentSessionEventPayload, turnId = 't1') =>
    store.receive(
      's1',
      {
        seq: ++seq,
        turnId,
        payload,
        sessionPath: [],
        createdAt: '2026-10-14T00:00:00Z',
      },
      'live',
    );
  const activity = (
    phase: AgentCanvasActivity['phase'],
    operation: AgentCanvasActivity['operation'] = 'edit',
    removed = false,
  ): AgentCanvasActivity => ({
    kind: 'canvas.activity',
    activityId: `call-${seq}`,
    phase,
    operation,
    pageId: 'p1',
    nodeIds: ['frame'],
    ...(phase === 'committed'
      ? { receipt, removedIds: removed ? ['frame'] : [], createdIds: [] }
      : {}),
  });
  const before = () =>
    canonical?.({
      phase: 'before',
      ...receipt,
      author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
      nodeIds: [],
      delivery: 'live',
    });
  const applied = () => store.applied(receipt);
  const effects = (operation?: string) =>
    instances.filter(
      (item) =>
        item.clipId === 'outline' &&
        (!operation || item.id.startsWith(`effect:${operation}:`)),
    );
  const outline = () => effects()[0] ?? null;
  const loader = {
    get hidden() {
      return !instances.some((item) => item.clipId === 'loader');
    },
    get placement() {
      return instances.find((item) => item.clipId === 'loader')?.placement;
    },
  };
  const working = (id = 'frame') =>
    instances.find((item) => item.id === `working:${id}`) ?? null;
  return {
    store,
    root,
    sectionIds,
    revealPaint: () => paint,
    geometry,
    source,
    emit,
    activity,
    before,
    applied,
    outline,
    effects,
    loader,
    working,
    instances: () => instances,
    leaseDisposed: () => leaseDisposed,
    acquired,
    replaceRenderer: () => rendererChanged?.(),
    invalidateBinding: () => {
      for (const lease of acquired) lease.disposed = true;
      instances = [];
      for (const listener of [...invalidations]) listener();
    },
    refreshLabels: () => labelsChanged?.(),
    setTints: (next: number[]) => {
      tints = next;
      tintsChanged?.();
    },
    setReduced: (next: boolean) => {
      media.matches = next;
      motionChanged?.();
    },
    changed: (origin: AgentCanvasGeometryChange = 'local') =>
      changed?.(origin, () => {}),
    moveCamera: (next: ViewportState) => {
      viewport = next;
    },
    dispose,
    animationPort,
    canonical: (event: WorkspaceCanonicalActivity) => canonical?.(event),
  };
}
beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
    ],
  });
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('reads canonical geometry once per paint when a working edit lands in parts', async () => {
  const f = fixture(false, 'native-window');
  const nodeIds = [
    'frame',
    ...Array.from({ length: 278 }, (_, i) => `later:${i}`),
  ];
  const activity = { ...f.activity('started'), nodeIds };
  f.emit(activity);
  const read = vi.spyOn(f.source, 'getGeometry');
  f.before();
  for (const width of [200, 300, 400]) {
    f.geometry.set('frame', box(width));
    f.changed('canonical');
  }

  expect(read.mock.calls).toHaveLength(0);
  vi.advanceTimersByTime(16);
  expect(read.mock.calls.filter(([id]) => id === nodeIds.at(-1))).toHaveLength(1);
  expect(worldPoints(f.outline())).toBe('10,20 410,20 410,120 10,120');

  read.mockClear();
  f.geometry.set('frame', box(500));
  f.changed('canonical');
  f.canonical({
    ...receipt,
    phase: 'applied',
    author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
    nodeIds,
    delivery: 'live',
  });
  // The document publishes presentation before handing the receipt to the store.
  f.store.applied({ ...receipt, nodeIds });
  expect(worldPoints(f.outline())).toBe('10,20 510,20 510,120 10,120');
  await Promise.resolve();
  expect(read.mock.calls.filter(([id]) => id === nodeIds.at(-1))).toHaveLength(1);
  vi.advanceTimersByTime(16);
  expect(read.mock.calls.filter(([id]) => id === nodeIds.at(-1))).toHaveLength(1);

  const workingOutline = f.outline()!.id;
  f.emit({ ...activity, phase: 'committed', receipt, createdIds: [] });
  expect(f.outline()!.id).not.toBe(workingOutline);
  expect(f.store.getSnapshot().activities).toEqual([]);
});

it('establishes reveals before a receipt promotes an edit while another edit is working', async () => {
  const f = fixture(false, 'native-window');
  const nodeIds = [
    'frame',
    ...Array.from({ length: 10 }, (_, i) => `later:${i}`),
  ];
  f.emit({ ...f.activity('started'), nodeIds });
  f.emit(
    { ...f.activity('committed'), nodeIds: ['insert'], createdIds: ['insert'] },
    'other-turn',
  );
  f.sectionIds.add('insert');
  f.before();
  f.geometry.set('insert', box(100));
  f.changed('canonical');
  const read = vi.spyOn(f.source, 'getGeometry');
  const workingReads = () =>
    read.mock.calls.filter(([id]) => id === nodeIds.at(-1)).length;

  f.canonical({
    ...receipt,
    phase: 'applied',
    author: { kind: 'agent', runId: 'other-turn', onBehalfOf: 'u1' },
    nodeIds: ['insert'],
    delivery: 'live',
  });
  expect(f.revealPaint().some((reveal) => reveal.nodeId === 'insert')).toBe(true);
  expect(workingReads()).toBe(0);

  f.store.applied({ ...receipt, nodeIds: ['insert'] });
  expect(f.store.getSnapshot().activities.map((activity) => activity.phase)).toEqual([
    'working',
  ]);
  const scansAfterPromotion = workingReads();
  expect(scansAfterPromotion).toBeGreaterThan(0);
  await Promise.resolve();
  expect(workingReads()).toBe(scansAfterPromotion);
});

describe('live canvas chrome', () => {
  it('covers a new agent photo until its asset is ready and leaves manual changes alone', async () => {
    const photos = new Map<string, readonly string[]>();
    let ready!: (ok: boolean) => void;
    const pending = new Promise<boolean>((resolve) => {
      ready = resolve;
    });
    const waitForImageAsset = vi.fn(() => pending);
    const f = fixture(false, 'browser', {
      captureSources() {
        const snapshot = new Map(photos);
        return (id) => snapshot.get(id) ?? [];
      },
      readSources: (id) => photos.get(id) ?? [],
      waitUntilReady: waitForImageAsset,
    });
    const photo = () =>
      f.instances().find((item) => item.clipId.startsWith('photo-'));
    const manual = {
      ...receipt,
      phase: 'applied' as const,
      delivery: 'live' as const,
      nodeIds: ['frame'],
    };
    photos.set('frame', ['manual.jpg']);
    f.canonical(manual);
    expect(waitForImageAsset).not.toHaveBeenCalled();

    f.before();
    photos.set('frame', ['agent.jpg']);
    f.canonical({
      ...manual,
      author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
    });
    expect(waitForImageAsset).toHaveBeenCalledExactlyOnceWith('agent.jpg');
    expect(photo()?.clipId).toBe('photo-loading');
    expect(photo()?.followNodeId).toBe('frame');

    ready(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(photo()?.clipId).toBe('photo-reveal');
    await vi.advanceTimersByTimeAsync(600);
    expect(photo()).toBeUndefined();
  });

  it('skips an already registered image and drops a veil when the image is replaced', async () => {
    let src = '';
    let ready!: (ok: boolean) => void;
    const pending = new Promise<boolean>((resolve) => {
      ready = resolve;
    });
    const waitForImageAsset = vi.fn((key: string) =>
      key === 'cached' ? null : pending,
    );
    const f = fixture(false, 'browser', {
      captureSources() {
        const captured = src;
        return () => (captured ? [captured] : []);
      },
      readSources: () => (src ? [src] : []),
      waitUntilReady: waitForImageAsset,
    });
    const event = {
      ...receipt,
      phase: 'applied' as const,
      delivery: 'live' as const,
      nodeIds: ['frame'],
    };
    const agent = {
      ...event,
      author: { kind: 'agent' as const, runId: 't1', onBehalfOf: 'u1' },
    };
    const photo = () => f.instances().find((item) => item.id === 'photo:frame');

    f.before();
    src = 'cached';
    f.canonical(agent);
    expect(photo()).toBeUndefined();

    f.before();
    src = 'pending';
    f.canonical(agent);
    expect(photo()?.clipId).toBe('photo-loading');
    src = 'manual';
    f.canonical(event);
    expect(photo()).toBeUndefined();
    ready(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(photo()).toBeUndefined();
  });

  it('keeps MCP context reads scan-only even when the host supplies a selected frame', () => {
    const f = fixture();
    const bridge = createMcpCanvasActivityBridge(f.store);
    cleanups.push(() => bridge.dispose());
    const call = bridge.begin({
      connectionId: 'mcp',
      callId: 'read-context',
      pageId: 'p1',
      nodeIds: ['frame'],
    });
    const loader = f.loader;
    expect(loader.hidden).toBe(true);
    call.receive({
      ...f.activity('started', 'read'),
      activityId: 'read-context',
    });
    expect(f.outline()).not.toBeNull();
    expect(loader.hidden).toBe(true);
    expect(f.working()).toBeNull();
    call.receive({
      ...f.activity('completed', 'read'),
      activityId: 'read-context',
    });
    call.dispose();
    expect(loader.hidden).toBe(true);
  });

  it('keeps page-only MCP work visible without claiming another page', () => {
    const f = fixture();
    const bridge = createMcpCanvasActivityBridge(f.store);
    cleanups.push(() => bridge.dispose());
    const call = bridge.begin({
      connectionId: 'mcp',
      callId: 'new-page',
      pageId: 'p1',
      nodeIds: [],
    });
    bridge.setWork('mcp', {
      generation: 'work',
      revision: 1,
      pages: [{ pageId: 'p1', nodeIds: [] }],
    });
    const loader = f.loader;
    expect(loader.hidden).toBe(false);
    expect(f.working()).not.toBeNull();
    f.source.getPageId = () => 'p2';
    f.changed();
    expect(loader.hidden).toBe(true);
    expect(f.working()).toBeNull();
    call.dispose();
  });

  it('does not assign frame loading while gathering context, but keeps read scanning', () => {
    const f = fixture();
    const loader = f.loader;
    f.store.notePending('s1', 't1', ['frame'], 'p1');
    f.emit({ kind: 'turn.started', ordinal: 1 });
    expect(loader.hidden).toBe(true);
    expect(f.working()).toBeNull();
    const read = {
      ...f.activity('started', 'read'),
      activityId: 'context-read',
    };
    f.emit(read);
    expect(f.outline()).not.toBeNull();
    expect(loader.hidden).toBe(true);
    expect(f.working()).toBeNull();
    f.emit({ ...read, phase: 'completed' });
    expect(loader.hidden).toBe(true);
    f.emit({ kind: 'turn.completed' });
    vi.advanceTimersByTime(300);
    expect(f.outline()).not.toBeNull();
    expect(loader.hidden).toBe(true);
  });

  it('shows each assigned worker frame on its own page and no work on unrelated pages', () => {
    const f = fixture();
    let pageId = 'p1';
    f.source.getPageId = () => pageId;
    f.source.getFrameIds = (ids) => ids.filter((id) => f.geometry.has(id));
    f.source.getRootIds = () => [...f.geometry.keys()];
    f.store.notePending('s1', 't1', [], 'p1');
    f.emit({
      kind: 'agent.spawned',
      childSessionId: 'child',
      childTurnId: 'child-turn',
      toolCallId: 'spawn',
      index: 0,
      frameId: 'frame',
      frameIds: ['frame', 'second'],
      name: null,
      brief: 'Design both variants.',
      modelId: 'device-model',
    });
    const workingIds = () =>
      f
        .instances()
        .filter((instance) => instance.id.startsWith('working:'))
        .map((instance) => instance.id);
    expect(workingIds()).toEqual(['working:frame']);
    pageId = 'p2';
    f.geometry.clear();
    f.geometry.set('second', box(200));
    f.changed();
    expect(workingIds()).toEqual(['working:second']);
    expect(f.loader.hidden).toBe(false);
    pageId = 'p3';
    f.geometry.clear();
    f.geometry.set('unrelated', box(300));
    f.changed();
    expect(workingIds()).toEqual([]);
    expect(f.loader.hidden).toBe(true);
  });

  it('publishes label changes only when a working indicator moves, appears, or disappears', () => {
    const f = fixture(false, 'native-window');
    const tints = vi.spyOn(f.source, 'getTints');
    f.refreshLabels();
    expect(tints).not.toHaveBeenCalled();

    f.store.notePending('s1', 'turn', ['frame'], 'p1', { frameWork: true });
    expect(f.loader.hidden).toBe(false);
    tints.mockClear();
    f.refreshLabels();
    expect(tints).not.toHaveBeenCalled();

    const indicator = f.source.getWorkingIndicator('frame')!;
    f.source.getWorkingIndicator = () => ({ ...indicator, opacity: 0.5 });
    f.refreshLabels();
    expect(tints).toHaveBeenCalledTimes(1);
    f.source.getWorkingIndicator = () => null;
    f.refreshLabels();
    expect(f.loader.hidden).toBe(true);
    expect(tints).toHaveBeenCalledTimes(2);
    f.refreshLabels();
    expect(tints).toHaveBeenCalledTimes(2);
  });

  it('publishes a separately anchored loader for all ten concurrent assigned children', () => {
    const f = fixture(false, 'native-window');
    f.geometry.clear();
    f.source.getFrameIds = (ids) => ids.filter((id) => f.geometry.has(id));
    f.store.notePending('s1', 't1', [], 'p1');
    const loaders = () =>
      f.instances().filter((item) => item.clipId === 'loader');
    for (let index = 0; index < 10; index++) {
      const id = `variant-${index}`;
      f.geometry.set(id, [
        { x: 10 + index * 200, y: 20 },
        { x: 110 + index * 200, y: 20 },
        { x: 110 + index * 200, y: 120 },
        { x: 10 + index * 200, y: 120 },
      ]);
      f.emit({
        kind: 'agent.spawned',
        childSessionId: `child-${index}`,
        childTurnId: `child-turn-${index}`,
        toolCallId: 'spawn',
        index,
        frameId: id,
        frameIds: [id],
        name: null,
        brief: 'Design the assigned variant.',
        modelId: 'device-model',
      });
      expect(loaders()).toHaveLength(index + 1);
      expect(loaders().at(-1)).toMatchObject({
        elapsedMs: 0,
        placement: {
          kind: 'screen',
          worldAnchor: [110 + index * 200, 20],
          sizeCssPx: [8, 8],
        },
      });
      vi.advanceTimersByTime(40);
    }
    expect(new Set(loaders().map((loader) => loader.id)).size).toBe(10);
    f.setTints([0x123456ff]);
    expect(loaders()[0]?.elapsedMs).toBe(400);
    expect(loaders()[9]?.elapsedMs).toBe(40);
    f.emit({
      kind: 'agent.completed',
      childSessionId: 'child-0',
      childTurnId: 'child-turn-0',
      frameId: 'variant-0',
      status: 'completed',
      code: null,
    });
    expect(loaders()).toHaveLength(9);
    expect(loaders().map((loader) => loader.placement)).not.toContainEqual(
      expect.objectContaining({ worldAnchor: [110, 20] }),
    );
    f.emit({ kind: 'turn.paused' }, 'child-turn-1');
    expect(loaders()).toHaveLength(8);
    expect(loaders().map((loader) => loader.placement)).not.toContainEqual(
      expect.objectContaining({ worldAnchor: [310, 20] }),
    );
    f.store.disconnected('s1');
    expect(loaders()).toEqual([]);
    expect(f.instances()).toEqual([]);
  });

  it('releases delegated frames as children finish while their creating parent keeps running', () => {
    const f = fixture(false, 'native-window');
    const frameIds = Array.from(
      { length: 10 },
      (_, index) => `variant-${index}`,
    );
    f.geometry.clear();
    f.source.getFrameIds = (ids) => ids.filter((id) => f.geometry.has(id));
    for (const [index, id] of frameIds.entries())
      f.geometry.set(id, [
        { x: 10 + index * 200, y: 20 },
        { x: 110 + index * 200, y: 20 },
        { x: 110 + index * 200, y: 120 },
        { x: 10 + index * 200, y: 120 },
      ]);
    f.emit({ kind: 'turn.started', ordinal: 1 });
    f.applied();
    f.emit({
      ...f.activity('committed'),
      activityId: 'create-variants',
      nodeIds: frameIds,
      createdIds: frameIds,
    });
    const loaders = () =>
      f.instances().filter((item) => item.clipId === 'loader');
    expect(loaders()).toHaveLength(10);
    for (const [index, id] of frameIds.entries())
      f.emit({
        kind: 'agent.spawned',
        childSessionId: `child-${index}`,
        childTurnId: `child-turn-${index}`,
        toolCallId: 'spawn',
        index,
        frameId: id,
        frameIds: [id],
        name: null,
        brief: 'Design the assigned variant.',
        modelId: 'device-model',
      });
    vi.advanceTimersByTime(1500);
    expect(loaders()).toHaveLength(10);
    for (const [index, id] of frameIds.entries()) {
      f.emit({
        kind: 'agent.completed',
        childSessionId: `child-${index}`,
        childTurnId: `child-turn-${index}`,
        frameId: id,
        status: 'completed',
        code: null,
      });
      expect(loaders()).toHaveLength(9 - index);
    }
    expect(f.store.getSnapshot().runs.map((run) => run.turnId)).toEqual(['t1']);
    f.emit({ ...f.activity('started', 'read'), nodeIds: [frameIds[0]!] });
    expect(loaders()).toEqual([]);
    f.emit({ ...f.activity('started'), nodeIds: [frameIds[0]!] });
    expect(loaders()).toHaveLength(1);
    expect(loaders()[0]?.placement).toMatchObject({ worldAnchor: [110, 20] });
  });

  it('shares one loader between overlapping owners and releases only the finished frames', () => {
    const f = fixture();
    f.source.getFrameIds = (ids) => ids.filter((id) => f.geometry.has(id));
    f.geometry.set('second', [
      { x: 210, y: 20 },
      { x: 310, y: 20 },
      { x: 310, y: 120 },
      { x: 210, y: 120 },
    ]);
    for (const index of [0, 1])
      f.emit({
        kind: 'agent.spawned',
        childSessionId: `child-${index}`,
        childTurnId: `child-turn-${index}`,
        toolCallId: 'spawn',
        index,
        frameId: 'frame',
        frameIds: index === 0 ? ['frame', 'second'] : ['frame'],
        name: null,
        brief: 'Design the assigned variants.',
        modelId: 'device-model',
      });
    const loaders = () =>
      f.instances().filter((item) => item.clipId === 'loader');
    expect(loaders()).toHaveLength(2);
    const shared = loaders().find(
      (loader) =>
        loader.placement.kind === 'screen' &&
        loader.placement.worldAnchor[0] === 110,
    )!;
    const readLabel = f.source.getWorkingIndicator;
    f.source.getWorkingIndicator = (id) =>
      id === 'second' ? null : readLabel(id);
    f.refreshLabels();
    expect(loaders()).toEqual([shared]);
    f.source.getWorkingIndicator = readLabel;
    f.refreshLabels();
    expect(loaders()).toHaveLength(2);
    f.emit({ kind: 'turn.completed' }, 'child-turn-0');
    expect(loaders()).toEqual([shared]);
    f.emit({ kind: 'turn.paused' }, 'child-turn-1');
    expect(loaders()).toEqual([]);
    f.store.notePending('s1', 'next-turn', ['frame'], 'p1', {
      frameWork: true,
    });
    expect(loaders()).toHaveLength(1);
    expect(loaders()[0]?.generation).not.toBe(shared.generation);
    expect(loaders()[0]?.elapsedMs).toBe(0);
    f.dispose();
    expect(f.instances()).toEqual([]);
    f.refreshLabels();
    expect(f.instances()).toEqual([]);
  });

  it('limits concurrent frame loaders to the current page and clears them on page rebind', () => {
    const f = fixture();
    let pageId = 'p1';
    f.source.getPageId = () => pageId;
    f.source.getFrameIds = (ids) => ids.filter((id) => f.geometry.has(id));
    f.geometry.set('second', box(200));
    f.store.notePending('s1', 'local', ['frame', 'second'], 'p1', {
      frameWork: true,
    });
    f.store.notePending('s1', 'remote', ['frame'], 'p2', { frameWork: true });
    const anchors = () =>
      f
        .instances()
        .filter((item) => item.clipId === 'loader')
        .map((item) => item.placement);
    expect(anchors()).toHaveLength(2);
    pageId = 'p2';
    f.changed();
    expect(anchors()).toEqual([
      expect.objectContaining({ kind: 'screen', worldAnchor: [110, 20] }),
    ]);
    pageId = 'p3';
    f.changed();
    expect(anchors()).toEqual([]);
  });

  it('does not move established loading to a different page during a context read', () => {
    const f = fixture();
    f.emit({ kind: 'turn.started', ordinal: 1 });
    f.emit({ ...f.activity('started'), activityId: 'write' });
    f.emit({ ...f.activity('completed'), activityId: 'write' });
    f.applied();
    f.emit(f.activity('committed'));
    vi.advanceTimersByTime(1300);
    expect(f.loader.hidden).toBe(false);
    f.emit({ ...f.activity('started', 'read'), pageId: 'p2' });
    f.source.getPageId = () => 'p2';
    f.changed();
    expect(f.loader.hidden).toBe(true);
    expect(f.working()).toBeNull();
  });

  it('projects repeated pan and zoom immediately without rereading or rewriting scene geometry', () => {
    const f = fixture();
    f.emit({ kind: 'turn.started', ordinal: 1 });
    f.emit(f.activity('started', 'look'));
    const readGeometry = vi.spyOn(f.source, 'getGeometry');
    const readFrames = vi.spyOn(f.source, 'getFrameIds');
    const before = f.instances();
    for (let i = 0; i < 120; i++)
      f.moveCamera({ x: i * 3, y: -i * 2, scale: 0.5 + i / 40 });
    expect(f.instances()).toBe(before);
    expect(f.root.childElementCount).toBe(0);
    expect(readGeometry.mock.calls.length).toBe(0);
    expect(readFrames.mock.calls.length).toBe(0);
    // A real layout change still updates the persistent outline.
    f.geometry.set('frame', box(200));
    f.changed();
    expect(worldPoints(f.working())).toBe('10,20 210,20 210,120 10,120');
  });

  it('keeps persistent outlines of staggered new root frames hidden until their block appears', () => {
    const f = fixture();
    const ids = ['first-root', 'second-root', 'third-root'];
    f.geometry.clear();
    f.source.getRootIds = () => ids;
    f.source.getFrameIds = (target) => target.filter((id) => ids.includes(id));
    f.emit({ kind: 'turn.started', ordinal: 1 });
    f.before();
    for (const id of ids) f.geometry.set(id, box(100));
    f.canonical({
      phase: 'applied',
      ...receipt,
      author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
      nodeIds: ids,
      delivery: 'live',
    });
    f.applied();
    f.emit({ ...f.activity('committed'), nodeIds: ids, createdIds: ids });
    expect(f.working('second-root')).toBeNull();
    vi.advanceTimersByTime(2100);
    expect(worldPoints(f.working('second-root'))).toBe(
      '10,20 110,20 110,120 10,120',
    );
    expect(f.working('second-root')!.elapsedMs).toBeGreaterThanOrEqual(2000);
  });

  it('animates a visible native window even when WebKit reports a hidden document', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    try {
      const f = fixture(false, 'native-window');
      f.store.notePending('s1', 't1', ['frame'], 'p1', { frameWork: true });
      f.emit({ kind: 'turn.started', ordinal: 1 });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(f.root.hidden).toBe(false);
      expect(f.loader.hidden).toBe(false);
      f.before();
      f.geometry.set('frame', box(200));
      f.applied();
      f.emit(f.activity('committed'));
      const initial = worldPoints(f.outline());
      vi.advanceTimersByTime(300);
      expect(worldPoints(f.outline())).not.toBe(initial);
      vi.advanceTimersByTime(1000);
      expect(f.outline()).toBeNull();
      const browser = fixture();
      browser.emit({ kind: 'turn.started', ordinal: 1 });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(browser.root.hidden).toBe(true);
      expect(browser.loader.hidden).toBe(true);
    } finally {
      hidden.mockRestore();
    }
  });

  it('keeps the tiny loader above the highest frame between tools and clears it on stop', () => {
    const f = fixture();
    const loader = f.loader;
    expect(loader.hidden).toBe(true);
    f.emit({ kind: 'turn.started', ordinal: 1 });
    expect(loader.hidden).toBe(true);
    f.emit(f.activity('started', 'look'));
    expect(loader.hidden).toBe(false);
    expect(
      f.instances().find((item) => item.clipId === 'loader')?.placement,
    ).toMatchObject({ kind: 'screen', sizeCssPx: [8, 8] });
    expect(loader.placement).toMatchObject({
      kind: 'screen',
      worldAnchor: [110, 20],
      offsetCssPx: [-8, -15.5],
      rotation: 0,
    });
    expect(f.outline()).not.toBeNull();
    f.emit({
      kind: 'tool.completed',
      toolCallId: 'call-1',
      name: 'look',
      subject: null,
      count: 0,
      changedIds: [],
      lint: null,
    });
    expect(loader.hidden).toBe(false);
    f.emit({ kind: 'turn.cancelled' });
    expect(loader.hidden).toBe(true);
    vi.advanceTimersByTime(200);
    expect(f.outline()).toBeNull();
  });
  it.each(['look', 'review'] as const)(
    'keeps loading visible until a short %s finishes its scan',
    (operation) => {
      const f = fixture();
      f.emit({ kind: 'turn.started', ordinal: 1 });
      const activity = {
        ...f.activity('started', operation),
        activityId: 'quick-read',
      };
      f.emit(activity);
      f.emit({ ...activity, phase: 'completed' });
      f.emit({ kind: 'turn.completed' });
      expect(f.loader.hidden).toBe(false);
      vi.advanceTimersByTime(304);
      expect(f.outline()).not.toBeNull();
      vi.advanceTimersByTime(1200);
      expect(f.outline()).toBeNull();
      expect(f.loader.hidden).toBe(true);
    },
  );

  it('keeps the loader anchored to the label edge as its frame crosses the viewport edge', () => {
    const f = fixture();
    vi.spyOn(f.root, 'clientWidth', 'get').mockReturnValue(200);
    vi.spyOn(f.root, 'clientHeight', 'get').mockReturnValue(160);
    f.geometry.set('frame', [
      { x: 10, y: -80 },
      { x: 110, y: -80 },
      { x: 110, y: 20 },
      { x: 10, y: 20 },
    ]);
    f.emit({ kind: 'turn.started', ordinal: 1 });
    f.emit(f.activity('started'));
    const loader = f.loader;
    expect(loader.hidden).toBe(false);
    expect(loader.placement).toMatchObject({
      kind: 'screen',
      worldAnchor: [110, -80],
      offsetCssPx: [-8, -15.5],
    });
  });

  it('presents distinct read and look motions without labels', () => {
    const f = fixture();
    f.emit(f.activity('started', 'read'));
    expect(f.instances().some((item) => item.clipId === 'read')).toBe(true);
    f.emit(f.activity('started', 'look'));
    expect(f.instances().some((item) => item.clipId === 'look')).toBe(true);
    expect(f.root.textContent).toBe('');
  });
  it('interpolates only the outline after the actual element has already resized', () => {
    const f = fixture();
    f.before();
    f.geometry.set('frame', box(200));
    f.changed();
    f.emit(f.activity('committed'));
    expect(f.outline()).toBeNull();
    f.applied();
    expect(worldPoints(f.outline())).toBe('10,20 110,20 110,120 10,120');
    vi.advanceTimersByTime(304);
    const halfway = worldPoints(f.outline());
    expect(halfway).not.toBe('10,20 110,20 110,120 10,120');
    expect(halfway).not.toBe('10,20 210,20 210,120 10,120');
    expect(f.geometry.get('frame')).toEqual(box(200));
    vi.advanceTimersByTime(304);
    expect(worldPoints(f.outline())).toBe('10,20 210,20 210,120 10,120');
    vi.advanceTimersByTime(600);
    expect(f.outline()).toBeNull();
  });
  it('shrinks the old outline after deletion, without resurrecting the element', () => {
    const f = fixture();
    f.before();
    f.geometry.delete('frame');
    f.changed();
    f.applied();
    f.emit(f.activity('committed', 'edit', true));
    const original = worldPoints(f.outline());
    expect(original).toBe('10,20 110,20 110,120 10,120');
    vi.advanceTimersByTime(160);
    expect(worldPoints(f.outline())).not.toBe(original);
    expect(f.geometry.has('frame')).toBe(false);
    vi.advanceTimersByTime(180);
    expect(f.outline()).toBeNull();
  });
  it('animates a size resolved after the canonical row without moving the content', () => {
    const f = fixture();
    f.before();
    f.applied();
    f.emit(f.activity('committed'));
    const previous = worldPoints(f.outline());
    f.geometry.set('frame', box(200));
    f.changed();
    expect(worldPoints(f.outline())).toBe(previous);
    vi.advanceTimersByTime(304);
    expect(worldPoints(f.outline())).not.toBe(previous);
    expect(f.geometry.get('frame')).toEqual(box(200));
    vi.advanceTimersByTime(304);
    expect(worldPoints(f.outline())).toBe('10,20 210,20 210,120 10,120');
  });
  it('slides an edit outline whose target the applied receipt moved', () => {
    const f = fixture();
    f.before();
    f.applied();
    f.emit(f.activity('committed'));
    const previous = worldPoints(f.outline());
    f.geometry.set('frame', box(200));
    f.changed('canonical');
    f.canonical({
      ...receipt,
      phase: 'applied',
      author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
      nodeIds: ['frame'],
      delivery: 'live',
    });
    vi.advanceTimersByTime(304);
    const halfway = worldPoints(f.outline());
    expect(halfway).not.toBe(previous);
    expect(halfway).not.toBe('10,20 210,20 210,120 10,120');
    vi.advanceTimersByTime(304);
    expect(worldPoints(f.outline())).toBe('10,20 210,20 210,120 10,120');
  });
  it('replaces a completed working preview with one exact commit outline when the journal wins the race', () => {
    const f = fixture();
    f.emit({ kind: 'turn.started', ordinal: 1 });
    const activity = { ...f.activity('started'), activityId: 'one-edit' };
    f.emit(activity);
    f.emit({ ...activity, phase: 'completed' });
    f.before();
    f.geometry.set('frame', box(200));
    f.changed();
    f.applied();
    f.emit({
      ...activity,
      phase: 'committed',
      receipt,
      createdIds: [],
      removedIds: [],
    });
    expect(f.effects('edit')).toHaveLength(1);
    expect(worldPoints(f.outline())).toBe('10,20 110,20 110,120 10,120');
    vi.advanceTimersByTime(608);
    expect(worldPoints(f.outline())).toBe('10,20 210,20 210,120 10,120');
  });

  it('waits for canvas work before showing feedback on an empty canvas', () => {
    const f = fixture();
    f.geometry.clear();
    f.emit({ kind: 'turn.started', ordinal: 1 });
    expect(f.loader.hidden).toBe(true);
    f.emit(f.activity('started'));
    expect(f.loader.hidden).toBe(true);
  });

  it('captures a late-addressed edit target beyond 5000 nodes when document apply beats tool events', () => {
    const f = fixture();
    f.geometry.clear();
    for (let i = 0; i < 5000; i++) f.geometry.set(`n${i}`, box(100));
    f.geometry.set('frame', box(100));
    f.emit({ kind: 'turn.started', ordinal: 1 });
    f.before();
    f.geometry.delete('frame');
    f.changed();
    f.applied();
    f.emit(f.activity('committed', 'edit', true));
    const outlines = [...f.effects()];
    expect(worldPoints(outlines.at(-1))).toBe('10,20 110,20 110,120 10,120');
    vi.advanceTimersByTime(340);
    expect(f.outline()).toBeNull();
  });
  it('retires an already animating old receipt when a newer user row arrives', () => {
    const f = fixture();
    f.before();
    f.geometry.set('frame', box(200));
    f.applied();
    f.emit(f.activity('committed'));
    expect(f.outline()).not.toBeNull();
    f.canonical({
      phase: 'before',
      generation: 1,
      serverSequence: 2,
      stateHash: `sha256:${'b'.repeat(64)}`,
      nodeIds: [],
      delivery: 'live',
    });
    f.geometry.set('frame', box(300));
    f.changed();
    vi.advanceTimersByTime(700);
    expect(f.outline()).toBeNull();
    expect(f.geometry.get('frame')).toEqual(box(300));
  });

  it('never paints a same-id element on a different page from the qualified applied targets', () => {
    const f = fixture();
    f.store.applied({
      ...receipt,
      nodeIds: ['frame'],
      targets: [{ pageId: 'p2', nodeId: 'frame' }],
    });
    f.emit(f.activity('committed'));
    expect(f.outline()).toBeNull();
  });
  it('keeps the frame loader active across tool boundaries and after a nested item disappears', () => {
    const f = fixture();
    f.store.notePending('s1', 't1', ['frame'], 'p1', { frameWork: true });
    f.emit({ kind: 'turn.started', ordinal: 1 });
    const loader = f.loader;
    expect(loader.hidden).toBe(false);
    expect(loader.placement).toMatchObject({
      kind: 'screen',
      worldAnchor: [110, 20],
      offsetCssPx: [-8, -15.5],
      rotation: 0,
    });
    f.emit({ ...f.activity('started'), nodeIds: ['already-deleted-child'] });
    f.emit({ ...f.activity('completed'), nodeIds: ['already-deleted-child'] });
    expect(loader.hidden).toBe(false);
    expect(loader.placement).toMatchObject({
      kind: 'screen',
      worldAnchor: [110, 20],
      offsetCssPx: [-8, -15.5],
      rotation: 0,
    });
    f.emit({ kind: 'turn.completed' });
    expect(loader.hidden).toBe(true);
  });

  it('clears view-owned geometry on page switch without stopping the shared agent run', () => {
    const f = fixture();
    f.store.notePending('s1', 't1', ['frame'], 'p1');
    f.before();
    f.geometry.set('frame', box(200));
    f.applied();
    f.emit(f.activity('committed'));
    expect(f.outline()).not.toBeNull();
    f.source.getPageId = () => 'p2';
    f.geometry.set('frame', box(300));
    f.changed();
    vi.advanceTimersByTime(700);
    expect(f.outline()).toBeNull();
    expect(f.store.getSnapshot().runs).toHaveLength(1);
    expect(f.loader.hidden).toBe(true);
  });

  it('uses static feedback with reduced motion and disposes DOM and subscriptions', () => {
    const f = fixture(true);
    f.emit({ kind: 'turn.started', ordinal: 1 });
    f.emit(f.activity('started', 'look'));
    expect(f.instances().every((item) => item.reducedMotion)).toBe(true);
    expect(f.instances().some((item) => item.clipId === 'look')).toBe(false);
    f.dispose();
    f.dispose();
    f.emit(f.activity('started', 'read'));
    f.changed();
    vi.advanceTimersByTime(2000);
    expect(f.root.childElementCount).toBe(0);
  });
  it('delivers a shared applied edit to both canvas views before consumption', () => {
    const f = fixture();
    const other = document.createElement('div');
    document.body.append(other);
    let otherInstances: readonly CanvasAnimationInstance[] = [];
    const off = mountAgentCanvasPresentation(other, {
      ...f.source,
      getAnimationPort: () => ({
        acquire: () => ({
          set: (value) => {
            otherInstances = value;
          },
          dispose: () => {
            otherInstances = [];
          },
        }),
      }),
      subscribeCanonical: () => () => {},
      subscribeGeometry: () => () => {},
    });
    cleanups.push(() => {
      off();
      other.remove();
    });
    f.applied();
    f.emit(f.activity('committed'));
    expect(f.outline()).not.toBeNull();
    expect(
      otherInstances.find((item) => item.clipId === 'outline') ?? null,
    ).not.toBeNull();
    expect(f.store.getSnapshot().activities).toEqual([]);
  });
});

it('drops a deferred outline when a newer user write settles the animation', () => {
  const f = fixture();
  const ids = ['first', 'second', 'third'];
  f.before();
  ids.forEach((id, index) => f.geometry.set(id, box(30 + index)));
  f.canonical({
    ...receipt,
    phase: 'applied',
    author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
    nodeIds: ids,
    delivery: 'live',
  });
  f.store.applied({ ...receipt, nodeIds: ids });
  f.emit({ ...f.activity('committed'), nodeIds: ids, createdIds: ids });
  expect(f.revealPaint().find((item) => item.nodeId === 'third')?.opacity).toBe(
    0,
  );

  f.canonical({
    ...receipt,
    phase: 'before',
    serverSequence: receipt.serverSequence + 1,
    author: { kind: 'user' },
    nodeIds: [],
    delivery: 'live',
  });
  vi.advanceTimersByTime(80);
  expect(f.effects('edit')).toEqual([]);
});

it('holds only UI scans and child outlines until section reveal finishes; canonical geometry is immediate', () => {
  const f = fixture();
  f.sectionIds.add('section');
  f.before();
  f.geometry.set('section', box(100));
  f.geometry.set('child', box(30));
  f.changed('canonical');
  f.canonical({
    ...receipt,
    phase: 'applied',
    author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
    nodeIds: ['section', 'child'],
    delivery: 'live',
  });
  f.applied();
  f.emit({
    ...f.activity('committed'),
    nodeIds: ['section', 'child'],
    createdIds: ['section', 'child'],
  });
  f.emit({ ...f.activity('started', 'look'), nodeIds: ['frame'] });
  // Semantic state and tool activity are already available during the wipe.
  expect(f.source.getGeometry('child')).toEqual(box(30));
  expect(
    f.store
      .getSnapshot()
      .activities.some((activity) => activity.operation === 'look'),
  ).toBe(true);
  f.emit({ kind: 'turn.completed' });
  expect(f.revealPaint().find((item) => item.nodeId === 'child')?.opacity).toBe(
    0,
  );
  expect(f.effects('edit')).toHaveLength(1);
  expect(f.effects('look')[0] ?? null).toBeNull();
  vi.advanceTimersByTime(320);
  expect(f.revealPaint()[0]!.clip).toBe(1);
  expect(f.effects('look')[0] ?? null).toBeNull();
  vi.advanceTimersByTime(160);
  expect(f.revealPaint()).toEqual([]);
  expect(f.effects('edit')).toHaveLength(2);
  expect(f.effects('look')[0] ?? null).not.toBeNull();
  vi.advanceTimersByTime(600);
  expect(f.effects('look')[0] ?? null).not.toBeNull();
  vi.advanceTimersByTime(850);
  expect(f.effects('look')[0] ?? null).toBeNull();
});

it('reveals section content immediately on interaction and clears presentation on disposal', () => {
  const f = fixture();
  f.sectionIds.add('section');
  f.before();
  f.geometry.set('section', box(100));
  f.canonical({
    ...receipt,
    phase: 'applied',
    author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
    nodeIds: ['section'],
    delivery: 'live',
  });
  expect(f.revealPaint()).toHaveLength(1);
  document.dispatchEvent(new Event('pointerdown'));
  expect(f.revealPaint()).toEqual([]);
  f.dispose();
  expect(f.revealPaint()).toEqual([]);
});

it('leaves ordinary pointer and keyboard input idle once agent presentation has settled', () => {
  const f = fixture();
  vi.advanceTimersByTime(100);
  const publish = vi.spyOn(f.source, 'setReveals');
  document.dispatchEvent(new Event('pointerdown'));
  document.dispatchEvent(new Event('keydown'));
  expect(publish).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  { name: 'starts a queued reveal when layout arrives late', delayMs: 160, active: true },
  { name: 'ignores layout after the pending reveal expires', delayMs: 1600, active: false },
])('$name', ({ delayMs, active }) => {
  const f = fixture();
  const readPresentation = vi.fn(() => ({
    frames: f.geometry.has('section')
      ? [
          {
            nodeId: 'section',
            ancestorIds: ['frame'],
            fromHeight: 0,
            toHeight: 100,
          },
        ]
      : [],
    inserted: [],
  }));
  f.source.captureChanges = () => readPresentation;
  f.before();
  f.canonical({
    ...receipt,
    phase: 'applied',
    author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' },
    nodeIds: ['section'],
    delivery: 'live',
  });
  vi.advanceTimersByTime(delayMs);
  expect(readPresentation).toHaveBeenCalledTimes(1);
  expect(f.revealPaint()).toEqual([]);

  f.geometry.set('section', box(100));
  f.changed();
  const readsAfterLayout = active ? 2 : 1;
  expect(readPresentation).toHaveBeenCalledTimes(readsAfterLayout);
  expect(f.revealPaint()).toEqual(
    active ? [{ nodeId: 'section', clip: 0, opacity: 1 }] : [],
  );
  vi.advanceTimersByTime(320);
  expect(f.revealPaint()).toEqual([]);
  expect(readPresentation).toHaveBeenCalledTimes(readsAfterLayout);
});

it('keeps animation identity through geometry retarget, theme, reduced motion and renderer replacement', () => {
  const f = fixture();
  f.before();
  f.applied();
  f.emit(f.activity('committed'));
  const initial = f.outline()!;
  vi.advanceTimersByTime(160);
  f.geometry.set('frame', box(200));
  f.changed();
  vi.advanceTimersByTime(160);
  f.setTints([0xaabbcc80, 0xddeeffff, 0xffffffff]);
  const changed = f.outline()!;
  expect(changed.id).toBe(initial.id);
  expect(changed.generation).toBe(initial.generation);
  expect(changed.elapsedMs).toBe(320);
  expect(changed.tints[0]).toBe(0xaabbcc80);
  f.replaceRenderer();
  expect(f.acquired).toHaveLength(2);
  expect(f.acquired[0]?.disposed).toBe(true);
  expect(f.outline()).toMatchObject({
    id: initial.id,
    generation: initial.generation,
    elapsedMs: 320,
  });
  f.setReduced(true);
  vi.advanceTimersByTime(16);
  expect(f.outline()?.reducedMotion).toBe(true);
  f.dispose();
  f.replaceRenderer();
  f.setTints([0xffffffff]);
  expect(f.leaseDisposed()).toBe(true);
  expect(f.instances()).toEqual([]);
  expect(f.acquired).toHaveLength(2);
});

it('publishes rotated label eligibility and opacity with a world anchor, without a viewport subscription', () => {
  const f = fixture();
  const angle = 0.3;
  const placement = {
    anchor: { x: 25, y: 46 },
    tangent: { x: Math.cos(angle), y: Math.sin(angle) },
    normal: { x: Math.sin(angle), y: -Math.cos(angle) },
    angleRad: angle,
    align: 'end' as const,
    gapPx: 5,
    edgeLengthPx: 200,
  };
  const label: ContainerLabelPresentation = {
    worldPlacement: {
      ...placement,
      anchor: { x: 10, y: 20 },
      edgeIndex: 0,
      edgeLength: 100,
    },
    placement,
    bounds: boxLabelBounds(placement, { width: 70, height: 13 }),
    opacity: 0.4,
  };
  let visible = true;
  const accessory = containerLabelAccessoryPlacement(label, 8);
  f.source.getWorkingIndicator = () => (visible ? accessory : null);
  f.emit({ kind: 'turn.started', ordinal: 1 });
  f.emit(f.activity('started', 'look'));
  const loader = f.instances().find((item) => item.clipId === 'loader')!;
  expect(loader).toMatchObject({
    placement: {
      kind: 'screen',
      worldAnchor: [10, 20],
      offsetCssPx: [accessory.offsetCssPx.x, accessory.offsetCssPx.y],
      rotation: angle,
      sizeCssPx: [8, 8],
    },
  });
  expect(loader.tints[0]! & 255).toBe(102);
  visible = false;
  f.refreshLabels();
  expect(f.loader.hidden).toBe(true);
  visible = true;
  f.refreshLabels();
  expect(f.instances().find((item) => item.clipId === 'loader')?.id).toBe(
    loader.id,
  );
  expect(f.root.childElementCount).toBe(0);
});

it('applies removed and finite group fades to both static and motion layers', () => {
  const f = fixture();
  f.before();
  f.geometry.delete('frame');
  f.applied();
  f.emit(f.activity('committed', 'review', true));
  vi.advanceTimersByTime(160);
  const outline = f.outline()!;
  const motion = f.instances().find((item) => item.clipId === 'review')!;
  expect(motion.tints[0]! & 255).toBeGreaterThan(0);
  expect(motion.tints[0]! & 255).toBeLessThan(255);
  expect(outline.tints[0]! & 255).toBe(
    Math.round((motion.tints[0]! & 255) * 0.32),
  );
  const committed = fixture();
  const reading = committed.activity('started', 'read');
  committed.emit(reading);
  committed.emit({ ...reading, phase: 'completed' });
  vi.advanceTimersByTime(960);
  const scan = committed.instances().find((item) => item.clipId === 'read');
  expect(scan!.tints[0]! & 255).toBeLessThan(255);
});

it('lets steady phase playback sleep the product frame loop', () => {
  const f = fixture();
  f.emit({ kind: 'turn.started', ordinal: 1 });
  f.emit(f.activity('started', 'look'));
  vi.advanceTimersByTime(32);
  expect(f.instances().some((item) => item.clipId === 'look')).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it('reads live CSS tint roles only at theme invalidation and releases the observer on detach', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  document.documentElement.style.setProperty('--selection', '#11223380');
  root.style.setProperty('--agent-look-light', '#dcecff');
  root.style.setProperty('--agent-review-light', '#f3f7ff');
  const tints = createAgentCanvasTints(root);
  const changed = vi.fn();
  const off = tints.subscribe(changed);
  expect(tints.read()).toEqual([0x11223380, 0xdcecffff, 0xf3f7ffff]);
  const original = tints.read();
  expect(tints.read()).toBe(original);
  document.documentElement.style.setProperty('--selection', '#445566ff');
  await Promise.resolve();
  expect(tints.read()[0]).toBe(0x445566ff);
  expect(changed).toHaveBeenCalledTimes(1);
  off();
  document.documentElement.style.removeProperty('--selection');
  await Promise.resolve();
  expect(changed).toHaveBeenCalledTimes(1);
  root.remove();
});

it.each(['product-first', 'binding-first'])(
  'renews a retired same-port lease when page binding arrives %s',
  (order) => {
    const f = fixture();
    f.emit({ kind: 'turn.started', ordinal: 1 });
    f.emit(f.activity('started', 'look'));
    const oldId = f.outline()!.id;
    f.source.getPageId = () => 'p2';
    f.geometry.set('frame', box(300));
    if (order === 'product-first') f.changed();
    f.invalidateBinding();
    if (order === 'binding-first') f.changed();
    expect(f.effects()).toEqual([]);
    f.emit({ ...f.activity('started', 'look'), pageId: 'p2' });
    expect(f.outline()).not.toBeNull();
    expect(f.outline()!.id).not.toBe(oldId);
    expect(worldPoints(f.outline())).toBe('10,20 310,20 310,120 10,120');
    expect(f.acquired.at(-1)?.disposed).toBe(false);
  },
);

it('keeps start-aligned label edge length out of the fixed screen offset', () => {
  const f = fixture();
  f.emit({ kind: 'turn.started', ordinal: 1 });
  f.emit(f.activity('started', 'look'));
  const accessory = f.source.getWorkingIndicator('frame')!;
  expect(accessory.worldAnchor).toEqual({ x: 110, y: 20 });
  expect(f.loader.placement).toMatchObject({
    worldAnchor: [110, 20],
    offsetCssPx: [-8, -15.5],
  });
});

it('starts the loader intro when work first becomes visible after an idle view mount', () => {
  const f = fixture();
  vi.advanceTimersByTime(2000);
  f.emit({ kind: 'turn.started', ordinal: 1 });
  f.emit(f.activity('started', 'look'));
  expect(
    f.instances().find((item) => item.clipId === 'loader')?.elapsedMs,
  ).toBe(0);
});

it('keeps edit transitions on the renderer clock across retarget, tint updates, host changes and reduced motion', () => {
  const f = fixture(false, 'browser', undefined, true);
  f.before();
  f.geometry.set('frame', box(200));
  f.applied();
  f.emit(f.activity('committed'));
  const initial = f.outline()!;
  expect(initial.placementTransition).toMatchObject({startMs: 0, durationMs: 600});
  expect(initial.placementTransition!.from[2]).toBe(110);
  expect(worldPoints(initial)).toContain('210,20');
  expect(initial.tintFade).toBeUndefined();
  vi.advanceTimersByTime(300);
  f.geometry.set('frame', box(300));
  f.changed();
  const changed = f.outline()!;
  expect(changed.id).toBe(initial.id);
  expect(changed.placementTransition!.from[2]).toBe(197.5);
  expect(changed.placementTransition!.startMs).toBe(300);
  vi.advanceTimersByTime(160);
  f.setTints([0x44556680, 0x112233ff, 0xaabbccff]);
  expect(f.outline()!.tints[0]).toBe(0x44556680);
  f.animationPort.supportsInstanceTransitions = false;
  f.replaceRenderer();
  const fallback = f.outline()!;
  expect(fallback.placementTransition).toBeUndefined();
  expect(fallback.elapsedMs).toBe(460);
  const geometry = worldPoints(fallback);
  vi.advanceTimersByTime(32);
  expect(worldPoints(f.outline())).not.toBe(geometry);
  f.setReduced(true);
  vi.advanceTimersByTime(16);
  expect(worldPoints(f.outline())).toContain('310,20');
  expect(f.outline()!.tintFade).toBeUndefined();
  f.dispose();
  expect(f.instances()).toEqual([]);
});
it('sends the original tint once at fade start and releases the effect at expiry', () => {
  const f = fixture(false, 'browser', undefined, true);
  f.before(); f.applied(); f.emit(f.activity('committed'));
  vi.advanceTimersByTime(320);
  expect(f.outline()!.tintFade).toBeUndefined();
  f.setTints([0x12345681,0xffffffff,0xffffffff]);
  vi.advanceTimersByTime(128);
  const fading = f.outline()!;
  expect(fading.tintFade).toEqual({startMs:400,durationMs:150,opacity:1,easing:'linear'});
  expect(fading.tints[0]).toBe(0x12345681);
  vi.advanceTimersByTime(32);
  expect(f.outline()).toBe(fading);
  f.replaceRenderer();
  expect(f.outline()!.elapsedMs).toBe(480);
  expect(f.outline()!.tintFade).toEqual(fading.tintFade);
  f.animationPort.supportsInstanceTransitions = false;
  f.invalidateBinding();
  expect(f.outline()!.tintFade).toBeUndefined();
  expect(f.outline()!.tints[0] & 255).toBe(Math.round(129 * 70 / 150));
  vi.advanceTimersByTime(96);
  expect(f.outline()).toBeNull();
});

it('extends a queued reveal by only the remaining time of a later frame growth', () => {
  const reveal = createInsertedContentReveal();
  const insertedAt = 120_000;
  const growthStartedAt = insertedAt + 500;
  const growthEndsAt = growthStartedAt + 300;
  reveal.accept([
    { nodeId: 'first', ancestorIds: ['frame'], revealStep: 0 },
    { nodeId: 'second', ancestorIds: ['frame'], revealStep: 1 },
  ], insertedAt, () => 0);

  const scheduledAt = reveal.readyAt(['second'], growthStartedAt);
  reveal.sample(growthStartedAt, () => growthEndsAt);
  reveal.sample(growthStartedAt + 20, () => growthEndsAt);

  expect(reveal.readyAt(['second'], growthStartedAt + 20)).toBe(scheduledAt + 300);
  expect(reveal.sample(scheduledAt + 350, () => 0)[0]?.opacity).toBeGreaterThan(0);
});

it('holds inserted roots until their deadline, replays a replaced renderer and releases them at clear', () => {
  const setReveals = vi.fn();
  const getAncestorIds = vi.fn(() => ['frame']);
  const scene = createAgentScenePresentation({
    getPageId: () => 'p1',
    getAncestorIds,
    setReveals,
    captureChanges: () => () => ({
      frames: [],
      inserted: [
        {nodeId: 'one', ancestorIds: ['frame'], revealStep: 0},
        {nodeId: 'two', ancestorIds: ['frame'], revealStep: 1},
      ],
    }),
  });
  const row = {...receipt, delivery: 'live' as const, nodeIds: ['one','two']};
  scene.canonical({...row, phase: 'before'}, 0, () => null);
  scene.canonical({...row, phase: 'applied'}, 0);
  scene.paint(0);
  expect(scene.paint(160)).toBe(2000);
  expect(setReveals).toHaveBeenLastCalledWith([{nodeId: 'two', clip: 1, opacity: 0}]);
  setReveals.mockClear();
  expect(scene.paint(500)).toBe(2000);
  expect(setReveals).not.toHaveBeenCalled();
  expect(scene.readyAt('one', false, 500, 'edit')).toBe(500);
  expect(getAncestorIds).not.toHaveBeenCalled();
  expect(scene.paint(600, true)).toBe(2000);
  expect(setReveals).toHaveBeenCalledExactlyOnceWith([{nodeId: 'two', clip: 1, opacity: 0}]);
  expect(scene.paint(2001)).toBe(2001);
  expect(setReveals.mock.lastCall![0][0].opacity).toBeGreaterThan(0);
  scene.clear();
  expect(setReveals).toHaveBeenLastCalledWith([]);
  expect(scene.paint(2100)).toBe(Infinity);
});

it.each([
  { operation: 'read', duration: 1050, outlineOpacity: 0.27 },
  { operation: 'look', duration: 1400, outlineOpacity: 0 },
  { operation: 'review', duration: 1400, outlineOpacity: 0.32 },
] as const)('delegates the settled $operation scan fade with its authored outline opacity', ({
  operation, duration, outlineOpacity,
}) => {
  const f = fixture(false, 'browser', undefined, true);
  const activity = f.activity('started', operation);
  f.emit(activity);
  f.emit({ ...activity, phase: 'completed' });
  const scan = () => f.instances().find((item) => item.clipId === operation)!;
  expect(scan().tintFade).toBeUndefined();
  vi.advanceTimersByTime(duration - 80);
  const fade = { startMs: duration - 150, durationMs: 150, easing: 'linear' };
  expect(scan().tintFade).toEqual({ ...fade, opacity: 1 });
  expect(scan().placementTransition).toBeUndefined();
  if (outlineOpacity)
    expect(f.outline()!.tintFade).toEqual({ ...fade, opacity: outlineOpacity });
  else {
    expect(f.outline()!.tintFade).toBeUndefined();
    expect(f.outline()!.tints[0] & 255).toBe(0);
  }
  const original = f.instances();
  vi.advanceTimersByTime(16);
  expect(f.instances()).toBe(original);
  f.setTints([0xaabbcc81, 0x22334489, 0x335577aa]);
  const elapsed = scan().elapsedMs;
  expect(scan().tints[0]).toBe(0xaabbcc81);
  f.animationPort.supportsInstanceTransitions = false;
  f.replaceRenderer();
  expect(scan().tintFade).toBeUndefined();
  const remaining = (duration - elapsed) / 150;
  expect(scan().tints[0] & 255).toBe(Math.round(129 * remaining));
  expect(f.outline()!.tints[0] & 255).toBe(Math.round(129 * (remaining * outlineOpacity)));
  vi.advanceTimersByTime(100);
  expect(scan()).toBeUndefined();
  expect(f.outline()).toBeNull();
});

it.each(['cancel', 'finish'] as const)('keeps the full world quad paired with its growing scene node through renderer replacement and %s', (ending) => {
  const f = fixture(false, 'native-window', undefined, true);
  let supportsGrowth = true;
  f.source.supportsFrameGrowth = () => supportsGrowth;
  f.source.captureChanges = () => () => ({
    frames: [{ nodeId: 'frame', ancestorIds: [], fromHeight: 40, toHeight: 100 }],
    inserted: [],
  });
  const tilted: CanvasQuad = [
    { x: 40, y: 20 }, { x: 122, y: 60 }, { x: 62, y: 140 }, { x: -20, y: 100 },
  ];
  f.geometry.set('frame', tilted);
  f.before();
  f.canonical({ ...receipt, phase: 'applied', nodeIds: ['frame'], delivery: 'live',
    author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' } });
  f.applied();
  f.emit(f.activity('committed'));
  const full = tilted.flatMap(({ x, y }) => [x, y]);
  expect(f.outline()?.growthNodeId).toBe('frame');
  // A drag of the frame carries its outline in the renderer before the drop.
  expect(f.outline()?.followNodeId).toBe('frame');
  expect(f.outline()?.placement).toEqual({ kind: 'world', quad: full });
  const publish = vi.spyOn(f.source, 'setReveals');
  vi.advanceTimersByTime(120);
  expect(publish).not.toHaveBeenCalled();
  supportsGrowth = false;
  f.replaceRenderer();
  expect(f.outline()?.growthNodeId).toBeUndefined();
  expect(f.revealPaint()[0]?.heightTransition).toBeUndefined();
  const fraction = f.revealPaint()[0]!.clip;
  const collapsed = [...full.slice(0, 4), ...full.slice(2, 4), ...full.slice(0, 2)];
  expect(f.outline()?.placement).toEqual({
    kind: 'world', quad: full.map((value, i) => collapsed[i]! + (value - collapsed[i]!) * fraction),
  });
  supportsGrowth = true;
  f.replaceRenderer();
  expect(f.revealPaint()[0]?.heightTransition?.elapsedMs).toBe(120);
  expect(f.outline()?.growthNodeId).toBe('frame');
  supportsGrowth = false;
  f.replaceRenderer();
  if (ending === 'cancel') document.dispatchEvent(new Event('pointerdown'));
  else vi.advanceTimersByTime(205);
  expect(f.revealPaint()).toEqual([]);
  expect(f.outline()?.placement).toEqual({ kind: 'world', quad: full });
});

it('moves unassigned page work to the topmost board when a rotated growing edge crosses it', () => {
  const f = fixture();
  f.source.supportsFrameGrowth = () => true;
  f.source.getRootIds = () => ['frame', 'flipped'];
  f.source.getFrameIds = () => [];
  // Its top edge is at y=90; as the board grows upward its lower edge crosses y=20.
  f.geometry.set('flipped', [
    { x: 0, y: 90 }, { x: -70, y: 90 }, { x: -70, y: -10 }, { x: 0, y: -10 },
  ]);
  f.source.captureChanges = () => () => ({
    frames: [{ nodeId: 'flipped', ancestorIds: [], fromHeight: 10, toHeight: 100 }],
    inserted: [],
  });
  f.before();
  f.canonical({ ...receipt, phase: 'applied', nodeIds: ['flipped'], delivery: 'live',
    author: { kind: 'agent', runId: 't1', onBehalfOf: 'u1' } });
  const bridge = createMcpCanvasActivityBridge(f.store);
  cleanups.push(() => bridge.dispose());
  const call = bridge.begin({ connectionId: 'mcp', callId: 'boards', pageId: 'p1', nodeIds: [] });
  bridge.setWork('mcp', { generation: 'work', revision: 1, pages: [{ pageId: 'p1', nodeIds: [] }] });
  expect(f.working('frame')).not.toBeNull();
  expect(f.working('flipped')).toBeNull();
  // 90 − 100·f = 20 at f = 0.7: ease 2/3, p = 1 − ∛(1/3), ≈ 92 ms. One wake, no per-frame ticks.
  const frames = vi.spyOn(window, 'requestAnimationFrame');
  vi.advanceTimersByTime(85);
  expect(frames).not.toHaveBeenCalled();
  expect(f.working('frame')).not.toBeNull();
  vi.advanceTimersByTime(25);
  expect(frames).toHaveBeenCalledTimes(1);
  expect(f.working('frame')).toBeNull();
  expect(f.working('flipped')?.growthNodeId).toBe('flipped');
  expect(f.working('flipped')?.followNodeId).toBe('flipped');
  // The rest of the growth costs one frame: its own end at 300 ms.
  vi.advanceTimersByTime(400);
  expect(frames).toHaveBeenCalledTimes(2);
  call.dispose();
});
