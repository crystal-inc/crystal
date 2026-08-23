import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CANDIDATE_RESOURCE_MANIFEST_LIMITS,
  CandidateResourceManifestError,
  decodeCandidateResourceManifest,
} from '../../../src/serialization';

const digest = (digit: string): `sha256:${string}` =>
  `sha256:${digit.repeat(64)}`;

const metadata = {
  schemaVersion: 1 as const,
  tokenSets: [],
  tokenSetOrder: [],
  tokenSetStatuses: {},
  themes: [],
  themeGroups: [],
  activeThemes: [],
};

describe('candidate resource manifest invariants', () => {
  it('accepts every bounded logical fan-out and rejects the first value above it', () => {
    fc.assert(
      fc.property(
        fc.integer({
          min: 0,
          max: CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxLogicalReferencesPerBody,
        }),
        (count) => {
          const shared = digest('a');
          const parsed = decodeCandidateResourceManifest({
            ...metadata,
            blobs:
              count === 0
                ? []
                : [
                    {
                      digest: shared,
                      byteLength: 1,
                      mediaType: 'image/png',
                    },
                  ],
            fonts: [],
            images: Array.from({ length: count }, (_, index) => ({
              id: `image-${index.toString().padStart(3, '0')}`,
              mimeType: 'image/png',
              width: 1,
              height: 1,
              blobDigest: shared,
            })),
          });
          expect(parsed.images).toHaveLength(count);
        },
      ),
    );

    fc.assert(
      fc.property(fc.integer({ min: 1, max: 32 }), (extra) => {
        const shared = digest('a');
        const count =
          CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxLogicalReferencesPerBody +
          extra;
        expect(() =>
          decodeCandidateResourceManifest({
            ...metadata,
            blobs: [{ digest: shared, byteLength: 1, mediaType: 'image/png' }],
            fonts: [],
            images: Array.from({ length: count }, (_, index) => ({
              id: `image-${index.toString().padStart(3, '0')}`,
              mimeType: 'image/png',
              width: 1,
              height: 1,
              blobDigest: shared,
            })),
          }),
        ).toThrow(
          expect.objectContaining({ code: 'resource-reference-limit' }),
        );
      }),
    );
  });

  it('rejects non-JSON inputs and conflicting descriptor metadata with stable errors', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 128 }), (body) => {
        expect(() => decodeCandidateResourceManifest(body)).toThrow(
          expect.objectContaining({ code: 'invalid-manifest' }),
        );
      }),
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1024 }),
        fc.integer({ min: 1, max: 1024 }),
        (firstLength, secondLength) => {
          fc.pre(firstLength !== secondLength);
          const shared = digest('b');
          expect(() =>
            decodeCandidateResourceManifest({
              ...metadata,
              blobs: [
                {
                  digest: shared,
                  byteLength: firstLength,
                  mediaType: 'image/png',
                },
                {
                  digest: shared,
                  byteLength: secondLength,
                  mediaType: 'image/png',
                },
              ],
              fonts: [],
              images: [],
            }),
          ).toThrow(
            expect.objectContaining({
              code: 'resource-metadata-mismatch',
            } satisfies Partial<CandidateResourceManifestError>),
          );
        },
      ),
    );
  });
});
