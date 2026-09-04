import { describe, expect, it, vi } from 'vitest';
import { prepareCandidateRevisionPayload } from '@repo/engine/serialization';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import type {
  CanvasCandidateRevision,
  CanvasGenerationEvent,
} from '@/features/canvas-work/canvasGenerationContract';
import type {
  CanvasCandidateProjection,
  CanvasCandidateProjectionResult,
} from '@/features/canvas-work/canvasCandidateProjection';
import {
  createCanvasGenerationRun,
  type CanvasGenerationDependencies,
} from '@/features/canvas-work/canvasGenerationRun';

const EMPTY_RESOURCES = {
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
} as const;

function revision(
  number: number,
  overrides: Partial<CanvasCandidateRevision> = {},
): CanvasCandidateRevision {
  const prepared = prepareCandidateRevisionPayload({
    rootIds: [`root-${number}`],
    operations: [],
    snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
    resources: EMPTY_RESOURCES,
  });
  return {
    kind: 'candidate-revision',
    runId: 'run-1',
    seq: 0,
    itemId: 'run-1:candidate-1',
    provenance: 'model',
    candidateId: 'candidate-1',
    revision: number,
    baseRevision: number === 1 ? null : number - 1,
    sourceHash: `sha256:${String(number).repeat(64)}`,
    revisionDigest: prepared.revisionDigest,
    plannedSectionCount: 1,
    sectionPreviews: [],
    ...prepared.payload,
    diagnostics: [],
    ...overrides,
  };
}

function ready(candidate: CanvasCandidateRevision): CanvasGenerationEvent {
  return {
    kind: 'candidate-ready',
    runId: candidate.runId,
    seq: 0,
    itemId: `${candidate.runId}:ready`,
    provenance: 'host',
    candidateId: candidate.candidateId,
    revision: candidate.revision,
    revisionDigest: candidate.revisionDigest,
  };
}

function sequence(events: readonly CanvasGenerationEvent[]) {
  return async function* (signal: AbortSignal) {
    let seq = 0;
    for (const event of events) {
      if (signal.aborted) return;
      yield 'runId' in event ? { ...event, seq: (seq += 1) } : event;
    }
  };
}

function createEventChannel() {
  const queued: CanvasGenerationEvent[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  let seq = 0;
  return {
    push(event: CanvasGenerationEvent) {
      queued.push('runId' in event ? { ...event, seq: (seq += 1) } : event);
      wake?.();
      wake = null;
    },
    pushExact(event: CanvasGenerationEvent) {
      queued.push(event);
      wake?.();
      wake = null;
    },
    close() {
      closed = true;
      wake?.();
      wake = null;
    },
    async *iterate(signal: AbortSignal) {
      const nudge = () => {
        wake?.();
        wake = null;
      };
      signal.addEventListener('abort', nudge);
      try {
        while (!signal.aborted) {
          const event = queued.shift();
          if (event !== undefined) {
            yield event;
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function createHarness(
  source:
    | readonly CanvasGenerationEvent[]
    | ((signal: AbortSignal) => AsyncIterable<CanvasGenerationEvent>),
) {
  let documentRevision = 'document-revision-1';
  const doc = {
    getRevision: () => documentRevision,
  } as unknown as WorkspaceDoc;
  const page = { sceneGraph: {} } as WorkspacePage;
  const preparedCandidates = new Map<number, object>();
  const preparedResources = new Map<
    number,
    { dispose: ReturnType<typeof vi.fn> }
  >();
  const projection = {
    show: vi.fn(async ({ revision: candidate }) => {
      const preparedCandidate = Object.freeze({ revision: candidate.revision });
      const resources = { dispose: vi.fn() };
      preparedCandidates.set(candidate.revision, preparedCandidate);
      preparedResources.set(candidate.revision, resources);
      return {
        bounds: { x: 0, y: 0, width: 10, height: 10 },
        rootIds: candidate.rootIds,
        target: { doc, page },
        lease: {
          isValid: () => true,
          subscribeInvalidated: () => () => {},
        },
        preparedResources: resources,
        preparedCandidate,
        documentRevision,
      } as unknown as CanvasCandidateProjectionResult;
    }),
    clear: vi.fn(),
  } satisfies CanvasCandidateProjection;
  const applyCandidate = vi.fn<CanvasGenerationDependencies['applyCandidate']>(
    async () => ['root-2'],
  );
  const generate = vi.fn((_prompt, _model, signal) =>
    typeof source === 'function' ? source(signal) : sequence(source)(signal),
  );
  const dependencies: CanvasGenerationDependencies = {
    gateway: {
      generate,
    },
    projection,
    getCommitTarget: () => ({ doc, page }),
    getPlacement: () => ({ x: 80, y: 0, width: 960 }),
    applyCandidate,
    select: vi.fn(),
    focus: vi.fn(),
  };
  return {
    run: createCanvasGenerationRun(dependencies),
    projection,
    generate,
    applyCandidate,
    preparedCandidates,
    preparedResources,
    doc,
    page,
    setDocumentRevision: (revision: string) => {
      documentRevision = revision;
    },
  };
}

describe('canvas generation run', () => {
  it('projects only revisions and automatically commits the exact latest candidate', async () => {
    const first = revision(1);
    const second = revision(2);
    const harness = createHarness([
      {
        kind: 'planned',
        runId: 'run-1',
        seq: 0,
        itemId: 'planned',
        provenance: 'host',
        sections: [{ id: 'hero', intent: 'Create a hero' }],
      },
      {
        kind: 'activity',
        runId: 'run-1',
        seq: 0,
        itemId: 'activity',
        provenance: 'host',
        activityId: 'activity-1',
        phase: 'started',
        label: 'Designing',
      },
      {
        kind: 'model-message',
        runId: 'run-1',
        seq: 0,
        itemId: 'message',
        provenance: 'model',
        contentKind: 'assistant-text',
        messageId: 'message-1',
        phase: 'complete',
        text: 'I will create the page.',
      },
      first,
      second,
      ready(second),
    ]);

    await expect(
      harness.run.execute({ prompt: 'Create a landing page', model: 'm' }),
    ).resolves.toEqual({
      kind: 'applied',
      proof: {
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 2,
        revisionDigest: second.revisionDigest,
      },
      rootIds: ['root-2'],
    });
    expect(harness.projection.show).toHaveBeenCalledTimes(2);
    expect(harness.projection.show).toHaveBeenNthCalledWith(1, {
      revision: expect.objectContaining({ revision: 1 }),
      placement: { x: 80, y: 0, width: 960 },
      signal: expect.any(AbortSignal),
    });
    expect(harness.applyCandidate).toHaveBeenCalledTimes(1);
    expect(harness.applyCandidate).toHaveBeenCalledWith({
      doc: harness.doc,
      page: harness.page,
      preparedCandidate: harness.preparedCandidates.get(2),
      expectedRevision: 'document-revision-1',
      authorizeCommit: expect.any(Function),
    });
    expect(harness.preparedResources.get(1)?.dispose).toHaveBeenCalledOnce();
    expect(harness.preparedResources.get(2)?.dispose).toHaveBeenCalledOnce();
  });

  it('installs whichever validated latest revision finishes projecting last', async () => {
    const first = revision(1);
    const second = revision(2);
    const channel = createEventChannel();
    const harness = createHarness((signal) => channel.iterate(signal));
    const firstProjection = deferred<CanvasCandidateProjectionResult>();
    const secondProjection = deferred<CanvasCandidateProjectionResult>();
    const originalShow = harness.projection.show.getMockImplementation()!;
    harness.projection.show.mockImplementation(async (input) => {
      const projected = await originalShow(input);
      return input.revision.revision === 1
        ? firstProjection.promise.then(() => projected)
        : secondProjection.promise.then(() => projected);
    });

    const outcome = harness.run.execute({ prompt: 'p', model: 'm' });
    channel.push(first);
    channel.push(second);
    channel.push(ready(second));
    await vi.waitFor(() =>
      expect(harness.projection.show).toHaveBeenCalledTimes(2),
    );
    secondProjection.resolve({} as CanvasCandidateProjectionResult);
    await Promise.resolve();
    firstProjection.resolve({} as CanvasCandidateProjectionResult);

    await expect(outcome).resolves.toEqual(
      expect.objectContaining({
        kind: 'applied',
        proof: expect.objectContaining({ revision: 2 }),
      }),
    );
    expect(harness.applyCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        preparedCandidate: harness.preparedCandidates.get(2),
      }),
    );
    expect(harness.preparedResources.get(1)?.dispose).toHaveBeenCalledOnce();
  });

  it('does not wait for a superseded projection after the latest candidate is installed', async () => {
    const first = revision(1);
    const second = revision(2);
    const channel = createEventChannel();
    const harness = createHarness((signal) => channel.iterate(signal));
    const staleProjection = deferred<void>();
    const originalShow = harness.projection.show.getMockImplementation()!;
    harness.projection.show.mockImplementation(async (input) => {
      const projected = await originalShow(input);
      if (input.revision.revision === 1) await staleProjection.promise;
      return projected;
    });
    const outcome = harness.run.execute({ prompt: 'p', model: 'm' });
    channel.push(first);
    channel.push(second);
    await vi.waitFor(() =>
      expect(harness.projection.show).toHaveBeenCalledTimes(2),
    );
    await vi.waitFor(() =>
      expect(harness.preparedCandidates.get(2)).toBeDefined(),
    );
    channel.push(ready(second));

    let committedBeforeStaleSettled = false;
    try {
      await vi.waitFor(
        () => expect(harness.applyCandidate).toHaveBeenCalledOnce(),
        { timeout: 200, interval: 10 },
      );
      committedBeforeStaleSettled = true;
    } finally {
      if (!committedBeforeStaleSettled) staleProjection.resolve();
    }

    await expect(outcome).resolves.toEqual(
      expect.objectContaining({
        kind: 'applied',
        proof: expect.objectContaining({ revision: 2 }),
      }),
    );
    expect(harness.preparedResources.get(1)?.dispose).not.toHaveBeenCalled();
    staleProjection.resolve();
    await vi.waitFor(() =>
      expect(harness.preparedResources.get(1)?.dispose).toHaveBeenCalledOnce(),
    );
  });

  it('fails when candidate-ready does not name the exact latest installed revision', async () => {
    const first = revision(1);
    const second = revision(2);
    const harness = createHarness([first, second, ready(first)]);

    await expect(
      harness.run.execute({ prompt: 'p', model: 'm' }),
    ).resolves.toEqual({ kind: 'failed' });
    expect(harness.applyCandidate).not.toHaveBeenCalled();
    expect(harness.preparedResources.get(2)?.dispose).toHaveBeenCalledOnce();
  });

  it('cancellation commits the latest authoritative installed projection', async () => {
    const channel = createEventChannel();
    const candidate = revision(1);
    const harness = createHarness((signal) => channel.iterate(signal));
    const outcome = harness.run.execute({ prompt: 'p', model: 'm' });
    channel.push(candidate);
    await vi.waitFor(() =>
      expect(harness.projection.show).toHaveBeenCalledOnce(),
    );
    await vi.waitFor(() =>
      expect(harness.preparedCandidates.get(1)).toBeDefined(),
    );

    expect(harness.run.terminate('cancelled')).toBe(true);

    await expect(outcome).resolves.toEqual(
      expect.objectContaining({
        kind: 'applied',
        proof: expect.objectContaining({ revision: 1 }),
      }),
    );
    expect(harness.applyCandidate).toHaveBeenCalledOnce();
  });

  it('keeps a cancellation commit authoritative when a newer cleared projection rejects', async () => {
    const first = revision(1);
    const second = revision(2);
    const channel = createEventChannel();
    const harness = createHarness((signal) => channel.iterate(signal));
    const secondProjection = deferred<CanvasCandidateProjectionResult>();
    const application = deferred<readonly string[]>();
    const originalShow = harness.projection.show.getMockImplementation()!;
    harness.projection.show.mockImplementation(async (input) => {
      const projected = await originalShow(input);
      return input.revision.revision === 2
        ? secondProjection.promise
        : projected;
    });
    harness.applyCandidate.mockImplementationOnce(() => application.promise);
    const outcome = harness.run.execute({ prompt: 'p', model: 'm' });
    channel.push(first);
    await vi.waitFor(() =>
      expect(harness.preparedCandidates.get(1)).toBeDefined(),
    );
    channel.push(second);
    await vi.waitFor(() =>
      expect(harness.projection.show).toHaveBeenCalledTimes(2),
    );

    expect(harness.run.terminate('cancelled')).toBe(true);
    await vi.waitFor(() =>
      expect(harness.applyCandidate).toHaveBeenCalledOnce(),
    );
    secondProjection.reject(new Error('projection request was superseded'));
    await Promise.resolve();
    application.resolve(['root-1']);

    await expect(outcome).resolves.toEqual(
      expect.objectContaining({
        kind: 'applied',
        proof: expect.objectContaining({ revision: 1 }),
      }),
    );
  });

  it('does not abort the installed candidate resource lifetime before cancellation commit', async () => {
    const channel = createEventChannel();
    const candidate = revision(1);
    const harness = createHarness((signal) => channel.iterate(signal));
    const originalShow = harness.projection.show.getMockImplementation()!;
    let projectionSignal: AbortSignal | null = null;
    harness.projection.show.mockImplementation(async (input) => {
      const projected = await originalShow(input);
      projectionSignal = input.signal;
      let valid = true;
      const listeners = new Set<() => void>();
      input.signal.addEventListener(
        'abort',
        () => {
          valid = false;
          for (const listener of [...listeners]) listener();
        },
        { once: true },
      );
      return {
        ...projected,
        lease: {
          isValid: () => valid,
          subscribeInvalidated: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      };
    });
    harness.applyCandidate.mockImplementationOnce(async () => {
      expect(projectionSignal?.aborted).toBe(false);
      return ['root-1'];
    });
    const outcome = harness.run.execute({ prompt: 'p', model: 'm' });
    channel.push(candidate);
    await vi.waitFor(() =>
      expect(harness.preparedCandidates.get(1)).toBeDefined(),
    );

    expect(harness.run.terminate('cancelled')).toBe(true);

    await expect(outcome).resolves.toEqual(
      expect.objectContaining({ kind: 'applied' }),
    );
    expect((projectionSignal as AbortSignal | null)?.aborted).toBe(true);
  });

  it('resolves cancelled when cancellation has no authoritative projection', async () => {
    const channel = createEventChannel();
    const harness = createHarness((signal) => channel.iterate(signal));
    const outcome = harness.run.execute({ prompt: 'p', model: 'm' });

    expect(harness.run.terminate('cancelled')).toBe(true);

    await expect(outcome).resolves.toEqual({ kind: 'cancelled' });
    expect(harness.applyCandidate).not.toHaveBeenCalled();
  });

  it.each(['failed', 'timed-out', 'disconnected'] as const)(
    'clears %s without committing',
    async (reason) => {
      const channel = createEventChannel();
      const candidate = revision(1);
      const harness = createHarness((signal) => channel.iterate(signal));
      const outcome = harness.run.execute({ prompt: 'p', model: 'm' });
      channel.push(candidate);
      await vi.waitFor(() =>
        expect(harness.preparedCandidates.get(1)).toBeDefined(),
      );

      expect(harness.run.terminate(reason)).toBe(true);

      await expect(outcome).resolves.toEqual({ kind: reason });
      expect(harness.applyCandidate).not.toHaveBeenCalled();
      expect(harness.projection.clear).toHaveBeenCalled();
      expect(harness.preparedResources.get(1)?.dispose).toHaveBeenCalledOnce();
    },
  );

  it('fails malformed digests and disposes any installed resources', async () => {
    const first = revision(1);
    const malformed = revision(2, {
      revisionDigest: `sha256:${'f'.repeat(64)}`,
    });
    const harness = createHarness([first, malformed]);

    await expect(
      harness.run.execute({ prompt: 'p', model: 'm' }),
    ).resolves.toEqual({ kind: 'failed' });
    expect(harness.applyCandidate).not.toHaveBeenCalled();
    expect(harness.preparedResources.get(1)?.dispose).toHaveBeenCalledOnce();
  });

  it.each([
    ['sequence gap', () => revision(1, { seq: 2 })],
    ['cross-run identity', () => revision(2, { runId: 'run-2', seq: 2 })],
  ] as const)('fails a %s', async (_label, invalidEvent) => {
    const channel = createEventChannel();
    const harness = createHarness((signal) => channel.iterate(signal));
    const outcome = harness.run.execute({ prompt: 'p', model: 'm' });
    if (invalidEvent().runId === 'run-2')
      channel.pushExact(revision(1, { seq: 1 }));
    channel.pushExact(invalidEvent());

    await expect(outcome).resolves.toEqual({ kind: 'failed' });
    expect(harness.applyCandidate).not.toHaveBeenCalled();
  });

  it('fails when the projection target changes before automatic commit', async () => {
    const candidate = revision(1);
    const harness = createHarness([candidate, ready(candidate)]);
    const originalShow = harness.projection.show.getMockImplementation()!;
    harness.projection.show.mockImplementation(async (input) => {
      const projected = await originalShow(input);
      harness.setDocumentRevision('document-revision-2');
      return projected;
    });

    await expect(
      harness.run.execute({ prompt: 'p', model: 'm' }),
    ).resolves.toEqual({ kind: 'failed' });
    expect(harness.applyCandidate).not.toHaveBeenCalled();
    expect(harness.preparedResources.get(1)?.dispose).toHaveBeenCalledOnce();
  });

  it('fails and disposes resources when application fails', async () => {
    const candidate = revision(1);
    const harness = createHarness([candidate, ready(candidate)]);
    harness.applyCandidate.mockRejectedValueOnce(new Error('refused'));

    await expect(
      harness.run.execute({ prompt: 'p', model: 'm' }),
    ).resolves.toEqual({ kind: 'failed' });
    expect(harness.preparedResources.get(1)?.dispose).toHaveBeenCalledOnce();
  });

  it('rejects a concurrent execute without disturbing the first run', async () => {
    const channel = createEventChannel();
    const candidate = revision(1);
    const harness = createHarness((signal) => channel.iterate(signal));
    const first = harness.run.execute({ prompt: 'first', model: 'm' });

    await expect(
      harness.run.execute({ prompt: 'second', model: 'm' }),
    ).resolves.toEqual({ kind: 'failed' });
    channel.push(candidate);
    channel.push(ready(candidate));
    await expect(first).resolves.toEqual(
      expect.objectContaining({ kind: 'applied' }),
    );
    expect(harness.generate).toHaveBeenCalledOnce();
  });

  it.each(['reset', 'dispose'] as const)(
    '%s waits for an in-flight commit to settle',
    async (method) => {
      const candidate = revision(1);
      const channel = createEventChannel();
      const harness = createHarness((signal) => channel.iterate(signal));
      const application = deferred<readonly string[]>();
      harness.applyCandidate.mockImplementationOnce(() => application.promise);
      const outcome = harness.run.execute({ prompt: 'p', model: 'm' });
      channel.push(candidate);
      channel.push(ready(candidate));
      await vi.waitFor(() =>
        expect(harness.applyCandidate).toHaveBeenCalledOnce(),
      );

      let cleanupSettled = false;
      const cleanup = harness.run[method]().then(() => {
        cleanupSettled = true;
      });
      await Promise.resolve();
      expect(cleanupSettled).toBe(false);
      application.resolve(['root-1']);

      await cleanup;
      await expect(outcome).resolves.toEqual(
        expect.objectContaining({ kind: 'applied' }),
      );
      expect(cleanupSettled).toBe(true);
    },
  );
});
