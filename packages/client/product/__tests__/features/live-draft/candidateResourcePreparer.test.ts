import { createCandidateResourceManifest } from '@repo/engine/serialization';
import { sha256Bytes } from '@repo/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CandidateResourcePreparationError,
  createCandidateResourcePreparer,
} from '@/features/live-draft/candidateResourcePreparer';

const upright = new Uint8Array([0, 1, 0, 0, 11]);
const italic = new Uint8Array([79, 84, 84, 79, 12, 13]);
const digest = (bytes: Uint8Array): `sha256:${string}` =>
  `sha256:${sha256Bytes(bytes)}`;
const UPRIGHT_DIGEST = digest(upright);
const ITALIC_DIGEST = digest(italic);
const MISSING_DIGEST = `sha256:${'f'.repeat(64)}` as const;

function manifest() {
  return createCandidateResourceManifest({
    schemaVersion: 1,
    blobs: [
      {
        digest: UPRIGHT_DIGEST,
        byteLength: upright.byteLength,
        mediaType: 'font/ttf',
      },
      {
        digest: ITALIC_DIGEST,
        byteLength: italic.byteLength,
        mediaType: 'font/ttf',
      },
    ],
    fonts: [400, 700].flatMap((weight) =>
      (['normal', 'italic'] as const).map((style) => ({
        id: `inter-${weight}-${style}`,
        family: 'Inter',
        weight,
        style,
        axes: { wght: weight },
        blobDigest: style === 'italic' ? ITALIC_DIGEST : UPRIGHT_DIGEST,
      })),
    ),
    images: [],
    tokenSets: [],
    tokenSetOrder: [],
    tokenSetStatuses: {},
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
}

describe('candidate resource preparer', () => {
  afterEach(() => vi.restoreAllMocks());

  it('resolves and verifies each authoritative digest once, then reuses one context', async () => {
    const originalArrayFrom = Array.from;
    const arrayFrom = vi.spyOn(Array, 'from').mockImplementation(((
      value: Iterable<unknown> | ArrayLike<unknown>,
      ...rest: unknown[]
    ) => {
      if (value instanceof Uint8Array) {
        throw new Error('binary body entered canonical JSON');
      }
      return Reflect.apply(originalArrayFrom, Array, [value, ...rest]);
    }) as typeof Array.from);
    const ensureResident = vi.fn(async () => {});
    const findByDigest = vi.fn((value: string) => {
      if (value === UPRIGHT_DIGEST)
        return { digest: UPRIGHT_DIGEST, buffer: upright.buffer };
      if (value === ITALIC_DIGEST)
        return { digest: ITALIC_DIGEST, buffer: italic.buffer };
      return null;
    });
    const preparer = createCandidateResourcePreparer({
      ensureResident,
      findByDigest,
    });

    const controller = new AbortController();
    const prepared = await preparer.prepare(manifest(), {
      page: { sceneGraph: {} } as never,
      signal: controller.signal,
    });
    const snapshot = { schemaVersion: 4, nodes: [], rootIds: [] };
    const first = prepared.materialize(snapshot);
    const second = prepared.materialize(snapshot);

    expect(ensureResident).toHaveBeenCalledOnce();
    expect(findByDigest.mock.calls.map(([value]) => value)).toEqual([
      UPRIGHT_DIGEST,
      ITALIC_DIGEST,
    ]);
    expect(second).toBe(first);
    expect(first.resources.manifest.fonts).toHaveLength(4);
    expect(prepared.metrics()).toEqual({
      residencyLoads: 1,
      resolutions: 2,
      hashes: 2,
      ownershipCopies: 2,
      uniqueDigests: 2,
    });
    expect(arrayFrom).not.toHaveBeenCalledWith(expect.any(Uint8Array));
    prepared.dispose();
    expect(() => prepared.materialize(snapshot)).toThrow(
      expect.objectContaining({ code: 'disposed' }),
    );
    expect(() => first.resources.manifest).toThrow(/disposed/);
  });

  it('reports invalid, unavailable, mismatched, and cancelled preparation as typed failures', async () => {
    const page = { sceneGraph: {} } as never;
    const invalid = createCandidateResourcePreparer({
      ensureResident: async () => {},
      findByDigest: () => null,
    });
    await expect(
      invalid.prepare(
        { ...manifest(), bytes: [1] },
        { page, signal: new AbortController().signal },
      ),
    ).rejects.toEqual(expect.objectContaining({ code: 'invalid-manifest' }));

    const unavailable = createCandidateResourcePreparer({
      ensureResident: async () => {},
      findByDigest: () => null,
    });
    await expect(
      unavailable.prepare(manifest(), {
        page,
        signal: new AbortController().signal,
      }),
    ).rejects.toEqual(expect.objectContaining({ code: 'unavailable' }));

    const mismatched = createCandidateResourcePreparer({
      ensureResident: async () => {},
      findByDigest: () => ({
        digest: `sha256:${'f'.repeat(64)}`,
        buffer: upright.buffer,
      }),
    });
    await expect(
      mismatched.prepare(manifest(), {
        page,
        signal: new AbortController().signal,
      }),
    ).rejects.toEqual(expect.objectContaining({ code: 'corrupt' }));

    const sameLengthCorruption = upright.slice();
    sameLengthCorruption[0] ^= 0xff;
    const corrupted = createCandidateResourcePreparer({
      ensureResident: async () => {},
      findByDigest: (requested) => ({
        digest: requested,
        buffer:
          requested === UPRIGHT_DIGEST
            ? sameLengthCorruption.buffer
            : italic.buffer,
      }),
    });
    await expect(
      corrupted.prepare(manifest(), {
        page,
        signal: new AbortController().signal,
      }),
    ).rejects.toEqual(expect.objectContaining({ code: 'corrupt' }));

    const controller = new AbortController();
    controller.abort();
    await expect(
      unavailable.prepare(manifest(), { page, signal: controller.signal }),
    ).rejects.toBeInstanceOf(CandidateResourcePreparationError);
    await expect(
      unavailable.prepare(manifest(), { page, signal: controller.signal }),
    ).rejects.toEqual(expect.objectContaining({ code: 'cancelled' }));
  });

  it('single-flights concurrent digests and releases a failed lease-free run for retry', async () => {
    let releaseResidency!: () => void;
    const residency = new Promise<void>((resolve) => {
      releaseResidency = resolve;
    });
    const ensureResident = vi.fn(() => residency);
    const findByDigest = vi.fn((value: string) =>
      value === UPRIGHT_DIGEST
        ? { digest: UPRIGHT_DIGEST, buffer: upright.buffer }
        : { digest: ITALIC_DIGEST, buffer: italic.buffer },
    );
    const preparer = createCandidateResourcePreparer({
      ensureResident,
      findByDigest,
    });
    const controller = new AbortController();
    const options = {
      page: { sceneGraph: {} } as never,
      signal: controller.signal,
    };

    const firstWork = preparer.prepare(manifest(), options);
    const secondWork = preparer.prepare(manifest(), options);
    releaseResidency();
    const [first, second] = await Promise.all([firstWork, secondWork]);

    expect(ensureResident).toHaveBeenCalledOnce();
    expect(findByDigest).toHaveBeenCalledTimes(2);
    expect(first.metrics()).toEqual({
      residencyLoads: 1,
      resolutions: 2,
      hashes: 2,
      ownershipCopies: 2,
      uniqueDigests: 2,
    });
    first.dispose();
    expect(
      second.materialize({ schemaVersion: 4, nodes: [], rootIds: [] }),
    ).toBeDefined();
    second.dispose();

    let available = false;
    const retryEnsureResident = vi.fn(async () => {});
    const retry = createCandidateResourcePreparer({
      ensureResident: retryEnsureResident,
      findByDigest: (value) => {
        if (!available) return null;
        return value === UPRIGHT_DIGEST
          ? { digest: UPRIGHT_DIGEST, buffer: upright.buffer }
          : { digest: ITALIC_DIGEST, buffer: italic.buffer };
      },
    });
    await expect(retry.prepare(manifest(), options)).rejects.toMatchObject({
      code: 'unavailable',
    });
    available = true;
    const recovered = await retry.prepare(manifest(), options);
    expect(retryEnsureResident).toHaveBeenCalledTimes(2);
    expect(recovered.metrics().resolutions).toBe(2);
    recovered.dispose();
  });

  it('does not tear down a run while a concurrent prepare can still acquire its first lease', async () => {
    let releaseResidency!: () => void;
    const residency = new Promise<void>((resolve) => {
      releaseResidency = resolve;
    });
    const preparer = createCandidateResourcePreparer({
      ensureResident: () => residency,
      findByDigest: (value) => {
        if (value === UPRIGHT_DIGEST)
          return { digest: UPRIGHT_DIGEST, buffer: upright.buffer };
        if (value === ITALIC_DIGEST)
          return { digest: ITALIC_DIGEST, buffer: italic.buffer };
        return null;
      },
    });
    const options = {
      page: { sceneGraph: {} } as never,
      signal: new AbortController().signal,
    };
    const unavailableManifest = {
      ...manifest(),
      blobs: [
        {
          digest: MISSING_DIGEST,
          byteLength: 1,
          mediaType: 'image/png',
        },
      ],
      fonts: [],
      images: [
        {
          id: 'missing-image',
          blobDigest: MISSING_DIGEST,
          mimeType: 'image/png',
          width: 1,
          height: 1,
        },
      ],
    };

    const successfulWork = preparer.prepare(manifest(), options);
    const failedWork = preparer.prepare(unavailableManifest, options);
    releaseResidency();

    await expect(failedWork).rejects.toMatchObject({ code: 'unavailable' });
    const successful = await successfulWork;
    expect(successful.metrics()).toEqual({
      residencyLoads: 1,
      resolutions: 3,
      hashes: 2,
      ownershipCopies: 2,
      uniqueDigests: 2,
    });
    successful.dispose();
  });
});
