import {
  getClientHost,
  type WebRenderCoreHostV1,
  type WebRenderCoreLoadCallbacksV1,
} from '@/platform';

export type LoadedRenderCore = WebRenderCoreHostV1;
export type RenderCoreCallbacks = WebRenderCoreLoadCallbacksV1;

/** The application host owns loading and binding the browser renderer. */
export async function loadRenderCore(
  canvas: HTMLCanvasElement,
  callbacks?: RenderCoreCallbacks,
): Promise<LoadedRenderCore> {
  const renderer = getClientHost().renderer;
  if (renderer.kind !== 'wasm') {
    throw new Error('Web render-core loading is unavailable on the native host');
  }
  return renderer.load(canvas, callbacks);
}
