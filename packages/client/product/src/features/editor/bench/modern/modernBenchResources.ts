import { computeImageHash } from '@repo/shared';
import type { WorkspaceBinaryResourceBundle } from '@repo/workspace';

/** The fixed bytes the modern scenes reference, however they were loaded. */
export interface ModernBenchAssetBytes {
  photo: Uint8Array;
  background: Uint8Array;
  font: Uint8Array;
}

export function modernBenchResourceBundle(
  bytes: ModernBenchAssetBytes,
): WorkspaceBinaryResourceBundle {
  return {
    images: [bytes.photo, bytes.background].map((image) => ({
      id: computeImageHash(image),
      bytes: image,
    })),
    fonts: [
      {
        id: 'modern-inter-400',
        family: 'Inter',
        weight: 400,
        italic: false,
        bytes: bytes.font,
      },
    ],
  };
}
