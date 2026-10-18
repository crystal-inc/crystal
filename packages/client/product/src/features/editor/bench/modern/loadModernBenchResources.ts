import type { WorkspaceBinaryResourceBundle } from '@repo/workspace';
import photoUrl from '@/assets/img/sample-profile.jpg?url';
import backgroundUrl from '@/assets/img/bg.png?url';
import fontUrl from '@/assets/fonts/InterVariable.ttf?url';
import { modernBenchResourceBundle } from './modernBenchResources';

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
  return modernBenchResourceBundle({
    photo: photo!,
    background: background!,
    font: font!,
  });
}
