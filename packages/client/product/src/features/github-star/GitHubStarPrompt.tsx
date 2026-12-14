import { notify, type ToastHandle } from '@repo/ui-kit/feedback/notify';
import { Star } from '@repo/ui-kit/icons';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost } from '@/platform';
import { appShellStorage } from '@/shared/app-shell/storage/appShellStorage';
import { whenAppNoticesFree } from '@/shared/app-notices/appNoticeHold';
import {
  readUsageMilestones,
  subscribeUsageMilestones,
} from '@/shared/usage-milestones/usageMilestones';
import {
  afterClosed,
  afterShown,
  afterStarred,
  STAR_PROMPT_INITIAL,
  starPromptDue,
  starPromptMessage,
  type StarPromptState,
} from './githubStarSchedule';

export const GITHUB_REPOSITORY_URL = 'https://github.com/crystal-inc/crystal';
const KEY = 'github-star-prompt';
const RECHECK_MS = 60_000;

function readState(): StarPromptState {
  return {
    ...STAR_PROMPT_INITIAL,
    ...appShellStorage.get<Partial<StarPromptState>>(KEY, STAR_PROMPT_INITIAL),
  };
}

function writeState(state: StarPromptState): void {
  appShellStorage.set(KEY, state);
}

function openRepository(url: string): void {
  const browser = getClientHost().browser;
  if (browser) {
    browser.openExternal(url).catch((error: unknown) => {
      console.warn('[github-star] could not open the repository', error);
    });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * Asks for a GitHub star after real use, in the same toast as the update notice.
 * Mounted beside it, past sign-in and onboarding; held while the tour runs.
 */
export function GitHubStarPrompt() {
  useMountEffect(() =>
    presentGitHubStarPrompt({ now: Date.now, open: openRepository }),
  );
  return null;
}

/** Shows the prompt whenever it falls due; returns the teardown. */
export function presentGitHubStarPrompt(deps: {
  now: () => number;
  open: (url: string) => void;
}): () => void {
  let active = true;
  let notice: ToastHandle | undefined;
  let cancelWait: (() => void) | null = null;
  const check = () => {
    if (!active || notice || cancelWait) return;
    if (!starPromptDue(readState(), readUsageMilestones(), deps.now())) return;
    cancelWait = whenAppNoticesFree(() => {
      cancelWait = null;
      show();
    });
  };
  const show = () => {
    const state = readState();
    if (!active || !starPromptDue(state, readUsageMilestones(), deps.now()))
      return;
    const shown = afterShown(state);
    writeState(shown);
    let starred = false;
    notice = notify(starPromptMessage(shown.shown), {
      durationMs: 0,
      placement: 'app',
      dismissible: true,
      button: {
        text: 'Star on GitHub',
        icon: Star,
        variant: 'primary',
        action: () => {
          starred = true;
          writeState(afterStarred(readState()));
          deps.open(GITHUB_REPOSITORY_URL);
        },
      },
      onDismiss: () => {
        notice = undefined;
        // Signing out tears the toast down too; only the reader's close schedules a reminder.
        if (!active || starred) return;
        writeState(afterClosed(readState(), deps.now()));
      },
    });
  };
  const unsubscribe = subscribeUsageMilestones(check);
  const timer = window.setInterval(check, RECHECK_MS);
  check();
  return () => {
    active = false;
    unsubscribe();
    window.clearInterval(timer);
    cancelWait?.();
    notice?.dismiss();
  };
}
