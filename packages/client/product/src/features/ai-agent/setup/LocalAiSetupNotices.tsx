import { useMountEffect } from '@repo/shared/react';
import { notify, type ToastHandle } from '@repo/ui-kit/feedback/notify';
import {
  getClientHost,
  type LocalAiHost,
  type LocalAiSetupState,
} from '@/platform';

const TOAST_ID = 'local-ai-setup';

/** "about 120 MB" / "about 1.3 GB", rounded up so freeing that much is enough. */
function formatShortfall(bytes: number): string {
  const megabytes = Math.ceil(bytes / 1_000_000);
  return megabytes >= 1000
    ? `about ${(Math.ceil(megabytes / 100) / 10).toFixed(1)} GB`
    : `about ${Math.max(1, megabytes)} MB`;
}

export interface SetupNotice {
  message: string;
  /** The user's retry is running: the notice shows its progress, not the problem. */
  installing: boolean;
}

/**
 * One sentence for everything that stands in the way, without naming the parts (the runtime,
 * each CLI): to the user they are one thing, their agents. While the user's retry runs it says
 * how far it has got. Space comes first — a download cannot succeed until there is room for it
 * anyway. `null` when nothing the user can act on remains.
 */
export function setupNotice(state: LocalAiSetupState): SetupNotice | null {
  if (state.installingPercent !== null)
    return {
      message: `Installing your AI agents… ${state.installingPercent}%`,
      installing: true,
    };
  const space = state.issues.filter(
    (issue) => issue.kind === 'insufficient-space',
  );
  if (space.length > 0) {
    const free =
      state.spaceShortfallBytes > 0
        ? `Free ${formatShortfall(state.spaceShortfallBytes)}`
        : 'Free some space';
    return {
      message: `There isn’t enough free space to set up your AI agents. ${free} and try again.`,
      installing: false,
    };
  }
  if (state.issues.some((issue) => issue.kind === 'network'))
    return {
      message:
        'Couldn’t download your AI agents. Check your internet connection and try again.',
      installing: false,
    };
  return null;
}

/**
 * Setup the user can unblock (not enough free space, a download that keeps failing), shown as
 * ONE lasting toast for the Node runtime and the CLIs the user is signed in to together. **Try
 * again** keeps that toast and turns it into the retry's progress; it ends as nothing once the
 * retry succeeds, or as the problem again. Closing it during the retry hides the progress, not
 * the outcome. Preparation the user did not ask for shows no progress. It also tells the
 * platform when setup might succeed now — the window gained focus (the user may have freed space
 * meanwhile; throttled by the platform) or the network came back (tried at once); the platform
 * does nothing while everything is installed.
 *
 * TODO(onboarding): the toast is a stand-in. The not-enough-space notice belongs in onboarding
 * (the Connect AI step, `features/onboarding/ui/ConnectAiStep.tsx`), next to the CLI the user
 * picks there; move it once that screen is reworked, and keep the toast only for an issue that
 * appears after onboarding is finished. `setupNotice` and `LocalAiHost.onSetupIssues` /
 * `retrySetup` stay the source for both; the focus/online resume stays mounted app-wide.
 */
export function LocalAiSetupNotices() {
  const host = getClientHost().localAi;
  return host?.onSetupIssues ? <Notices host={host} /> : null;
}

function Notices({ host }: { host: LocalAiHost }) {
  useMountEffect(() => {
    let stopped = false;
    let unlisten: (() => void) | undefined;
    let shown: { message: string; toast: ToastHandle } | null = null;
    // The user closed the toast while their retry ran: keep its progress out of sight.
    let quiet = false;
    // The toast stays; the platform reports the retry's progress, and its answer tells the
    // outcome even when the attempt fails the same way (which changes no issue, so no event).
    const retry = () => {
      quiet = false;
      host.retrySetup?.().then((state) => {
        if (!stopped && state) show(state);
      });
      return false;
    };
    const show = (state: LocalAiSetupState) => {
      const notice = setupNotice(state);
      if (!notice?.installing) quiet = false;
      else if (quiet) return;
      if (notice?.message === shown?.message) return;
      if (notice === null) {
        shown?.toast.dismiss();
        shown = null;
        return;
      }
      // The same id replaces the toast in place when the message changes.
      const toast = notify(notice.message, {
        id: TOAST_ID,
        severity: notice.installing ? 'info' : 'warning',
        busy: notice.installing,
        durationMs: 0,
        dismissible: true,
        button:
          host.retrySetup && !notice.installing
            ? { text: 'Try again', action: retry }
            : undefined,
        onDismiss: () => {
          if (shown?.toast !== toast) return;
          shown = null;
          if (notice.installing) quiet = true;
        },
      });
      shown = { message: notice.message, toast };
    };
    host.onSetupIssues!((state) => {
      if (!stopped) show(state);
    })
      .then((stop) => {
        if (stopped) stop();
        else unlisten = stop;
      })
      .catch((error: unknown) => {
        if (!stopped)
          console.warn('[local-ai] setup issues unavailable', error);
      });
    const resumeOnFocus = () => {
      if (!stopped) host.resumeSetup?.('focus');
    };
    const resumeOnline = () => {
      if (!stopped) host.resumeSetup?.('online');
    };
    window.addEventListener('focus', resumeOnFocus);
    window.addEventListener('online', resumeOnline);
    return () => {
      stopped = true;
      window.removeEventListener('focus', resumeOnFocus);
      window.removeEventListener('online', resumeOnline);
      unlisten?.();
      shown?.toast.dismiss();
    };
  });
  return null;
}
