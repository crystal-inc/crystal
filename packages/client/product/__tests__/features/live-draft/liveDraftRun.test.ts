import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import type { SceneGraph } from '@repo/engine/scene';
import type { Bounds } from '@repo/engine/geometry';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  createCandidateResourceManifest,
  prepareCandidateRevisionPayload,
} from '@repo/engine/serialization';
import {
  createPreparedCandidateImmutableResourceContext,
  createPreparedCandidateResourceStore,
  disposePreparedCandidateResourceStore,
  type WorkspaceDoc,
  type WorkspacePage,
} from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  buildSlotNodes,
  CandidateResourcePreparationError,
  createCandidateResourcePreparer,
  createLocalSceneDraftProjection,
  type CandidateRevisionV1,
  type CandidateReadyV1,
  type PreparedCandidateResourcesV1,
  type DraftProjectionV1,
  type DraftSlotSpecV1,
  type DraftViewEventV1,
} from '@/features/live-draft';
import { prepareDraftCandidate } from '@/features/live-draft/applyDraftCandidate';
import {
  createLiveDraftRun,
  type LiveDraftDependenciesV1,
  type LiveDraftCandidateV1,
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

const EMPTY_RESOURCE_BUNDLE = createCandidateResourceManifest({
  schemaVersion: 1,
  blobs: [],
  fonts: [],
  images: [],
  tokenSets: [],
  tokenSetOrder: [],
  tokenSetStatuses: {},
  themes: [],
  themeGroups: [],
  activeThemes: [],
});

const projectionResourcePreparer = createCandidateResourcePreparer({
  ensureResident: async () => {},
  findByDigest: () => null,
  findCanonicalDigest: () => null,
  subscribeCanonicalRegistrations: () => () => {},
});

function disposablePreparedResources(): PreparedCandidateResourcesV1 {
  const store = createPreparedCandidateResourceStore();
  return {
    manifestHash: 'sha256:test',
    materialize: (snapshot) =>
      createPreparedCandidateImmutableResourceContext({
        snapshot,
        manifest: EMPTY_RESOURCE_BUNDLE,
        store,
      }),
    metrics: () => ({
      residencyLoads: 0,
      resolutions: 0,
      hashes: 0,
      ownershipCopies: 0,
      uniqueDigests: 0,
      disposals: 0,
      releasedBodies: 0,
      disposed: false,
    }),
    subscribeInvalidated: () => () => {},
    dispose: vi.fn(() => disposePreparedCandidateResourceStore(store)),
  };
}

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
  let seq = 0;
  let closed = false;
  let wake: (() => void) | null = null;
  const nudge = () => {
    wake?.();
    wake = null;
  };
  return {
    push(event: DraftViewEventV1) {
      if ('runId' in event) {
        Object.assign(event, { seq: (seq += 1) });
      }
      queue.push(event);
      nudge();
    },
    pushExact(event: DraftViewEventV1) {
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

function manualDeadlineScheduler() {
  const listeners = new Set<() => void>();
  return {
    schedule: vi.fn((_milliseconds: number, listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    elapse() {
      for (const listener of [...listeners]) listener();
    },
    pending: () => listeners.size,
  };
}

function alwaysValidLease() {
  return {
    isValid: () => true,
    subscribeInvalidated: (_listener: () => void) => () => {},
  } as const;
}

const planned = (
  ...sections: readonly (readonly [string, string])[]
): DraftViewEventV1 => ({
  kind: 'planned',
  runId: 'run-1',
  seq: 0,
  itemId: 'run-1:activity:planning',
  provenance: 'host',
  sections: sections.map(([id, intent]) => ({ id, intent })),
});

const sectionComplete = (sectionId: string): DraftViewEventV1 => ({
  kind: 'section-complete',
  runId: 'run-1',
  seq: 0,
  itemId: `run-1:section:${sectionId}`,
  provenance: 'host',
  sectionId,
});

const sourceHash = (digit: string) => `sha256:${digit.repeat(64)}`;

const revision = ({
  revision: number,
  runId = 'run-1',
  candidateId = 'cand-1',
  source = sourceHash(String(number)),
  digest,
}: Readonly<{
  revision: number;
  runId?: string;
  candidateId?: string;
  source?: string;
  digest?: string;
}>): CandidateRevisionV1 => {
  const prepared = prepareCandidateRevisionPayload({
    rootIds: [],
    operations: [],
    snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
    resources: EMPTY_RESOURCE_BUNDLE,
  });
  return {
    kind: 'candidate-revision',
    runId,
    seq: 0,
    itemId: `${runId}:artifact:${candidateId}`,
    provenance: 'model',
    candidateId,
    revision: number,
    baseRevision: number === 1 ? null : number - 1,
    sourceHash: source,
    revisionDigest: digest ?? prepared.revisionDigest,
    plannedSectionCount: 1,
    sectionPreviews: [
      {
        sectionId: 's1',
        ordinal: 0,
        attemptId: 'attempt-s1',
        fragmentHash: source,
        rootNodeId: prepared.payload.rootIds[0] ?? 'draft:s1',
        sectionComplete: true,
      },
    ],
    ...prepared.payload,
    diagnostics: [],
  };
};

const projectableRevision = (): CandidateRevisionV1 => {
  const prepared = prepareCandidateRevisionPayload({
    rootIds: ['draft:root'],
    operations: [
      {
        kind: 'insertNode',
        node: {
          id: 'draft:root',
          type: 'frame',
          name: 'Draft root',
          parentId: null,
          components: {
            transform: {
              x: 0,
              y: 0,
              width: 320,
              height: 240,
              rotation: 0,
            },
            appearance: {
              opacity: 1,
              visible: true,
              locked: false,
              blendMode: 'normal',
            },
          },
        },
      },
    ],
    snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
    resources: EMPTY_RESOURCE_BUNDLE,
  });
  return {
    kind: 'candidate-revision',
    runId: 'run-1',
    seq: 0,
    itemId: 'run-1:artifact:cand-1',
    provenance: 'model',
    candidateId: 'cand-1',
    revision: 1,
    baseRevision: null,
    sourceHash: sourceHash('1'),
    revisionDigest: prepared.revisionDigest,
    plannedSectionCount: 1,
    sectionPreviews: [
      {
        sectionId: 'section-1',
        ordinal: 0,
        attemptId: 'attempt-section-1',
        fragmentHash: sourceHash('1'),
        rootNodeId: 'draft:root',
        sectionComplete: true,
      },
    ],
    ...prepared.payload,
    diagnostics: [],
  };
};

const terminalFrom = (revision: CandidateRevisionV1): CandidateReadyV1 => ({
  kind: 'candidate-ready',
  runId: revision.runId,
  seq: 0,
  itemId: `${revision.runId}:terminal`,
  provenance: 'host',
  candidateId: revision.candidateId,
  revision: revision.revision,
  revisionDigest: revision.revisionDigest,
});

const modelOutputEnded = (): DraftViewEventV1 => ({
  kind: 'model-output-ended',
  runId: 'run-1',
  seq: 0,
  itemId: 'run-1:activity:model-output-ended',
  provenance: 'host',
});

const projectionFrom = (revision: CandidateRevisionV1) => ({
  runId: revision.runId,
  candidateId: revision.candidateId,
  revision: revision.revision,
  revisionDigest: revision.revisionDigest,
});

const CANDIDATE = terminalFrom(revision({ revision: 1 }));

const candidateFrom = (
  projected: CandidateRevisionV1,
): LiveDraftCandidateV1 => ({
  kind: 'candidate',
  candidateId: projected.candidateId,
  rootIds: projected.rootIds,
  operations: projected.operations,
  snapshot: projected.snapshot,
  resources: projected.resources,
});

const drafting = (slots: readonly DraftSlotSpecV1[]) =>
  expect.objectContaining({ kind: 'drafting', slots });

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
  readonly projection: Readonly<{
    show: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
  }>;
  readonly getProjectedRevision: () => CandidateRevisionV1 | null;
  readonly applyCandidate: ReturnType<typeof vi.fn>;
  readonly select: ReturnType<typeof vi.fn>;
  readonly focus: ReturnType<typeof vi.fn>;
  readonly focusBounds: ReturnType<typeof vi.fn>;
  readonly trace: string[];
  dispose(): Promise<void>;
}

interface TargetLifecycleHarness {
  readonly doc: WorkspaceDoc;
  readonly pageA: WorkspacePage;
  readonly pageB: WorkspacePage;
  readonly localScene: LocalScene;
  readonly channel: ReturnType<typeof createEventChannel>;
  readonly run: LiveDraftRunV1;
  readonly applyCandidate: ReturnType<typeof vi.fn>;
  switchToPageB(): void;
  changeCommitTargetToPageBWithoutNotification(): void;
  targetSubscriptionCount(): number;
  dispose(): Promise<void>;
}

let harnesses: Harness[] = [];
let targetLifecycleHarnesses: TargetLifecycleHarness[] = [];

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

  const generate = vi.fn(
    (_prompt: string, _model: string, signal: AbortSignal) =>
      channel.iterate(signal),
  );
  const getSlotPlacement = vi.fn(() => PLACEMENT as typeof PLACEMENT & object);
  let projectedRevision: CandidateRevisionV1 | null = null;
  const projection = {
    show: vi.fn(
      async ({
        revision: next,
        placement,
      }: Parameters<DraftProjectionV1['show']>[0]) => {
        projectedRevision = next;
        const preparedResources = disposablePreparedResources();
        return {
          bounds: { x: 0, y: 0, width: 960, height: 640 },
          rootIds: next.rootIds,
          target: { doc, page: doc.getPages()[0]! },
          lease: alwaysValidLease(),
          preparedResources,
          preparedCandidate: prepareDraftCandidate({
            candidate: next,
            placement,
            preparedResources,
          }),
          documentRevision: doc.getRevision(),
        };
      },
    ),
    clear: vi.fn(() => {
      projectedRevision = null;
    }),
  } satisfies DraftProjectionV1;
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
    getCommitTarget: () => ({ doc, page: doc.getPages()[0]! }),
    getSlotPlacement,
    projection,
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
    projection: {
      show: spy(dependencies.projection.show),
      clear: spy(dependencies.projection.clear),
    },
    getProjectedRevision: () => projectedRevision,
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

async function createTargetLifecycleHarness(
  options: Readonly<{
    onApply?: (
      input: Parameters<LiveDraftDependenciesV1['applyCandidate']>[0],
      switchToPageB: () => void,
    ) => void;
  }> = {},
): Promise<TargetLifecycleHarness> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `live-draft-target-${crypto.randomUUID()}`,
  });
  const pageA = doc.getPages()[0]!;
  const pageBId = doc.addPage('Page B');
  const pageB = doc.getPage(pageBId)!;
  const localScene = new LocalScene(pageA.sceneGraph);
  const channel = createEventChannel();
  const targetListeners = new Set<() => void>();
  let currentPage = pageA;

  const switchToPageB = (): void => {
    currentPage = pageB;
    localScene.rebind(pageB.sceneGraph);
    for (const listener of [...targetListeners]) listener();
  };
  const projection = createLocalSceneDraftProjection({
    getTarget: () => ({ doc, localScene, sourcePage: currentPage }),
    subscribeTarget: (listener) => {
      targetListeners.add(listener);
      return () => targetListeners.delete(listener);
    },
    resourcePreparer: projectionResourcePreparer,
  });
  const applyCandidate = vi.fn(
    async (input: Parameters<LiveDraftDependenciesV1['applyCandidate']>[0]) => {
      options.onApply?.(input, switchToPageB);
      return ['applied-root'] as readonly string[];
    },
  );
  const dependencies = {
    gateway: {
      generate: (_prompt: string, _model: string, signal: AbortSignal) =>
        channel.iterate(signal),
    },
    projection,
    getLocalScene: () => localScene,
    getCommitTarget: () => ({ doc, page: currentPage }),
    getSlotPlacement: () => PLACEMENT,
    applyCandidate,
    select: vi.fn(),
    focus: vi.fn(),
    focusBounds: vi.fn(),
  } satisfies LiveDraftDependenciesV1;
  const run = createLiveDraftRun(dependencies);

  const harness: TargetLifecycleHarness = {
    doc,
    pageA,
    pageB,
    localScene,
    channel,
    run,
    applyCandidate,
    switchToPageB,
    changeCommitTargetToPageBWithoutNotification: () => {
      currentPage = pageB;
    },
    targetSubscriptionCount: () => targetListeners.size,
    dispose: async () => {
      run.dispose();
      channel.close();
      await doc.destroy();
    },
  };
  targetLifecycleHarnesses.push(harness);
  return harness;
}

afterEach(async () => {
  const open = harnesses;
  harnesses = [];
  for (const harness of open) await harness.dispose();
  const lifecycleOpen = targetLifecycleHarnesses;
  targetLifecycleHarnesses = [];
  for (const harness of lifecycleOpen) await harness.dispose();
  vi.restoreAllMocks();
});

describe('useLiveDraft run', () => {
  it('accepts duplicates idempotently, rejects stale events, and keeps one run timeline', async () => {
    const harness = await createHarness();
    const plan = { ...planned(['s1', 'Hero']), seq: 1 } as DraftViewEventV1;
    const activity = {
      kind: 'activity',
      runId: 'run-1',
      seq: 2,
      itemId: 'run-1:activity:validation',
      provenance: 'host',
      activityId: 'run-1:activity:validation',
      phase: 'started',
      label: 'Validating the draft',
    } as const satisfies DraftViewEventV1;

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.pushExact(plan);
    harness.channel.pushExact(plan);
    harness.channel.pushExact(activity);
    harness.channel.pushExact({
      ...activity,
      seq: 1,
      itemId: 'stale-activity',
      activityId: 'stale-activity',
      label: 'This stale activity must stay invisible',
    });
    await settle();

    const state = harness.run.getState();
    expect(state.kind).toBe('drafting');
    if (state.kind !== 'drafting') return;
    expect(state.timeline.map(({ itemId }) => itemId)).toEqual([
      'run-1:activity:planning',
      'run-1:activity:validation',
    ]);
  });

  it.each([
    ['a sequence gap', { ...planned(['s1', 'Hero']), seq: 2 }],
    [
      'a cross-run event',
      {
        ...planned(['s1', 'Hero']),
        runId: 'run-2',
        seq: 2,
      },
    ],
  ] as const)('fails closed on %s', async (_label, invalid) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const harness = await createHarness();
    harness.run.start('a pricing page', 'claude-sonnet');
    if ('runId' in invalid && invalid.runId === 'run-2') {
      harness.channel.pushExact({
        ...planned(['s1', 'Hero']),
        seq: 1,
      } as DraftViewEventV1);
    }
    harness.channel.pushExact(invalid as DraftViewEventV1);
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
  });

  it('continues presenting model text while ordered canvas projection is pending', async () => {
    const harness = await createHarness();
    const projected = projectableRevision();
    const showImplementation = harness.projection.show.getMockImplementation();
    if (showImplementation === undefined)
      throw new Error('missing projection double');
    const pendingProjection =
      deferred<Awaited<ReturnType<DraftProjectionV1['show']>>>();
    harness.projection.show.mockImplementationOnce(
      () => pendingProjection.promise,
    );

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.pushExact({ ...projected, seq: 1 });
    await settle();
    expect(harness.projection.show).toHaveBeenCalledOnce();

    harness.channel.pushExact({
      kind: 'model-message',
      contentKind: 'assistant-text',
      runId: 'run-1',
      seq: 2,
      itemId: 'message-1',
      provenance: 'model',
      messageId: 'message-1',
      phase: 'delta',
      text: 'Building your pricing page',
    });
    await settle();

    const whileCanvasPending = harness.run.getState();
    expect(whileCanvasPending.kind).toBe('drafting');
    if (whileCanvasPending.kind !== 'drafting') return;
    expect(
      whileCanvasPending.timeline.find(({ itemId }) => itemId === 'message-1'),
    ).toMatchObject({
      kind: 'message',
      provenance: 'model',
      text: 'Building your pricing page',
    });

    const [showInput] = harness.projection.show.mock.calls[0]!;
    pendingProjection.resolve(await showImplementation(showInput));
    harness.channel.pushExact({ ...terminalFrom(projected), seq: 3 });
    await settle();

    expect(harness.run.getState()).toMatchObject({ kind: 'ready' });
  });

  it('independently accounts presentation and every ordered canvas revision while projection is delayed', async () => {
    const harness = await createHarness();
    const showImplementation = harness.projection.show.getMockImplementation();
    if (showImplementation === undefined)
      throw new Error('missing projection double');
    const pendingProjection =
      deferred<Awaited<ReturnType<DraftProjectionV1['show']>>>();
    harness.projection.show.mockImplementationOnce(
      () => pendingProjection.promise,
    );
    const revisions = [1, 2, 3].map((number) => revision({ revision: number }));

    harness.run.start('a large pricing page', 'claude-sonnet');
    harness.channel.push(revisions[0]!);
    harness.channel.push(revisions[1]!);
    harness.channel.push({
      kind: 'model-message',
      contentKind: 'assistant-text',
      runId: 'run-1',
      seq: 0,
      itemId: 'message-1',
      provenance: 'model',
      messageId: 'message-1',
      phase: 'delta',
      text: 'Text remains live.',
    });
    harness.channel.push({
      kind: 'activity',
      runId: 'run-1',
      seq: 0,
      itemId: 'activity-1',
      provenance: 'host',
      activityId: 'activity-1',
      phase: 'started',
      label: 'Validating',
    });
    harness.channel.push(revisions[2]!);
    harness.channel.push(terminalFrom(revisions[2]!));
    await settle();

    expect(harness.run.getSchedulingState()).toMatchObject({
      textActivity: {
        accepted: 2,
        queued: 0,
        processing: 0,
        visiblyApplied: 2,
      },
      canvas: {
        accepted: 3,
        queued: 2,
        processing: 1,
        visiblyApplied: 0,
        retained: 3,
      },
    });
    expect(harness.run.getState()).toMatchObject({
      kind: 'drafting',
      timeline: expect.arrayContaining([
        expect.objectContaining({
          itemId: 'message-1',
          text: 'Text remains live.',
        }),
        expect.objectContaining({ itemId: 'activity-1', text: 'Validating' }),
      ]),
    });
    const whileBlocked = harness.run.getState();
    if (whileBlocked.kind !== 'drafting') return;
    expect(whileBlocked.timeline.map(({ kind }) => kind)).toEqual([
      'artifact',
      'message',
      'activity',
    ]);

    const [firstInput] = harness.projection.show.mock.calls[0]!;
    pendingProjection.resolve(await showImplementation(firstInput));
    await expect.poll(() => harness.projection.show.mock.calls.length).toBe(3);
    expect(
      harness.projection.show.mock.calls.map(
        ([input]) => input.revision.revision,
      ),
    ).toEqual([1, 2, 3]);
    await expect.poll(() => harness.run.getState().kind).toBe('ready');

    expect(harness.run.getSchedulingState()).toMatchObject({
      canvas: {
        accepted: 3,
        queued: 0,
        processing: 0,
        visiblyApplied: 3,
        retained: 0,
      },
    });
    expect(harness.run.getMetrics()).toMatchObject({
      runId: 'run-1',
      artifactIds: ['cand-1'],
      lanes: {
        textActivity: { accepted: 2, visiblyApplied: 2 },
        canvas: { accepted: 3, visiblyApplied: 3, maxRetained: 3 },
      },
      previewFrequency: { count: 3 },
      terminalReconcileMismatch: false,
    });
    expect(JSON.stringify(harness.run.getMetrics())).not.toContain(
      'a large pricing page',
    );
  });

  it('treats provider message completion as non-terminal until exact canvas readiness', async () => {
    const harness = await createHarness();
    const projected = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.pushExact({
      kind: 'model-message',
      contentKind: 'assistant-text',
      runId: 'run-1',
      seq: 1,
      itemId: 'message-1',
      provenance: 'model',
      messageId: 'message-1',
      phase: 'delta',
      text: 'Building your pricing page',
    });
    harness.channel.pushExact({
      kind: 'model-message',
      contentKind: 'assistant-text',
      runId: 'run-1',
      seq: 2,
      itemId: 'message-1',
      provenance: 'model',
      messageId: 'message-1',
      phase: 'complete',
      text: '',
    });
    await settle();

    expect(harness.run.getState()).toMatchObject({
      kind: 'drafting',
      timeline: [
        expect.objectContaining({
          itemId: 'message-1',
          status: 'complete',
          text: 'Building your pricing page',
        }),
      ],
    });

    harness.channel.pushExact({ ...projected, seq: 3 });
    await settle();
    harness.channel.pushExact({ ...terminalFrom(projected), seq: 4 });
    await settle();

    expect(harness.run.getState()).toMatchObject({
      kind: 'ready',
      timeline: expect.arrayContaining([
        expect.objectContaining({ itemId: 'message-1', status: 'complete' }),
      ]),
    });
  });

  it('reconciles interrupted prose and active host work before publishing partial readiness', async () => {
    const harness = await createHarness();
    const projected = projectableRevision();

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.pushExact({
      kind: 'model-message',
      contentKind: 'assistant-text',
      runId: 'run-1',
      seq: 1,
      itemId: 'message-interrupted',
      provenance: 'model',
      messageId: 'message-interrupted',
      phase: 'delta',
      text: 'The comparison stream stopped here.',
      sectionId: 'section-two',
      attemptId: 'attempt-two',
    });
    harness.channel.pushExact({
      kind: 'activity',
      runId: 'run-1',
      seq: 2,
      itemId: 'activity-layout',
      provenance: 'host',
      activityId: 'activity-layout',
      phase: 'started',
      label: 'Laying out surviving sections',
    });
    harness.channel.pushExact({ ...modelOutputEnded(), seq: 3 });
    harness.channel.pushExact({
      kind: 'partial',
      runId: 'run-1',
      seq: 4,
      itemId: 'run-1:activity:partial',
      provenance: 'host',
      droppedSectionIds: ['section-two'],
    });
    harness.channel.pushExact({ ...projected, seq: 5 });
    harness.channel.pushExact({ ...terminalFrom(projected), seq: 6 });

    await expect.poll(() => harness.run.getState().kind).toBe('ready');
    expect(harness.run.getState()).toMatchObject({
      kind: 'ready',
      timeline: expect.arrayContaining([
        expect.objectContaining({
          itemId: 'message-interrupted',
          status: 'complete',
        }),
        expect.objectContaining({
          itemId: 'activity-layout',
          status: 'complete',
        }),
        expect.objectContaining({
          itemId: 'run-1:activity:partial',
          status: 'failed',
        }),
        expect.objectContaining({
          itemId: 'run-1:terminal',
          status: 'complete',
        }),
      ]),
    });
  });

  it('measures final canvas lag from run output end, not the first parallel section completion', async () => {
    let now = 0;
    const harness = await createHarness({ now: () => now });
    const showImplementation = harness.projection.show.getMockImplementation();
    if (showImplementation === undefined)
      throw new Error('missing projection double');
    const pendingProjection =
      deferred<Awaited<ReturnType<DraftProjectionV1['show']>>>();
    harness.projection.show.mockImplementationOnce(
      () => pendingProjection.promise,
    );
    const projected = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    now = 10;
    harness.channel.push({
      kind: 'model-message',
      contentKind: 'assistant-text',
      runId: 'run-1',
      seq: 0,
      itemId: 'message-1',
      provenance: 'model',
      messageId: 'message-1',
      phase: 'complete',
      text: '',
      sectionId: 'section-1',
      attemptId: 'attempt-1',
    });
    await settle();
    now = 50;
    harness.channel.push(modelOutputEnded());
    await settle();
    harness.channel.push(terminalFrom(projected));
    await settle();

    expect(harness.run.getState().kind).toBe('drafting');
    now = 90;
    const [showInput] = harness.projection.show.mock.calls[0]!;
    pendingProjection.resolve(await showImplementation(showInput));
    await expect.poll(() => harness.run.getState().kind).toBe('ready');

    expect(harness.run.getMetrics()).toMatchObject({
      modelEndedToFinalVisibleMs: 40,
    });
  });

  it('never writes to the committed scene graph while drafting', async () => {
    const harness = await createHarness();
    const mutations = spyOnGraphMutations(harness.graph);
    const nodesBefore = harness.graph.getAllNodes().size;
    const versionBefore = harness.graph.getVersion();

    harness.run.start('a pricing page', 'claude-sonnet');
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

  it('restores pending slots when the local scene mounts before a later preview', async () => {
    let currentScene: LocalScene | null = null;
    const harness = await createHarness({
      getLocalScene: () => currentScene,
    });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(
      planned(['s1', 'Hero'], ['s2', 'Plans'], ['s3', 'Footer']),
    );
    await settle();

    expect(harness.run.getState()).toEqual(
      drafting([slot('s1', 'Hero'), slot('s2', 'Plans'), slot('s3', 'Footer')]),
    );
    expect(harness.localScene.size().ghosts).toBe(0);

    currentScene = harness.localScene;
    harness.channel.push({
      ...revision({ revision: 1 }),
      plannedSectionCount: 3,
      sectionPreviews: [
        {
          sectionId: 's3',
          ordinal: 2,
          attemptId: 'attempt-3',
          fragmentHash: sourceHash('3'),
          rootNodeId: 'draft:s3',
          sectionComplete: false,
        },
      ],
    } as CandidateRevisionV1);
    await settle();

    expect([...harness.localScene.ghostIds()]).toEqual(
      expect.arrayContaining([
        'draft-slot:s1',
        'draft-slot-label:s1',
        'draft-slot:s2',
        'draft-slot-label:s2',
      ]),
    );
    expect([...harness.localScene.ghostIds()]).not.toEqual(
      expect.arrayContaining(['draft-slot:s3', 'draft-slot-label:s3']),
    );
  });

  it('marks a slot complete when its section completes', async () => {
    const harness = await createHarness();

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero'], ['s2', 'Plans']));
    await settle();
    harness.channel.push(sectionComplete('s2'));
    await settle();

    expect(harness.run.getState()).toEqual(
      drafting([slot('s1', 'Hero'), slot('s2', 'Plans', true)]),
    );
  });

  it('projects only contiguous newer revisions and ignores stale ones', async () => {
    const harness = await createHarness();
    const first = revision({ revision: 1 });
    const newest = revision({ revision: 2 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    expect(harness.localScene.size().ghosts).toBe(2);

    harness.channel.push(first);
    await settle();
    expect(harness.getProjectedRevision()).toEqual(first);
    // The first complete canvas revision replaces the speculative slot frames.
    expect(harness.localScene.size().ghosts).toBe(0);

    harness.channel.push(newest);
    await settle();
    expect(harness.getProjectedRevision()).toEqual(newest);

    harness.channel.push(first);
    await settle();

    expect(
      harness.projection.show.mock.calls.map(
        ([input]) => input.revision.revision,
      ),
    ).toEqual([1, 2]);
    expect(harness.getProjectedRevision()).toEqual(newest);
  });

  it('keeps missing earlier sections pending when a later preview arrives first', async () => {
    const harness = await createHarness();
    const laterOnly = {
      ...revision({ revision: 1 }),
      plannedSectionCount: 3,
      sectionPreviews: [
        {
          sectionId: 's3',
          ordinal: 2,
          attemptId: 'attempt-3',
          fragmentHash: sourceHash('3'),
          rootNodeId: 'draft:s3',
          sectionComplete: false,
        },
      ],
    } as CandidateRevisionV1;

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(
      planned(['s1', 'Hero'], ['s2', 'Plans'], ['s3', 'Footer']),
    );
    await settle();
    harness.channel.push(laterOnly);
    await settle();

    expect(harness.getProjectedRevision()).toEqual(laterOnly);
    expect([...harness.localScene.ghostIds()]).toEqual(
      expect.arrayContaining([
        'draft-slot:s1',
        'draft-slot-label:s1',
        'draft-slot:s2',
        'draft-slot-label:s2',
      ]),
    );
    expect([...harness.localScene.ghostIds()]).not.toEqual(
      expect.arrayContaining(['draft-slot:s3', 'draft-slot-label:s3']),
    );
    expect(harness.run.getState()).toEqual(
      drafting([slot('s1', 'Hero'), slot('s2', 'Plans'), slot('s3', 'Footer')]),
    );
    const thirdSlot = buildSlotNodes(
      [slot('s1', 'Hero'), slot('s2', 'Plans'), slot('s3', 'Footer')],
      PLACEMENT,
    ).find((node) => node.id === 'draft-slot:s3');
    if (thirdSlot === undefined) throw new Error('missing third planned slot');
    expect(harness.projection.show.mock.calls[0]?.[0]).toMatchObject({
      sectionPreviewAnchors: [
        {
          rootNodeId: 'draft:s3',
          x: thirdSlot.components.transform.x,
          y: thirdSlot.components.transform.y,
        },
      ],
    });

    const strict = {
      ...revision({ revision: 2 }),
      plannedSectionCount: 3,
      sectionPreviews: ['s1', 's2', 's3'].map((sectionId, ordinal) => ({
        sectionId,
        ordinal,
        attemptId: `attempt-${ordinal + 1}`,
        fragmentHash: sourceHash(String(ordinal + 4)),
        rootNodeId: `draft:${sectionId}`,
        sectionComplete: true,
      })),
    } as CandidateRevisionV1;
    harness.channel.push(strict);
    await settle();
    harness.channel.push(terminalFrom(strict));
    await settle();

    expect(harness.projection.show.mock.calls[1]?.[0]).not.toHaveProperty(
      'sectionPreviewAnchors',
    );
    expect(harness.run.getState()).toMatchObject({
      kind: 'ready',
      projection: projectionFrom(strict),
    });
  });

  it('removes speculative alignment from a partial strict terminal', async () => {
    const harness = await createHarness();
    const partialStrict = {
      ...revision({ revision: 1 }),
      plannedSectionCount: 3,
      sectionPreviews: [
        {
          sectionId: 's2',
          ordinal: 1,
          attemptId: 'attempt-2',
          fragmentHash: sourceHash('2'),
          rootNodeId: 'draft:s2',
          sectionComplete: true,
        },
      ],
    } as CandidateRevisionV1;

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(
      planned(['s1', 'Hero'], ['s2', 'Plans'], ['s3', 'Footer']),
    );
    await settle();
    harness.channel.push({
      kind: 'partial',
      runId: 'run-1',
      seq: 0,
      itemId: 'run-1:partial',
      provenance: 'host',
      droppedSectionIds: ['s1', 's3'],
    });
    harness.channel.push(partialStrict);
    await settle();

    expect(harness.projection.show.mock.calls[0]?.[0]).toHaveProperty(
      'sectionPreviewAnchors',
    );

    harness.channel.push(terminalFrom(partialStrict));
    await settle();

    expect(harness.projection.show).toHaveBeenCalledTimes(2);
    expect(harness.projection.show.mock.calls[1]?.[0]).not.toHaveProperty(
      'sectionPreviewAnchors',
    );
    expect(harness.localScene.size().ghosts).toBe(0);
    expect(harness.run.getState()).toMatchObject({
      kind: 'ready',
      candidate: candidateFrom(partialStrict),
      projection: projectionFrom(partialStrict),
    });
  });

  it('records an authoritative terminal projection failure distinctly from reconcile mismatch', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const harness = await createHarness();
    const partialStrict = {
      ...revision({ revision: 1 }),
      plannedSectionCount: 2,
      sectionPreviews: [
        {
          sectionId: 's2',
          ordinal: 1,
          attemptId: 'attempt-2',
          fragmentHash: sourceHash('2'),
          rootNodeId: 'draft:s2',
          sectionComplete: true,
        },
      ],
    } as CandidateRevisionV1;

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero'], ['s2', 'Plans']));
    harness.channel.push(partialStrict);
    await settle();
    harness.projection.show.mockRejectedValueOnce(
      new Error('terminal projection failed'),
    );

    harness.channel.push(modelOutputEnded());
    harness.channel.push(terminalFrom(partialStrict));
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.run.getMetrics()).toMatchObject({
      terminalReconcileMismatch: false,
      terminalProjectionFailures: 1,
    });
  });

  it('fails closed on a revision gap', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const harness = await createHarness();

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(revision({ revision: 1 }));
    await settle();
    harness.channel.push(revision({ revision: 3 }));
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.projection.show).toHaveBeenCalledOnce();
    expect(harness.projection.clear).toHaveBeenCalledOnce();
  });

  it('fails closed when the same revision is claimed with a different digest', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const harness = await createHarness();
    const first = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(first);
    await settle();
    harness.channel.push({
      ...first,
      revisionDigest: `sha256:${'e'.repeat(64)}`,
    });
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.projection.show).toHaveBeenCalledOnce();
  });

  it('rejects a claimed digest that does not match the received payload before projection', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const harness = await createHarness();

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(
      revision({ revision: 1, digest: `sha256:${'e'.repeat(64)}` }),
    );
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.projection.show).not.toHaveBeenCalled();
  });

  it('projects a newer revision even when sourceHash is unchanged', async () => {
    const harness = await createHarness();
    const first = revision({ revision: 1 });
    const second = revision({ revision: 2, source: first.sourceHash });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(first);
    await settle();
    harness.channel.push(second);
    await settle();

    expect(harness.projection.show).toHaveBeenCalledTimes(2);
    expect(harness.getProjectedRevision()).toEqual(second);
  });

  it('treats the same revision identity as idempotent without replacing its owned payload', async () => {
    const harness = await createHarness();
    const first = revision({ revision: 1 });
    const conflictingTransportObject = {
      ...first,
      rootIds: ['caller-owned-mutation'],
    };

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(first);
    await settle();
    harness.channel.push(conflictingTransportObject);
    await settle();
    harness.channel.push(terminalFrom(first));
    await settle();

    expect(harness.projection.show).toHaveBeenCalledOnce();
    expect(harness.run.getState()).toMatchObject({
      kind: 'ready',
      candidate: candidateFrom(first),
      projection: projectionFrom(first),
      committing: false,
    });
  });

  it('keeps an owned Ready proof when the caller mutates its payload after projection', async () => {
    const harness = await createHarness();
    const baseline = projectableRevision();
    const callerOwnedRootIds = [...baseline.rootIds];
    const prepared = prepareCandidateRevisionPayload({
      rootIds: callerOwnedRootIds,
      operations: baseline.operations,
      snapshot: baseline.snapshot,
      resources: baseline.resources,
    });
    const sourceEvent: CandidateRevisionV1 = {
      ...baseline,
      rootIds: callerOwnedRootIds,
      revisionDigest: prepared.revisionDigest,
    };

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(sourceEvent);
    await settle();
    callerOwnedRootIds[0] = 'caller:mutated';
    harness.channel.push(terminalFrom(sourceEvent));
    await settle();

    expect(harness.run.getState()).toMatchObject({
      kind: 'ready',
      candidate: { rootIds: ['draft:root'] },
    });
    harness.run.finish();
    await settle();
    const projectedResult =
      await harness.projection.show.mock.results[0]!.value;
    expect(harness.applyCandidate.mock.calls[0]![0].preparedCandidate).toBe(
      projectedResult.preparedCandidate,
    );
  });

  it('binds every accepted revision to the first candidate identity', async () => {
    const harness = await createHarness();
    const first = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(first);
    await settle();
    harness.channel.push(
      revision({ revision: 2, candidateId: 'foreign-candidate' }),
    );
    await settle();

    expect(harness.projection.show).toHaveBeenCalledTimes(1);
    expect(harness.getProjectedRevision()).toBeNull();
    expect(harness.run.getState()).toEqual({ kind: 'failed' });
  });

  it.each(['latest', 'older'] as const)(
    'rejects the %s terminal after the newest received projection fails',
    async (terminal) => {
      const failure = new Error('revision materialization failed');
      const target: {
        current?: Readonly<{ doc: WorkspaceDoc; page: WorkspacePage }>;
      } = {};
      const show = vi.fn(
        async ({
          revision: next,
          placement,
        }: Parameters<DraftProjectionV1['show']>[0]) => {
          if (next.revision === 4) throw failure;
          const preparedResources = disposablePreparedResources();
          return {
            bounds: { x: 0, y: 0, width: 960, height: 640 },
            rootIds: next.rootIds,
            target: target.current!,
            lease: alwaysValidLease(),
            preparedResources,
            preparedCandidate: prepareDraftCandidate({
              candidate: next,
              placement,
              preparedResources,
            }),
            documentRevision: target.current!.doc.getRevision(),
          };
        },
      );
      const clear = vi.fn();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const harness = await createHarness({ projection: { show, clear } });
      target.current = { doc: harness.doc, page: harness.doc.getPages()[0]! };
      const revisions = [1, 2, 3, 4].map((number) =>
        revision({ revision: number }),
      );

      harness.run.start('a pricing page', 'claude-sonnet');
      for (const next of revisions) {
        harness.channel.push(next);
        await settle();
      }

      expect(show).toHaveBeenCalledTimes(4);
      expect(clear).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        'Draft revision could not be projected',
        failure,
      );

      harness.channel.push(
        terminalFrom(terminal === 'latest' ? revisions[3]! : revisions[2]!),
      );
      await settle();
      expect(harness.run.getState()).toEqual({ kind: 'failed' });
      expect(harness.run.getMetrics()).toMatchObject(
        terminal === 'latest'
          ? {
              terminalReconcileMismatch: false,
              terminalProjectionFailures: 1,
            }
          : {
              terminalReconcileMismatch: true,
              terminalProjectionFailures: 0,
            },
      );

      harness.run.finish();
      await settle();

      expect(harness.applyCandidate).not.toHaveBeenCalled();
      expect(harness.graph.getAllNodes().size).toBe(0);
    },
  );

  it('recovers after a generic projection failure only when a later contiguous revision installs', async () => {
    const failure = new Error('revision materialization failed');
    const target: {
      current?: Readonly<{ doc: WorkspaceDoc; page: WorkspacePage }>;
    } = {};
    const show = vi.fn(
      async ({
        revision: next,
        placement,
      }: Parameters<DraftProjectionV1['show']>[0]) => {
        if (next.revision === 4) throw failure;
        const preparedResources = disposablePreparedResources();
        return {
          bounds: { x: 0, y: 0, width: 960, height: 640 },
          rootIds: next.rootIds,
          target: target.current!,
          lease: alwaysValidLease(),
          preparedResources,
          preparedCandidate: prepareDraftCandidate({
            candidate: next,
            placement,
            preparedResources,
          }),
          documentRevision: target.current!.doc.getRevision(),
        };
      },
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const harness = await createHarness({
      projection: { show, clear: vi.fn() },
    });
    target.current = { doc: harness.doc, page: harness.doc.getPages()[0]! };
    const revisions = [1, 2, 3, 4, 5].map((number) =>
      revision({ revision: number }),
    );

    harness.run.start('a pricing page', 'claude-sonnet');
    for (const next of revisions) {
      harness.channel.push(next);
      await settle();
    }
    harness.channel.push(terminalFrom(revisions[4]!));
    await settle();

    expect(warn).toHaveBeenCalledWith(
      'Draft revision could not be projected',
      failure,
    );
    expect(harness.run.getState()).toMatchObject({
      kind: 'ready',
      candidate: candidateFrom(revisions[4]!),
      projection: projectionFrom(revisions[4]!),
      committing: false,
    });
  });

  it('authorizes Ready for exactly one of 128 terminal and projection authority combinations', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const harness = await createHarness();
    const page = harness.doc.getPages()[0]!;
    let combinations = 0;
    let accepted = 0;

    for (const runMatches of [false, true])
      for (const candidateMatches of [false, true])
        for (const revisionMatches of [false, true])
          for (const digestMatches of [false, true])
            for (const leaseValid of [false, true])
              for (const targetMatches of [false, true])
                for (const documentRevisionMatches of [false, true]) {
                  combinations += 1;
                  const channel = createEventChannel();
                  const projected = revision({ revision: 1 });
                  const run = createLiveDraftRun({
                    gateway: {
                      generate: (_prompt, _model, signal) =>
                        channel.iterate(signal),
                    },
                    getLocalScene: () => harness.localScene,
                    getCommitTarget: () =>
                      targetMatches ? { doc: harness.doc, page } : null,
                    getSlotPlacement: () => PLACEMENT,
                    projection: {
                      show: async ({ revision: next, placement }) => {
                        const preparedResources = disposablePreparedResources();
                        return {
                          bounds: { x: 0, y: 0, width: 1, height: 1 },
                          rootIds: next.rootIds,
                          target: { doc: harness.doc, page },
                          lease: {
                            isValid: () => leaseValid,
                            subscribeInvalidated: () => () => {},
                          },
                          preparedResources,
                          preparedCandidate: prepareDraftCandidate({
                            candidate: next,
                            placement,
                            preparedResources,
                          }),
                          documentRevision: documentRevisionMatches
                            ? harness.doc.getRevision()
                            : `yjs-state:${'0'.repeat(64)}`,
                        };
                      },
                      clear: () => {},
                    },
                    applyCandidate: vi.fn(async () => []),
                    select: () => {},
                    focus: () => {},
                    focusBounds: () => {},
                  });
                  run.start('authority matrix', 'claude-sonnet');
                  channel.push(projected);
                  await settle();
                  channel.push({
                    ...terminalFrom(projected),
                    runId: runMatches ? projected.runId : 'other-run',
                    candidateId: candidateMatches
                      ? projected.candidateId
                      : 'other-candidate',
                    revision: revisionMatches ? projected.revision : 2,
                    revisionDigest: digestMatches
                      ? projected.revisionDigest
                      : `sha256:${'f'.repeat(64)}`,
                  });
                  await settle();

                  if (run.getState().kind === 'ready') accepted += 1;
                  run.cancel();
                }

    expect(combinations).toBe(128);
    expect(accepted).toBe(1);
  });

  it('fails and clears an older projection when a newer resource preparation is rejected', async () => {
    const preparedResources = disposablePreparedResources();
    const target: {
      current?: Readonly<{ doc: WorkspaceDoc; page: WorkspacePage }>;
    } = {};
    const show = vi.fn(
      async ({
        revision: next,
        placement,
      }: Parameters<DraftProjectionV1['show']>[0]) => {
        if (next.revision === 2) {
          throw new CandidateResourcePreparationError('binary-digest-mismatch');
        }
        return {
          bounds: { x: 0, y: 0, width: 960, height: 640 },
          rootIds: next.rootIds,
          target: target.current!,
          lease: alwaysValidLease(),
          preparedResources,
          preparedCandidate: prepareDraftCandidate({
            candidate: next,
            placement,
            preparedResources,
          }),
          documentRevision: target.current!.doc.getRevision(),
        };
      },
    );
    const clear = vi.fn();
    const harness = await createHarness({ projection: { show, clear } });
    target.current = { doc: harness.doc, page: harness.doc.getPages()[0]! };

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(revision({ revision: 1 }));
    await settle();
    harness.channel.push(revision({ revision: 2 }));
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.generate.mock.calls[0]![2].aborted).toBe(true);
    expect(clear).toHaveBeenCalledOnce();
    expect(preparedResources.dispose).toHaveBeenCalledOnce();
    expect(harness.applyCandidate).not.toHaveBeenCalled();
  });

  it('serializes revision installs and ignores one that resolves after cancel', async () => {
    const pending = deferred<Awaited<ReturnType<DraftProjectionV1['show']>>>();
    const show = vi.fn(() => pending.promise);
    const clear = vi.fn();
    const harness = await createHarness({ projection: { show, clear } });
    const first = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(first);
    harness.channel.push(revision({ revision: 2 }));
    await settle();

    expect(show).toHaveBeenCalledTimes(1);
    harness.run.cancel();
    const preparedResources = disposablePreparedResources();
    pending.resolve({
      bounds: { x: 0, y: 0, width: 960, height: 640 },
      rootIds: first.rootIds,
      target: { doc: harness.doc, page: harness.doc.getPages()[0]! },
      lease: alwaysValidLease(),
      preparedResources,
      preparedCandidate: prepareDraftCandidate({
        candidate: first,
        placement: PLACEMENT,
        preparedResources,
      }),
      documentRevision: harness.doc.getRevision(),
    });
    await settle();

    expect(show).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledOnce();
    expect(harness.focusBounds).not.toHaveBeenCalled();
    expect(harness.run.getState()).toEqual({ kind: 'idle' });
    expect(harness.run.getSchedulingState()).toMatchObject({
      canvas: {
        accepted: 2,
        queued: 0,
        processing: 0,
        visiblyApplied: 0,
        discarded: 2,
        retained: 0,
        state: 'closed',
      },
    });
  });

  it('ignores a queued projection that resolves after terminal failure', async () => {
    const pending = deferred<Awaited<ReturnType<DraftProjectionV1['show']>>>();
    const show = vi.fn(() => pending.promise);
    const clear = vi.fn();
    const harness = await createHarness({ projection: { show, clear } });
    const first = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.pushExact({ ...first, seq: 1 });
    await settle();
    expect(show).toHaveBeenCalledOnce();
    harness.channel.pushExact({
      kind: 'failed',
      runId: first.runId,
      seq: 2,
      itemId: `${first.runId}:terminal`,
      provenance: 'host',
    });
    await settle();

    const preparedResources = disposablePreparedResources();
    pending.resolve({
      bounds: { x: 0, y: 0, width: 960, height: 640 },
      rootIds: first.rootIds,
      target: { doc: harness.doc, page: harness.doc.getPages()[0]! },
      lease: alwaysValidLease(),
      preparedResources,
      preparedCandidate: prepareDraftCandidate({
        candidate: first,
        placement: PLACEMENT,
        preparedResources,
      }),
      documentRevision: harness.doc.getRevision(),
    });
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(show).toHaveBeenCalledOnce();
    expect(clear).toHaveBeenCalledOnce();
    expect(preparedResources.dispose).toHaveBeenCalledOnce();
    expect(harness.applyCandidate).not.toHaveBeenCalled();
  });

  it('becomes ready with the final candidate without applying it', async () => {
    const harness = await createHarness();
    const projected = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();

    expect(harness.run.getState()).toMatchObject({
      kind: 'ready',
      candidate: candidateFrom(projected),
      projection: projectionFrom(projected),
      committing: false,
    });
    expect(harness.applyCandidate).not.toHaveBeenCalled();
    expect(harness.getProjectedRevision()).toEqual(projected);
  });

  it('stops consuming deterministically after the terminal event', async () => {
    const harness = await createHarness();
    const projected = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    await settle();
    harness.channel.push(terminalFrom(projected));
    await settle();
    harness.channel.push({ kind: 'failed' });
    harness.channel.push(revision({ revision: 2 }));
    await settle();

    expect(harness.run.getState().kind).toBe('ready');
    expect(harness.projection.show).toHaveBeenCalledOnce();
  });

  it('invalidates a projected page-A revision when the overlay rebinds before terminal completion', async () => {
    const harness = await createTargetLifecycleHarness();
    const projected = projectableRevision();

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    await vi.waitFor(() => expect(harness.localScene.size().ghosts).toBe(1));
    expect(harness.targetSubscriptionCount()).toBe(1);

    harness.switchToPageB();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.localScene.size().ghosts).toBe(0);
    expect(harness.targetSubscriptionCount()).toBe(0);
    harness.channel.push(CANDIDATE);
    await settle();
    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.applyCandidate).not.toHaveBeenCalled();
    expect(harness.pageA.sceneGraph.getAllNodes().size).toBe(0);
    expect(harness.pageB.sceneGraph.getAllNodes().size).toBe(0);
  });

  it('removes ready and Keep authority when page A is rebound to page B', async () => {
    const harness = await createTargetLifecycleHarness();
    const projected = projectableRevision();

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    await vi.waitFor(() => expect(harness.localScene.size().ghosts).toBe(1));
    harness.channel.push(terminalFrom(projected));
    await vi.waitFor(() => expect(harness.run.getState().kind).toBe('ready'));

    harness.switchToPageB();
    harness.run.finish();
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.localScene.size().ghosts).toBe(0);
    expect(harness.targetSubscriptionCount()).toBe(0);
    expect(harness.applyCandidate).not.toHaveBeenCalled();
    expect(harness.pageA.sceneGraph.getAllNodes().size).toBe(0);
    expect(harness.pageB.sceneGraph.getAllNodes().size).toBe(0);
  });

  it('removes ready and Keep authority when the overlay generation is globally reset', async () => {
    const harness = await createTargetLifecycleHarness();
    const projected = projectableRevision();

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    await vi.waitFor(() => expect(harness.localScene.size().ghosts).toBe(1));
    harness.channel.push(terminalFrom(projected));
    await vi.waitFor(() => expect(harness.run.getState().kind).toBe('ready'));

    harness.localScene.clearAll();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.localScene.size().ghosts).toBe(0);
    expect(harness.targetSubscriptionCount()).toBe(0);
    harness.run.finish();
    harness.localScene.clearAll();
    await settle();
    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.applyCandidate).not.toHaveBeenCalled();
    expect(harness.pageA.sceneGraph.getAllNodes().size).toBe(0);
    expect(harness.pageB.sceneGraph.getAllNodes().size).toBe(0);
  });

  it('passes frozen page A through the finish boundary when the canvas switches at apply entry', async () => {
    const harness = await createTargetLifecycleHarness({
      onApply: (_input, switchToPageB) => switchToPageB(),
    });
    const projected = projectableRevision();

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    await vi.waitFor(() => expect(harness.localScene.size().ghosts).toBe(1));
    harness.channel.push(terminalFrom(projected));
    await vi.waitFor(() => expect(harness.run.getState().kind).toBe('ready'));

    harness.run.finish();
    await settle();

    expect(harness.applyCandidate).toHaveBeenCalledOnce();
    expect(harness.applyCandidate.mock.calls[0]![0]).toEqual(
      expect.objectContaining({
        doc: harness.doc,
        page: harness.pageA,
      }),
    );
    expect(harness.pageB.sceneGraph.getAllNodes().size).toBe(0);
    expect(harness.targetSubscriptionCount()).toBe(0);
    expect(harness.run.getState()).toEqual({
      kind: 'kept',
      rootIds: ['applied-root'],
    });
  });

  it('keeps applying to page A while its exact projection target remains valid', async () => {
    const harness = await createTargetLifecycleHarness();
    const projected = projectableRevision();

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    await vi.waitFor(() => expect(harness.localScene.size().ghosts).toBe(1));
    harness.channel.push(terminalFrom(projected));
    await vi.waitFor(() => expect(harness.run.getState().kind).toBe('ready'));

    harness.run.finish();
    await settle();

    expect(harness.applyCandidate).toHaveBeenCalledOnce();
    expect(harness.applyCandidate.mock.calls[0]![0]).toEqual(
      expect.objectContaining({
        doc: harness.doc,
        page: harness.pageA,
      }),
    );
    expect(harness.pageB.sceneGraph.getAllNodes().size).toBe(0);
    expect(harness.targetSubscriptionCount()).toBe(0);
  });

  it('fails closed at finish when the current page changed without an invalidation notification', async () => {
    const harness = await createTargetLifecycleHarness();
    const projected = projectableRevision();

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    await vi.waitFor(() => expect(harness.localScene.size().ghosts).toBe(1));
    harness.channel.push(terminalFrom(projected));
    await vi.waitFor(() => expect(harness.run.getState().kind).toBe('ready'));

    harness.changeCommitTargetToPageBWithoutNotification();
    expect(harness.run.getState().kind).toBe('ready');
    harness.run.finish();
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.applyCandidate).not.toHaveBeenCalled();
    expect(harness.localScene.size().ghosts).toBe(0);
    expect(harness.targetSubscriptionCount()).toBe(0);
  });

  it('fails closed when a terminal candidate arrives without a projected revision', async () => {
    const harness = await createHarness();

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(CANDIDATE);
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    harness.run.finish();
    await settle();
    expect(harness.applyCandidate).not.toHaveBeenCalled();
  });

  it('fails closed when the terminal candidate identity does not match the projection', async () => {
    const harness = await createHarness();
    const projected = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    await settle();
    harness.channel.push({
      ...CANDIDATE,
      candidateId: 'foreign-candidate',
    });
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.projection.clear).toHaveBeenCalledOnce();
    expect(harness.applyCandidate).not.toHaveBeenCalled();
  });

  it('clears every projection before explicitly applying the candidate', async () => {
    const harness = await createHarness();
    const projected = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    expect(harness.localScene.size().ghosts).toBe(2);

    harness.channel.push(projected);
    await settle();
    expect(harness.getProjectedRevision()).toEqual(projected);

    harness.channel.push(CANDIDATE);
    await settle();
    expect(harness.trace).toEqual(['focusBounds']);
    expect(harness.getProjectedRevision()).toEqual(projected);

    harness.run.finish();
    await settle();

    expect(harness.trace).toEqual([
      'focusBounds',
      'apply(ghosts=0)',
      'select(applied-root)',
      'focus(applied-root)',
    ]);
    expect(harness.localScene.size().ghosts).toBe(0);
    expect(harness.getProjectedRevision()).toBeNull();
  });

  it('applies the last projected revision exactly once and keeps what the applier reports', async () => {
    const harness = await createHarness();
    const projected = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();

    expect(harness.applyCandidate).not.toHaveBeenCalled();
    harness.run.finish();
    harness.run.finish();
    await settle();

    expect(harness.applyCandidate).toHaveBeenCalledTimes(1);
    const projectedResult =
      await harness.projection.show.mock.results[0]!.value;
    expect(harness.applyCandidate.mock.calls[0]![0]).toEqual({
      doc: harness.doc,
      page: harness.doc.getPages()[0]!,
      preparedCandidate: projectedResult.preparedCandidate,
      expectedRevision: projectedResult.documentRevision,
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

    harness.run.start('a pricing page', 'claude-sonnet');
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
    const projected = revision({ revision: 1 });
    const harness = await createHarness({
      applyCandidate: vi.fn(async () => {
        throw new Error('candidate could not be applied');
      }),
    });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    harness.channel.push(projected);
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();
    harness.run.finish();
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
    const reason = new Error(
      'candidate carries font resources that are not a font',
    );
    const projected = revision({ revision: 1 });
    const harness = await createHarness({
      applyCandidate: vi.fn(async () => {
        throw reason;
      }),
    });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    harness.channel.push(projected);
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();
    harness.run.finish();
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

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    harness.channel.close();
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.localScene.size().ghosts).toBe(0);
  });

  it('bounds the terminal SSE wait only after every planned section is complete and aborts transport on expiry', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const scheduler = manualDeadlineScheduler();
    const harness = await createHarness({
      terminalDeadline: {
        timeoutMs: 30_000,
        scheduler,
      },
    });
    const projected = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    harness.channel.push(projected);
    await settle();
    expect(scheduler.pending()).toBe(0);

    harness.channel.push(sectionComplete('s1'));
    await settle();
    expect(scheduler.schedule).toHaveBeenCalledOnce();
    expect(scheduler.pending()).toBe(1);

    scheduler.elapse();
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.generate.mock.calls[0]![2].aborted).toBe(true);
    expect(harness.projection.clear).toHaveBeenCalledOnce();
    expect(harness.applyCandidate).not.toHaveBeenCalled();
    expect(scheduler.pending()).toBe(0);
    expect(warn).toHaveBeenCalledWith(
      'Live draft terminal event did not arrive',
      expect.objectContaining({ code: 'terminal-wait-timeout' }),
    );
  });

  it('settles terminal failure after every hostile projection cleanup and hides cleanup details', async () => {
    const scheduler = manualDeadlineScheduler();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const target: {
      current?: Readonly<{ doc: WorkspaceDoc; page: WorkspacePage }>;
    } = {};
    const preparedResources = {
      ...disposablePreparedResources(),
      dispose: vi.fn(() => {
        throw new Error('secret prepared resource bytes');
      }),
    };
    const reentrantInvalidation = vi.fn();
    let invalidate = () => {};
    const projection = {
      show: vi.fn(
        async ({
          revision: next,
          signal,
          placement,
        }: Parameters<DraftProjectionV1['show']>[0]) => {
          signal.addEventListener(
            'abort',
            () => {
              reentrantInvalidation();
              invalidate();
            },
            { once: true },
          );
          return {
            bounds: { x: 0, y: 0, width: 960, height: 640 },
            rootIds: next.rootIds,
            target: target.current!,
            lease: {
              isValid: () => true,
              subscribeInvalidated: (listener: () => void) => {
                invalidate = listener;
                return () => {
                  invalidate = () => {};
                  throw new Error('secret invalidation subscriber');
                };
              },
            },
            preparedResources,
            preparedCandidate: prepareDraftCandidate({
              candidate: next,
              placement,
              preparedResources,
            }),
            documentRevision: target.current!.doc.getRevision(),
          };
        },
      ),
      clear: vi.fn(() => {
        throw new Error('secret projection path');
      }),
    } satisfies DraftProjectionV1;
    const harness = await createHarness({
      projection,
      terminalDeadline: { timeoutMs: 30_000, scheduler },
    });
    target.current = { doc: harness.doc, page: harness.doc.getPages()[0]! };

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    harness.channel.push(sectionComplete('s1'));
    harness.channel.push(revision({ revision: 1 }));
    await settle();
    scheduler.elapse();
    await settle();

    expect(harness.run.getState()).toEqual({ kind: 'failed' });
    expect(harness.generate.mock.calls[0]![2].aborted).toBe(true);
    expect(reentrantInvalidation).toHaveBeenCalledOnce();
    expect(preparedResources.dispose).toHaveBeenCalledOnce();
    expect(projection.clear).toHaveBeenCalledOnce();
    expect(
      warn.mock.calls.filter(
        ([message]) => message === 'Live draft cleanup failed',
      ),
    ).toHaveLength(3);
    expect(warn.mock.calls.flat().join('\n')).not.toContain('secret');
  });

  it('does not extend the terminal deadline for recovery revisions and cancels it on terminal success', async () => {
    const scheduler = manualDeadlineScheduler();
    const harness = await createHarness({
      terminalDeadline: {
        timeoutMs: 30_000,
        scheduler,
      },
    });
    const first = revision({ revision: 1 });
    const recovery = revision({ revision: 2 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    harness.channel.push(sectionComplete('s1'));
    harness.channel.push(first);
    await settle();
    expect(scheduler.schedule).toHaveBeenCalledOnce();

    harness.channel.push(recovery);
    await settle();
    expect(scheduler.schedule).toHaveBeenCalledOnce();

    harness.channel.push(terminalFrom(recovery));
    await settle();
    expect(harness.run.getState().kind).toBe('ready');
    expect(scheduler.pending()).toBe(0);
  });

  it('bounds an empty planned stream after projection but not a revision that precedes its plan', async () => {
    const scheduler = manualDeadlineScheduler();
    const harness = await createHarness({
      terminalDeadline: { timeoutMs: 30_000, scheduler },
    });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(revision({ revision: 1 }));
    await settle();
    expect(scheduler.pending()).toBe(0);

    harness.channel.push(planned());
    await settle();
    expect(scheduler.pending()).toBe(1);

    harness.channel.push(CANDIDATE);
    await settle();
    expect(harness.run.getState().kind).toBe('ready');
    expect(scheduler.pending()).toBe(0);
  });

  it('clears the projection on cancel and stops consuming', async () => {
    const harness = await createHarness();
    const mutations = spyOnGraphMutations(harness.graph);

    harness.run.start('a pricing page', 'claude-sonnet');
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

  it('cancels from ready without applying and clears the final projection', async () => {
    const harness = await createHarness();
    const projected = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();

    harness.run.cancel();

    expect(harness.run.getState()).toEqual({ kind: 'idle' });
    expect(harness.projection.clear).toHaveBeenCalledTimes(1);
    expect(harness.getProjectedRevision()).toBeNull();
    expect(harness.applyCandidate).not.toHaveBeenCalled();
  });

  it('publishes idle directly when cancelling a ready resource-bound projection', async () => {
    const harness = await createTargetLifecycleHarness();
    const projected = projectableRevision();
    const published: string[] = [];
    harness.run.subscribe(() => published.push(harness.run.getState().kind));

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(projected);
    await settle();
    harness.channel.push(terminalFrom(projected));
    await settle();
    expect(harness.run.getState().kind).toBe('ready');
    published.length = 0;

    harness.run.cancel();

    expect(published).toEqual(['idle']);
    expect(harness.run.getState()).toEqual({ kind: 'idle' });
    expect(harness.localScene.size().ghosts).toBe(0);
  });

  it('refuses cancellation and keeps reset pending until the active commit settles', async () => {
    const pending = deferred<readonly string[]>();
    const projected = revision({ revision: 1 });
    const harness = await createHarness({
      applyCandidate: vi.fn(() => pending.promise),
    });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    expect(harness.run.getState()).toEqual(drafting([slot('s1', 'Hero')]));

    harness.channel.push(projected);
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();

    expect(harness.run.getState()).toMatchObject({
      kind: 'ready',
      candidate: candidateFrom(projected),
      projection: projectionFrom(projected),
      committing: false,
    });

    harness.run.finish();
    await settle();

    // The surface needs this to disable both acceptance affordances: the write is already under way.
    expect(harness.run.getState()).toMatchObject({
      kind: 'ready',
      candidate: candidateFrom(projected),
      projection: projectionFrom(projected),
      committing: true,
    });

    harness.run.cancel();
    expect(harness.run.getState()).toMatchObject({
      kind: 'ready',
      candidate: candidateFrom(projected),
      projection: projectionFrom(projected),
      committing: true,
    });

    let resetSettled = false;
    const reset = harness.run.reset().then(() => {
      resetSettled = true;
    });
    await settle();
    expect(resetSettled).toBe(false);

    pending.resolve(['applied-root']);
    await reset;

    // Neither cancellation nor reset interrupted the write: reset only settles once the run can no
    // longer mutate the document behind the next scenario.
    expect(harness.run.getState()).toEqual({
      kind: 'kept',
      rootIds: ['applied-root'],
    });
  });

  it('refuses a second start while a run is active', async () => {
    const harness = await createHarness();

    const firstAccepted = harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();

    const secondAccepted = harness.run.start(
      'something else entirely',
      'claude-sonnet',
    );
    await settle();

    expect(firstAccepted).toBe(true);
    expect(secondAccepted).toBe(false);
    expect(harness.generate).toHaveBeenCalledTimes(1);
    expect(harness.generate.mock.calls[0]![0]).toBe('a pricing page');
    expect(harness.generate.mock.calls[0]![1]).toBe('claude-sonnet');
    expect(harness.run.getState()).toEqual(drafting([slot('s1', 'Hero')]));
  });

  it('starts again once a run has ended', async () => {
    const harness = await createHarness();

    const firstAccepted = harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push({ kind: 'failed' });
    await settle();
    expect(harness.run.getState()).toEqual({ kind: 'failed' });

    const secondAccepted = harness.run.start(
      'a second attempt',
      'claude-sonnet',
    );
    await settle();

    expect(firstAccepted).toBe(true);
    expect(secondAccepted).toBe(true);
    expect(harness.generate).toHaveBeenCalledTimes(2);
    expect(harness.run.getState()).toEqual(drafting([]));
  });

  it('stays startable after being disposed', async () => {
    const harness = await createHarness();

    // React 19 StrictMode runs mount → cleanup → mount while `useState` preserves the same run, so
    // a dispose that latched permanently would leave the surface silently dead in development.
    harness.run.dispose();
    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();

    expect(harness.generate).toHaveBeenCalledTimes(1);
    expect(harness.run.getState()).toEqual(drafting([slot('s1', 'Hero')]));
    expect(harness.localScene.size().ghosts).toBe(2);
  });

  it('publishes every state the run passes through', async () => {
    const harness = await createHarness();
    const projected = revision({ revision: 1 });
    const published: LiveDraftStateV1[] = [];
    harness.run.subscribe(() => published.push(harness.run.getState()));

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    harness.channel.push(sectionComplete('s1'));
    await settle();
    harness.channel.push(projected);
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();

    expect(published).toEqual([
      drafting([]),
      drafting([slot('s1', 'Hero')]),
      drafting([slot('s1', 'Hero', true)]),
      drafting([slot('s1', 'Hero', true)]),
      expect.objectContaining({
        kind: 'ready',
        candidate: candidateFrom(projected),
        projection: projectionFrom(projected),
        committing: false,
      }),
    ]);

    harness.run.finish();
    await settle();

    expect(published).toEqual([
      drafting([]),
      drafting([slot('s1', 'Hero')]),
      drafting([slot('s1', 'Hero', true)]),
      drafting([slot('s1', 'Hero', true)]),
      expect.objectContaining({
        kind: 'ready',
        candidate: candidateFrom(projected),
        projection: projectionFrom(projected),
        committing: false,
      }),
      expect.objectContaining({
        kind: 'ready',
        candidate: candidateFrom(projected),
        projection: projectionFrom(projected),
        committing: true,
      }),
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

    const projected = revision({ revision: 1 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero'], ['s2', 'Plans']));
    await settle();
    harness.channel.push(sectionComplete('s1'));
    await settle();
    harness.channel.push(projected);
    await settle();
    harness.channel.push(CANDIDATE);
    await settle();
    harness.run.finish();
    await settle();

    expect(harness.getSlotPlacement).toHaveBeenCalledTimes(1);
    expect(harness.projection.show.mock.calls[0]![0].placement).toEqual({
      x: 100,
      y: 0,
      width: 960,
    });
    const projectedResult =
      await harness.projection.show.mock.results[0]!.value;
    expect(harness.applyCandidate.mock.calls[0]![0].preparedCandidate).toBe(
      projectedResult.preparedCandidate,
    );
  });

  it('focuses the whole slot column when the plan arrives', async () => {
    const harness = await createHarness();

    harness.run.start('a pricing page', 'claude-sonnet');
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

  it('keeps the planned camera focus stable across speculative and terminal projections', async () => {
    const harness = await createHarness();
    const first = revision({ revision: 1 });
    const terminal = revision({ revision: 2 });

    harness.run.start('a pricing page', 'claude-sonnet');
    harness.channel.push(planned(['s1', 'Hero']));
    await settle();
    harness.channel.push(first);
    harness.channel.push(terminal);
    await settle();
    harness.channel.push(terminalFrom(terminal));
    await vi.waitFor(() => expect(harness.run.getState().kind).toBe('ready'));

    expect(harness.projection.show).toHaveBeenCalledTimes(2);
    expect(harness.focusBounds).toHaveBeenCalledTimes(1);
  });

  it('keeps drafting after the overlay is rebound under it', async () => {
    const harness = await createHarness();

    harness.run.start('a pricing page', 'claude-sonnet');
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
