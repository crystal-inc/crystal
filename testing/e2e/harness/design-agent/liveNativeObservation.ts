import { browser } from '@wdio/globals';
import type { NativePresentationState } from './liveRunConfiguration.ts';

type NativeWindow = Window & {
  __TAURI__?: {
    core?: {
      invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
    };
  };
};

/** Capture actual native RGBA pixels, not the transparent WebView screenshot. */
export async function readLiveNativeCanvasPng(): Promise<Buffer> {
  const result = await browser.executeAsync(
    (done: (value?: { error?: string; png?: string }) => void) => {
      void (async () => {
        const invoke = (window as NativeWindow).__TAURI__?.core?.invoke;
        if (invoke === undefined)
          throw new Error('Native renderer IPC is unavailable');
        const root = document.querySelector('[data-canvas-accessibility-root]');
        if (root === null) throw new Error('Canonical canvas is unavailable');
        const rect = root.getBoundingClientRect();
        const width = Math.floor(rect.width * window.devicePixelRatio);
        const height = Math.floor(rect.height * window.devicePixelRatio);
        if (width < 1 || height < 1 || width * height > 4_500_000)
          throw new Error('Native canvas exceeds the bounded 4.5MP capture');
        const raw = await invoke<ArrayBuffer | number[]>('sample_pixels', {
          x: 0,
          y: 0,
          w: width,
          h: height,
        });
        const rgba =
          raw instanceof ArrayBuffer
            ? new Uint8ClampedArray(raw)
            : new Uint8ClampedArray(raw);
        if (rgba.length !== width * height * 4)
          throw new Error('Native canvas pixel extent mismatch');
        // Encode a detached readback; it never enters the product scene or store.
        const image = document.createElement('canvas');
        image.width = width;
        image.height = height;
        const context = image.getContext('2d');
        if (context === null)
          throw new Error('PNG encoding context unavailable');
        context.putImageData(new ImageData(rgba, width, height), 0, 0);
        done({
          png: image
            .toDataURL('image/png')
            .slice('data:image/png;base64,'.length),
        });
      })().catch((error: unknown) =>
        done({
          error:
            error instanceof Error
              ? error.message
              : 'Native canvas capture failed',
        }),
      );
    },
  );
  if (result?.error) throw new Error(result.error);
  if (!result?.png) throw new Error('Native canvas capture returned no PNG');
  return Buffer.from(result.png, 'base64');
}

export async function readLiveNativePresentation(): Promise<NativePresentationState> {
  const result = await browser.executeAsync(
    (done: (value?: NativePresentationState | { error: string }) => void) => {
      const invoke = (window as NativeWindow).__TAURI__?.core?.invoke;
      if (invoke === undefined) {
        done({ error: 'The native renderer IPC is unavailable.' });
        return;
      }
      void invoke<NativePresentationState>('read_presentation_state').then(
        done,
        () =>
          done({
            error: 'The native renderer presentation could not be read.',
          }),
      );
    },
  );
  if (result === undefined)
    throw new Error('The native renderer presentation returned no state.');
  if ('error' in result) throw new Error(result.error);
  return result;
}

/** Read-only failure evidence; WebKit screenshots do not include the Metal underlay. */
export async function readLiveNativeDocument(): Promise<
  Readonly<{
    pathname: string;
    visibilityState: string;
    hasFocus: boolean;
    viewport: { width: number; height: number; scale: number };
  }>
> {
  return browser.execute(() => ({
    pathname: window.location.pathname,
    visibilityState: document.visibilityState,
    hasFocus: document.hasFocus(),
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      scale: window.devicePixelRatio,
    },
  }));
}
