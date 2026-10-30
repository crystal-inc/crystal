import { getCurrentWindow } from '@tauri-apps/api/window';

/**
 * Root class marking that the window's own controls (the macOS traffic lights)
 * are off screen. The product's titlebar reserves their width through
 * `--window-controls-reserve`, which this class zeroes, so the titlebar row
 * moves into the space they would otherwise take.
 */
export const WINDOW_CONTROLS_HIDDEN_CLASS = 'window-controls-hidden';

/**
 * Keep `WINDOW_CONTROLS_HIDDEN_CLASS` in step with the window: macOS hides the
 * traffic lights in full screen (they reappear only with the menu bar), and a
 * full-screen transition always resizes the window, so every resize re-reads
 * the state rather than tracking a separate event.
 */
export function trackWindowControlsVisibility(document: Document): () => void {
  const root = document.documentElement;
  const window = getCurrentWindow();
  let disposed = false;
  let revision = 0;

  const refresh = () => {
    const asked = ++revision;
    void window
      .isFullscreen()
      .then((fullscreen) => {
        // A newer read supersedes this one; teardown supersedes both.
        if (disposed || asked !== revision) return;
        root.classList.toggle(WINDOW_CONTROLS_HIDDEN_CLASS, fullscreen);
      })
      .catch(() => {
        // No answer leaves the controls' reserve in place: the safe layout.
      });
  };

  const listening = window.onResized(refresh).catch(() => null);
  refresh();

  return () => {
    disposed = true;
    root.classList.remove(WINDOW_CONTROLS_HIDDEN_CLASS);
    void listening.then((unlisten) => unlisten?.());
  };
}
