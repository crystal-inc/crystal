import { browser } from '@wdio/globals';
import type { NativePresentationState } from './liveRunConfiguration.ts';

type NativeWindow = Window & {
  __TAURI__?: { core?: { invoke<T>(command: string): Promise<T> } };
};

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
