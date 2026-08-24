import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CANDIDATE_RESOURCE_MANIFEST_LIMITS,
  CandidateResourceManifestError,
  canonicalizeCandidateResourceManifest,
  createCandidateResourceManifest,
  decodeCandidateResourceManifest,
  hashCandidateResourceManifest,
} from '../../src/serialization';

const digest = (digit: string): `sha256:${string}` =>
  `sha256:${digit.repeat(64)}`;

const EXPECTED_LIMITS = {
  maxBlobs: 512,
  maxLogicalResources: 512,
  maxIndividualBodyBytes: 20 * 1024 * 1024,
  maxTotalUniqueBodyBytes: 64 * 1024 * 1024,
  maxLogicalReferencesPerBody: 128,
} as const;

const interManifest = () =>
  createCandidateResourceManifest({
    schemaVersion: 1,
    blobs: [
      {
        digest: digest('1'),
        byteLength: 862_936,
        mediaType: 'font/ttf',
      },
      {
        digest: digest('2'),
        byteLength: 894_460,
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

describe('CandidateResourceManifestV1', () => {
  const expectContract = (
    value: unknown,
    code: CandidateResourceManifestError['code'],
  ) => {
    expect(() => decodeCandidateResourceManifest(value)).toThrow(
      expect.objectContaining({ code }),
    );
  };

  it('publishes the preparation bounds as one policy', () => {
    expect(CANDIDATE_RESOURCE_MANIFEST_LIMITS).toMatchObject(EXPECTED_LIMITS);
  });

  it('represents four logical Inter uses with two physical descriptors and no bodies', () => {
    const manifest = interManifest();
    const wire = JSON.stringify(manifest);

    expect(manifest.fonts).toHaveLength(4);
    expect(manifest.blobs).toHaveLength(2);
    expect(new Set(manifest.fonts.map((font) => font.blobDigest))).toEqual(
      new Set(manifest.blobs.map((blob) => blob.digest)),
    );
    expect(wire).not.toMatch(/"bytes"|"body"|"base64"/i);
    expect(decodeCandidateResourceManifest(JSON.parse(wire))).toEqual(manifest);
  });

  it('rejects body-bearing and dangling descriptor shapes', () => {
    const manifest = interManifest();
    expectContract({ ...manifest, bytes: [1, 2, 3] }, 'invalid-manifest');
    expectContract(
      {
        ...manifest,
        fonts: [{ ...manifest.fonts[0], blobDigest: digest('f') }],
      },
      'missing-binary',
    );
  });

  it('reports every dangerous manifest bound through a stable contract code', () => {
    const base = interManifest();
    expectContract(
      {
        ...base,
        padding: Array.from({ length: 257 }, () => 'x'.repeat(16_384)),
      },
      'manifest-size-limit',
    );

    expectContract(
      {
        ...base,
        blobs: Array.from(
          { length: EXPECTED_LIMITS.maxBlobs + 1 },
          (_, index) => ({
            digest: `sha256:${index.toString(16).padStart(64, '0')}`,
            byteLength: 1,
            mediaType: 'image/png',
          }),
        ),
        fonts: [],
        images: [],
      },
      'resource-count-limit',
    );

    expectContract(
      {
        ...base,
        tokenSets: [
          {
            id: 'preallocation-pressure',
            values: Array.from(
              {
                length: CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxArrayEntries + 1,
              },
              () => null,
            ),
          },
        ],
      },
      'resource-count-limit',
    );

    expectContract(
      {
        ...base,
        blobs: [
          {
            digest: digest('a'),
            byteLength: EXPECTED_LIMITS.maxIndividualBodyBytes + 1,
            mediaType: 'image/png',
          },
        ],
        fonts: [],
        images: [
          {
            id: 'oversized',
            mimeType: 'image/png',
            width: 1,
            height: 1,
            blobDigest: digest('a'),
          },
        ],
      },
      'resource-size-limit',
    );

    const totalBlobs = Array.from({ length: 7 }, (_, index) => ({
      digest: `sha256:${(index + 1).toString(16).repeat(64)}`,
      byteLength: EXPECTED_LIMITS.maxIndividualBodyBytes,
      mediaType: 'image/png',
    })).sort((left, right) => left.digest.localeCompare(right.digest));
    expectContract(
      {
        ...base,
        blobs: totalBlobs,
        fonts: [],
        images: totalBlobs.map((blob, index) => ({
          id: `image-${index}`,
          mimeType: 'image/png',
          width: 1,
          height: 1,
          blobDigest: blob.digest,
        })),
      },
      'resource-total-limit',
    );

    const shared = digest('a');
    expectContract(
      {
        ...base,
        blobs: [{ digest: shared, byteLength: 1, mediaType: 'image/png' }],
        fonts: [],
        images: Array.from(
          {
            length: EXPECTED_LIMITS.maxLogicalReferencesPerBody + 1,
          },
          (_, index) => ({
            id: `shared-${index.toString().padStart(3, '0')}`,
            mimeType: 'image/png',
            width: 1,
            height: 1,
            blobDigest: shared,
          }),
        ),
      },
      'resource-reference-limit',
    );

    expectContract(
      {
        ...base,
        blobs: [],
        fonts: Array.from({ length: 128 }, (_, index) => ({
          id: `font-${index.toString().padStart(3, '0')}`,
          family: 'Inter',
          weight: 400,
          style: 'normal',
          axes: { wght: 400 },
          blobDigest: digest('a'),
        })),
        images: Array.from({ length: 385 }, (_, index) => ({
          id: `image-${index.toString().padStart(3, '0')}`,
          mimeType: 'image/png',
          width: 1,
          height: 1,
          blobDigest: digest('a'),
        })),
      },
      'resource-count-limit',
    );
  });

  it('rejects unsupported media, missing bodies, conflicting descriptors, and dishonest font metadata distinctly', () => {
    const base = interManifest();
    expectContract(
      {
        ...base,
        blobs: [
          {
            ...base.blobs[0],
            mediaType: 'application/octet-stream',
          },
          base.blobs[1],
        ],
      },
      'unsupported-media-type',
    );
    expectContract(
      {
        ...base,
        blobs: base.blobs.slice(1),
      },
      'missing-binary',
    );
    expectContract(
      {
        ...base,
        blobs: [
          base.blobs[0],
          base.blobs[1],
          { ...base.blobs[0], byteLength: 1 },
        ],
        fonts: base.fonts.filter(({ style }) => style === 'normal'),
      },
      'resource-metadata-mismatch',
    );
    expectContract(
      {
        ...base,
        fonts: base.fonts.map((font, index) =>
          index === 0 ? { ...font, axes: { wght: font.weight + 1 } } : font,
        ),
      },
      'resource-metadata-mismatch',
    );
    for (const dishonest of [
      { ...base.fonts[0], weight: 0 },
      { ...base.fonts[0], style: 'oblique' },
      { ...base.fonts[0], axes: { wdth: 100 } },
    ]) {
      expectContract(
        { ...base, fonts: [dishonest, ...base.fonts.slice(1)] },
        'resource-metadata-mismatch',
      );
    }
    expectContract(
      {
        ...base,
        blobs: [
          ...base.blobs,
          {
            digest: digest('3'),
            byteLength: 1,
            mediaType: 'font/ttf',
          },
        ].sort((left, right) => left.digest.localeCompare(right.digest)),
        fonts: [
          ...base.fonts,
          {
            ...base.fonts[0],
            id: 'conflicting-face',
            blobDigest: digest('3'),
          },
        ].sort((left, right) => left.id.localeCompare(right.id)),
      },
      'resource-metadata-mismatch',
    );
  });

  it('binds each logical face to its supported variable weight and physical style body', () => {
    const manifest = interManifest();
    expect(
      manifest.fonts.map(({ weight, style, axes, blobDigest }) => ({
        weight,
        style,
        axes,
        blobDigest,
      })),
    ).toEqual([
      {
        weight: 400,
        style: 'italic',
        axes: { wght: 400 },
        blobDigest: digest('2'),
      },
      {
        weight: 400,
        style: 'normal',
        axes: { wght: 400 },
        blobDigest: digest('1'),
      },
      {
        weight: 700,
        style: 'italic',
        axes: { wght: 700 },
        blobDigest: digest('2'),
      },
      {
        weight: 700,
        style: 'normal',
        axes: { wght: 700 },
        blobDigest: digest('1'),
      },
    ]);
  });

  it('preserves JSON round-trip, canonical idempotence, and hash determinism', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/),
            weight: fc.integer({ min: 1, max: 1000 }),
            italic: fc.boolean(),
          }),
          { maxLength: 12 },
        ),
        (logicalFonts) => {
          const unique = [
            ...new Map(logicalFonts.map((font) => [font.id, font])).values(),
          ];
          const manifest = createCandidateResourceManifest({
            schemaVersion: 1,
            blobs:
              unique.length === 0
                ? []
                : [
                    {
                      digest: digest('a'),
                      byteLength: 17,
                      mediaType: 'font/ttf',
                    },
                  ],
            fonts: unique.map((font) => ({
              id: font.id,
              family: 'Inter',
              weight: font.weight,
              style: font.italic ? 'italic' : 'normal',
              axes: { wght: font.weight },
              blobDigest: digest('a'),
            })),
            images: [],
            tokenSets: [],
            tokenSetOrder: [],
            tokenSetStatuses: {},
            themes: [],
            themeGroups: [],
            activeThemes: [],
          });
          const json = canonicalizeCandidateResourceManifest(manifest);
          const roundTripped = decodeCandidateResourceManifest(
            JSON.parse(json),
          );

          expect(roundTripped).toEqual(manifest);
          expect(canonicalizeCandidateResourceManifest(roundTripped)).toBe(
            json,
          );
          expect(hashCandidateResourceManifest(roundTripped)).toBe(
            hashCandidateResourceManifest(manifest),
          );
        },
      ),
    );
  });
});
