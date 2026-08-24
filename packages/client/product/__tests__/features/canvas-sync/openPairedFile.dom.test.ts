/**
 * The half of the hand-off that needs a real `document`.
 *
 * `openPairedFile.test.ts` beside this pins the ORDER and the condition; this
 * pins the two things a webview must not do — navigate itself, and hand the
 * opened page a reference back.
 */

import { describe, expect, it, vi } from 'vitest';
import type { FileLink } from '@repo/canvas-sync/record';
import { browserEnvironment } from '@/features/canvas-sync/openPairedFile';

const LINK: FileLink = {
  target: 'figma',
  key: 'aBcD1234efGH',
  desktopUrl: 'figma://design/aBcD1234efGH/Cover',
  webUrl: 'https://www.figma.com/design/aBcD1234efGH/Cover',
};

describe('the browser environment', () => {
  it('hands the scheme over through an iframe, never by navigating this page', async () => {
    // `location.href = 'figma://…'` on a machine with nothing registered
    // navigates the webview — and the webview is an editor with the user's
    // unsaved work in it.
    vi.useFakeTimers();
    try {
      const env = browserEnvironment(window);
      const before = window.location.href;

      env.handOff(LINK.desktopUrl);

      const carrier = document.querySelector('iframe');
      expect(carrier?.getAttribute('src')).toBe(LINK.desktopUrl);
      expect(window.location.href).toBe(before);

      // And it does not accumulate: one per press for the life of the editor
      // would be a leak nobody would ever see.
      vi.advanceTimersByTime(1);
      expect(document.querySelector('iframe')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens the browser tab with no handle back to the editor', () => {
    // The page being opened is figma.com. A tab opened without `noopener` can
    // reach back through `window.opener`, which is a reference to this editor.
    const open = vi.fn();
    const env = browserEnvironment({
      ...window,
      open,
      document: window.document,
      setTimeout: window.setTimeout.bind(window),
    } as unknown as Window);

    env.openInBrowser(LINK.webUrl);

    expect(open).toHaveBeenCalledWith(LINK.webUrl, '_blank', 'noopener,noreferrer');
  });
});
