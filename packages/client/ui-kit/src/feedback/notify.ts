import { createElement, isValidElement } from 'react';
import { toast as sonnerToast } from 'sonner';
import { ToastCard } from './ToastCard';
import type { NoticeSeverity } from './noticePresentation';

/** An optional action button on a toast. Returning `false` from `action` keeps the toast open. */
export interface ToastButton {
  text: string;
  action: () => boolean | void;
  /** Filled recovery action by default; callers may choose a quiet text link. */
  variant?: 'primary' | 'link';
}

/**
 * `app` (default): the bottom-right corner, for what concerns the app.
 * `canvas`: the top of the canvas, for what concerns the canvas; the app corner
 * when no canvas is on screen.
 */
export type ToastPlacement = 'app' | 'canvas';

let canvasToasters = 0;
/** A mounted `CanvasToaster` registers itself; the returned function unregisters it. */
export function registerCanvasToaster(): () => void {
  canvasToasters += 1;
  let registered = true;
  return () => {
    if (!registered) return;
    registered = false;
    canvasToasters -= 1;
  };
}

export interface ToastOptions {
  /** Auto-dismiss delay in ms. `0`, negative, or non-finite → sticky (no auto-dismiss). Default 4000. */
  durationMs?: number;
  /** Shared feedback severity. Defaults to info. */
  severity?: NoticeSeverity;
  /** An action button. */
  button?: ToastButton;
  placement?: ToastPlacement;
  dismissible?: boolean;
}

/** The cancel handle `notify` returns — the imperative counterpart of an auto-dismiss timer. */
export interface ToastHandle {
  dismiss(): void;
}

/** A live toast in the store. */
export interface Toast {
  id: number | string;
  message: string;
  severity: NoticeSeverity;
  placement: ToastPlacement;
  dismissible: boolean;
  button?: ToastButton;
}

/** Show a notification; timers and dismissal are owned by Sonner. */
export function notify(message: string, opts: ToastOptions = {}): ToastHandle {
  const duration = opts.durationMs ?? 4000;
  const placement: ToastPlacement =
    opts.placement === 'canvas' && canvasToasters > 0 ? 'canvas' : 'app';
  const severity = opts.severity ?? 'info';
  const id = sonnerToast.custom(
    (id) =>
      createElement(ToastCard, {
        toast: {
          id,
          message,
          severity,
          button: opts.button,
          placement,
          dismissible: opts.dismissible ?? false,
        },
      }),
    {
      toasterId: placement,
      duration: duration > 0 && Number.isFinite(duration) ? duration : Infinity,
      dismissible: false,
      style:
        placement === 'app'
          ? { left: 'auto', right: 0, width: '100%' }
          : {
              left: '50%',
              right: 'auto',
              translate: '-50% 0',
              width: 'max-content',
              maxWidth: '100%',
            },
    },
  );
  return { dismiss: () => sonnerToast.dismiss(id) };
}

/** Inspect the same library-owned notifications in existing product tests. */
export function getToastsSnapshot(): readonly Toast[] {
  return sonnerToast.getToasts().flatMap((notification) => {
    const jsx = 'jsx' in notification ? notification.jsx : undefined;
    return isValidElement<{ toast: Toast }>(jsx) && jsx.type === ToastCard
      ? [jsx.props.toast]
      : [];
  });
}

export function clearAllToasts(): void {
  sonnerToast.dismiss();
}
