import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createWorkspaceUpdateParts, type WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import {
  applyWorkspaceUpdateInParts,
  workspaceWritesLanded,
  WorkspaceDestroyedDuringApplyError,
} from '@/features/editor/core/workspace/applyWorkspaceUpdateInParts';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import type { CanvasEngineResetPort } from '@/features/editor/core/engine/currentCanvasEngine';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import { yieldToHost } from '@/shared/mainThreadWriteSlices';

const commit = { generation: 1, serverSequence: 6, stateHash: `sha256:${'b'.repeat(64)}` };

it('stops a write whose document is destroyed while it integrates, rejecting it', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'parted-destroyed' });
  const writer = await WorkspaceTesting.openFromUpdate(
    { workspaceId: 'parted-destroyed-writer' },
    Y.encodeStateAsUpdate(doc.ydoc),
  );
  const vector = Y.encodeStateVector(writer.ydoc);
  const writerGraph = writer.getPages()[0]!.sceneGraph;
  writerGraph.batchUpdate(() => {
    for (let i = 0; i < 2000; i++)
      writerGraph.addNode({ ...createTestNode('rect'), id: `agent-${i}` });
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  let changes = 0;
  const firstChange = new Promise<void>((resolve) =>
    graph.subscribeAll(() => {
      changes += 1;
      resolve();
    }),
  );
  const applied: string[] = [];
  let settled = 0;
  const apply = applyWorkspaceUpdateInParts({
    document: doc,
    parts: createWorkspaceUpdateParts(doc.ydoc, Y.encodeStateAsUpdate(writer.ydoc, vector)),
    origin: {},
    commit,
    // The realtime client lands its undo hold here: it must end on every exit.
    settled: () => (settled += 1),
    applied: () => applied.push('applied'),
  });
  try {
    await firstChange;
    const landed = workspaceWritesLanded(doc);
    expect(landed).toBeDefined();
    const landedOutcome = landed!.catch((error: unknown) => error);
    const seen = changes;
    await doc.destroy();
    await expect(apply.done).rejects.toBeInstanceOf(WorkspaceDestroyedDuringApplyError);
    expect(await landedOutcome).toBeInstanceOf(WorkspaceDestroyedDuringApplyError);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(changes).toBe(seen);
    expect(applied).toEqual([]);
    expect(settled).toBe(1);
    expect(workspaceWritesLanded(doc)).toBeUndefined();
  } finally {
    await writer.destroy();
  }
});

it('settles a write whose part fails, rejecting it', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'parted-aborted' });
  let settled = 0;
  const failure = new Error('part failed');
  try {
    const apply = applyWorkspaceUpdateInParts({
      document: doc,
      parts: {
        next: () => {
          throw failure;
        },
      } as unknown as Parameters<typeof applyWorkspaceUpdateInParts>[0]['parts'],
      origin: {},
      commit,
      settled: () => (settled += 1),
    });
    await expect(apply.done).rejects.toBe(failure);
    expect(settled).toBe(1);
    expect(workspaceWritesLanded(doc)).toBeUndefined();
  } finally {
    await doc.destroy();
  }
});

async function largeWrite(workspaceId: string, count = 2000) {
  const doc = await WorkspaceTesting.open({ workspaceId });
  const writer = await WorkspaceTesting.openFromUpdate(
    { workspaceId: `${workspaceId}-writer` },
    Y.encodeStateAsUpdate(doc.ydoc),
  );
  const vector = Y.encodeStateVector(writer.ydoc);
  const writerGraph = writer.getPages()[0]!.sceneGraph;
  writerGraph.batchUpdate(() => {
    for (let i = 0; i < count; i++)
      writerGraph.addNode({ ...createTestNode('rect'), id: `agent-${i}` });
  });
  const update = Y.encodeStateAsUpdate(writer.ydoc, vector);
  await writer.destroy();
  return { doc, graph: doc.getPages()[0]!.sceneGraph, update };
}

/** Every reading of the clock costs 5 ms, so a paced apply takes one part per task. */
function slowParts() {
  const now = performance.now.bind(performance);
  let elapsed = 0;
  const clock = vi
    .spyOn(performance, 'now')
    .mockImplementation(() => now() + (elapsed += 5));
  return () => clock.mockRestore();
}

/** Animation frames that run only when the test draws one. */
function manualFrames() {
  const queue = new Map<number, FrameRequestCallback>();
  let next = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    queue.set(++next, callback);
    return next;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => queue.delete(id));
  return {
    pending: () => queue.size,
    /** Every frame ever requested, cancelled ones included. */
    requested: () => next,
    draw() {
      const callbacks = [...queue.values()];
      queue.clear();
      for (const callback of callbacks) callback(performance.now());
    },
  };
}

const tasks = async (count: number) => {
  for (let i = 0; i < count; i++) await yieldToHost();
};

/** Shows `doc` on a canvas, as a mounted editor view does; returns the release. */
function showOnCanvas(doc: WorkspaceDoc, engine?: CanvasEngineResetPort): () => void {
  const page = doc.getPages()[0]!;
  const session = {
    document: doc,
    binding: { isCurrent: () => true },
    getEngine: () => engine,
  } as unknown as CanvasSession;
  const space = createEditorSpace();
  const releases = [
    space.register({
      descriptor: {
        viewId: 'main',
        paneId: 'main',
        resource: { kind: 'canvas', key: page.id },
      },
      signal: new AbortController().signal,
      canvasSession: () => session,
      commands: {},
      release: () => {},
    }),
    mainCanvasSession.publish({ session, space }),
  ];
  return () => {
    for (const release of releases.reverse()) release();
  };
}

/**
 * Applies a 600-node write to a shown document on a mocked clock, drawing a
 * frame each `interval` whose own work (rendering, the canvas) takes
 * `frameWork` (per frame index), until it lands or `maxFrames` were drawn.
 */
async function applyOverFrames({
  workspaceId,
  interval,
  frameWork,
  maxFrames,
  shown = true,
}: {
  workspaceId: string;
  interval: number;
  frameWork: number | ((frame: number) => number);
  maxFrames: number;
  /** Whether a canvas shows the document; the tab is visible either way. */
  shown?: boolean;
}) {
  const { doc, graph, update } = await largeWrite(workspaceId, 600);
  const hide = shown ? showOnCanvas(doc) : () => {};
  const frames = manualFrames();
  // The frame deadline never fires here: every frame is drawn on time.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let now = 1000;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  // Each struct a part integrates costs a fixed time on the mocked clock.
  const STRUCT_MS = 0.05;
  const inner = createWorkspaceUpdateParts(doc.ydoc, update);
  let work = 0;
  const parts = {
    next: (size: number) => {
      const part = inner.next(size);
      if (!part?.apply) return part;
      const apply = part.apply;
      return {
        ...part,
        apply: (origin: object) => {
          apply(origin);
          const cost = (part.size ?? size) * STRUCT_MS;
          now += cost;
          work += cost;
        },
      };
    },
  } as typeof inner;
  try {
    const apply = applyWorkspaceUpdateInParts({ document: doc, parts, origin: {}, commit });
    let landed = false;
    apply.done.then(() => (landed = true));
    let drawn = 0;
    let busiestFrame = 0;
    let nextFrame = now;
    for (;;) {
      // Run tasks until the write waits for a frame, as a host would.
      for (let i = 0; i < 10_000 && !landed && frames.pending() === 0; i++)
        await yieldToHost();
      if (landed || drawn >= maxFrames) break;
      now = Math.max(now, nextFrame);
      nextFrame = now + interval;
      const before = work;
      frames.draw();
      // The frame's own work runs after its callbacks, before any task.
      now += typeof frameWork === 'number' ? frameWork : frameWork(drawn);
      for (let i = 0; i < 10_000 && !landed && frames.pending() === 0; i++)
        await yieldToHost();
      drawn += 1;
      busiestFrame = Math.max(busiestFrame, work - before);
    }
    if (landed) await apply.done;
    return {
      landed,
      drawn,
      busiestFrame,
      work,
      nodes: graph.getAllNodes().size,
    };
  } finally {
    clock.mockRestore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    hide();
    await doc.destroy();
  }
}

it('works between frames up to their reserve, and lands at least as fast as task slices did', async () => {
  const INTERVAL = 1000 / 60;
  const { landed, drawn, busiestFrame, work, nodes } = await applyOverFrames({
    workspaceId: 'parted-per-frame',
    interval: INTERVAL,
    frameWork: 0,
    maxFrames: 10_000,
  });
  expect(landed).toBe(true);
  expect(nodes).toBe(600);
  // Each frame interval keeps its reserve: parts never fill a frame.
  expect(busiestFrame).toBeLessThan(INTERVAL);
  // Task slices of 4 ms after a clamped timer ran about half the time;
  // frames used up to their reserve land the same work in no more frames.
  expect(drawn).toBeLessThanOrEqual(Math.ceil(work / (INTERVAL / 2)) + 1);
});

it.each([60, 120])(
  'progresses on every frame at %i Hz while each frame’s own work leaves no room before the next',
  async (hz) => {
    const interval = 1000 / hz;
    // An animated canvas or a gesture: every frame renders for 80% of it.
    const frameWork = interval * 0.8;
    // At least an eighth of each interval goes to the write.
    const bound = (work: number) => Math.ceil(work / (interval / 8)) + 2;
    const { landed, drawn, busiestFrame, work, nodes } = await applyOverFrames({
      workspaceId: `parted-busy-${hz}`,
      interval,
      frameWork,
      maxFrames: 2000,
    });
    expect(landed).toBe(true);
    expect(nodes).toBe(600);
    expect(drawn).toBeLessThanOrEqual(bound(work));
    // What the write adds to a frame stays under one interval.
    expect(busiestFrame).toBeLessThan(interval);
  },
);

it('keeps integrating a visible document whose view stops issuing frames', async () => {
  const { doc, graph, update } = await largeWrite('parted-no-frames', 600);
  const hide = showOnCanvas(doc);
  const frames = manualFrames();
  try {
    const apply = applyWorkspaceUpdateInParts({
      document: doc,
      parts: createWorkspaceUpdateParts(doc.ydoc, update),
      origin: {},
      commit,
    });
    // No frame is ever drawn, yet the write lands.
    await apply.done;
    expect(graph.getAllNodes().size).toBe(600);
    expect(frames.pending()).toBe(0);
  } finally {
    hide();
    vi.unstubAllGlobals();
    await doc.destroy();
  }
});

it('keeps every frame’s reserve in a visible tab where no canvas shows the document', async () => {
  const INTERVAL = 1000 / 60;
  // Another document's canvas, a loading surface or an editor booting draws
  // these frames: the write must leave them their time all the same.
  const { landed, busiestFrame, drawn, nodes } = await applyOverFrames({
    workspaceId: 'parted-not-shown',
    interval: INTERVAL,
    frameWork: 0,
    maxFrames: 10_000,
    shown: false,
  });
  expect(landed).toBe(true);
  expect(nodes).toBe(600);
  expect(drawn).toBeGreaterThan(1);
  expect(busiestFrame).toBeLessThan(INTERVAL);
});

it('keeps the reserve on normal frames after one long frame', async () => {
  const INTERVAL = 1000 / 60;
  const { landed, busiestFrame, nodes } = await applyOverFrames({
    workspaceId: 'parted-long-frame',
    interval: INTERVAL,
    // One frame renders for 30 ms, the rest are idle.
    frameWork: (frame) => (frame === 3 ? 30 : 0),
    maxFrames: 10_000,
  });
  expect(landed).toBe(true);
  expect(nodes).toBe(600);
  // The long gap is not taken for the display's interval: no frame after it
  // is given more than the time before its reserve.
  expect(busiestFrame).toBeLessThan(INTERVAL * (1 - 0.35) + 2);
});

it('keeps integrating a hidden document, in slices, with no frames', async () => {
  const { doc, graph, update } = await largeWrite('parted-hidden');
  const frames = manualFrames();
  vi.stubGlobal('document', {
    visibilityState: 'hidden',
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  const restore = slowParts();
  try {
    const firstSlice = new Promise<number>((resolve) => {
      const off = graph.subscribeAll(() => {
        off();
        // Read once the task that made this change has ended.
        queueMicrotask(() => resolve(graph.getAllNodes().size));
      });
    });
    const apply = applyWorkspaceUpdateInParts({
      document: doc,
      parts: createWorkspaceUpdateParts(doc.ydoc, update),
      origin: {},
      commit,
    });
    // A slice yields: a returning user waits at most one.
    expect(await firstSlice).toBeLessThan(2000);
    await apply.done;
    expect(graph.getAllNodes().size).toBe(2000);
    // A hidden tab draws no frame; the write never asks for one.
    expect(frames.requested()).toBe(0);
  } finally {
    restore();
    vi.unstubAllGlobals();
    await doc.destroy();
  }
});

it('lands a hurried write in slices that wait for no frame', async () => {
  const { doc, graph, update } = await largeWrite('parted-hurried');
  const hide = showOnCanvas(doc);
  const frames = manualFrames();
  const restore = slowParts();
  const activity: string[] = [];
  const stop = subscribeWorkspaceCanonicalActivity(doc, (event) =>
    activity.push(event.phase),
  );
  try {
    const apply = applyWorkspaceUpdateInParts({
      document: doc,
      parts: createWorkspaceUpdateParts(doc.ydoc, update),
      origin: {},
      commit,
    });
    // The first frames read the update; draw until some of it is in.
    while (graph.getAllNodes().size === 0) {
      frames.draw();
      await tasks(3);
    }
    apply.hurry();
    // It does not finish in the calling task.
    expect(graph.getAllNodes().size).toBeLessThan(2000);
    expect(frames.pending()).toBe(0);
    await apply.done;
    expect(graph.getAllNodes().size).toBe(2000);
    expect(activity).toEqual(['before', 'applied']);
  } finally {
    stop();
    hide();
    restore();
    vi.unstubAllGlobals();
    await doc.destroy();
  }
});

it('keeps integrating while the host throttles its timers', async () => {
  const { doc, graph, update } = await largeWrite('parted-throttled', 600);
  const realSetTimeout = globalThis.setTimeout;
  // A hidden tab or an occluded window runs its timers about once a minute.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const restore = slowParts();
  try {
    const apply = applyWorkspaceUpdateInParts({
      document: doc,
      parts: createWorkspaceUpdateParts(doc.ydoc, update),
      origin: {},
      commit,
    });
    const outcome = await Promise.race([
      apply.done.then(() => 'landed'),
      new Promise((resolve) => realSetTimeout(() => resolve('stalled'), 3000)),
    ]);
    expect(outcome).toBe('landed');
    expect(graph.getAllNodes().size).toBe(600);
  } finally {
    restore();
    vi.useRealTimers();
    await doc.destroy();
  }
});

it('abandons the presentation of a write that stops midway, and releases its canvas whatever its owner throws', async () => {
  const { doc, graph, update } = await largeWrite('parted-stops');
  const restore = slowParts();
  const landing = { inert: false, claim: vi.fn(), end: vi.fn(), cancel: vi.fn() };
  const engine = {
    id: 'main',
    landings: { beginLanding: vi.fn(() => landing), beginDeparture: vi.fn() },
  } as unknown as CanvasEngineResetPort;
  const hide = showOnCanvas(doc, engine);
  const activity: string[] = [];
  const stop = subscribeWorkspaceCanonicalActivity(doc, (event) =>
    activity.push(event.phase),
  );
  const parts = createWorkspaceUpdateParts(doc.ydoc, update);
  const failure = new Error('part failed');
  const outcomes: unknown[] = [];
  try {
    const apply = applyWorkspaceUpdateInParts({
      document: doc,
      parts: {
        next: (size: number) => {
          // Stops once some of the write is in, as a corrupt part would.
          if (graph.getAllNodes().size > 0) throw failure;
          return parts.next(size);
        },
      } as typeof parts,
      origin: {},
      commit,
      settled: (outcome) => {
        outcomes.push(outcome);
        throw new Error('history is gone');
      },
    });
    await expect(apply.done).rejects.toBe(failure);
    expect(graph.getAllNodes().size).toBeGreaterThan(0);
    expect(outcomes).toEqual([{ kind: 'aborted', error: failure }]);
    expect(landing.claim).toHaveBeenCalled();
    expect(landing.cancel).toHaveBeenCalledOnce();
    expect(landing.end).not.toHaveBeenCalled();
    expect(activity).toEqual(['before', 'abandoned']);
  } finally {
    stop();
    hide();
    restore();
    await doc.destroy();
  }
});
