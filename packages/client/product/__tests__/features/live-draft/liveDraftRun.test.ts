import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { DraftViewEventV1 } from '@/features/live-draft';
import {
  createLiveDraftRun,
  type LiveDraftDependenciesV1,
  type LiveDraftRunV1,
} from '@/features/live-draft/liveDraftRun';

/**
 * The run's state machine is tested WITHOUT React — no engine, no server, no renderer. What is real
 * here is the pair the feature's central promise is about: a genuine `SceneGraph` from a genuine
 * `WorkspaceDoc`, and a genuine `LocalScene` over it. Everything the run reaches past those two
 * (the stream, the applier, selection, focus) is injected.
 */

const PLACEMENT = { x: 0, y: 0, width: 960 } as const;

/**
 * Every method on `SceneGraph` that can change the committed document. The first test asserts each
 * one is untouched across a whole drafting phase, so this list being COMPLETE is what makes that
 * assertion mean "the document was not written" rather than "these particular writes did not happen".
 */
const GRAPH_MUTATORS = [
  'addNode',
  'removeNode',
  'removeNodeOnly',
  'moveNode',
  'reorderChildren',
  'updateNode',
  'updateComponent',
  'removeComponent',
  'insertCollectionItem',
  'updateCollectionItem',
  'removeCollectionItem',
  'batchUpdate',
] as const satisfies readonly (keyof SceneGraph)[];

function spyOnGraphMutations(graph: SceneGraph) {
  const spies = GRAPH_MUTATORS.map(
    (method) => [method, vi.spyOn(graph, method)] as const,
  );
  return {
    calls: () =>
      spies.flatMap(([method, spy]) =>
        spy.mock.calls.length > 0 ? [`${method}×${spy.mock.calls.length}`] : [],
      ),
  };
}

/**
 * A hand-driven draft stream. The test pushes one event at a time and awaits a macrotask, so the
 * assertions sit at known points in the run rather than after an opaque batch.
 */
function createEventChannel() {
  const queue: DraftViewEventV1[] = [];
  let closed = false;
  let wake: (() => void) | null = null;
  const nudge = () => {
    wake?.();
    wake = null;
  };
  return {
    push(event: DraftViewEventV1) {
      queue.push(event);
      nudge();
    },
    close() {
      closed = true;
      nudge();
    },
    async *iterate(signal: AbortSignal): AsyncIterable<DraftViewEventV1> {
      signal.addEventListener('abort', nudge);
      try {
        while (!signal.aborted) {
          const next = queue.shift();
          if (next !== undefined) {
            yield next;
            continue;
          }
          if (closed) return;
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      } finally {
        signal.removeEventListener('abort', nudge);
      }
    },
  };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const planned = (
  ...sections: readonly (readonly [string, string])[]
): DraftViewEventV1 => ({
  kind: 'planned',
  sections: sections.map(([id, intent]) => ({ id, intent })),
});

const sectionComplete = (sectionId: string): DraftViewEventV1 => ({
  kind: 'section-complete',
  sectionId,
});

const CANDIDATE: DraftViewEventV1 = {
  kind: 'candidate',
  candidateId: 'cand-1',
  rootIds: ['streamed-root'],
  operations: [{ kind: 'insertNode' }],
  snapshot: { schemaVersion: 3 },
  resources: { schemaVersion: 1 },
};

interface Harness {
  readonly doc: WorkspaceDoc;
  readonly graph: SceneGraph;
  readonly localScene: LocalScene;
  readonly channel: ReturnType<typeof createEventChannel>;
  readonly run: LiveDraftRunV1;
  readonly generate: ReturnType<typeof vi.fn>;
  readonly applyCandidate: ReturnType<typeof vi.fn>;
  readonly select: ReturnType<typeof vi.fn>;
  readonly focus: ReturnType<typeof vi.fn>;
  readonly trace: string[];
  dispose(): Promise<void>;
}

let harnesses: Harness[] = [];

async function createHarness(
  overrides: Partial<LiveDraftDependenciesV1> = {},
): Promise<Harness> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `live-draft-${crypto.randomUUID()}`,
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  const localScene = new LocalScene(graph);
  const channel = createEventChannel();
  const trace: string[] = [];

  const generate = vi.fn((_prompt: string, signal: AbortSignal) =>
    channel.iterate(signal),
  );
  const applyCandidate = vi.fn(async () => {
    // Recording the ghost count AT APPLY TIME is what pins the ordering: a run that cleared its
    // projection afterwards would be applying while its slots were still on the overlay.
    trace.push(`apply(ghosts=${localScene.size().ghosts})`);
    return ['applied-root'] as readonly string[];
  });
  const select = vi.fn((ids: readonly string[]) =>
    trace.push(`select(${ids.join(',')})`),
  );
  const focus = vi.fn((ids: readonly string[]) =>
    trace.push(`focus(${ids.join(',')})`),
  );

  const run = createLiveDraftRun({
    gateway: { generate },
    getLocalScene: () => localScene,
    getDoc: () => doc,
    getSlotPlacement: () => PLACEMENT,
    applyCandidate,
    select,
    focus,
    ...overrides,
  });

  const harness: Harness = {
    doc,
    graph,
    localScene,
    channel,
    run,
    generate,
    applyCandidate,
    select,
    focus,
    trace,
    dispose: async () => {
      run.dispose();
      channel.close();
      await doc.destroy();
    },
  };
  harnesses.push(harness);
  return harness;
}

afterEach(async () => {
  const open = harnesses;
  harnesses = [];
  for (const harness of open) await harness.dispose();
  vi.restoreAllMocks();
});

describe('useLiveDraft run', () => {
  it('never writes to the committed scene graph while drafting', async () => {
    const harness = await createHarness();
    const mutations = spyOnGraphMutations(harness.graph);
    const nodesBefore = harness.graph.getAllNodes().size;
    const versionBefore = harness.graph.getVersion();

    harness.run.start('a pricing page');
    harness.channel.push(
      planned(['s1', 'Hero'], ['s2', 'Plans'], ['s3', 'Footer']),
    );
    await settle();
    harness.channel.push(sectionComplete('s1'));
    harness.channel.push(sectionComplete('s2'));
    await settle();

    // The projection genuinely happened — one frame plus one label per planned section. Without this
    // the zero-mutation claim below would also hold for a run that drew nothing at all.
    expect(harness.localScene.size().ghosts).toBe(6);
    expect(harness.run.getState()).toEqual({
      kind: 'drafting',
      slots: [
        { sectionId: 's1', intent: 'Hero', complete: true },
        { sectionId: 's2', intent: 'Plans', complete: true },
        { sectionId: 's3', intent: 'Footer', complete: false },
      ],
    });

    expect(mutations.calls()).toEqual([]);
    expect(harness.graph.getAllNodes().size).toBe(nodesBefore);
    expect(harness.graph.getVersion()).toBe(versionBefore);
  });

  it('marks a slot complete when its section completes', async () => {
    const harness = await createHarness();

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero'], ['s2', 'Plans']));
    await settle();
    harness.channel.push(sectionComplete('s2'));
    await settle();

    const state = harness.run.getState();
    expect(state.kind).toBe('drafting');
    expect(state.kind === 'drafting' ? state.slots : []).toEqual([
      { sectionId: 's1', intent: 'Hero', complete: false },
      { sectionId: 's2', intent: 'Plans', complete: true },
    ]);
  });

  it('clears the projection before applying the candidate', async () => {
    const harness = await createHarness();

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    expect(harness.localScene.size().ghosts).toBe(2);

    harness.channel.push(CANDIDATE);
    await settle();

    expect(harness.trace).toEqual([
      'apply(ghosts=0)',
      'select(applied-root)',
      'focus(applied-root)',
    ]);
    expect(harness.localScene.size().ghosts).toBe(0);
  });

  it('applies the streamed candidate once and keeps what the applier reports', async () => {
    const harness = await createHarness();

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();

    expect(harness.applyCandidate).toHaveBeenCalledTimes(1);
    expect(harness.applyCandidate.mock.calls[0]![0]).toEqual({
      doc: harness.doc,
      candidate: CANDIDATE,
    });
    // The kept roots are the APPLIER's answer, not the ids the stream announced: what landed in the
    // document is the only thing the surface may claim was kept.
    expect(harness.run.getState()).toEqual({
      kind: 'kept',
      rootIds: ['applied-root'],
    });
  });

  it('leaves the document untouched when the run fails', async () => {
    const harness = await createHarness();
    const mutations = spyOnGraphMutations(harness.graph);

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero'], ['s2', 'Plans']));
    await settle();
    harness.channel.push({ kind: 'failed' });
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.localScene.size().ghosts).toBe(0);
    expect(mutations.calls()).toEqual([]);
    expect(harness.applyCandidate).not.toHaveBeenCalled();
    expect(harness.select).not.toHaveBeenCalled();
    expect(harness.focus).not.toHaveBeenCalled();
  });

  it('reports a failure when the stream ends without a candidate', async () => {
    const harness = await createHarness();

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    harness.channel.close();
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.localScene.size().ghosts).toBe(0);
  });

  it('clears the projection on cancel and stops consuming', async () => {
    const harness = await createHarness();
    const mutations = spyOnGraphMutations(harness.graph);

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    expect(harness.localScene.size().ghosts).toBe(2);

    harness.run.cancel();

    expect(harness.run.getState()).toEqual({ kind: 'idle' });
    expect(harness.localScene.size().ghosts).toBe(0);

    // A candidate that lands after the user cancelled must not reach the document.
    harness.channel.push(CANDIDATE);
    await settle();

    expect(harness.applyCandidate).not.toHaveBeenCalled();
    expect(harness.run.getState()).toEqual({ kind: 'idle' });
    expect(mutations.calls()).toEqual([]);
  });

  it('refuses a second start while a run is active', async () => {
    const harness = await createHarness();

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();

    harness.run.start('something else entirely');
    await settle();

    expect(harness.generate).toHaveBeenCalledTimes(1);
    expect(harness.generate.mock.calls[0]![0]).toBe('a pricing page');
    const state = harness.run.getState();
    expect(state.kind === 'drafting' ? state.slots : []).toEqual([
      { sectionId: 's1', intent: 'Hero', complete: false },
    ]);
  });

  it('starts again once a run has ended', async () => {
    const harness = await createHarness();

    harness.run.start('a pricing page');
    harness.channel.push({ kind: 'failed' });
    await settle();
    expect(harness.run.getState()).toEqual({ kind: 'failed' });

    harness.run.start('a second attempt');
    await settle();

    expect(harness.generate).toHaveBeenCalledTimes(2);
    expect(harness.run.getState()).toEqual({ kind: 'drafting', slots: [] });
  });

  it('notifies subscribers when the run moves', async () => {
    const harness = await createHarness();
    const listener = vi.fn();
    harness.run.subscribe(listener);

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();

    expect(listener).toHaveBeenCalled();
  });
});
