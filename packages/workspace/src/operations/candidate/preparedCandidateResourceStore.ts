import {
  decodeCandidateResourceManifest,
  type CandidateResourceDigestV1,
  type CandidateResourceManifestV1,
} from '@repo/engine/serialization';
import { sha256Bytes } from '@repo/shared';

/** Opaque, run-scoped owner of verified physical candidate resource bodies. */
declare const preparedCandidateResourceStoreBrand: unique symbol;
export interface PreparedCandidateResourceStoreV1 {
  readonly [preparedCandidateResourceStoreBrand]: true;
}

/** Opaque manifest capability backed by a live run store. */
export interface PreparedCandidateResourceBundleV1 {
  readonly manifest: CandidateResourceManifestV1;
}

export interface PreparedCandidateResourceStoreMetricsV1 {
  readonly hashes: number;
  readonly ownershipCopies: number;
  readonly uniqueDigests: number;
  readonly disposals: number;
  readonly releasedBodies: number;
  readonly disposed: boolean;
}

interface StoreRecord {
  readonly bodies: Map<CandidateResourceDigestV1, ArrayBuffer>;
  hashes: number;
  ownershipCopies: number;
  disposals: number;
  releasedBodies: number;
  disposed: boolean;
}

interface BundleRecord {
  readonly store: PreparedCandidateResourceStoreV1;
  readonly manifest: CandidateResourceManifestV1;
}

export type PreparedCandidateDigestVerifierV1 = (
  body: ArrayBuffer,
) => Promise<CandidateResourceDigestV1>;

const stores = new WeakMap<PreparedCandidateResourceStoreV1, StoreRecord>();
const bundles = new WeakMap<PreparedCandidateResourceBundleV1, BundleRecord>();

function requireStore(store: PreparedCandidateResourceStoreV1): StoreRecord {
  const record = stores.get(store);
  if (record === undefined || record.disposed) {
    throw new Error('Prepared candidate resources have been disposed');
  }
  return record;
}

function requireBundle(
  bundle: PreparedCandidateResourceBundleV1,
): BundleRecord {
  const record = bundles.get(bundle);
  if (record === undefined) {
    throw new Error('Prepared candidate resources have been disposed');
  }
  requireStore(record.store);
  return record;
}

export function createPreparedCandidateResourceStore(): PreparedCandidateResourceStoreV1 {
  const store = Object.freeze({}) as PreparedCandidateResourceStoreV1;
  stores.set(store, {
    bodies: new Map(),
    hashes: 0,
    ownershipCopies: 0,
    disposals: 0,
    releasedBodies: 0,
    disposed: false,
  });
  return store;
}

/**
 * Copy and verify one resident body into the run authority. Existing digests are a no-op.
 * Callers single-flight resolution; this boundary owns the only defensive binary copy.
 */
export function adoptPreparedCandidateResourceBody(
  store: PreparedCandidateResourceStoreV1,
  descriptor: CandidateResourceManifestV1['blobs'][number],
  resident: Readonly<{
    digest: CandidateResourceDigestV1;
    buffer: ArrayBuffer;
  }>,
): boolean {
  const record = requireStore(store);
  if (record.bodies.has(descriptor.digest)) return false;
  if (
    resident.digest !== descriptor.digest ||
    resident.buffer.byteLength !== descriptor.byteLength
  ) {
    throw new Error(
      `Prepared body ${descriptor.digest} does not match its descriptor`,
    );
  }
  const owned = resident.buffer.slice(0);
  record.ownershipCopies += 1;
  const actualDigest = `sha256:${sha256Bytes(new Uint8Array(owned))}`;
  record.hashes += 1;
  if (actualDigest !== descriptor.digest) {
    throw new Error(
      `Prepared body ${descriptor.digest} does not match its digest`,
    );
  }
  record.bodies.set(descriptor.digest, owned);
  return true;
}

async function webCryptoDigest(
  body: ArrayBuffer,
): Promise<CandidateResourceDigestV1> {
  const digest = await crypto.subtle.digest('SHA-256', body);
  return `sha256:${[...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')}`;
}

function waitForVerification(
  work: Promise<CandidateResourceDigestV1>,
  signal: AbortSignal,
): Promise<CandidateResourceDigestV1> {
  if (signal.aborted) return Promise.reject(new Error('Verification aborted'));
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      callback();
    };
    const onAbort = () =>
      finish(() => reject(new Error('Verification aborted')));
    signal.addEventListener('abort', onAbort, { once: true });
    void work.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
  });
}

/** Async verification path used at cancellable candidate-preparation boundaries. */
export async function adoptPreparedCandidateResourceBodyAsync(
  store: PreparedCandidateResourceStoreV1,
  descriptor: CandidateResourceManifestV1['blobs'][number],
  resident: Readonly<{
    digest: CandidateResourceDigestV1;
    buffer: ArrayBuffer;
  }>,
  options: Readonly<{
    signal: AbortSignal;
    verifyDigest?: PreparedCandidateDigestVerifierV1;
  }>,
): Promise<boolean> {
  const record = requireStore(store);
  if (record.bodies.has(descriptor.digest)) return false;
  if (
    resident.digest !== descriptor.digest ||
    resident.buffer.byteLength !== descriptor.byteLength
  ) {
    throw new Error('Prepared body does not match its descriptor');
  }
  if (options.signal.aborted) throw new Error('Verification aborted');
  const owned = resident.buffer.slice(0);
  record.ownershipCopies += 1;
  const actualDigest = await waitForVerification(
    (options.verifyDigest ?? webCryptoDigest)(owned),
    options.signal,
  );
  if (record.disposed) {
    throw new Error('Prepared candidate resources are unavailable');
  }
  if (options.signal.aborted) throw new Error('Verification aborted');
  record.hashes += 1;
  if (actualDigest !== descriptor.digest) {
    throw new Error('Prepared body does not match its digest');
  }
  if (record.bodies.has(descriptor.digest)) return false;
  record.bodies.set(descriptor.digest, owned);
  return true;
}

export function createPreparedCandidateResourceBundle(input: {
  readonly manifest: unknown;
  readonly store: PreparedCandidateResourceStoreV1;
}): PreparedCandidateResourceBundleV1 {
  const manifest = decodeCandidateResourceManifest(input.manifest);
  const record = requireStore(input.store);
  for (const descriptor of manifest.blobs) {
    const body = record.bodies.get(descriptor.digest);
    if (body === undefined || body.byteLength !== descriptor.byteLength) {
      throw new Error(
        `Prepared body ${descriptor.digest} does not match its descriptor`,
      );
    }
  }
  const bundle = {} as PreparedCandidateResourceBundleV1;
  Object.defineProperty(bundle, 'manifest', {
    enumerable: true,
    get: (): CandidateResourceManifestV1 => requireBundle(bundle).manifest,
  });
  Object.freeze(bundle);
  bundles.set(bundle, { store: input.store, manifest });
  return bundle;
}

export function disposePreparedCandidateResourceBundle(
  bundle: PreparedCandidateResourceBundleV1,
): void {
  bundles.delete(bundle);
}

export function disposePreparedCandidateResourceStore(
  store: PreparedCandidateResourceStoreV1,
): void {
  const record = stores.get(store);
  if (record === undefined || record.disposed) return;
  record.disposals += 1;
  record.releasedBodies += record.bodies.size;
  record.disposed = true;
  record.bodies.clear();
}

export function inspectPreparedCandidateResourceStore(
  store: PreparedCandidateResourceStoreV1,
): PreparedCandidateResourceStoreMetricsV1 {
  const record = stores.get(store);
  if (record === undefined) {
    throw new Error('Prepared candidate resources are unavailable');
  }
  return Object.freeze({
    hashes: record.hashes,
    ownershipCopies: record.ownershipCopies,
    uniqueDigests: record.bodies.size,
    disposals: record.disposals,
    releasedBodies: record.releasedBodies,
    disposed: record.disposed,
  });
}

export function isPreparedCandidateResourceBundle(
  value: unknown,
): value is PreparedCandidateResourceBundleV1 {
  if (
    value === null ||
    (typeof value !== 'object' && typeof value !== 'function')
  ) {
    return false;
  }
  const record = bundles.get(value as PreparedCandidateResourceBundleV1);
  return record !== undefined && stores.get(record.store)?.disposed === false;
}

/** @internal Synchronous borrowed access; deliberately absent from the package barrel. */
export function withPreparedCandidateResourceBody<T>(
  bundle: PreparedCandidateResourceBundleV1,
  digest: CandidateResourceDigestV1,
  visit: (body: ArrayBuffer) => T,
): T {
  const { store } = requireBundle(bundle);
  const body = requireStore(store).bodies.get(digest);
  if (body === undefined)
    throw new Error(`Prepared body ${digest} is unavailable`);
  return visit(body);
}
