import type { RGBA } from '@repo/paint';
import type { ColorSamplerHost } from '@repo/product/platform';

/** AppKit owns one sampling session, even after its editor request is aborted. */
export function createNativeColorSampler(
  sampleNative: () => Promise<RGBA | null>,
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
          void sampleNative().then(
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
