import {
  decodeCandidateResourceManifest,
  hashCandidateResourceManifest,
  hashNativeSceneSnapshot,
  type CandidateResourceDigestV1,
  type CandidateResourceManifestV1,
} from '@repo/engine/serialization';
import { fontTupleKey } from '@repo/engine/nodes';
import {
  adoptPreparedCandidateResourceBody,
  createPreparedCandidateResourceStore,
  createPreparedCandidateImmutableResourceContext,
  disposePreparedCandidateImmutableResourceContext,
  disposePreparedCandidateResourceStore,
  inspectPreparedCandidateResourceStore,
  type PreparedCandidateImmutableResourceContext,
  type PreparedCandidateResourceStoreMetricsV1,
  type PreparedCandidateResourceStoreV1,
  type WorkspacePage,
} from '@repo/workspace';

export type CandidateResourcePreparationErrorCode =
  | 'invalid-manifest'
  | 'unavailable'
  | 'corrupt'
  | 'cancelled'
  | 'disposed';

export class CandidateResourcePreparationError extends Error {
  readonly code: CandidateResourcePreparationErrorCode;
  readonly digest?: CandidateResourceDigestV1;

  constructor(
    code: CandidateResourcePreparationErrorCode,
    message: string,
    digest?: CandidateResourceDigestV1,
    options?: ErrorOptions,
  ) {
    super(message, options);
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
  ensureResident(page: Pick<WorkspacePage, 'sceneGraph'>): Promise<void>;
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
    throw new CandidateResourcePreparationError(
      'cancelled',
      'Candidate resource preparation was cancelled',
    );
  }
}

function parseManifest(value: unknown): CandidateResourceManifestV1 {
  try {
    return decodeCandidateResourceManifest(value);
  } catch (cause) {
    throw new CandidateResourcePreparationError(
      'invalid-manifest',
      'Candidate resource manifest is invalid',
      undefined,
      { cause },
    );
  }
}

export function createCandidateResourcePreparer(
  source: CandidateResourceSourceV1,
): CandidateResourcePreparerV1 {
  interface PreparedIdentity {
    readonly bindings: ReadonlyMap<string, CandidateResourceDigestV1>;
    readonly listeners: Set<() => void>;
    invalidated: boolean;
    released: boolean;
    revokeContexts: () => void;
  }

  interface RunState {
    readonly signal: AbortSignal;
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
    unsubscribeCanonical: () => void;
    readonly abort: () => void;
  }

  const runs = new WeakMap<AbortSignal, RunState>();

  const notifyInvalidated = (listeners: readonly (() => void)[]): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        console.warn(
          '[candidateResourcePreparer] invalidation listener threw',
          error,
        );
      }
    }
  };

  const disposeRun = (run: RunState): void => {
    if (run.disposed) return;
    run.disposed = true;
    run.bodies.clear();
    run.finalStoreMetrics = inspectPreparedCandidateResourceStore(run.store);
    disposePreparedCandidateResourceStore(run.store);
    run.unsubscribeCanonical();
    run.unsubscribeCanonical = () => {};
    const listeners: (() => void)[] = [];
    for (const identity of run.identities) {
      identity.invalidated = true;
      identity.released = true;
      identity.revokeContexts();
      listeners.push(...identity.listeners);
      identity.listeners.clear();
    }
    run.identities.clear();
    run.signal.removeEventListener('abort', run.abort);
    runs.delete(run.signal);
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
      unsubscribeCanonical: () => {},
      abort: () => disposeRun(run),
    };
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
          identity.revokeContexts();
          listeners.push(...identity.listeners);
          identity.listeners.clear();
          releaseIdentity(run, identity);
        }
        notifyInvalidated(listeners);
      },
    );
    signal.addEventListener('abort', run.abort, { once: true });
    runs.set(signal, run);
    return run;
  };

  const assertRunUsable = (run: RunState): void => {
    if (run.disposed) {
      throw new CandidateResourcePreparationError(
        'disposed',
        'Prepared candidate resources have been disposed',
      );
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
          'corrupt',
          `Candidate font tuple ${key} names conflicting digests`,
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
      const actual = source.findCanonicalDigest(
        font.family,
        font.weight,
        font.style === 'italic',
      );
      if (actual !== font.blobDigest) {
        throw new CandidateResourcePreparationError(
          'corrupt',
          `Candidate font ${font.id} is not the active canonical face`,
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
        run.ensureResident = source.ensureResident(page);
      }
      await run.ensureResident;
      cancelled(run.signal);
      run.resolutions += 1;
      const resident = source.findByDigest(descriptor.digest);
      if (resident === null) {
        throw new CandidateResourcePreparationError(
          'unavailable',
          `Candidate resource ${descriptor.digest} is unavailable`,
          descriptor.digest,
        );
      }
      if (
        resident.digest !== descriptor.digest ||
        resident.buffer.byteLength !== descriptor.byteLength
      ) {
        throw new CandidateResourcePreparationError(
          'corrupt',
          `Candidate resource ${descriptor.digest} does not match its descriptor`,
          descriptor.digest,
        );
      }
      try {
        adoptPreparedCandidateResourceBody(run.store, descriptor, resident);
      } catch (cause) {
        throw new CandidateResourcePreparationError(
          'corrupt',
          `Candidate resource ${descriptor.digest} does not match its digest`,
          descriptor.digest,
          { cause },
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
          disposePreparedCandidateImmutableResourceContext(context);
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
              'corrupt',
              'Prepared candidate font identity was invalidated',
            );
          }
          if (disposed) {
            throw new CandidateResourcePreparationError(
              'disposed',
              'Prepared candidate resources have been disposed',
            );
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
