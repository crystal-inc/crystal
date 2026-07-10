import { isTauri } from '@/features/editor/core/engine/hosts/isTauri';

/** The pinch-zoom suppression appended to the viewport meta inside the shell. */
const ZOOM_LOCK = 'maximum-scale=1, user-scalable=no';

/**
 * Suppress pinch-zoom of the whole webview so the canvas behaves like a native
 * app — but ONLY inside the Tauri shell. `index.html` is the single entry for
 * both the browser build and the Tauri webview, so this lock is applied at
 * runtime rather than baked into the static meta: locking `user-scalable` in a
 * regular WEB browser disables pinch-to-zoom for touch users (a WCAG 1.4.4
 * violation). Gated on {@link isTauri}; a no-op in any browser.
 *
 * Idempotent — a meta that already carries the lock is left as-is.
 */
export function applyTauriViewportLock(doc: Document = document): void {
  if (!isTauri()) return;
  const meta = doc.querySelector('meta[name="viewport"]');
  if (!meta) return;
  const content = meta.getAttribute('content') ?? '';
  if (content.includes('user-scalable')) return;
  meta.setAttribute('content', content ? `${content}, ${ZOOM_LOCK}` : ZOOM_LOCK);
}
