import type { CaptureHost } from '../capture-host';
import type { CaptureLimits } from '../capture-limits';
import { withinMs } from '../capture-deadline';
import { fetchAssetInPage } from '../in-page/fetch-asset';

const IMAGE_READ_WINDOW = 4;

export interface CaptureImageReader {
  read(url: string): Promise<string | null>;
  dispose(): void;
}

/**
 * One extraction's sequential consumer, with at most three upcoming image reads plus its
 * current read. Completed lookahead occupies a slot until consumed, so retained bodies are
 * bounded by four host-capped resources. No URL answer survives this extraction or is reused
 * between scroll states. Asset admission and ids stay with the consumer in source order.
 */
export function createCaptureImageReader(
  host: CaptureHost,
  limits: CaptureLimits,
  upcomingUrls: readonly string[],
  hasAssetBudget: () => boolean,
): CaptureImageReader {
  const urls = [...new Set(upcomingUrls)].filter(
    (url) => !url.startsWith('data:'),
  );
  const pending = new Map<string, Promise<string | null>>();
  const consumed = new Set<string>();
  let next = 0;
  let disposed = false;

  const load = async (url: string): Promise<string | null> => {
    const loaded = await withinMs(
      host.readLoadedAsset(url, 'Image'),
      limits.maxEvaluateMs,
      'read loaded image',
    ).catch(() => null);
    // A lookahead answer can arrive after its extraction has released the page.
    // Do not start a fallback page request for work that no longer has an owner.
    if (disposed) return null;
    if (loaded) return loaded;
    return withinMs(
      host.evaluate(fetchAssetInPage, {
        url,
        cap: limits.maxImageBytes,
        timeout: Math.min(20_000, limits.maxEvaluateMs),
      }),
      limits.maxEvaluateMs,
      'inline image',
    ).catch(() => null);
  };

  return {
    async read(url) {
      if (disposed || !hasAssetBudget()) return null;
      const reading = pending.get(url) ?? load(url);
      pending.delete(url);
      consumed.add(url);
      while (
        !disposed &&
        hasAssetBudget() &&
        pending.size < IMAGE_READ_WINDOW - 1 &&
        next < urls.length
      ) {
        const upcoming = urls[next++]!;
        if (!consumed.has(upcoming)) pending.set(upcoming, load(upcoming));
      }
      return reading;
    },
    dispose() {
      disposed = true;
      pending.clear();
      consumed.clear();
    },
  };
}
