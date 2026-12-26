import { getCurrentWindow } from '@tauri-apps/api/window';

/**
 * Root class marking that none of the window's own controls (the macOS traffic
 * lights) stand in the titlebar. The product's titlebar reserves their width through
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

/**
 * Give the reserve back for good: on Windows and Linux the controls stand in
 * the system's own title bar, never in the product's.
 */
export function releaseWindowControlsReserve(document: Document): () => void {
  const root = document.documentElement;
  root.classList.add(WINDOW_CONTROLS_HIDDEN_CLASS);
  return () => root.classList.remove(WINDOW_CONTROLS_HIDDEN_CLASS);
}
