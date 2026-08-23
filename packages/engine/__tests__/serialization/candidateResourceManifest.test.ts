import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  canonicalizeCandidateResourceManifest,
  createCandidateResourceManifest,
  decodeCandidateResourceManifest,
  hashCandidateResourceManifest,
} from '../../src/serialization';

const digest = (digit: string): `sha256:${string}` =>
  `sha256:${digit.repeat(64)}`;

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
    expect(() =>
      decodeCandidateResourceManifest({ ...manifest, bytes: [1, 2, 3] }),
    ).toThrow(/unknown field "bytes"/);
    expect(() =>
      decodeCandidateResourceManifest({
        ...manifest,
        fonts: [{ ...manifest.fonts[0], blobDigest: digest('f') }],
      }),
    ).toThrow(/missing blob/);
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
