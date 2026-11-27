import { useMountEffect } from '@repo/shared/react';
import {
  notify,
  subscribeCanvasToasters,
  type ToastHandle,
  type ToastOptions,
} from './notify';

export interface LastingToastProps {
  /** One toast per id: a later one with the same id replaces it in place. */
  readonly id: string;
  readonly message: string;
  readonly options?: Omit<ToastOptions, 'id' | 'durationMs'>;
}

/**
 * A notification that lasts while it is mounted: shown on mount, gone on
 * unmount, and moved when the canvas it belongs to comes or goes. Give it a
 * `key` of what it says, so a change shows the new toast in place.
 */
export function LastingToast({
  id,
  message,
  options,
}: LastingToastProps): null {
  useMountEffect(() => {
    let shown: ToastHandle | null = null;
    const show = () => {
      shown?.dismiss();
      shown = notify(message, { ...options, id, durationMs: 0 });
    };
    show();
    const stopCanvas = subscribeCanvasToasters(show);
    return () => {
      stopCanvas();
      shown?.dismiss();
    };
  });
  return null;
}
