import {
  decodeCandidateResourceManifest,
  hashCandidateResourceManifest,
  hashNativeSceneSnapshot,
  type CandidateResourceDigestV1,
  type CandidateResourceManifestV1,
} from '@repo/engine/serialization';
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
}

export interface PreparedCandidateResourcesV1 {
  readonly manifestHash: string;
  materialize(snapshot: unknown): PreparedCandidateImmutableResourceContext;
  metrics(): CandidateResourcePreparationMetricsV1;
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
  interface RunState {
    readonly signal: AbortSignal;
    readonly bodies: Map<CandidateResourceDigestV1, Promise<void>>;
    readonly store: PreparedCandidateResourceStoreV1;
    ensureResident: Promise<void> | null;
    residencyLoads: number;
    resolutions: number;
    finalStoreMetrics: PreparedCandidateResourceStoreMetricsV1 | null;
    preparations: number;
    leases: number;
    disposed: boolean;
    readonly abort: () => void;
  }

  const runs = new WeakMap<AbortSignal, RunState>();

  const disposeRun = (run: RunState): void => {
    if (run.disposed) return;
    run.disposed = true;
    run.bodies.clear();
    run.finalStoreMetrics = inspectPreparedCandidateResourceStore(run.store);
    disposePreparedCandidateResourceStore(run.store);
    run.signal.removeEventListener('abort', run.abort);
    runs.delete(run.signal);
  };

  const runFor = (signal: AbortSignal): RunState => {
    const existing = runs.get(signal);
    if (existing !== undefined) return existing;
    const run: RunState = {
      signal,
      bodies: new Map(),
      store: createPreparedCandidateResourceStore(),
      ensureResident: null,
      residencyLoads: 0,
      resolutions: 0,
      finalStoreMetrics: null,
      preparations: 0,
      leases: 0,
      disposed: false,
      abort: () => disposeRun(run),
    };
    signal.addEventListener('abort', run.abort, { once: true });
    runs.set(signal, run);
    return run;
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
      const run = runFor(signal);
      run.preparations += 1;
      try {
        for (const descriptor of manifest.blobs) {
          cancelled(signal);
          await resolveBody(run, descriptor, page);
        }
        cancelled(signal);
        run.leases += 1;
      } finally {
        run.preparations -= 1;
        if (run.preparations === 0 && run.leases === 0) disposeRun(run);
      }

      let disposed = false;
      const contexts = new Map<
        string,
        PreparedCandidateImmutableResourceContext
      >();
      const manifestHash = hashCandidateResourceManifest(manifest);

      return Object.freeze({
        manifestHash,
        materialize(snapshot: unknown) {
          if (disposed) {
            throw new CandidateResourcePreparationError(
              'disposed',
              'Prepared candidate resources have been disposed',
            );
          }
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
        dispose() {
          if (disposed) return;
          disposed = true;
          for (const context of contexts.values()) {
            disposePreparedCandidateImmutableResourceContext(context);
          }
          contexts.clear();
          run.leases -= 1;
          if (run.leases === 0) disposeRun(run);
        },
      }) satisfies PreparedCandidateResourcesV1;
    },
  });
}
