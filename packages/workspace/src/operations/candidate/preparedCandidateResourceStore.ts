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
}

interface StoreRecord {
  readonly bodies: Map<CandidateResourceDigestV1, ArrayBuffer>;
  hashes: number;
  ownershipCopies: number;
  disposed: boolean;
}

interface BundleRecord {
  readonly store: PreparedCandidateResourceStoreV1;
  readonly manifest: CandidateResourceManifestV1;
}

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
  record.disposed = true;
  record.bodies.clear();
  stores.delete(store);
}

export function inspectPreparedCandidateResourceStore(
  store: PreparedCandidateResourceStoreV1,
): PreparedCandidateResourceStoreMetricsV1 {
  const record = requireStore(store);
  return Object.freeze({
    hashes: record.hashes,
    ownershipCopies: record.ownershipCopies,
    uniqueDigests: record.bodies.size,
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
  return record !== undefined && stores.has(record.store);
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
