import {
  decodeCandidateResourceManifest,
  hashCandidateResourceManifest,
  hashNativeSceneSnapshot,
  type CandidateResourceDigestV1,
  type CandidateResourceManifestV1,
} from '@repo/engine/serialization';
import { sha256Bytes } from '@repo/shared';
import {
  createPreparedCandidateImmutableResourceContext,
  disposePreparedCandidateImmutableResourceContext,
  type PreparedCandidateImmutableResourceContext,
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
  dispose(): void;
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
      if (manifest.blobs.length > 0) await source.ensureResident(page);
      cancelled(signal);

      const bodies = new Map<CandidateResourceDigestV1, ArrayBuffer>();
      for (const descriptor of manifest.blobs) {
        cancelled(signal);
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
        // Own the exact bytes before hashing. The registry's ArrayBuffer is authoritative at
        // lookup time but remains mutable; verification must bind the run to the owned snapshot,
        // not to an alias that can change between prepare() and materialize().
        const owned = resident.buffer.slice(0);
        const actualDigest = `sha256:${sha256Bytes(new Uint8Array(owned))}`;
        if (actualDigest !== descriptor.digest) {
          throw new CandidateResourcePreparationError(
            'corrupt',
            `Candidate resource ${descriptor.digest} does not match its digest`,
            descriptor.digest,
          );
        }
        bodies.set(descriptor.digest, owned);
      }
      cancelled(signal);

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
            bodies,
          });
          contexts.set(key, context);
          return context;
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          for (const context of contexts.values()) {
            disposePreparedCandidateImmutableResourceContext(context);
          }
          contexts.clear();
          bodies.clear();
        },
      }) satisfies PreparedCandidateResourcesV1;
    },
  });
}
