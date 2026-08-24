/**
 * Getting back to the file a pairing is bound to.
 *
 * `@repo/canvas-sync` decides WHAT the two URLs are and which one is tried
 * first; this decides how to try one in a webview and how to tell whether it
 * worked. The split is the ordinary one — the package holds decisions that are
 * true anywhere, and this holds the part that needs a `document`.
 *
 * ## Why the hand-off is an iframe and not a navigation
 *
 * `location.href = 'figma://…'` is the usual way to hand a custom scheme to the
 * operating system, and it is wrong here: on a machine with nothing registered
 * for the scheme, the webview navigates and Crystal — an editor with the user's
 * unsaved work in it — goes with it. A hidden iframe hands the URL over the same
 * way and takes the failure quietly, which is the whole reason to prefer it.
 *
 * ## Why the fallback is timed rather than reported
 *
 * Nothing tells a page whether the operating system opened an application. What
 * a page CAN see is that it stopped being the thing the person is looking at:
 * the desktop app taking focus hides this document or takes focus off it. So
 * "did the hand-off work" is answered by looking, once, after long enough for it
 * to have happened — and the answer is only ever used to decide whether to open
 * a browser tab as well.
 *
 * That makes the failure mode the safe one. A machine WITH Figma installed that
 * is slow to focus gets a browser tab it did not need; a machine WITHOUT it gets
 * the browser, which is the only thing that was ever going to work. A link that
 * opens nothing is worse than a slower one.
 *
 * The OTHER direction is real and is not defended against: a notification, an
 * alt-tab or a Spotlight invocation inside the window looks exactly like the
 * hand-off succeeding, and the browser fallback is then skipped. There is no
 * better signal available to a page — nothing reports whether the operating
 * system opened an application — so the choice is between this and never
 * falling back at all. Pressing the button again works.
 */

import type { FileLink } from '@repo/canvas-sync/record';

/**
 * How long the operating system is given to take the hand-off.
 *
 * Long enough for a cold application launch to at least take focus, and short
 * enough that a person who is about to get a browser tab is not left wondering.
 * It is not a correctness threshold — both outcomes are acceptable — so it is
 * tuned for the wait rather than for certainty.
 */
export const DESKTOP_HANDOFF_MS = 1_200;

/** Which of the two ways in actually happened. */
export type PairedFileOpening = 'desktop' | 'browser';

/**
 * Everything this needs from a browser, named so a test can drive it.
 *
 * Four calls rather than a `Window`, because what is being tested is the ORDER
 * and the condition — try the scheme, look, and only then open a tab — and a
 * fake window would test jsdom's navigation behaviour instead.
 */
export interface PairedFileEnvironment {
  /** Hand a URL scheme to the operating system without navigating this page. */
  readonly handOff: (url: string) => void;
  /** Open a URL this browser understands, in a new tab. */
  readonly openInBrowser: (url: string) => void;
  /** Is this document still the thing the person is looking at? */
  readonly stillHere: () => boolean;
  readonly wait: (ms: number) => Promise<void>;
}

/**
 * The default environment: a real document, and the narrowest use of it.
 *
 * `noopener` on the tab is not decoration. The page being opened is figma.com,
 * and a tab opened without it can reach back through `window.opener` — which is
 * a reference to the editor.
 */
export function browserEnvironment(view: Window = window): PairedFileEnvironment {
  return {
    handOff: (url) => {
      const carrier = view.document.createElement('iframe');
      carrier.hidden = true;
      carrier.style.display = 'none';
      carrier.src = url;
      view.document.body.appendChild(carrier);
      // Removed on the next turn: the navigation has been started by then, and
      // an iframe left in the tree would be one per press for the life of the
      // editor.
      view.setTimeout(() => carrier.remove(), 0);
    },
    openInBrowser: (url) => {
      view.open(url, '_blank', 'noopener,noreferrer');
    },
    stillHere: () => view.document.visibilityState === 'visible' && view.document.hasFocus(),
    wait: (ms) => new Promise((resolve) => view.setTimeout(resolve, ms)),
  };
}

/**
 * Open the paired file — the desktop application first, the browser second.
 *
 * Returns which one happened, for a caller that wants to say so. Nothing here
 * throws: both outcomes are acceptable, and there is no third one to report.
 */
export async function openPairedFile(
  link: FileLink,
  environment: PairedFileEnvironment = browserEnvironment(),
): Promise<PairedFileOpening> {
  environment.handOff(link.desktopUrl);
  await environment.wait(DESKTOP_HANDOFF_MS);
  // Gone from view means something took the hand-off. Opening a tab as well
  // would put the file in two places for one press.
  if (!environment.stillHere()) return 'desktop';
  environment.openInBrowser(link.webUrl);
  return 'browser';
}
