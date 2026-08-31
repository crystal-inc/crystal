import {
  getClientHost,
  type WebRenderCoreLoadCallbacksV1,
  type WebRenderCoreHostV1,
} from '@/platform';

export type LoadedRenderCore = WebRenderCoreHostV1;
export type RenderCoreCallbacks = WebRenderCoreLoadCallbacksV1;

export function loadRenderCore(
  canvas: HTMLCanvasElement,
  callbacks?: RenderCoreCallbacks,
): Promise<LoadedRenderCore> {
  const renderer = getClientHost().renderer;
  if (renderer.kind !== 'wasm') {
    return Promise.reject(
      new Error('Web render-core loading is unavailable on the native host'),
    );
  }
  return renderer.load(canvas, callbacks);
}
