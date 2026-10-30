import { afterEach, describe, expect, it, vi } from 'vitest';

let fullscreen = false;
let resized: (() => void) | null = null;
const unlisten = vi.fn();
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    isFullscreen: () => Promise.resolve(fullscreen),
    onResized: (listener: () => void) => {
      resized = listener;
      return Promise.resolve(unlisten);
    },
  }),
}));

const { trackWindowControlsVisibility, WINDOW_CONTROLS_HIDDEN_CLASS } =
  await import('../../src/host/windowControlsVisibility');

const hidden = () =>
  document.documentElement.classList.contains(WINDOW_CONTROLS_HIDDEN_CLASS);

afterEach(() => {
  document.documentElement.className = '';
  fullscreen = false;
  resized = null;
  unlisten.mockReset();
});

describe('trackWindowControlsVisibility', () => {
  it('marks the window controls hidden while the window is full screen', async () => {
    const stop = trackWindowControlsVisibility(document);
    await vi.waitFor(() => expect(resized).not.toBeNull());
    expect(hidden()).toBe(false);

    fullscreen = true;
    resized!();
    await vi.waitFor(() => expect(hidden()).toBe(true));

    fullscreen = false;
    resized!();
    await vi.waitFor(() => expect(hidden()).toBe(false));
    stop();
  });

  it('starts hidden when the window opens already full screen', async () => {
    fullscreen = true;
    const stop = trackWindowControlsVisibility(document);
    await vi.waitFor(() => expect(hidden()).toBe(true));
    stop();
  });

  it('clears the mark and stops listening on teardown', async () => {
    fullscreen = true;
    const stop = trackWindowControlsVisibility(document);
    await vi.waitFor(() => expect(hidden()).toBe(true));

    stop();
    expect(hidden()).toBe(false);
    await vi.waitFor(() => expect(unlisten).toHaveBeenCalledTimes(1));
  });
});
