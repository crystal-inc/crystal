import { browser } from '@wdio/globals';
import {
  parseFrameMetrics,
  FRAME_METRICS_BYTES,
} from '@repo/renderer/render-core/readback/FrameMetricsSnapshot';
import {
  parseNativeGpuMetrics,
  NATIVE_GPU_METRICS_BYTES,
} from '../../../../apps/native/src/host/render-core/nativeGpuMetrics.ts';
import { parseNativePresentMetrics } from '../../../../apps/native/src/host/render-core/nativePresentMetrics.ts';
import type { NativePresentationState } from './liveRunConfiguration.ts';

type NativeWindow = Window & {
  __TAURI__?: {
    core?: {
      invoke<T>(
        command: string,
        args?: Record<string, unknown>,
        options?: { headers: Record<string, string> },
      ): Promise<T>;
    };
  };
};

/** Capture actual native RGBA pixels, not the transparent WebView screenshot. */
export async function readLiveNativeCanvasPng(
  outputId?: string,
): Promise<Buffer> {
  const result = await browser.executeAsync(
    (
      outputId: string | undefined,
      done: (value?: { error?: string; png?: string }) => void,
    ) => {
      void (async () => {
        const invoke = (window as NativeWindow).__TAURI__?.core?.invoke;
        if (invoke === undefined)
          throw new Error('Native renderer IPC is unavailable');
        const root = outputId
          ? (Array.from(
              document.querySelectorAll<HTMLElement>('[data-canvas-view]'),
            )
              .find(
                (element) =>
                  element.dataset.canvasOutput === outputId ||
                  (outputId === 'main-canvas' &&
                    element.dataset.canvasView === outputId),
              )
              ?.querySelector('[data-canvas-accessibility-root]') ?? null)
          : document.querySelector('[data-canvas-accessibility-root]');
        if (root === null) throw new Error('Canonical canvas is unavailable');
        const rect = root.getBoundingClientRect();
        const width = Math.floor(rect.width * window.devicePixelRatio);
        const height = Math.floor(rect.height * window.devicePixelRatio);
        if (width < 1 || height < 1 || width * height > 4_500_000)
          throw new Error('Native canvas exceeds the bounded 4.5MP capture');
        const raw = await invoke<ArrayBuffer | number[]>(
          'sample_pixels',
          {
            x: 0,
            y: 0,
            w: width,
            h: height,
          },
          outputId ? { headers: { 'x-crystal-output': outputId } } : undefined,
        );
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
    outputId,
  );
  if (result?.error) throw new Error(result.error);
  if (!result?.png) throw new Error('Native canvas capture returned no PNG');
  return Buffer.from(result.png, 'base64');
}

export async function readLiveNativePresentation(
  outputId?: string,
): Promise<NativePresentationState> {
  const result = await browser.executeAsync(
    (
      outputId: string | undefined,
      done: (value?: NativePresentationState | { error: string }) => void,
    ) => {
      const invoke = (window as NativeWindow).__TAURI__?.core?.invoke;
      if (invoke === undefined) {
        done({ error: 'The native renderer IPC is unavailable.' });
        return;
      }
      void invoke<NativePresentationState>(
        'read_presentation_state',
        undefined,
        outputId ? { headers: { 'x-crystal-output': outputId } } : undefined,
      ).then(done, () =>
        done({
          error: 'The native renderer presentation could not be read.',
        }),
      );
    },
    outputId,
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

export interface NativeOutputGeometry {
  readonly outputId: string;
  readonly x: number;
  readonly nativeY: number;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly deviceWidth: number;
  readonly deviceHeight: number;
  readonly cssX: number;
  readonly cssY: number;
  readonly windowX: number;
  readonly windowTopY: number;
  readonly windowWidth: number;
  readonly windowHeight: number;
  readonly masksToBounds: boolean;
  readonly hidden: boolean;
  readonly liveAdditionalOutputs: number;
}

/** Read actual native layer/texture bounds against its actual WKWebView frame. */
export async function readLiveNativeOutputGeometry(
  outputId = 'main-canvas',
): Promise<NativeOutputGeometry> {
  const result = await browser.executeAsync(
    (
      id: string,
      done: (value?: NativeOutputGeometry | { error: string }) => void,
    ) => {
      const invoke = (window as NativeWindow).__TAURI__?.core?.invoke;
      if (!invoke) {
        done({ error: 'Native renderer IPC is unavailable' });
        return;
      }
      void invoke<NativeOutputGeometry>(
        'read_canvas_output_geometry',
        undefined,
        { headers: { 'x-crystal-output': id } },
      ).then(done, (error) => done({ error: String(error) }));
    },
    outputId,
  );
  if (!result) throw new Error('No native output geometry');
  if ('error' in result) throw new Error(String(result.error));
  return result;
}

/** Actual own NSWindow compositor pixels including Metal layers and web chrome. */
export async function readLiveNativeWindowPng(): Promise<Buffer> {
  const result = await browser.executeAsync(
    (done: (value?: { png?: string; error?: string }) => void) => {
      const invoke = (window as NativeWindow).__TAURI__?.core?.invoke;
      if (!invoke) {
        done({ error: 'Native compositor capture unavailable' });
        return;
      }
      void invoke<ArrayBuffer | number[]>('capture_canvas_window').then(
        (raw) => {
          const bytes = new Uint8Array(raw);
          let binary = '';
          for (let offset = 0; offset < bytes.length; offset += 32768)
            binary += String.fromCharCode(
              ...Array.from(bytes.subarray(offset, offset + 32768)),
            );
          done({ png: btoa(binary) });
        },
        (error) => done({ error: String(error) }),
      );
    },
  );
  if (result?.error) throw new Error(result.error);
  if (!result?.png)
    throw new Error('Native compositor capture returned no PNG');
  return Buffer.from(result.png, 'base64');
}

/** Existing LastFrame counters, explicitly addressed. This also arms native GPU timing. */
export async function readLiveNativeFrameMetrics(outputId?: string) {
  const result = await browser.executeAsync(
    (
      id: string | undefined,
      done: (value?: { error?: string; bytes?: number[] }) => void,
    ) => {
      const invoke = (window as NativeWindow).__TAURI__?.core?.invoke;
      if (!invoke) {
        done({ error: 'Native renderer IPC unavailable' });
        return;
      }
      void invoke<ArrayBuffer | number[]>(
        'read_frame_metrics',
        {},
        id ? { headers: { 'x-crystal-output': id } } : undefined,
      ).then(
        (raw) => done({ bytes: Array.from(new Uint8Array(raw)) }),
        (error) => done({ error: String(error) }),
      );
    },
    outputId,
  );
  if (result?.error) throw new Error(result.error);
  if (!result?.bytes) throw new Error('Native metrics missing');
  const buffer = Uint8Array.from(result.bytes).buffer;
  return {
    ...parseFrameMetrics(buffer),
    nativeGpu: parseNativeGpuMetrics(buffer, FRAME_METRICS_BYTES),
    nativePresent: parseNativePresentMetrics(
      buffer,
      FRAME_METRICS_BYTES + NATIVE_GPU_METRICS_BYTES,
    ),
  };
}
