import { computeImageHash } from '@repo/shared';
import type { WorkspaceBinaryResourceBundle } from '@repo/workspace';
import photoUrl from '@/assets/img/sample-profile.jpg?url';
import backgroundUrl from '@/assets/img/bg.png?url';
import fontUrl from '@/assets/fonts/InterVariable.ttf?url';

/** Bundled bytes only: no remote image service, authentication, or random URLs. */
export async function loadModernBenchResources(
  signal: AbortSignal,
): Promise<WorkspaceBinaryResourceBundle> {
  const [photo, background, font] = await Promise.all(
    [photoUrl, backgroundUrl, fontUrl].map(async (url) => {
      const response = await fetch(url, { signal });
      if (!response.ok)
        throw new Error(`Benchmark asset failed to load (${response.status})`);
      return new Uint8Array(await response.arrayBuffer());
    }),
  );
  return {
    images: [photo!, background!].map((bytes) => ({
      id: computeImageHash(bytes),
      bytes,
    })),
    fonts: [
      {
        id: 'modern-inter-400',
        family: 'Inter',
        weight: 400,
        italic: false,
        bytes: font!,
      },
    ],
  };
}
