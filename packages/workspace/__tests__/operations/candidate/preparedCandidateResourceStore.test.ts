import { createCandidateResourceManifest } from '@repo/engine/serialization';
import { sha256Bytes } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import {
  adoptPreparedCandidateResourceBody,
  adoptPreparedCandidateResourceBodyAsync,
  createPreparedCandidateResourceBundle,
  createPreparedCandidateResourceStore,
  disposePreparedCandidateResourceStore,
  inspectPreparedCandidateResourceStore,
} from '../../../src/operations/candidate/preparedCandidateResourceStore';

const bytes = new Uint8Array([0, 1, 0, 0, 7]);
const digest = `sha256:${sha256Bytes(bytes)}` as const;
const descriptor = {
  digest,
  byteLength: bytes.byteLength,
  mediaType: 'font/ttf',
} as const;
const manifest = createCandidateResourceManifest({
  schemaVersion: 1,
  blobs: [descriptor],
  fonts: [
    {
      id: 'inter-400-normal',
      family: 'Inter',
      weight: 400,
      style: 'normal',
      axes: { wght: 400 },
      blobDigest: digest,
    },
  ],
  images: [],
  tokenSets: [],
  tokenSetOrder: [],
  tokenSetStatuses: {},
  themes: [],
  themeGroups: [],
  activeThemes: [],
});

describe('prepared candidate resource store lifecycle', () => {
  it('releases every prepared body exactly once across repeated disposal', () => {
    const store = createPreparedCandidateResourceStore();
    adoptPreparedCandidateResourceBody(store, descriptor, {
      digest,
      buffer: bytes.buffer,
    });
    const bundle = createPreparedCandidateResourceBundle({ manifest, store });

    disposePreparedCandidateResourceStore(store);
    disposePreparedCandidateResourceStore(store);

    expect(inspectPreparedCandidateResourceStore(store)).toEqual({
      hashes: 1,
      ownershipCopies: 1,
      uniqueDigests: 0,
      disposals: 1,
      releasedBodies: 1,
      disposed: true,
    });
    expect(() => bundle.manifest).toThrow(/disposed/);
  });

  it('settles cancellation during verification without publishing a body', async () => {
    let release!: (value: typeof digest) => void;
    const verification = new Promise<typeof digest>((resolve) => {
      release = resolve;
    });
    const controller = new AbortController();
    const store = createPreparedCandidateResourceStore();
    const pending = adoptPreparedCandidateResourceBodyAsync(
      store,
      descriptor,
      { digest, buffer: bytes.buffer },
      {
        signal: controller.signal,
        verifyDigest: () => verification,
      },
    );

    controller.abort();
    await expect(pending).rejects.toThrow(/aborted/);
    release(digest);
    disposePreparedCandidateResourceStore(store);
    disposePreparedCandidateResourceStore(store);

    expect(inspectPreparedCandidateResourceStore(store)).toEqual({
      hashes: 0,
      ownershipCopies: 1,
      uniqueDigests: 0,
      disposals: 1,
      releasedBodies: 0,
      disposed: true,
    });
  });

  it('does not publish or mutate metrics when disposal wins verification', async () => {
    let release!: (value: typeof digest) => void;
    const verification = new Promise<typeof digest>((resolve) => {
      release = resolve;
    });
    const store = createPreparedCandidateResourceStore();
    const pending = adoptPreparedCandidateResourceBodyAsync(
      store,
      descriptor,
      { digest, buffer: bytes.buffer },
      {
        signal: new AbortController().signal,
        verifyDigest: () => verification,
      },
    );

    disposePreparedCandidateResourceStore(store);
    release(digest);

    await expect(pending).rejects.toThrow(/unavailable/);
    expect(inspectPreparedCandidateResourceStore(store)).toEqual({
      hashes: 0,
      ownershipCopies: 1,
      uniqueDigests: 0,
      disposals: 1,
      releasedBodies: 0,
      disposed: true,
    });
  });
});
