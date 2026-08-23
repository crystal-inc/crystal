import {
  CandidateResourceManifestError,
  decodeCandidateResourceManifest,
  hashCandidateResourceManifest,
  hashNativeSceneSnapshot,
  type CandidateResourceDigestV1,
  type CandidateResourceManifestV1,
} from '@repo/engine/serialization';
import { fontTupleKey } from '@repo/engine/nodes';
import {
  adoptPreparedCandidateResourceBodyAsync,
  createPreparedCandidateResourceStore,
  createPreparedCandidateImmutableResourceContext,
  disposePreparedCandidateImmutableResourceContext,
  disposePreparedCandidateResourceStore,
  inspectPreparedCandidateResourceStore,
  type PreparedCandidateImmutableResourceContext,
  type PreparedCandidateResourceStoreMetricsV1,
  type PreparedCandidateResourceStoreV1,
  type PreparedCandidateDigestVerifierV1,
  type WorkspacePage,
} from '@repo/workspace';

export type CandidateResourcePreparationErrorCode =
  | 'invalid-manifest'
  | 'manifest-size-limit'
  | 'resource-count-limit'
  | 'resource-size-limit'
  | 'resource-total-limit'
  | 'resource-reference-limit'
  | 'unsupported-media-type'
  | 'missing-binary'
  | 'binary-length-mismatch'
  | 'binary-digest-mismatch'
  | 'resource-metadata-mismatch'
  | 'source-failed'
  | 'resolution-timeout'
  | 'cancelled'
  | 'disposed';

export class CandidateResourcePreparationError extends Error {
  readonly code: CandidateResourcePreparationErrorCode;
  readonly digest?: CandidateResourceDigestV1;

  constructor(
    code: CandidateResourcePreparationErrorCode,
    digest?: CandidateResourceDigestV1,
  ) {
    super(`Candidate resource preparation failed: ${code}`);
    this.name = 'CandidateResourcePreparationError';
    this.code = code;
    this.digest = digest;
  }
}

export interface CandidateResidentResourceV1 {
  readonly digest: CandidateResourceDigestV1;
  readonly buffer: ArrayBuffer;
}

export interface CandidateResourceSourceV1 {
  ensureResident(
    page: Pick<WorkspacePage, 'sceneGraph'>,
    options: Readonly<{ signal: AbortSignal }>,
  ): Promise<void>;
  findByDigest(
    digest: CandidateResourceDigestV1,
  ): CandidateResidentResourceV1 | null;
  findCanonicalDigest(
    family: string,
    weight: number,
    italic: boolean,
  ): CandidateResourceDigestV1 | null;
  subscribeCanonicalRegistrations(
    listener: (
      entry: Readonly<{
        family: string;
        weight: number;
        italic: boolean;
        digest: CandidateResourceDigestV1;
      }>,
    ) => void,
  ): () => void;
}

export const CANDIDATE_RESOURCE_PREPARATION_LIMITS = Object.freeze({
  resolutionTimeoutMs: 30_000,
});

export interface CandidateResourceDeadlineSchedulerV1 {
  schedule(milliseconds: number, listener: () => void): () => void;
}

export interface CandidateResourcePreparationRuntimeV1 {
  readonly resolutionTimeoutMs?: number;
  readonly deadlineScheduler?: CandidateResourceDeadlineSchedulerV1;
  readonly verifyDigest?: PreparedCandidateDigestVerifierV1;
}

export interface PreparedCandidateResourcesV1 {
  readonly manifestHash: string;
  materialize(snapshot: unknown): PreparedCandidateImmutableResourceContext;
  metrics(): CandidateResourcePreparationMetricsV1;
  subscribeInvalidated(listener: () => void): () => void;
  dispose(): void;
}

export interface CandidateResourcePreparationMetricsV1 extends PreparedCandidateResourceStoreMetricsV1 {
  readonly residencyLoads: number;
  readonly resolutions: number;
}

export interface CandidateResourcePreparerV1 {
  prepare(
    manifest: unknown,
    options: Readonly<{
      page: Pick<WorkspacePage, 'sceneGraph'>;
      signal: AbortSignal;
    }>,
  ): Promise<PreparedCandidateResourcesV1>;
}

function cancelled(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new CandidateResourcePreparationError('cancelled');
  }
}

function parseManifest(value: unknown): CandidateResourceManifestV1 {
  try {
    return decodeCandidateResourceManifest(value);
  } catch (cause) {
    throw new CandidateResourcePreparationError(
      cause instanceof CandidateResourceManifestError
        ? cause.code
        : 'invalid-manifest',
    );
  }
}

const defaultDeadlineScheduler: CandidateResourceDeadlineSchedulerV1 = {
  schedule(milliseconds, listener) {
    const timeout = setTimeout(listener, milliseconds);
    return () => clearTimeout(timeout);
  },
};

export function createCandidateResourcePreparer(
  source: CandidateResourceSourceV1,
  runtime: CandidateResourcePreparationRuntimeV1 = {},
): CandidateResourcePreparerV1 {
  const resolutionTimeoutMs =
    runtime.resolutionTimeoutMs ??
    CANDIDATE_RESOURCE_PREPARATION_LIMITS.resolutionTimeoutMs;
  if (!Number.isSafeInteger(resolutionTimeoutMs) || resolutionTimeoutMs <= 0) {
    throw new Error('Candidate resource resolution timeout must be positive');
  }
  const deadlineScheduler =
    runtime.deadlineScheduler ?? defaultDeadlineScheduler;
  interface PreparedIdentity {
    readonly bindings: ReadonlyMap<string, CandidateResourceDigestV1>;
    readonly listeners: Set<() => void>;
    invalidated: boolean;
    released: boolean;
    revokeContexts: () => void;
  }

  interface RunState {
    readonly signal: AbortSignal;
    readonly controller: AbortController;
    readonly bodies: Map<CandidateResourceDigestV1, Promise<void>>;
    readonly store: PreparedCandidateResourceStoreV1;
    readonly identities: Set<PreparedIdentity>;
    ensureResident: Promise<void> | null;
    residencyLoads: number;
    resolutions: number;
    finalStoreMetrics: PreparedCandidateResourceStoreMetricsV1 | null;
    preparations: number;
    leases: number;
    disposed: boolean;
    failure: 'resolution-timeout' | null;
    unsubscribeCanonical: () => void;
    readonly abort: () => void;
  }

  const runs = new WeakMap<AbortSignal, RunState>();

  const runFailure = (run: RunState): CandidateResourcePreparationError =>
    new CandidateResourcePreparationError(
      run.signal.aborted
        ? 'cancelled'
        : (run.failure ?? (run.disposed ? 'disposed' : 'source-failed')),
    );

  const safeCleanup = (cleanup: () => void): void => {
    try {
      cleanup();
    } catch {
      console.warn('[candidateResourcePreparer] resource cleanup failed');
    }
  };

  const waitForRun = <T>(run: RunState, work: Promise<T>): Promise<T> => {
    if (run.controller.signal.aborted) return Promise.reject(runFailure(run));
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        run.controller.signal.removeEventListener('abort', onAbort);
        callback();
      };
      const onAbort = () => finish(() => reject(runFailure(run)));
      run.controller.signal.addEventListener('abort', onAbort, { once: true });
      void work.then(
        (value) => finish(() => resolve(value)),
        (error: unknown) => finish(() => reject(error)),
      );
    });
  };

  const notifyInvalidated = (listeners: readonly (() => void)[]): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        console.warn('[candidateResourcePreparer] invalidation listener threw');
      }
    }
  };

  const detachRun = (run: RunState): void => {
    run.signal.removeEventListener('abort', run.abort);
    if (runs.get(run.signal) === run) runs.delete(run.signal);
  };

  const disposeRun = (run: RunState): void => {
    if (run.disposed) return;
    run.disposed = true;
    detachRun(run);
    run.bodies.clear();
    safeCleanup(() => run.controller.abort());
    try {
      const storage = inspectPreparedCandidateResourceStore(run.store);
      run.finalStoreMetrics = Object.freeze({
        ...storage,
        uniqueDigests: 0,
        disposals: storage.disposals + 1,
        releasedBodies: storage.releasedBodies + storage.uniqueDigests,
        disposed: true,
      });
    } catch {
      console.warn('[candidateResourcePreparer] resource cleanup failed');
    }
    safeCleanup(() => disposePreparedCandidateResourceStore(run.store));
    safeCleanup(run.unsubscribeCanonical);
    run.unsubscribeCanonical = () => {};
    const listeners: (() => void)[] = [];
    for (const identity of run.identities) {
      identity.invalidated = true;
      identity.released = true;
      safeCleanup(identity.revokeContexts);
      listeners.push(...identity.listeners);
      identity.listeners.clear();
    }
    run.identities.clear();
    notifyInvalidated(listeners);
  };

  const releaseIdentity = (run: RunState, identity: PreparedIdentity): void => {
    if (identity.released) return;
    identity.released = true;
    run.identities.delete(identity);
    run.leases -= 1;
    if (run.leases === 0 && run.preparations === 0) disposeRun(run);
  };

  const runFor = (signal: AbortSignal): RunState => {
    const existing = runs.get(signal);
    if (existing !== undefined) return existing;
    const run: RunState = {
      signal,
      controller: new AbortController(),
      bodies: new Map(),
      store: createPreparedCandidateResourceStore(),
      identities: new Set(),
      ensureResident: null,
      residencyLoads: 0,
      resolutions: 0,
      finalStoreMetrics: null,
      preparations: 0,
      leases: 0,
      disposed: false,
      failure: null,
      unsubscribeCanonical: () => {},
      abort: () => disposeRun(run),
    };
    try {
      run.unsubscribeCanonical = source.subscribeCanonicalRegistrations(
        (entry) => {
          if (run.disposed) return;
          const key = fontTupleKey(entry.family, entry.weight, entry.italic);
          const listeners: (() => void)[] = [];
          for (const identity of [...run.identities]) {
            const expected = identity.bindings.get(key);
            if (
              identity.invalidated ||
              expected === undefined ||
              expected === entry.digest
            ) {
              continue;
            }
            identity.invalidated = true;
            safeCleanup(identity.revokeContexts);
            listeners.push(...identity.listeners);
            identity.listeners.clear();
            releaseIdentity(run, identity);
          }
          notifyInvalidated(listeners);
        },
      );
    } catch {
      disposePreparedCandidateResourceStore(run.store);
      throw new CandidateResourcePreparationError('source-failed');
    }
    signal.addEventListener('abort', run.abort, { once: true });
    runs.set(signal, run);
    return run;
  };

  const assertRunUsable = (run: RunState): void => {
    if (run.controller.signal.aborted) throw runFailure(run);
    if (run.disposed) {
      throw new CandidateResourcePreparationError('disposed');
    }
  };

  const canonicalBindingsFor = (
    manifest: CandidateResourceManifestV1,
  ): ReadonlyMap<string, CandidateResourceDigestV1> => {
    const bindings = new Map<string, CandidateResourceDigestV1>();
    for (const font of manifest.fonts) {
      const key = fontTupleKey(
        font.family,
        font.weight,
        font.style === 'italic',
      );
      const expected = bindings.get(key);
      if (expected !== undefined && expected !== font.blobDigest) {
        throw new CandidateResourcePreparationError(
          'resource-metadata-mismatch',
          font.blobDigest,
        );
      }
      bindings.set(key, font.blobDigest);
    }
    return bindings;
  };

  const verifyCanonicalFonts = (
    manifest: CandidateResourceManifestV1,
  ): void => {
    for (const font of manifest.fonts) {
      let actual: CandidateResourceDigestV1 | null;
      try {
        actual = source.findCanonicalDigest(
          font.family,
          font.weight,
          font.style === 'italic',
        );
      } catch {
        throw new CandidateResourcePreparationError('source-failed');
      }
      if (actual !== font.blobDigest) {
        throw new CandidateResourcePreparationError(
          'resource-metadata-mismatch',
          font.blobDigest,
        );
      }
    }
  };

  const resolveBody = (
    run: RunState,
    descriptor: CandidateResourceManifestV1['blobs'][number],
    page: Pick<WorkspacePage, 'sceneGraph'>,
  ): Promise<void> => {
    const existing = run.bodies.get(descriptor.digest);
    if (existing !== undefined) return existing;
    const work = (async () => {
      if (run.ensureResident === null) {
        run.residencyLoads += 1;
        const residency = Promise.resolve()
          .then(() =>
            source.ensureResident(page, { signal: run.controller.signal }),
          )
          .catch(() => {
            if (run.ensureResident === residency) run.ensureResident = null;
            if (run.controller.signal.aborted) throw runFailure(run);
            throw new CandidateResourcePreparationError('source-failed');
          });
        run.ensureResident = residency;
      }
      await waitForRun(run, run.ensureResident);
      if (run.controller.signal.aborted) throw runFailure(run);
      run.resolutions += 1;
      let resident: CandidateResidentResourceV1 | null;
      try {
        resident = source.findByDigest(descriptor.digest);
      } catch {
        throw new CandidateResourcePreparationError('source-failed');
      }
      if (resident === null) {
        throw new CandidateResourcePreparationError(
          'missing-binary',
          descriptor.digest,
        );
      }
      if (resident.digest !== descriptor.digest) {
        throw new CandidateResourcePreparationError(
          'binary-digest-mismatch',
          descriptor.digest,
        );
      }
      if (resident.buffer.byteLength !== descriptor.byteLength) {
        throw new CandidateResourcePreparationError(
          'binary-length-mismatch',
          descriptor.digest,
        );
      }
      try {
        await adoptPreparedCandidateResourceBodyAsync(
          run.store,
          descriptor,
          resident,
          {
            signal: run.controller.signal,
            ...(runtime.verifyDigest === undefined
              ? {}
              : { verifyDigest: runtime.verifyDigest }),
          },
        );
      } catch {
        if (run.controller.signal.aborted) throw runFailure(run);
        throw new CandidateResourcePreparationError(
          'binary-digest-mismatch',
          descriptor.digest,
        );
      }
    })();
    run.bodies.set(descriptor.digest, work);
    void work.catch(() => {
      if (!run.disposed && run.bodies.get(descriptor.digest) === work) {
        run.bodies.delete(descriptor.digest);
      }
    });
    return work;
  };

  return Object.freeze({
    async prepare(
      manifestValue: unknown,
      {
        page,
        signal,
      }: Readonly<{
        page: Pick<WorkspacePage, 'sceneGraph'>;
        signal: AbortSignal;
      }>,
    ) {
      cancelled(signal);
      const manifest = parseManifest(manifestValue);
      const canonicalBindings = canonicalBindingsFor(manifest);
      const run = runFor(signal);
      run.preparations += 1;
      const cancelDeadline = deadlineScheduler.schedule(
        resolutionTimeoutMs,
        () => {
          if (run.disposed) return;
          run.failure = 'resolution-timeout';
          detachRun(run);
          safeCleanup(() => run.controller.abort());
        },
      );
      try {
        assertRunUsable(run);
        for (const descriptor of manifest.blobs) {
          cancelled(signal);
          await resolveBody(run, descriptor, page);
        }
        assertRunUsable(run);
        verifyCanonicalFonts(manifest);
        cancelled(signal);
        run.leases += 1;
      } finally {
        cancelDeadline();
        run.preparations -= 1;
        if (run.preparations === 0 && run.leases === 0) disposeRun(run);
      }

      let disposed = false;
      const preparedInvalidationListeners = new Set<() => void>();
      const contexts = new Map<
        string,
        PreparedCandidateImmutableResourceContext
      >();
      const revokeContexts = () => {
        for (const context of contexts.values()) {
          safeCleanup(() =>
            disposePreparedCandidateImmutableResourceContext(context),
          );
        }
        contexts.clear();
      };
      const identity: PreparedIdentity = {
        bindings: canonicalBindings,
        listeners: preparedInvalidationListeners,
        invalidated: false,
        released: false,
        revokeContexts,
      };
      run.identities.add(identity);
      const manifestHash = hashCandidateResourceManifest(manifest);

      return Object.freeze({
        manifestHash,
        materialize(snapshot: unknown) {
          if (identity.invalidated) {
            throw new CandidateResourcePreparationError(
              'resource-metadata-mismatch',
            );
          }
          if (disposed) {
            throw new CandidateResourcePreparationError('disposed');
          }
          assertRunUsable(run);
          const key = hashNativeSceneSnapshot(snapshot);
          const existing = contexts.get(key);
          if (existing !== undefined) return existing;
          const context = createPreparedCandidateImmutableResourceContext({
            snapshot,
            manifest,
            store: run.store,
          });
          contexts.set(key, context);
          return context;
        },
        metrics() {
          const storage =
            run.finalStoreMetrics ??
            inspectPreparedCandidateResourceStore(run.store);
          return Object.freeze({
            residencyLoads: run.residencyLoads,
            resolutions: run.resolutions,
            ...storage,
          });
        },
        subscribeInvalidated(listener: () => void) {
          if (identity.invalidated) {
            listener();
            return () => {};
          }
          assertRunUsable(run);
          preparedInvalidationListeners.add(listener);
          return () => preparedInvalidationListeners.delete(listener);
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          revokeContexts();
          preparedInvalidationListeners.clear();
          releaseIdentity(run, identity);
        },
      }) satisfies PreparedCandidateResourcesV1;
    },
  });
}
