import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import type { SceneGraph } from '@repo/engine/scene';
import type { Bounds } from '@repo/engine/geometry';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  buildSlotNodes,
  type DraftSlotSpecV1,
  type DraftViewEventV1,
} from '@/features/live-draft';
import {
  createLiveDraftRun,
  type LiveDraftDependenciesV1,
  type LiveDraftRunV1,
  type LiveDraftStateV1,
} from '@/features/live-draft/liveDraftRun';

/**
 * The run's state machine is tested WITHOUT React — no engine, no server, no renderer. What is real
 * here is the pair the feature's central promise is about: a genuine `SceneGraph` from a genuine
 * `WorkspaceDoc`, and a genuine `LocalScene` over it. Everything the run reaches past those two
 * (the stream, the applier, selection, focus, the placement) is injected.
 */

const PLACEMENT = { x: 0, y: 0, width: 960 } as const;

/**
 * Every method on `SceneGraph` that can change the committed document, as of this commit.
 *
 * `satisfies keyof SceneGraph` catches a RENAME; it cannot catch an OMISSION, so a mutator added to
 * `SceneGraph` later is silently unwatched here. What backstops that is the version check in the
 * first test: `getVersion()` bumps on every observer batch, so a write through a method missing
 * from this list still fails the assertion — the list makes the failure legible, it is not what
 * makes it happen.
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
  'removeComponentPropertyValue',
  'insertCollectionItem',
  'updateCollectionItem',
  'replaceCollectionItems',
  'clearCollectionItemField',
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

/** A promise the test resolves by hand, so it can hold the applier open and act mid-commit. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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

const drafting = (
  slots: readonly DraftSlotSpecV1[],
  committing = false,
): LiveDraftStateV1 => ({ kind: 'drafting', slots, committing });

const slot = (
  sectionId: string,
  intent: string,
  complete = false,
): DraftSlotSpecV1 => ({ sectionId, intent, complete });

interface Harness {
  readonly doc: WorkspaceDoc;
  readonly graph: SceneGraph;
  readonly localScene: LocalScene;
  readonly channel: ReturnType<typeof createEventChannel>;
  readonly run: LiveDraftRunV1;
  readonly generate: ReturnType<typeof vi.fn>;
  readonly getSlotPlacement: ReturnType<typeof vi.fn>;
  readonly applyCandidate: ReturnType<typeof vi.fn>;
  readonly select: ReturnType<typeof vi.fn>;
  readonly focus: ReturnType<typeof vi.fn>;
  readonly focusBounds: ReturnType<typeof vi.fn>;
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
  const getSlotPlacement = vi.fn(() => PLACEMENT as typeof PLACEMENT & object);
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
  const focusBounds = vi.fn((_bounds: Bounds) => trace.push('focusBounds'));

  // Assembled first so the harness exposes the dependencies the run ACTUALLY got: reporting the
  // defaults while the run used an override is how an assertion ends up watching the wrong spy.
  const dependencies: LiveDraftDependenciesV1 = {
    gateway: { generate },
    getLocalScene: () => localScene,
    getDoc: () => doc,
    getSlotPlacement,
    applyCandidate,
    select,
    focus,
    focusBounds,
    ...overrides,
  };
  const run = createLiveDraftRun(dependencies);
  const spy = <T>(value: T) => value as T & ReturnType<typeof vi.fn>;

  const harness: Harness = {
    doc,
    graph,
    localScene,
    channel,
    run,
    generate,
    getSlotPlacement: spy(dependencies.getSlotPlacement),
    applyCandidate: spy(dependencies.applyCandidate),
    select: spy(dependencies.select),
    focus: spy(dependencies.focus),
    focusBounds: spy(dependencies.focusBounds),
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
    expect(harness.run.getState()).toEqual(
      drafting([
        slot('s1', 'Hero', true),
        slot('s2', 'Plans', true),
        slot('s3', 'Footer'),
      ]),
    );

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

    expect(harness.run.getState()).toEqual(
      drafting([slot('s1', 'Hero'), slot('s2', 'Plans', true)]),
    );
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
      'focusBounds',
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
      placement: PLACEMENT,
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

  it('reports a failure when the applier rejects, and claims nothing was kept', async () => {
    const harness = await createHarness({
      applyCandidate: vi.fn(async () => {
        throw new Error('candidate could not be applied');
      }),
    });

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();

    // This is what `applyCandidateOperations` returning `{ ok: false }` becomes, and it is the most
    // likely production failure of the commit half.
    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.localScene.size().ghosts).toBe(0);
    expect(harness.select).not.toHaveBeenCalled();
    expect(harness.focus).not.toHaveBeenCalled();
  });

  it('logs the reason the applier rejected, which the user is never told', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reason = new Error('candidate carries font resources that are not a font');
    const harness = await createHarness({
      applyCandidate: vi.fn(async () => {
        throw reason;
      }),
    });

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();

    // The surface says only "that draft could not be produced", which is all a user can act on.
    // The applier's reason names WHICH refusal fired, and the console is the one place it exists.
    expect(warn).toHaveBeenCalledWith(
      'Draft candidate could not be applied',
      reason,
    );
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

  it('says it is committing, and refuses a cancel, once the applier is running', async () => {
    const pending = deferred<readonly string[]>();
    const harness = await createHarness({
      applyCandidate: vi.fn(() => pending.promise),
    });

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    expect(harness.run.getState()).toEqual(drafting([slot('s1', 'Hero')]));

    harness.channel.push(CANDIDATE);
    await settle();

    // The surface needs this to disable its Cancel affordance: the write is already under way.
    expect(harness.run.getState()).toEqual(
      drafting([slot('s1', 'Hero')], true),
    );

    harness.run.cancel();
    expect(harness.run.getState()).toEqual(
      drafting([slot('s1', 'Hero')], true),
    );

    pending.resolve(['applied-root']);
    await settle();

    // The cancel changed nothing: the document was written, so the run says so.
    expect(harness.run.getState()).toEqual({
      kind: 'kept',
      rootIds: ['applied-root'],
    });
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
    expect(harness.run.getState()).toEqual(drafting([slot('s1', 'Hero')]));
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
    expect(harness.run.getState()).toEqual(drafting([]));
  });

  it('stays startable after being disposed', async () => {
    const harness = await createHarness();

    // React 19 StrictMode runs mount → cleanup → mount while `useState` preserves the same run, so
    // a dispose that latched permanently would leave the surface silently dead in development.
    harness.run.dispose();
    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();

    expect(harness.generate).toHaveBeenCalledTimes(1);
    expect(harness.run.getState()).toEqual(drafting([slot('s1', 'Hero')]));
    expect(harness.localScene.size().ghosts).toBe(2);
  });

  it('publishes every state the run passes through', async () => {
    const harness = await createHarness();
    const published: LiveDraftStateV1[] = [];
    harness.run.subscribe(() => published.push(harness.run.getState()));

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    harness.channel.push(sectionComplete('s1'));
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();

    expect(published).toEqual([
      drafting([]),
      drafting([slot('s1', 'Hero')]),
      drafting([slot('s1', 'Hero', true)]),
      drafting([slot('s1', 'Hero', true)], true),
      { kind: 'kept', rootIds: ['applied-root'] },
    ]);
  });

  it('freezes one placement for both the projection and the commit', async () => {
    let call = 0;
    const harness = await createHarness({
      // A placement that moves on every read: if the run asked twice, the design would land where
      // the placeholders were not, and the projection would have been a lie about location.
      getSlotPlacement: vi.fn(() => ({ x: (call += 100), y: 0, width: 960 })),
    });

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero'], ['s2', 'Plans']));
    await settle();
    harness.channel.push(sectionComplete('s1'));
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();

    expect(harness.getSlotPlacement).toHaveBeenCalledTimes(1);
    expect(harness.applyCandidate.mock.calls[0]![0].placement).toEqual({
      x: 100,
      y: 0,
      width: 960,
    });
  });

  it('focuses the whole slot column when the plan arrives', async () => {
    const harness = await createHarness();

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero'], ['s2', 'Plans']));
    await settle();

    const frames = buildSlotNodes(
      [slot('s1', 'Hero'), slot('s2', 'Plans')],
      PLACEMENT,
    ).filter((node) => node.parentId === null);
    const boxes = frames.map((frame) => frame.components.transform);
    const expected: Bounds = {
      x: Math.min(...boxes.map((box) => box.x)),
      y: Math.min(...boxes.map((box) => box.y)),
      width:
        Math.max(...boxes.map((box) => box.x + box.width)) -
        Math.min(...boxes.map((box) => box.x)),
      height:
        Math.max(...boxes.map((box) => box.y + box.height)) -
        Math.min(...boxes.map((box) => box.y)),
    };

    expect(harness.focusBounds).toHaveBeenCalledTimes(1);
    expect(harness.focusBounds.mock.calls[0]![0]).toEqual(expected);
  });

  it('keeps drafting after the overlay is rebound under it', async () => {
    const harness = await createHarness();

    harness.run.start('a pricing page');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    expect(harness.localScene.size().ghosts).toBe(2);

    // A page switch calls `LocalScene.rebind` on the SAME instance, which releases every owner
    // token — an identity check on the overlay cannot see it, and a held capability throws.
    harness.localScene.rebind(createStandaloneSceneGraph());

    harness.channel.push(sectionComplete('s1'));
    await settle();

    expect(harness.run.getState()).toEqual(
      drafting([slot('s1', 'Hero', true)]),
    );
    expect(harness.localScene.size().ghosts).toBe(2);
  });
});
