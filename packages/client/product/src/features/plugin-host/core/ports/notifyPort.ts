import { notify } from '@repo/ui-kit/feedback/notify';
import type { NotifyPort } from '@crystal/universal-plugin/session';

/**
 * The product notification port: the SDK's neutral `createNotify` capability
 * drives this over the shared ui-kit toast primitive. `figma.notify(msg, opts)`
 * → `runtime.notify.show` → this port → `notify(...)`; the returned handle's
 * `cancel()` dismisses the toast (figma's `NotificationHandler.cancel()`).
 *
 * The SDK already renamed figma's `timeout` → `timeoutMs` at the capability
 * boundary, so here `timeoutMs` maps straight to the toast's `durationMs`. The
 * `button` shape (`{ text, action: () => boolean | void }`) is structurally the
 * ui-kit `ToastButton`, so it passes through unchanged (penpot's façade never
 * populates it → a buttonless degrade).
 */
export function createNotifyPort(): NotifyPort {
  return {
    show(message, opts) {
      const handle = notify(message, {
        durationMs: opts?.timeoutMs,
        severity: opts?.error ? 'error' : 'info',
        button: opts?.button,
      });
      return { cancel: () => handle.dismiss() };
    },
  };
}
