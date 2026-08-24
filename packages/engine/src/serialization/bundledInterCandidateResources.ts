import { createCandidateResourceManifest } from './candidateResourceManifest';

export const BUNDLED_INTER_UPRIGHT_DIGEST =
  'sha256:746431e950fd28d29b0189d708d4a5852a8458edb3184387eadcee9e5e34676c' as const;
export const BUNDLED_INTER_ITALIC_DIGEST =
  'sha256:8b9ca65b64ec4e43b50d7e0899e8c978c86fde5611f1a017a1334acff393dbd7' as const;

/** Shared wire authority for the bundled Inter faces measured by the server and resident client. */
export const BUNDLED_INTER_CANDIDATE_RESOURCE_MANIFEST =
  createCandidateResourceManifest({
    schemaVersion: 1,
    blobs: [
      {
        digest: BUNDLED_INTER_UPRIGHT_DIGEST,
        byteLength: 862_936,
        mediaType: 'font/ttf',
      },
      {
        digest: BUNDLED_INTER_ITALIC_DIGEST,
        byteLength: 894_460,
        mediaType: 'font/ttf',
      },
    ],
    fonts: [400, 700].flatMap((weight) =>
      (['normal', 'italic'] as const).map((style) => ({
        id: `frontier-dev-inter-${weight}-${style}`,
        family: 'Inter',
        weight,
        style,
        axes: { wght: weight },
        blobDigest:
          style === 'italic'
            ? BUNDLED_INTER_ITALIC_DIGEST
            : BUNDLED_INTER_UPRIGHT_DIGEST,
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
