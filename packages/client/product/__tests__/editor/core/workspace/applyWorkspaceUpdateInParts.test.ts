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

const commit = {
  generation: 1,
  serverSequence: 6,
  stateHash: `sha256:${'b'.repeat(64)}`,
};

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
    parts: createWorkspaceUpdateParts(
      doc.ydoc,
      Y.encodeStateAsUpdate(writer.ydoc, vector),
    ),
    origin: {},
    commit,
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
    await expect(apply.done).rejects.toBeInstanceOf(
      WorkspaceDestroyedDuringApplyError,
    );
    expect(await landedOutcome).toBeInstanceOf(
      WorkspaceDestroyedDuringApplyError,
    );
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
      } as unknown as Parameters<
        typeof applyWorkspaceUpdateInParts
      >[0]['parts'],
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

it('lands every part when an observer throws on one, and reports that error at the end', async () => {
  const { doc, graph, update } = await largeWrite('parted-observer-throws');
  const failure = new Error('observer failed');
  let thrown = 0;
  const throwOnce = () => {
    if (thrown++ === 0) throw failure;
  };
  doc.ydoc.on('afterTransaction', throwOnce);
  try {
    const apply = applyWorkspaceUpdateInParts({
      document: doc,
      parts: createWorkspaceUpdateParts(doc.ydoc, update),
      origin: {},
      commit,
    });
    await expect(apply.done).rejects.toBe(failure);
    expect(thrown).toBeGreaterThan(1);
    expect(graph.getNode('agent-1999')).toBeDefined();
    expect(workspaceWritesLanded(doc)).toBeUndefined();
  } finally {
    doc.ydoc.off('afterTransaction', throwOnce);
    await doc.destroy();
  }
});

/** Every reading of the clock costs 5 ms, so a paced apply takes one part per task. */
function slowParts() {
  const now = performance.now.bind(performance);
  let elapsed = 0;
  const clock = vi
    .spyOn(performance, 'now')
    .mockImplementation(() => now() + (elapsed += 5));
  return () => clock.mockRestore();
}

const tasks = async (count: number) => {
  for (let i = 0; i < count; i++) await yieldToHost();
};

/** Shows `doc` on a canvas, as a mounted editor view does; returns the release. */
function showOnCanvas(
  doc: WorkspaceDoc,
  engine?: CanvasEngineResetPort,
): () => void {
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

it('keeps integrating a hidden document, in slices', async () => {
  const { doc, graph, update } = await largeWrite('parted-hidden');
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
  } finally {
    restore();
    vi.unstubAllGlobals();
    await doc.destroy();
  }
});

it('lands a hurried write in later slices', async () => {
  const { doc, graph, update } = await largeWrite('parted-hurried');
  const hide = showOnCanvas(doc);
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
    while (graph.getAllNodes().size === 0) await tasks(1);
    apply.hurry();
    // It does not finish in the calling task.
    expect(graph.getAllNodes().size).toBeLessThan(2000);
    await apply.done;
    expect(graph.getAllNodes().size).toBe(2000);
    expect(activity).toEqual(['before', 'applied']);
  } finally {
    stop();
    hide();
    restore();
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
  const landing = {
    inert: false,
    claim: vi.fn(),
    end: vi.fn(),
    cancel: vi.fn(),
  };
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
  const settled = vi.fn(() => {
    throw new Error('owner disposed');
  });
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
      settled,
    });
    await expect(apply.done).rejects.toBe(failure);
    expect(graph.getAllNodes().size).toBeGreaterThan(0);
    expect(settled).toHaveBeenCalledOnce();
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
