import {
  decodeCandidateResourceManifest,
  type CandidateResourceDigestV1,
  type CandidateResourceManifestV1,
} from './candidateResourceManifest';

export interface PreparedCandidateResourceBundleV1 {
  readonly manifest: CandidateResourceManifestV1;
  /** A defensive binary copy; callers cannot mutate or detach the resident authority. */
  copyBody(digest: CandidateResourceDigestV1): Uint8Array;
}

const preparedBundles = new WeakSet<object>();
const preparedBufferStores = new WeakMap<
  PreparedCandidateResourceBundleV1,
  Map<CandidateResourceDigestV1, ArrayBuffer>
>();

export function createPreparedCandidateResourceBundle(input: {
  readonly manifest: unknown;
  readonly bodies: ReadonlyMap<CandidateResourceDigestV1, ArrayBuffer>;
}): PreparedCandidateResourceBundleV1 {
  const manifest = decodeCandidateResourceManifest(input.manifest);
  const buffers = new Map<CandidateResourceDigestV1, ArrayBuffer>();
  for (const descriptor of manifest.blobs) {
    const buffer = input.bodies.get(descriptor.digest);
    if (buffer === undefined || buffer.byteLength !== descriptor.byteLength) {
      throw new Error(
        `Prepared body ${descriptor.digest} does not match its descriptor`,
      );
    }
    // Take one bounded binary ownership copy per physical descriptor. The resident registry may
    // reuse or mutate its buffer after preparation; neither can change this run's authority.
    buffers.set(descriptor.digest, buffer.slice(0));
  }
  if (buffers.size !== input.bodies.size) {
    throw new Error('Prepared candidate resources contain an undeclared body');
  }
  const bundle: PreparedCandidateResourceBundleV1 = Object.freeze({
    manifest,
    copyBody(resourceDigest: CandidateResourceDigestV1) {
      const activeBuffers = preparedBufferStores.get(bundle);
      if (activeBuffers === undefined) {
        throw new Error('Prepared candidate resources have been disposed');
      }
      const buffer = activeBuffers.get(resourceDigest);
      if (buffer === undefined) {
        throw new Error(`Prepared body ${resourceDigest} is unavailable`);
      }
      return new Uint8Array(buffer.slice(0));
    },
  });
  preparedBundles.add(bundle);
  preparedBufferStores.set(bundle, buffers);
  return bundle;
}

/** Revoke every body view and release the bundle's run-owned binary authority. */
export function disposePreparedCandidateResourceBundle(
  bundle: PreparedCandidateResourceBundleV1,
): void {
  const buffers = preparedBufferStores.get(bundle);
  if (buffers === undefined) return;
  buffers.clear();
  preparedBufferStores.delete(bundle);
}

export function isPreparedCandidateResourceBundle(
  value: unknown,
): value is PreparedCandidateResourceBundleV1 {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    preparedBundles.has(value)
  );
}
