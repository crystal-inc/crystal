import { cssToRgba, type RGBA } from '@repo/paint';
import type { ColorSamplerHost } from '@repo/product/platform';

type EyeDropperConstructor = new () => {
  open(options?: { signal: AbortSignal }): Promise<{ sRGBHex: string }>;
};

/** Keep canvas sampling when this WebView does not expose a system picker. */
export function createWebViewColorSampler(): ColorSamplerHost | undefined {
  const { EyeDropper } = window as Window & {
    EyeDropper?: EyeDropperConstructor;
  };
  if (typeof EyeDropper !== 'function') return;
  return createNativeColorSampler(async (signal) => {
    const { sRGBHex } = await new EyeDropper().open(
      signal ? { signal } : undefined,
    );
    return cssToRgba(sRGBHex) ?? null;
  });
}

/** One sampling session at a time, including an AppKit picker still finishing after abort. */
export function createNativeColorSampler(
  sampleNative: (signal?: AbortSignal) => Promise<RGBA | null>,
): ColorSamplerHost {
  let sampling = false;

  return {
    sample(signal) {
      if (signal?.aborted || sampling) return Promise.resolve(null);
      sampling = true;

      return new Promise<RGBA | null>((resolve, reject) => {
        let settled = false;
        const finish = (color: RGBA | null) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', abort);
          resolve(color);
        };
        const fail = (error: unknown) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', abort);
          reject(error);
        };
        const abort = () => finish(null);
        signal?.addEventListener('abort', abort, { once: true });

        // NSColorSampler has no public dismiss method. Keep its admission slot
        // until AppKit finishes, while an aborted caller settles immediately.
        try {
          void sampleNative(signal).then(
            (color) => {
              sampling = false;
              finish(color);
            },
            (error: unknown) => {
              sampling = false;
              fail(error);
            },
          );
        } catch (error) {
          sampling = false;
          fail(error);
        }
      });
    },
  };
}
