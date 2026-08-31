import {
  createCandidateResourceManifest,
  type CandidateResourceDigestV1,
} from '@repo/engine/serialization';
import { sha256Bytes } from '@repo/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CandidateResourcePreparationError,
  createCandidateResourcePreparer,
  type CandidateResourceSourceV1,
} from '@/features/canvas-work/candidateResourcePreparer';

const upright = new Uint8Array([0, 1, 0, 0, 11]);
const italic = new Uint8Array([79, 84, 84, 79, 12, 13]);
const digest = (bytes: Uint8Array): `sha256:${string}` =>
  `sha256:${sha256Bytes(bytes)}`;
const UPRIGHT_DIGEST = digest(upright);
const ITALIC_DIGEST = digest(italic);
const MISSING_DIGEST = `sha256:${'f'.repeat(64)}` as const;

function canonicalFontAuthority(initial = manifest().fonts) {
  const bindings = new Map(
    initial.map((font) => [
      `${font.family}|${font.weight}|${font.style}`,
      font.blobDigest,
    ]),
  );
  const listeners = new Set<
    (entry: {
      family: string;
      weight: number;
      italic: boolean;
      digest: `sha256:${string}`;
    }) => void
  >();
  const subscribeCanonicalRegistrations = vi.fn((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  });
  return {
    findCanonicalDigest: (family: string, weight: number, italic: boolean) =>
      bindings.get(`${family}|${weight}|${italic ? 'italic' : 'normal'}`) ??
      null,
    subscribeCanonicalRegistrations,
    register(
      family: string,
      weight: number,
      italic: boolean,
      nextDigest: `sha256:${string}`,
    ) {
      bindings.set(
        `${family}|${weight}|${italic ? 'italic' : 'normal'}`,
        nextDigest,
      );
      for (const listener of [...listeners]) {
        listener({ family, weight, italic, digest: nextDigest });
      }
    },
    listenerCount: () => listeners.size,
  };
}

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

function createTestPreparer(
  source: Pick<CandidateResourceSourceV1, 'ensureResident' | 'findByDigest'> &
    Partial<CandidateResourceSourceV1>,
  runtime?: Parameters<typeof createCandidateResourcePreparer>[1],
) {
  const authority = canonicalFontAuthority();
  return createCandidateResourcePreparer(
    {
      findCanonicalDigest: authority.findCanonicalDigest,
      subscribeCanonicalRegistrations:
        authority.subscribeCanonicalRegistrations,
      ...source,
    },
    runtime,
  );
}

function manualDeadlineScheduler() {
  const listeners = new Set<() => void>();
  return {
    schedule: vi.fn((_milliseconds: number, listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    elapse() {
      for (const listener of [...listeners]) listener();
    },
    pending: () => listeners.size,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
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
    const preparer = createTestPreparer({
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
      disposals: 0,
      releasedBodies: 0,
      disposed: false,
    });
    expect(arrayFrom).not.toHaveBeenCalledWith(expect.any(Uint8Array));
    prepared.dispose();
    expect(prepared.metrics()).toMatchObject({
      disposals: 1,
      releasedBodies: 2,
      disposed: true,
    });
    expect(() => prepared.materialize(snapshot)).toThrow(
      expect.objectContaining({ code: 'disposed' }),
    );
    expect(() => first.resources.manifest).toThrow(/disposed/);
  });

  it('reports invalid, unavailable, mismatched, and cancelled preparation as typed failures', async () => {
    const page = { sceneGraph: {} } as never;
    const invalid = createTestPreparer({
      ensureResident: async () => {},
      findByDigest: () => null,
    });
    await expect(
      invalid.prepare(
        { ...manifest(), bytes: [1] },
        { page, signal: new AbortController().signal },
      ),
    ).rejects.toEqual(expect.objectContaining({ code: 'invalid-manifest' }));

    const unavailable = createTestPreparer({
      ensureResident: async () => {},
      findByDigest: () => null,
    });
    await expect(
      unavailable.prepare(manifest(), {
        page,
        signal: new AbortController().signal,
      }),
    ).rejects.toEqual(expect.objectContaining({ code: 'missing-binary' }));

    const mismatched = createTestPreparer({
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
    ).rejects.toEqual(
      expect.objectContaining({ code: 'binary-digest-mismatch' }),
    );

    const wrongLength = createTestPreparer({
      ensureResident: async () => {},
      findByDigest: (requested) => ({
        digest: requested,
        buffer:
          requested === UPRIGHT_DIGEST
            ? new Uint8Array([...upright, 99]).buffer
            : italic.buffer,
      }),
    });
    await expect(
      wrongLength.prepare(manifest(), {
        page,
        signal: new AbortController().signal,
      }),
    ).rejects.toEqual(
      expect.objectContaining({ code: 'binary-length-mismatch' }),
    );

    const sameLengthCorruption = upright.slice();
    sameLengthCorruption[0] ^= 0xff;
    const corrupted = createTestPreparer({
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
    ).rejects.toEqual(
      expect.objectContaining({ code: 'binary-digest-mismatch' }),
    );

    const controller = new AbortController();
    controller.abort();
    await expect(
      unavailable.prepare(manifest(), { page, signal: controller.signal }),
    ).rejects.toBeInstanceOf(CandidateResourcePreparationError);
    await expect(
      unavailable.prepare(manifest(), { page, signal: controller.signal }),
    ).rejects.toEqual(expect.objectContaining({ code: 'cancelled' }));
  });

  it('bounds residency with a deterministic resolution deadline and never resolves the timed-out body late', async () => {
    const firstResidency = deferred<void>();
    const secondResidency = deferred<void>();
    const scheduler = manualDeadlineScheduler();
    const ensureResident = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(firstResidency.promise)
      .mockReturnValueOnce(secondResidency.promise);
    const findByDigest = vi.fn((value: CandidateResourceDigestV1) =>
      value === UPRIGHT_DIGEST
        ? { digest: value, buffer: upright.buffer }
        : { digest: value, buffer: italic.buffer },
    );
    const preparer = createTestPreparer(
      { ensureResident, findByDigest },
      {
        resolutionTimeoutMs: 50,
        deadlineScheduler: scheduler,
      },
    );
    const page = { sceneGraph: {} } as never;

    const timedOut = preparer.prepare(manifest(), {
      page,
      signal: new AbortController().signal,
    });
    await vi.waitFor(() => expect(scheduler.pending()).toBe(1));
    scheduler.elapse();
    await expect(timedOut).rejects.toMatchObject({
      code: 'resolution-timeout',
    });
    firstResidency.resolve(undefined);
    await Promise.resolve();
    expect(findByDigest).not.toHaveBeenCalled();

    const retried = preparer.prepare(manifest(), {
      page,
      signal: new AbortController().signal,
    });
    secondResidency.resolve(undefined);
    const prepared = await retried;
    expect(ensureResident).toHaveBeenCalledTimes(2);
    prepared.dispose();
  });

  it('detaches a timed-out run so the same caller signal can retry while an old empty lease exists', async () => {
    const firstResidency = deferred<void>();
    const secondResidency = deferred<void>();
    const scheduler = manualDeadlineScheduler();
    const ensureResident = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(firstResidency.promise)
      .mockReturnValueOnce(secondResidency.promise);
    const preparer = createTestPreparer(
      {
        ensureResident,
        findByDigest: (value) =>
          value === UPRIGHT_DIGEST
            ? { digest: value, buffer: upright.buffer }
            : { digest: value, buffer: italic.buffer },
      },
      { deadlineScheduler: scheduler },
    );
    const controller = new AbortController();
    const options = {
      page: { sceneGraph: {} } as never,
      signal: controller.signal,
    };
    const empty = await preparer.prepare(
      createCandidateResourceManifest({
        ...manifest(),
        blobs: [],
        fonts: [],
      }),
      options,
    );

    const timedOut = preparer.prepare(manifest(), options);
    await vi.waitFor(() => expect(scheduler.pending()).toBe(1));
    scheduler.elapse();
    await expect(timedOut).rejects.toMatchObject({
      code: 'resolution-timeout',
    });

    const retry = preparer.prepare(manifest(), options);
    secondResidency.resolve(undefined);
    const recovered = await retry;
    empty.dispose();
    const reused = await preparer.prepare(manifest(), options);

    expect(ensureResident).toHaveBeenCalledTimes(2);
    recovered.dispose();
    reused.dispose();
    firstResidency.resolve(undefined);
  });

  it('cancels pending residency and digest verification without publishing a body', async () => {
    const residency = deferred<void>();
    const residencyController = new AbortController();
    let observedSignal: AbortSignal | null = null;
    const resolving = createTestPreparer({
      ensureResident: async (_page, options) => {
        observedSignal = options.signal;
        await residency.promise;
      },
      findByDigest: (value) => ({ digest: value, buffer: upright.buffer }),
    });
    const pendingResolution = resolving.prepare(
      createCandidateResourceManifest({
        ...manifest(),
        blobs: [manifest().blobs[0]!],
        fonts: manifest().fonts.filter(({ style }) => style === 'normal'),
      }),
      {
        page: { sceneGraph: {} } as never,
        signal: residencyController.signal,
      },
    );
    await vi.waitFor(() => expect(observedSignal).not.toBeNull());
    residencyController.abort();
    await expect(pendingResolution).rejects.toMatchObject({
      code: 'cancelled',
    });
    expect(observedSignal!.aborted).toBe(true);
    residency.resolve(undefined);

    const digestWork = deferred<`sha256:${string}`>();
    const digestEntered = deferred<void>();
    const verificationController = new AbortController();
    const verifying = createTestPreparer(
      {
        ensureResident: async () => {},
        findByDigest: (value) => ({ digest: value, buffer: upright.buffer }),
      },
      {
        verifyDigest: async () => {
          digestEntered.resolve(undefined);
          return digestWork.promise;
        },
      },
    );
    const pendingVerification = verifying.prepare(
      createCandidateResourceManifest({
        ...manifest(),
        blobs: [manifest().blobs[0]!],
        fonts: manifest().fonts.filter(({ style }) => style === 'normal'),
      }),
      {
        page: { sceneGraph: {} } as never,
        signal: verificationController.signal,
      },
    );
    await digestEntered.promise;
    verificationController.abort();
    await expect(pendingVerification).rejects.toMatchObject({
      code: 'cancelled',
    });
    digestWork.resolve(UPRIGHT_DIGEST);
  });

  it('sanitizes resolver failures and evicts a rejected residency single-flight while an empty lease keeps the run alive', async () => {
    let attempt = 0;
    const ensureResident = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('secret process path /private/runtime');
      }
    });
    const preparer = createTestPreparer({
      ensureResident,
      findByDigest: (value) =>
        value === UPRIGHT_DIGEST
          ? { digest: value, buffer: upright.buffer }
          : { digest: value, buffer: italic.buffer },
    });
    const controller = new AbortController();
    const options = {
      page: { sceneGraph: {} } as never,
      signal: controller.signal,
    };
    const empty = await preparer.prepare(
      createCandidateResourceManifest({
        ...manifest(),
        blobs: [],
        fonts: [],
      }),
      options,
    );

    let failure!: CandidateResourcePreparationError;
    try {
      await preparer.prepare(manifest(), options);
    } catch (error) {
      failure = error as CandidateResourcePreparationError;
    }
    expect(failure).toMatchObject({ code: 'source-failed' });
    expect(failure.message).not.toContain('secret');
    expect(failure.cause).toBeUndefined();
    expect(`${failure.name}\n${failure.message}\n${failure.stack}`).not.toMatch(
      /secret|private\/runtime|0,1,0,0,11/,
    );

    const recovered = await preparer.prepare(manifest(), options);
    expect(ensureResident).toHaveBeenCalledTimes(2);
    recovered.dispose();
    empty.dispose();
  });

  it('attempts all run cleanup once when an authority unsubscriber throws', async () => {
    const authority = canonicalFontAuthority();
    const unsubscribe = vi.fn(() => {
      throw new Error('secret authority cleanup path');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const preparer = createCandidateResourcePreparer({
      ensureResident: async () => {},
      findByDigest: (value) =>
        value === UPRIGHT_DIGEST
          ? { digest: value, buffer: upright.buffer }
          : { digest: value, buffer: italic.buffer },
      findCanonicalDigest: authority.findCanonicalDigest,
      subscribeCanonicalRegistrations: () => unsubscribe,
    });
    const prepared = await preparer.prepare(manifest(), {
      page: { sceneGraph: {} } as never,
      signal: new AbortController().signal,
    });

    expect(() => prepared.dispose()).not.toThrow();
    expect(() => prepared.dispose()).not.toThrow();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(prepared.metrics()).toMatchObject({
      uniqueDigests: 0,
      disposals: 1,
      releasedBodies: 2,
      disposed: true,
    });
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls.flat().join('\n')).not.toContain('secret');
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
    const preparer = createTestPreparer({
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
      disposals: 0,
      releasedBodies: 0,
      disposed: false,
    });
    first.dispose();
    expect(
      second.materialize({ schemaVersion: 4, nodes: [], rootIds: [] }),
    ).toBeDefined();
    second.dispose();

    let available = false;
    const retryEnsureResident = vi.fn(async () => {});
    const retry = createTestPreparer({
      ensureResident: retryEnsureResident,
      findByDigest: (value) => {
        if (!available) return null;
        return value === UPRIGHT_DIGEST
          ? { digest: UPRIGHT_DIGEST, buffer: upright.buffer }
          : { digest: ITALIC_DIGEST, buffer: italic.buffer };
      },
    });
    await expect(retry.prepare(manifest(), options)).rejects.toMatchObject({
      code: 'missing-binary',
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
    const preparer = createTestPreparer({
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

    await expect(failedWork).rejects.toMatchObject({
      code: 'missing-binary',
    });
    const successful = await successfulWork;
    expect(successful.metrics()).toEqual({
      residencyLoads: 1,
      resolutions: 3,
      hashes: 2,
      ownershipCopies: 2,
      uniqueDigests: 2,
      disposals: 0,
      releasedBodies: 0,
      disposed: false,
    });
    successful.dispose();
  });

  it('pins canonical face identity until the last run lease is disposed', async () => {
    const authority = canonicalFontAuthority();
    const preparer = createTestPreparer({
      ensureResident: async () => {},
      findByDigest: (value) =>
        value === UPRIGHT_DIGEST
          ? { digest: value, buffer: upright.buffer }
          : { digest: value, buffer: italic.buffer },
      findCanonicalDigest: authority.findCanonicalDigest,
      subscribeCanonicalRegistrations:
        authority.subscribeCanonicalRegistrations,
    });
    const controller = new AbortController();
    const prepared = await preparer.prepare(manifest(), {
      page: { sceneGraph: {} } as never,
      signal: controller.signal,
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    prepared.subscribeInvalidated(() => {
      throw new Error('hostile invalidation subscriber');
    });
    const invalidated = vi.fn();
    prepared.subscribeInvalidated(invalidated);

    authority.register('Other', 400, false, MISSING_DIGEST);
    authority.register('Inter', 400, false, UPRIGHT_DIGEST);
    expect(invalidated).not.toHaveBeenCalled();
    expect(() =>
      prepared.materialize({ schemaVersion: 4, nodes: [], rootIds: [] }),
    ).not.toThrow();

    expect(() =>
      authority.register('Inter', 400, false, MISSING_DIGEST),
    ).not.toThrow();
    expect(invalidated).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    expect(() =>
      prepared.materialize({ schemaVersion: 4, nodes: [], rootIds: [] }),
    ).toThrow(expect.objectContaining({ code: 'resource-metadata-mismatch' }));
    expect(authority.listenerCount()).toBe(0);

    prepared.dispose();
    expect(authority.listenerCount()).toBe(0);
  });

  it('rejects a manifest whose tuple is not the active canonical face and cleans a failed run listener', async () => {
    const authority = canonicalFontAuthority();
    authority.register('Inter', 700, true, MISSING_DIGEST);
    const preparer = createTestPreparer({
      ensureResident: async () => {},
      findByDigest: (value) =>
        value === UPRIGHT_DIGEST
          ? { digest: value, buffer: upright.buffer }
          : { digest: value, buffer: italic.buffer },
      findCanonicalDigest: authority.findCanonicalDigest,
      subscribeCanonicalRegistrations:
        authority.subscribeCanonicalRegistrations,
    });

    await expect(
      preparer.prepare(manifest(), {
        page: { sceneGraph: {} } as never,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'resource-metadata-mismatch' });
    expect(authority.listenerCount()).toBe(0);
  });

  it('detaches a lease-free run when residency rejects, then creates a fresh retry run', async () => {
    const authority = canonicalFontAuthority();
    let attempt = 0;
    const ensureResident = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('registry load failed');
    });
    const preparer = createCandidateResourcePreparer({
      ensureResident,
      findByDigest: (value) =>
        value === UPRIGHT_DIGEST
          ? { digest: value, buffer: upright.buffer }
          : { digest: value, buffer: italic.buffer },
      findCanonicalDigest: authority.findCanonicalDigest,
      subscribeCanonicalRegistrations:
        authority.subscribeCanonicalRegistrations,
    });
    const options = {
      page: { sceneGraph: {} } as never,
      signal: new AbortController().signal,
    };

    await expect(preparer.prepare(manifest(), options)).rejects.toMatchObject({
      code: 'source-failed',
    });
    expect(authority.listenerCount()).toBe(0);
    const recovered = await preparer.prepare(manifest(), options);
    expect(ensureResident).toHaveBeenCalledTimes(2);
    expect(authority.listenerCount()).toBe(1);
    recovered.dispose();
    expect(authority.listenerCount()).toBe(0);
  });

  it('scopes canonical invalidation to prepared leases that use the rotated tuple', async () => {
    const authority = canonicalFontAuthority();
    const preparer = createCandidateResourcePreparer({
      ensureResident: async () => {},
      findByDigest: (value) =>
        value === UPRIGHT_DIGEST
          ? { digest: value, buffer: upright.buffer }
          : { digest: value, buffer: italic.buffer },
      findCanonicalDigest: authority.findCanonicalDigest,
      subscribeCanonicalRegistrations:
        authority.subscribeCanonicalRegistrations,
    });
    const full = manifest();
    const uprightOnly = createCandidateResourceManifest({
      ...full,
      blobs: full.blobs.filter(({ digest }) => digest === UPRIGHT_DIGEST),
      fonts: full.fonts.filter(
        ({ weight, style }) => weight === 400 && style === 'normal',
      ),
    });
    const italicOnly = createCandidateResourceManifest({
      ...full,
      blobs: full.blobs.filter(({ digest }) => digest === ITALIC_DIGEST),
      fonts: full.fonts.filter(
        ({ weight, style }) => weight === 700 && style === 'italic',
      ),
    });
    const options = {
      page: { sceneGraph: {} } as never,
      signal: new AbortController().signal,
    };
    const oldLease = await preparer.prepare(uprightOnly, options);
    const currentLease = await preparer.prepare(italicOnly, options);
    const oldInvalidated = vi.fn();
    const currentInvalidated = vi.fn();
    oldLease.subscribeInvalidated(oldInvalidated);
    currentLease.subscribeInvalidated(currentInvalidated);

    authority.register('Inter', 400, false, MISSING_DIGEST);
    expect(oldInvalidated).toHaveBeenCalledOnce();
    expect(currentInvalidated).not.toHaveBeenCalled();
    expect(() =>
      currentLease.materialize({ schemaVersion: 4, nodes: [], rootIds: [] }),
    ).not.toThrow();

    oldLease.dispose();
    currentLease.dispose();
    expect(authority.listenerCount()).toBe(0);
  });
});
