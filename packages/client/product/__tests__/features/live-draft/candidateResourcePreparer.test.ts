import { createCandidateResourceManifest } from '@repo/engine/serialization';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CandidateResourcePreparationError,
  createCandidateResourcePreparer,
} from '@/features/live-draft/candidateResourcePreparer';

const digest = (digit: string): `sha256:${string}` =>
  `sha256:${digit.repeat(64)}`;
const upright = new Uint8Array([0, 1, 0, 0, 11]);
const italic = new Uint8Array([79, 84, 84, 79, 12, 13]);

function manifest() {
  return createCandidateResourceManifest({
    schemaVersion: 1,
    blobs: [
      {
        digest: digest('1'),
        byteLength: upright.byteLength,
        mediaType: 'font/ttf',
      },
      {
        digest: digest('2'),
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
        blobDigest: style === 'italic' ? digest('2') : digest('1'),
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
      if (value === digest('1'))
        return { digest: digest('1'), buffer: upright.buffer };
      if (value === digest('2'))
        return { digest: digest('2'), buffer: italic.buffer };
      return null;
    });
    const preparer = createCandidateResourcePreparer({
      ensureResident,
      findByDigest,
    });

    const prepared = await preparer.prepare(manifest(), {
      page: { sceneGraph: {} } as never,
      signal: new AbortController().signal,
    });
    const snapshot = { schemaVersion: 4, nodes: [], rootIds: [] };
    const first = prepared.materialize(snapshot);
    const second = prepared.materialize(snapshot);

    expect(ensureResident).toHaveBeenCalledOnce();
    expect(findByDigest.mock.calls.map(([value]) => value)).toEqual([
      digest('1'),
      digest('2'),
    ]);
    expect(second).toBe(first);
    expect(first.resources.manifest.fonts).toHaveLength(4);
    expect(arrayFrom).not.toHaveBeenCalledWith(expect.any(Uint8Array));
    prepared.dispose();
    expect(() => prepared.materialize(snapshot)).toThrow(
      expect.objectContaining({ code: 'disposed' }),
    );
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
      findByDigest: () => ({ digest: digest('f'), buffer: upright.buffer }),
    });
    await expect(
      mismatched.prepare(manifest(), {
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
});
