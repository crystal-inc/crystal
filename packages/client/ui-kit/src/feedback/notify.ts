/**
 * The imperative toast entry (`notify`) + its module-level store — the ONE toast
 * primitive for the whole editor. Framework-agnostic and React-FREE by design so
 * a non-React caller (a plugin host port, a service) can push a toast without
 * pulling React or framer-motion; the visual host is {@link import('./Toaster').Toaster}
 * (a separate subpath), which reads this store via `useSyncExternalStore`.
 *
 * Two callers today prove the single-primitive shape: the plugin runtime's
 * `notify` side-channel (apps/web `notifyPort`) and the variable-apply toast
 * counts. Both call `notify(...)`; only `<Toaster/>` knows how to paint it.
 */

/** An optional action button on a toast. Returning `false` from `action` keeps the toast open. */
export interface ToastButton {
  text: string;
  action: () => boolean | void;
}

export type ToastPlacement = 'bottom-center' | 'bottom-right';

export interface ToastOptions {
  /** Auto-dismiss delay in ms. `0`, negative, or non-finite → sticky (no auto-dismiss). Default 4000. */
  durationMs?: number;
  /** Error styling (an accent). */
  error?: boolean;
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
  id: number;
  message: string;
  error: boolean;
  placement: ToastPlacement;
  dismissible: boolean;
  button?: ToastButton;
}

const DEFAULT_DURATION_MS = 4000;

let seq = 0;
let toasts: readonly Toast[] = [];
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit(): void {
  for (const l of listeners) l();
}

/** Subscribe to store changes (drives `<Toaster/>`'s `useSyncExternalStore`). */
export function subscribeToasts(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** The current toasts. Reference-stable while unchanged (safe for `useSyncExternalStore`). */
export function getToastsSnapshot(): readonly Toast[] {
  return toasts;
}

/** Remove a toast (by id) + clear its auto-dismiss timer. Idempotent. */
export function dismissToast(id: number): void {
  const t = timers.get(id);
  if (t !== undefined) {
    clearTimeout(t);
    timers.delete(id);
  }
  const next = toasts.filter((x) => x.id !== id);
  if (next.length === toasts.length) return;
  toasts = next;
  emit();
}

/** Clear every toast + timer. Used by tests + a global reset. */
export function clearAllToasts(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  if (toasts.length === 0) return;
  toasts = [];
  emit();
}

/**
 * Show a toast. Returns a {@link ToastHandle} whose `dismiss()` cancels it early
 * (mirrors the mainstream tool's plugin-host `notify(...)` → `.cancel()`). Auto-dismisses after
 * `durationMs` unless it's sticky.
 */
export function notify(message: string, opts: ToastOptions = {}): ToastHandle {
  const id = ++seq;
  const toast: Toast = {
    id,
    message,
    error: opts.error ?? false,
    button: opts.button,
    placement: opts.placement ?? 'bottom-center',
    dismissible: opts.dismissible ?? false,
  };
  toasts = [...toasts, toast];
  emit();

  const duration = opts.durationMs ?? DEFAULT_DURATION_MS;
  if (duration > 0 && Number.isFinite(duration)) {
    timers.set(
      id,
      setTimeout(() => dismissToast(id), duration),
    );
  }

  return { dismiss: () => dismissToast(id) };
}
