import { fc, it } from '@fast-check/vitest';
import { describe, expect, vi } from 'vitest';
import { createCandidateResourceManifest } from '@repo/engine/serialization';
import { sha256Bytes } from '@repo/shared';
import { createCandidateResourcePreparer } from '@/features/live-draft/candidateResourcePreparer';

const bodies = [
  new Uint8Array([0, 1, 0, 0, 21]),
  new Uint8Array([79, 84, 84, 79, 22]),
] as const;
const digests = bodies.map((bytes) => `sha256:${sha256Bytes(bytes)}` as const);

function manifestFor(selected: readonly boolean[]) {
  const indexes = selected.flatMap((included, index) =>
    included ? [index] : [],
  );
  return createCandidateResourceManifest({
    schemaVersion: 1,
    blobs: indexes.map((index) => ({
      digest: digests[index]!,
      byteLength: bodies[index]!.byteLength,
      mediaType: 'font/ttf',
    })),
    fonts: indexes.map((index) => ({
      id: `face-${index}`,
      family: 'Inter',
      weight: index === 0 ? 400 : 700,
      style: index === 0 ? ('normal' as const) : ('italic' as const),
      axes: { wght: index === 0 ? 400 : 700 },
      blobDigest: digests[index]!,
    })),
    images: [],
    tokenSets: [],
    tokenSetOrder: [],
    tokenSetStatuses: {},
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
}

describe('candidate resource run properties', () => {
  it.prop(
    [
      fc.array(fc.tuple(fc.boolean(), fc.boolean()), {
        minLength: 1,
        maxLength: 24,
      }),
    ],
    { numRuns: 60 },
  )(
    'cost is proportional to unique digests across a revision sequence',
    async (sequence) => {
      const ensureResident = vi.fn(async () => {});
      const findByDigest = vi.fn((digest: string) => {
        const index = digests.indexOf(digest as (typeof digests)[number]);
        return index < 0
          ? null
          : { digest: digests[index]!, buffer: bodies[index]!.buffer };
      });
      const preparer = createCandidateResourcePreparer({
        ensureResident,
        findByDigest,
        findCanonicalDigest: (_family, _weight, italic) =>
          digests[italic ? 1 : 0]!,
        subscribeCanonicalRegistrations: () => () => {},
      });
      const controller = new AbortController();
      const unique = new Set<number>();
      let retained: Awaited<ReturnType<typeof preparer.prepare>> | null = null;

      for (const selected of sequence) {
        selected.forEach((included, index) => {
          if (included) unique.add(index);
        });
        const next = await preparer.prepare(manifestFor(selected), {
          page: { sceneGraph: {} } as never,
          signal: controller.signal,
        });
        retained?.dispose();
        retained = next;
      }

      const metrics = retained!.metrics();
      expect(findByDigest).toHaveBeenCalledTimes(unique.size);
      expect(metrics.resolutions).toBe(unique.size);
      expect(metrics.hashes).toBe(unique.size);
      expect(metrics.ownershipCopies).toBe(unique.size);
      expect(metrics.uniqueDigests).toBe(unique.size);
      expect(ensureResident).toHaveBeenCalledTimes(unique.size === 0 ? 0 : 1);
      retained!.dispose();
    },
  );
});
